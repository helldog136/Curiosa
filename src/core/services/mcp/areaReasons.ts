/**
 * (T-095 part 8) WHY AN ACCESS SET BY AREA DOES NOT GET A TOOL, in the words an assistant can repeat to the owner (`maintenance_my_access`,
 * `maintenance_available_operations`). Pure logic. It never decides anything: `canUse` (access.ts) does; this only names, for a tool `canUse` refused, the first thing
 * the owner could change, checked in the order `grantedByAreas` reads them. An access of the OLD model (`categoryLevels` absent) gets nothing from here: its answers stay
 * exactly as before.
 *
 *  - `never`: the owner chose « Never » for this tool (an exception `false`): only another choice for the tool opens it;
 *  - `reserved`: no area opens this tool (`isThemeDelegable`: a right reserved to the owner, a right an assistant never holds, a tool full powers never grant);
 *  - `level`: the area's level is below the level the tool needs: « Give the level Prepare to the area Content » opens it (with `scope: "read"`, only a read can be
 *    opened this way: a write on a read-only access is reported as read only by the caller first).
 */
import { canUse, withinCeiling, type AccessToken, type ToolAccessInfo } from "./access";
import { ownerCeilingAllows } from "./ownerCeiling";
import { categoryOf, isThemeDelegable, levelCovers, levelOf, MCP_CATEGORIES, type AreaLevels, type McpCategory, type McpLevel, type ToolLevel } from "./categories";

export type AreaRefusal =
  | { why: "never_for_this_access"; area: McpCategory; level: ToolLevel }
  | { why: "no_area_opens"; area: McpCategory; level: ToolLevel }
  | { why: "area_level_too_low"; area: McpCategory; level: ToolLevel; given: McpLevel };

/** The level the access gives to `area` (an area missing from the object is "none"). */
export const givenLevel = (levels: AreaLevels, area: McpCategory): McpLevel => (Object.hasOwn(levels, area) ? levels[area] : undefined) ?? "none";

/**
 * For an access set by area and a tool `canUse` refused for a reason that is not the owner ceiling, the agreement or the scope (the caller checks those first): the
 * reason by area. `null` for an access of the old model, or when none of the three applies (the caller keeps its own reason).
 */
export function areaRefusalOf(tool: ToolAccessInfo, token: Pick<AccessToken, "grants" | "categoryLevels">): AreaRefusal | null {
  const levels = token.categoryLevels;
  if (levels === undefined) return null;
  const area = categoryOf(tool);
  const level = levelOf(tool);
  if (Object.hasOwn(token.grants, tool.name) && token.grants[tool.name] === false) return { why: "never_for_this_access", area, level };
  if (Object.hasOwn(token.grants, tool.name)) return null;
  if (!isThemeDelegable(tool)) return { why: "no_area_opens", area, level };
  const given = givenLevel(levels, area);
  return levelCovers(given, level) ? null : { why: "area_level_too_low", area, level, given };
}

/** One line per area that has at least one tool on this site, in the fixed order of the areas: its level, and how many of its tools the access gets now. */
export type AreaLine = { area: McpCategory; level: McpLevel; allowed: number; total: number };
export function areaLines(tools: readonly ToolAccessInfo[], token: Pick<AccessToken, "categoryLevels">, allowed: (tool: ToolAccessInfo) => boolean): AreaLine[] {
  const levels = token.categoryLevels;
  if (levels === undefined) return [];
  const by = new Map<McpCategory, { allowed: number; total: number }>();
  for (const tool of tools) {
    const area = categoryOf(tool);
    const row = by.get(area) ?? by.set(area, { allowed: 0, total: 0 }).get(area)!;
    row.total++;
    if (allowed(tool)) row.allowed++;
  }
  return MCP_CATEGORIES.filter((a) => by.has(a)).map((area) => ({ area, level: givenLevel(levels, area), ...by.get(area)! }));
}

/**
 * (T-095 part 8) Why `canUse` refuses a tool, the first thing that would open it, in the order the two description tools have always said it. One function for both,
 * so they never disagree. For an access of the OLD model it gives exactly the reasons they gave before this part (awaiting agreement, above the owner's rights, read
 * only, box not ticked); the reasons by area exist only for an access set by area.
 */
export type Refusal =
  | { why: "never_for_this_access"; area: McpCategory; level: ToolLevel }
  | { why: "awaiting_owner_ack"; pending: "new_right" | "area_or_level_changed" }
  | { why: "above_owner_rights" }
  | { why: "access_is_read_only" }
  | { why: "no_area_opens"; area: McpCategory; level: ToolLevel }
  | { why: "area_level_too_low"; area: McpCategory; level: ToolLevel; given: McpLevel }
  | { why: "box_not_ticked" }
  /** (T-095, the bridge) A module's admin button runs as the person who owns the access: an access without an owner never gets it. */
  | { why: "personal_access_only" };
export function refusalOf(tool: ToolAccessInfo, token: AccessToken): Refusal {
  // (T-095, the bridge) Before anything else: no owner, no admin button; a button the owner has not agreed to waits for that agreement, legacy access or not.
  if (tool.ownerOnly === true && token.personal === undefined) return { why: "personal_access_only" };
  if (tool.ownerOnly === true && tool.ackPending === true && canUse({ ...tool, ackPending: false }, token)) return { why: "awaiting_owner_ack", pending: "new_right" };
  const byArea = areaRefusalOf(tool, token);
  // « Never » chosen by the owner for this tool (an access set by area): no level, no agreement and no tick changes that, only another choice for the tool.
  if (byArea?.why === "never_for_this_access") return byArea;
  // (set by area) A tool waiting for the owner's agreement: « waiting » when the agreement alone opens it; otherwise the first other thing to change (a level, the
  // owner's rights...), the agreement coming after it. Both flags are what an area reads (`grantedByAreas`), personal access or not.
  if (token.categoryLevels !== undefined && (tool.ackPending === true || tool.areaPending === true)) {
    const cleared: ToolAccessInfo = { ...tool, ackPending: false, areaPending: false };
    if (canUse(cleared, token)) return { why: "awaiting_owner_ack", pending: tool.ackPending === true ? "new_right" : "area_or_level_changed" };
    return refusalOf(cleared, token);
  }
  // Held back only until the owner agrees again to a tool that moved to another area, or whose level in the areas changed (rightAck.ts).
  if (tool.areaPending === true && canUse({ ...tool, areaPending: false }, token)) return { why: "awaiting_owner_ack", pending: "area_or_level_changed" };
  // Held back only until the owner agrees to the right its module declared.
  if (token.personal && tool.ackPending === true && !ownerCeilingAllows(tool, token.personal, { coarse: token.coarse }) && ownerCeilingAllows({ ...tool, ackPending: false }, token.personal, { coarse: token.coarse })) return { why: "awaiting_owner_ack", pending: "new_right" };
  // A personal AI: a tool above its owner's rights is not a box to tick; no tick and no level would help.
  if (token.personal && !ownerCeilingAllows(tool, token.personal, { coarse: token.coarse })) return { why: "above_owner_rights" };
  // Read only: a write, or (set by area) a read above « Read », since the ceiling caps every area at « Read ».
  if (!withinCeiling(tool, token.scope) || (token.categoryLevels !== undefined && token.scope === "read" && levelOf(tool) !== "read")) return { why: "access_is_read_only" };
  if (byArea) return byArea;
  return { why: "box_not_ticked" };
}
