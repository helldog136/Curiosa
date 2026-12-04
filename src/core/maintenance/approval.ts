import { prisma } from "@/core/db";
import { getPersonalPolicy } from "@/core/personalAi/policy";
import { personalKeyPowerIds } from "@/core/services/mcp/fullPowers";
import { OAUTH_KIND } from "@/core/services/mcp/tokens";
import { ALWAYS_HUMAN } from "./level3Registry";
import { getApprovalMode, type ApprovalMode } from "./settings";
import type { Level3Action } from "./requests";

/**
 * THE ONE RULE for "does this request wait for a person?" (T-038). Two callers read it and nobody else decides: `callLevel3` (the run) and `approvalOf`
 * (the description an assistant reads in `maintenance_available_operations`). Two copies of this rule would drift apart.
 *
 * Only a STRICT personal access (it has an owner and is not a legacy `coarse` one) is ever affected. An independent access and a `coarse` one keep EXACTLY the
 * mode stored for them, whatever the site policy says (they predate the policy).
 *
 * A strict personal access asks first when ANY of these holds:
 *   - the site does not let assistants act without asking (the switch is off, the default);
 *   - it is an OAuth connection (a consent screen promised "with your approval"; a connection never acts alone);
 *   - it holds full powers (full powers plus "act without asking" would update the core or uninstall modules with nobody present).
 */
export type ApprovalSubject = { /** An access that belongs to a person. */ personal?: unknown; coarse?: boolean; oauth?: boolean; /** It holds full powers now. */ powers?: boolean };

export const isStrictPersonal = (s: Pick<ApprovalSubject, "personal" | "coarse">): boolean => !!s.personal && !s.coarse;

/** Pure. `stored`: the mode written for this access. */
export function resolveApproval(s: ApprovalSubject, allowDirect: boolean, stored: ApprovalMode): ApprovalMode {
  if (!isStrictPersonal(s)) return stored;
  return !allowDirect || s.oauth === true || s.powers === true ? "human" : stored;
}

/** Why "act without asking" cannot be chosen for this access now, or null when it can. Every setter asks, so that a "direct" is never stored for an access that could not use it. */
export function directRefusal(s: ApprovalSubject, allowDirect: boolean): "direct_off" | "direct_oauth" | "direct_full_powers" | null {
  if (!isStrictPersonal(s)) return null;
  if (s.oauth === true) return "direct_oauth";
  if (!allowDirect) return "direct_off";
  if (s.powers === true) return "direct_full_powers";
  return null;
}

/**
 * Level 3 actions that ALWAYS wait for a person when the access is a strict personal one, whatever its mode: they replace the code of the site or remove something that
 * cannot be brought back. (`ALWAYS_HUMAN` itself, which every access reads, is not touched: an independent or `coarse` access keeps what it had.)
 */
export const PERSONAL_ALWAYS_HUMAN: readonly Level3Action[] = ["core_update", "module_update", "modules_update_all", "module_uninstall", "skin_remove"];

/** Does this action wait for a person whatever the access is set to? */
export function alwaysAsksFirst(action: Level3Action, strictPersonal: boolean): boolean {
  return ALWAYS_HUMAN.includes(action) || (strictPersonal && PERSONAL_ALWAYS_HUMAN.includes(action));
}

/** The tool names (`maintenance_<action>`) that wait for a person whatever the mode: what an assistant is told in `maintenance_my_access`. Not strict: exactly `ALWAYS_HUMAN`, as before. */
export const alwaysAskedTools = (strictPersonal: boolean): string[] => [...ALWAYS_HUMAN, ...(strictPersonal ? PERSONAL_ALWAYS_HUMAN.filter((a) => !ALWAYS_HUMAN.includes(a)) : [])].map((a) => `maintenance_${a}`);

/** The facts the rule needs about one access, read now from the row and the settings (a change is effective on the next request, in any process). */
export async function approvalSubject(tokenId: string | undefined): Promise<ApprovalSubject> {
  const row = tokenId ? await prisma.apiToken.findUnique({ where: { id: tokenId }, select: { ownerId: true, coarseCeiling: true, kind: true, scope: true } }) : null;
  return { personal: row?.ownerId, coarse: row?.coarseCeiling === true, oauth: row?.kind === OAUTH_KIND, powers: !!tokenId && row?.scope === "write" && (await personalKeyPowerIds()).has(tokenId) };
}

/** What a run reads: the mode that applies now, and whether the access is a strict personal one. */
export async function approvalContext(tokenId: string | undefined): Promise<{ strict: boolean; mode: ApprovalMode }> {
  const stored = await getApprovalMode(tokenId);
  const subject = await approvalSubject(tokenId);
  const strict = isStrictPersonal(subject);
  return { strict, mode: strict ? resolveApproval(subject, (await getPersonalPolicy()).allowDirect, stored) : stored };
}
