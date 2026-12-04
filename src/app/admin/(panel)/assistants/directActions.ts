"use server";

import { revalidatePath } from "next/cache";
import { adminCtx } from "@/core/admin";
import { turnActWithoutAskingOff, turnActWithoutAskingOn } from "@/core/personalAi/direct";
import { ASSISTANTS_HREF, TEAM_HREF } from "@/core/services/mcp/assistantsLinks";
import { ACCOUNT_HREF } from "@/core/adminLinks";

/** What the switch gets back: the new state to show, or an error (the password goes under its field). */
export type ActAloneState = { on?: boolean; ok?: string; error?: string; errors?: { password?: string } };

/**
 * THE SITE SWITCH "Let an assistant act without asking" (T-038, personalAi/direct.ts): OWNER only (`adminCtx("owner")`), never the right `core:mcp.tokens`, and never an
 * assistant: no MCP tool and no module reaches this file. Turning it on asks for the owner's password again (checked in the service, with its limit of wrong answers);
 * turning it off is one click and sends every access that acted without asking back to asking first. The older `setPersonalPolicyAction`, which any holder of
 * `core:mcp.tokens` could call, is gone.
 */
export async function setActAloneAction(on: boolean, password?: string): Promise<ActAloneState> {
  const { user, t } = await adminCtx("owner");
  if (on) {
    const r = await turnActWithoutAskingOn(user.id, password);
    if (!r.ok) {
      if (r.reason === "password") return { errors: { password: t("account.wrongPassword") } };
      if (r.reason === "limited") return { errors: { password: t("myai.error.limited") } };
      return { error: t("error.generic") };
    }
  } else {
    const r = await turnActWithoutAskingOff(user.id);
    if (!r.ok) return { error: t("error.generic") };
  }
  revalidatePath(ASSISTANTS_HREF);
  revalidatePath(TEAM_HREF);
  revalidatePath(ACCOUNT_HREF);
  return { on, ok: t(on ? "actalone.done.on" : "actalone.done.off") };
}
