/**
 * (T-095 part 5) THE SCREEN BY AREA of an access in the NEW model (`categoryLevels` set). Pure logic (no database, no clock): the page draws what `areaRows` computes,
 * the starting point and the level lists change only the levels in the browser, and `setAreaLevelsAction` (assistants/actions.ts) writes the levels only if the
 * same rows are computed again on the server (`screenFingerprint`).
 *
 *  - One row per area that HAS tools on this site (a tool withdrawn from MCP by its instance counts nowhere), the largest first. An empty area is not shown.
 *  - For each tool of a row, `allowedAt[rank]` says whether `canUse` allows it when the area is at that level (the other areas as stored). Everything that `canUse`
 *    reads is in it: the exception of the tool (`grants`), the ceiling of the access (`scope`), the owner's ceiling, what no area may open (C1), and a tool whose
 *    right, area or level in the areas waits for the owner's agreement (`pending`: `ackPending` or `areaPending`, never counted as allowed by its area). So the count « n of m » the screen shows is what the assistant gets.
 *  - `max`: the highest level the list offers. A read-only access: "read" (reason `scope`). An access with an owner: below the first level whose tools here the owner
 *    may give NONE of (reason `owner`; a level with no tool here does not stop it). An access without owner may only lose rights: its stored level (reason `noOwner`).
 *    `clipLevel` applies it on the server: a level is never raised above `max`; keeping or lowering the stored level is always possible.
 */
import { canUse, type AccessToken, type ToolAccessInfo } from "./access";
import { ownerCeilingAllows } from "./ownerCeiling";
import { categoryOf, isThemeDelegable, levelOf, levelRank, MCP_CATEGORIES, MCP_LEVELS, TOOL_LEVELS, startingLevels, type AreaLevels, type McpCategory, type McpLevel, type StartingPoint, type ToolLevel } from "./categories";
import { fingerprintOf } from "./areaConversion";

/** A tool as the catalogue gives it (`listMcpToolCatalogue`). */
export type ScreenTool = ToolAccessInfo & { title?: string; instanceOptedOut?: boolean };
/** An access in the new model, as `getTokenGrants` reads it. */
export type ScreenAccess = AccessToken & { categoryLevels: AreaLevels };

export type AreaTool = {
  name: string; title: string; level: ToolLevel;
  /** Its right, area or level in the areas waits for the owner's agreement (`ackPending` or `areaPending`): shown as such, never as allowed by its area. */
  pending: boolean;
  /** An exception on this tool (`grants`): always allowed (true) or always refused (false), whatever the level of its area. */
  exception?: boolean;
  /** `canUse` for each level of its area, by rank (0 none … 4 manage). */
  allowedAt: boolean[];
};
export type CeilingReason = "scope" | "owner" | "noOwner";
export type AreaRow = { area: McpCategory; level: McpLevel; max: McpLevel; reason?: CeilingReason; tools: AreaTool[] };

const levelAt = (levels: AreaLevels, area: McpCategory): McpLevel => (Object.hasOwn(levels, area) ? levels[area] : undefined) ?? "none";
const maxLevel = (a: McpLevel, b: McpLevel): McpLevel => (levelRank(a) >= levelRank(b) ? a : b);

/** The highest level the owner may give in an area (see the top of the file). The owner's pause is ignored: a pause stops the access, it does not narrow its levels. (part 7) Also used to clip the levels of a new access. */
export function ownerMax(tools: readonly ScreenTool[], access: Pick<AccessToken, "personal" | "coarse">): McpLevel {
  const personal = access.personal;
  if (!personal) return "manage";
  const owner = { ...personal, active: true };
  let max: McpLevel = "manage";
  let previous: McpLevel = "none";
  for (const level of TOOL_LEVELS) {
    const here = tools.filter((t) => levelOf(t) === level && t.ackPending !== true && t.areaPending !== true && isThemeDelegable(t));
    if (here.length > 0 && !here.some((t) => ownerCeilingAllows(t, owner, { coarse: access.coarse }))) { max = previous; break; }
    previous = level;
  }
  return max;
}

/** The rows of the screen (see the top of the file). */
export function areaRows(access: ScreenAccess, catalogue: readonly ScreenTool[]): AreaRow[] {
  const levels = access.categoryLevels;
  const rows: AreaRow[] = [];
  for (const area of MCP_CATEGORIES) {
    const here = catalogue.filter((t) => !t.instanceOptedOut && categoryOf(t) === area);
    if (here.length === 0) continue;
    const byName = new Map<string, ScreenTool[]>();
    for (const t of here) byName.set(t.name, [...(byName.get(t.name) ?? []), t]);
    const tools: AreaTool[] = [...byName.entries()].map(([name, entries]) => {
      const first = entries[0]!;
      return {
        name, title: first.title || name, level: entries.reduce<ToolLevel>((m, t) => (levelRank(levelOf(t)) > levelRank(m) ? levelOf(t) : m), levelOf(first)),
        pending: entries.some((t) => t.ackPending === true || t.areaPending === true),
        ...(Object.hasOwn(access.grants, name) ? { exception: access.grants[name] === true } : {}),
        allowedAt: MCP_LEVELS.map((level) => entries.some((t) => canUse(t, { ...access, categoryLevels: { ...levels, [area]: level } }))),
      };
    });
    const stored = levelAt(levels, area);
    let max: McpLevel = "manage";
    let reason: CeilingReason | undefined;
    if (!access.personal) { max = stored; reason = "noOwner"; }
    else {
      const owner = ownerMax(here, access);
      if (access.scope === "read" && levelRank(owner) >= levelRank("read")) { max = "read"; reason = "scope"; }
      else if (owner !== "manage") { max = owner; reason = "owner"; }
    }
    rows.push({ area, level: stored, max, ...(reason ? { reason } : {}), tools });
  }
  // The largest area first; the fixed order of the areas breaks a tie.
  return rows.map((r, i) => [r, i] as const).sort(([a, i], [b, j]) => b.tools.length - a.tools.length || i - j).map(([r]) => r);
}

/** « n of m actions allowed » for a row at a level, and what the row adds only when there is any: exceptions, tools waiting for the owner's agreement. */
export function areaCount(row: Pick<AreaRow, "tools">, level: McpLevel): { allowed: number; total: number; exceptions: number; pending: number } {
  const rank = levelRank(level);
  return {
    allowed: row.tools.filter((t) => t.allowedAt[rank] === true).length,
    total: row.tools.length,
    exceptions: row.tools.filter((t) => t.exception !== undefined).length,
    pending: row.tools.filter((t) => t.pending && t.allowedAt[rank] !== true).length,
  };
}

/** The level actually written for a row: never raised above `max`; the stored level (or a lower one) is always kept as asked. */
export function clipLevel(row: Pick<AreaRow, "level" | "max">, wanted: McpLevel): McpLevel {
  const roof = maxLevel(row.max, row.level);
  return levelRank(wanted) <= levelRank(roof) ? wanted : roof;
}

/** The levels a starting point gives the rows of this screen, each one clipped (`people` stays "none": condition C2). */
export function startingRowLevels(start: StartingPoint, rows: readonly Pick<AreaRow, "area" | "level" | "max">[]): Record<string, McpLevel> {
  const wanted = startingLevels(start);
  return Object.fromEntries(rows.map((r) => [r.area, clipLevel(r, wanted[r.area])]));
}

/** The tools of a row that a level would newly open at "manage" (what the confirmation names): level "manage", allowed there, not allowed at the stored level. */
export function newlyManaged(row: AreaRow): AreaTool[] {
  const from = levelRank(row.level);
  return row.tools.filter((t) => t.level === "manage" && t.allowedAt[levelRank("manage")] === true && t.allowedAt[from] !== true);
}

/** A short, stable text that changes when anything the screen shows or writes changes (the stored levels, the exceptions, the scope, the tools and their answers). */
export function screenFingerprint(access: Pick<ScreenAccess, "scope" | "grants">, rows: readonly AreaRow[]): string {
  return fingerprintOf({
    scope: access.scope,
    grants: Object.entries(access.grants).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)),
    rows: [...rows].sort((a, b) => (a.area < b.area ? -1 : 1)).map((r) => [r.area, r.level, r.max, r.tools.map((t) => `${t.name}:${t.level}:${t.pending ? 1 : 0}:${t.allowedAt.map((x) => (x ? 1 : 0)).join("")}`).join(",")]),
  });
}

/** What the server writes from what was sent: each area of the screen, clipped; an area not on the screen keeps its stored level. */
export function levelsToWrite(access: ScreenAccess, rows: readonly AreaRow[], wanted: Partial<Record<string, McpLevel>>): AreaLevels {
  const out: AreaLevels = { ...access.categoryLevels };
  for (const row of rows) {
    const asked = wanted[row.area];
    if (asked === undefined) continue;
    const level = clipLevel(row, asked);
    if (level === "none") delete out[row.area];
    else out[row.area] = level;
  }
  return out;
}
