import { prisma } from "@/core/db";
import { getPersonalPolicy } from "@/core/personalAi/policy";
import { personalKeyPowerIds } from "@/core/services/mcp/fullPowers";
import { OAUTH_KIND } from "@/core/services/mcp/tokens";
import { toolOfAction } from "@/core/services/mcp/coreTools";
import { ALWAYS_HUMAN, LEVEL3 } from "./level3Registry";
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
 * Full powers and "act without asking" may be held together: the white list below is what keeps that safe (only the identity, the menu and the home page go without a person).
 * Even when it may act without asking, only the white list below goes without a person.
 */
export type ApprovalSubject = { /** An access that belongs to a person. */ personal?: unknown; coarse?: boolean; oauth?: boolean; /** It holds full powers now. */ powers?: boolean };

export const isStrictPersonal = (s: Pick<ApprovalSubject, "personal" | "coarse">): boolean => !!s.personal && !s.coarse;

/** Pure. `stored`: the mode written for this access. */
export function resolveApproval(s: ApprovalSubject, allowDirect: boolean, stored: ApprovalMode): ApprovalMode {
  if (!isStrictPersonal(s)) return stored;
  return !allowDirect || s.oauth === true ? "human" : stored;
}

/** Why "act without asking" cannot be chosen for this access now, or null when it can. Every setter asks, so that a "direct" is never stored for an access that could not use it. */
export function directRefusal(s: ApprovalSubject, allowDirect: boolean): "direct_off" | "direct_oauth" | null {
  if (!isStrictPersonal(s)) return null;
  if (s.oauth === true) return "direct_oauth";
  if (!allowDirect) return "direct_off";
  return null;
}

/**
 * "Act without asking" is a WHITE LIST for a strict personal access (T-038): only the three actions that the confirmation names (the site name and contact e-mail, the menu, the home
 * page) may go without a person. Every other level 3 action (publishing, the look, updates, removals, installs, and any action added later) waits for a person, even when the
 * access is set to "act without asking". `ALWAYS_HUMAN` itself, which every access reads, is not touched: an independent or `coarse` access keeps what it had.
 */
export const PERSONAL_DIRECT_ALLOWED: ReadonlySet<Level3Action> = new Set<Level3Action>(["site_settings_set", "navigation_set", "home_sections_set"]);

/** Does this action wait for a person whatever the access is set to? */
export function alwaysAsksFirst(action: Level3Action, strictPersonal: boolean): boolean {
  return ALWAYS_HUMAN.includes(action) || (strictPersonal && !PERSONAL_DIRECT_ALLOWED.has(action));
}

/** The same question for a tool by name (core tools `site_settings_set`, upkeep tools `maintenance_<action>`, content tools `<instance>__publish`): used to describe what waits. */
export function toolAlwaysAsks(toolName: string, strictPersonal: boolean): boolean {
  if (strictPersonal) return !(PERSONAL_DIRECT_ALLOWED as ReadonlySet<string>).has(toolName.replace(/^maintenance_/, ""));
  return ALWAYS_HUMAN.some((a) => toolName === `maintenance_${a}`);
}

/** The upkeep tool names (`maintenance_<action>`) that wait for a person whatever the mode, as `maintenance_my_access` tells an assistant. Not strict: exactly `ALWAYS_HUMAN`, as before. */
/** (T-095) The tool of an action by its row (`overlay_rule_delete` is asked by `overlay_skin_rules_delete`), `maintenance_<action>` for every upkeep action as before. */
export const alwaysAskedTools = (strictPersonal: boolean): string[] =>
  (strictPersonal ? LEVEL3.map((d) => d.name).filter((a) => !PERSONAL_DIRECT_ALLOWED.has(a) && !a.startsWith("entry_")) : [...ALWAYS_HUMAN]).map((a) => toolOfAction(a) ?? `maintenance_${a}`);

/** The facts the rule needs about one access, read now from the row and the settings (a change is effective on the next request, in any process). */
export async function approvalSubject(tokenId: string | undefined): Promise<ApprovalSubject> {
  const row = tokenId ? await prisma.apiToken.findUnique({ where: { id: tokenId }, select: { ownerId: true, coarseCeiling: true, kind: true, scope: true } }) : null;
  return { personal: row?.ownerId, coarse: row?.coarseCeiling === true, oauth: row?.kind === OAUTH_KIND, powers: !!tokenId && row?.scope === "write" && (await personalKeyPowerIds()).has(tokenId) };
}

/**
 * What a run reads: the mode that applies now, and whether the access is a strict personal one. The stored choice is read LAST (as `approvalOf` does): the transactions that turn the
 * site switch on or give an owner take the old "act" away, so a request that has seen the switch on, or the owner, can no longer read an "act" from before.
 */
export async function approvalContext(tokenId: string | undefined): Promise<{ strict: boolean; mode: ApprovalMode }> {
  const subject = await approvalSubject(tokenId);
  const { allowDirect } = await getPersonalPolicy();
  return { strict: isStrictPersonal(subject), mode: resolveApproval(subject, allowDirect, await getApprovalMode(tokenId)) };
}
