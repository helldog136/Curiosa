import { prisma } from "@/core/db";
import { getApprovalModes, setApprovalMode } from "@/core/maintenance/settings";
import { record } from "../auditRecord";
import { resolvePersonalOwner } from "./owner";
import { getPersonalPolicy, setPersonalPolicy } from "./policy";
import { checkPersonalPassword, type PersonalResult } from "./service";

/**
 * THE SITE SWITCH "Let an assistant act without asking" (T-038). It is the `allowDirect` option of the personal policy (policy.ts), off by default, and this file is the ONLY
 * way to change it: no MCP tool, no module and no other action imports `turnActWithoutAskingOn` / `turnActWithoutAskingOff` (a test reads the source tree).
 *
 *   - Who: the OWNER of the site, nobody else (not the administration, not the technical coordination). Checked here again, not only in the admin action.
 *   - On: needs the owner's password again (the same check and the same limit as creating an access: a session left open is not enough). Nothing else changes: every access
 *     starts "ask first" and each one is chosen one by one (setOwnPersonalApproval).
 *   - Off: one click, effective on the next request. Every personal access that was set to "act without asking" goes back to "ask first": switching on again brings nothing back.
 *     Legacy (`coarse`) and independent accesses are not personal-policy accesses and keep their stored mode exactly.
 *   - The journal says it in words with the name of the person.
 */
async function theOwner(userId: string): Promise<{ id: string; name: string; email: string } | null> {
  const user = await prisma.user.findUnique({ where: { id: String(userId ?? "") }, select: { id: true, name: true, email: true } });
  if (!user) return null;
  const state = await resolvePersonalOwner(user.id);
  return state.active && state.tier === "owner" ? user : null;
}

export async function turnActWithoutAskingOn(userId: string, password: unknown): Promise<PersonalResult> {
  const user = await theOwner(userId);
  if (!user) return { ok: false, reason: "not_allowed" };
  const pw = await checkPersonalPassword(user.id, password);
  if (pw !== "ok") return { ok: false, reason: pw };
  if (!(await getPersonalPolicy()).allowDirect) {
    await setPersonalPolicy({ allowDirect: true });
    await record({ actor: user.email, kind: "person", action: "mcp.personal.policy", target: `${user.name} allowed assistants to act without asking, access by access` }, { max: { target: 300 } });
  }
  return { ok: true };
}

/** Returns how many accesses went back to "ask first". */
export async function turnActWithoutAskingOff(userId: string): Promise<PersonalResult<{ reset: number }>> {
  const user = await theOwner(userId);
  if (!user) return { ok: false, reason: "not_allowed" };
  const was = (await getPersonalPolicy()).allowDirect;
  if (was) await setPersonalPolicy({ allowDirect: false });
  const modes = await getApprovalModes();
  const direct = Object.keys(modes).filter((id) => modes[id] === "direct");
  const strict = direct.length ? await prisma.apiToken.findMany({ where: { id: { in: direct }, ownerId: { not: null }, coarseCeiling: false }, select: { id: true } }) : [];
  for (const row of strict) await setApprovalMode(row.id, "human");
  if (was || strict.length) {
    await record({ actor: user.email, kind: "person", action: "mcp.personal.policy", target: `${user.name} stopped assistants from acting without asking; ${strict.length} ${strict.length === 1 ? "access went" : "accesses went"} back to asking first` }, { max: { target: 300 } });
  }
  return { ok: true, reset: strict.length };
}
