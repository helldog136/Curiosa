"use server";

import { revalidatePath } from "next/cache";
import { adminCtx } from "@/core/admin";
import { prisma } from "@/core/db";
import { audit } from "@/core/permissions";
import { accessHref, TEAM_HREF } from "@/core/services/mcp/assistantsLinks";
import { ACCOUNT_HREF } from "@/core/adminLinks";
import { turnActWithoutAskingOff, turnActWithoutAskingOn } from "@/core/personalAi/direct";
import { setFullPowers, setPersonalKeyFullPowers } from "@/core/services/mcp/fullPowers";
import { checkPersonalPassword } from "@/core/personalAi/service";
import { KEY_KIND } from "@/core/services/mcp/tokens";
import { removalConfirmed } from "@/components/admin/removalConfirm";
import type { ActionState } from "@/components/admin/ActionForm";
import { revalidateAssistants } from "./revalidate";

/**
 * FULL POWERS of an access (core 0.35.0, services/mcp/fullPowers.ts): OWNER only, in the admin, and ONLY here. Not the technical coordination (which holds
 * `core:mcp.tokens`), and never an assistant: no MCP tool and no module reaches `setFullPowers`. Kept in its own file so that actions.ts stays on core:mcp.tokens.
 *
 * Turning it on needs the typed name of the access (checked here again, not only in the window); for a personal key it also needs the owner's password (T-038). Both ways are journalled with the owner as actor, the name of the
 * access and the time of the journal line. Turning it off needs no confirmation: it is the way back, and it is always one click.
 */
export async function setFullPowersAction(tokenId: string, on: boolean, typedName?: string, password?: string): Promise<ActionState> {
  const { user, t } = await adminCtx("owner");
  const row = await prisma.apiToken.findUnique({ where: { id: String(tokenId) } });
  if (!row || row.revokedAt) return { errors: { name: t("fullpowers.err.gone") } };
  if (on) {
    if (row.scope !== "write") return { errors: { name: t("fullpowers.readOnly") } };
    // A legacy access (it predates the owners and now has one) as before. Otherwise only a personal KEY (T-038): never an OAuth connection (its level is its consent), never an access
    // without an owner. A personal key also needs the OWNER's password again here: a session left open is not enough to give an assistant every right.
    const personalKey = !!row.ownerId && !row.coarseCeiling && row.kind === KEY_KIND;
    if ((!row.ownerId || !row.coarseCeiling) && !personalKey) return { errors: { name: t(row.kind === KEY_KIND ? "fullpowers.err.owner" : "fullpowers.err.oauth") } };
    if (!removalConfirmed("erase", { checked: false, typed: String(typedName ?? ""), name: row.name })) return { errors: { name: t("fullpowers.err.name", { name: row.name }) } };
    if (personalKey) {
      const pw = await checkPersonalPassword(user.id, password);
      if (pw !== "ok") return { errors: { password: t(pw === "limited" ? "myai.error.limited" : "account.wrongPassword") } };
      if (!(await setPersonalKeyFullPowers(row.id))) return { errors: { name: t("fullpowers.err.gone") } };
      await audit(user.email, "mcp.fullpowers.on", `${row.name} (personal key of ${(await prisma.user.findUnique({ where: { id: row.ownerId! }, select: { name: true } }))?.name ?? "?"}), given by ${user.name}`);
      revalidateAssistants(); revalidatePath(TEAM_HREF); revalidatePath(ACCOUNT_HREF); revalidatePath(accessHref(row.id));
      return { ok: t("fullpowers.done.on", { name: row.name }) };
    }
  }
  if (!(await setFullPowers(row.id, on))) return { errors: { name: t("fullpowers.err.gone") } };
  await audit(user.email, on ? "mcp.fullpowers.on" : "mcp.fullpowers.off", row.name);
  revalidateAssistants();
  revalidatePath(TEAM_HREF);
  revalidatePath(accessHref(row.id));
  return { ok: t(on ? "fullpowers.done.on" : "fullpowers.done.off", { name: row.name }) };
}

/** The "turn off" button of the banner and of the access row: a form action (no state to show, the page redraws). */
export async function turnOffFullPowersAction(tokenId: string): Promise<void> {
  await setFullPowersAction(tokenId, false);
}

/** What the switch gets back: the new state to show, or an error (the password goes under its field). */
export type ActAloneState = { on?: boolean; ok?: string; error?: string; errors?: { password?: string } };

/**
 * THE SITE SWITCH "Let personal accesses act without asking" (T-038, personalAi/direct.ts): OWNER only (`adminCtx("owner")`), never the right `core:mcp.tokens`, and never an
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
  revalidateAssistants();
  revalidatePath(TEAM_HREF);
  revalidatePath(ACCOUNT_HREF);
  return { on, ok: t(on ? "actalone.done.on" : "actalone.done.off") };
}
