"use server";

import { revalidatePath } from "next/cache";
import { adminCtx } from "@/core/admin";
import { audit } from "@/core/permissions";
import { verifyPassword } from "@/core/auth/password";
import { ASSISTANTS_HREF } from "@/core/services/mcp/assistantsLinks";
import { oauthOrigin, setOAuthEnabled } from "@/core/services/mcp/oauthSwitch";
import { revokeAllOAuth } from "@/core/oauth/revoke";
import { OAUTH_CARD_READY } from "@/core/oauth/ready";
import type { ActionState } from "@/components/admin/ActionForm";

/**
 * (T-022) The OAuth switch ("Connection without an access code"), OWNER only: never the technical coordination, never an assistant (no MCP tool reaches `oauth.enabled`,
 * see oauthSwitch.ts). Turning it ON needs the password again (a session left open is not enough) and a real https site address; turning it OFF is immediate, no password
 * (an emergency stop never waits). Each change is journalled with the owner as actor.
 */
const WINDOW = 15 * 60_000;
const MAX_WRONG = 5;
const wrong = ((globalThis as unknown as { curiosaOAuthWrong?: Map<string, number[]> }).curiosaOAuthWrong ??= new Map<string, number[]>());

export async function turnOAuthOnAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user, t } = await adminCtx("owner");
  // Not available in this version: the card is not mounted, and a hand-made request must not turn it on either (the same flag as the card).
  if (!OAUTH_CARD_READY) return { error: t("connect.err.off") };
  if (!oauthOrigin()) return { error: t("oauth.siteUrl") };
  const now = Date.now();
  const recent = (wrong.get(user.id) ?? []).filter((at) => now - at < WINDOW);
  if (recent.length >= MAX_WRONG) return { errors: { confirmPassword: t("oauth.err.limited") } };
  if (!(await verifyPassword(user.email, String(formData.get("confirmPassword") ?? "")))) {
    wrong.set(user.id, [...recent, now]);
    return { errors: { confirmPassword: t("oauth.err.password") } };
  }
  wrong.delete(user.id);
  await setOAuthEnabled(true);
  await audit(user.email, "oauth.enable");
  revalidatePath(ASSISTANTS_HREF);
  return null;
}

export async function turnOAuthOffAction(): Promise<void> {
  const { user } = await adminCtx("owner");
  await revokeAllOAuth(user.email);   // off means off: the assistants connected this way are disconnected too (the journal line says who and how many)
  revalidatePath(ASSISTANTS_HREF);
}
