/**
 * (T-095 part 7) A NEW ACCESS FROM A PRESET: the levels by area of a creation choice (`PRESET_TABLE`, categories.ts) turned into what is stored on the access row.
 * Pure logic (no database, no clock): the creation paths (setup step, team page, personal accesses, OAuth connections) and a change of personal level call it with
 * the current catalogue and what the OLD model would have written for the same choice (`reference`).
 *
 * The promise, checked here before anything is returned (otherwise `null`, and the caller creates the access in the old model, as before):
 *  - NEVER WIDER: on the current catalogue, a tool that the levels allow and the reference does not is refused in so many words (a `false` exception). So the new access
 *    holds at most what the same choice gave before; where an exact match is impossible it holds less (people's data, tools tied to a reserved right). Tools waiting for
 *    the owner's agreement are counted as if agreed: an agreement given later never opens, on this access, more than the reference had.
 *  - An OLD core reading the row (it ignores `categoryLevels` and reads `grants` + defaults) never allows more than the new access does (condition C3): a tool granted
 *    by default that the levels do not allow gets an explicit `false` too.
 *  - The owner's ceiling clips the levels: an area is never set above the highest level the owner may give in it (`ownerMax`, the same rule as the screen by area).
 *    The ceiling is still checked on every request (`canUse`).
 *  - A read-only access never goes above "read" in any area.
 * `grants` holds only those refusals (and the maintenance marker): never a `true`. A tool tied to a reserved right is therefore never opened by a preset (condition C1).
 */
import { ALWAYS_LISTED, grantedByAreas, isGranted, MAINTENANCE_PROFILE, withinCeiling, type AccessToken, type Grants, type Scope, type ToolAccessInfo } from "./access";
import { ownerMax } from "./areaScreen";
import { categoryOf, levelRank, MCP_CATEGORIES, PRESET_TABLE, type AreaLevels, type AreaPreset, type McpCategory, type McpLevel } from "./categories";

export type PresetTool = ToolAccessInfo & { instanceOptedOut?: boolean };
export type PresetResult = { preset: AreaPreset; scope: Scope; levels: AreaLevels; grants: Grants };

/** A tool as if the owner had agreed to everything (the guard of rightAck.ts decides at each request; the preset must hold for both answers). */
const agreed = (t: ToolAccessInfo): ToolAccessInfo => (t.ackPending || t.areaPending ? { ...t, ackPending: false, areaPending: false } : t);

/** The levels of a preset, capped at "read" for a read-only access and clipped to the owner's ceiling area by area. Only the areas above "none" are kept. */
export function presetLevels(preset: AreaPreset, catalogue: readonly PresetTool[], owner?: Pick<AccessToken, "personal" | "coarse">): AreaLevels {
  const row = PRESET_TABLE[preset];
  const out: AreaLevels = {};
  for (const area of MCP_CATEGORIES) {
    let level: McpLevel = row.levels[area];
    if (row.scope === "read" && levelRank(level) > levelRank("read")) level = "read";
    if (owner?.personal) {
      // Judged on the tools whose requirement is known (a core tool, or a module tool that declares what it needs): a module tool that declares nothing is hidden from a
      // personal access for that reason, not because of its owner, and must not close the area for good. An area with nothing to judge keeps its level; the ceiling is
      // checked again at each request anyway.
      const here = catalogue.filter((t) => categoryOf(t) === area && (!t.instanceId || t.requires !== undefined));
      if (here.length > 0) { const max = ownerMax(here, owner); if (levelRank(level) > levelRank(max)) level = max; }
    }
    if (level !== "none") out[area] = level;
  }
  return out;
}

/**
 * What a new access made from `preset` stores, or `null` when the promise above cannot be kept (then the caller keeps the old model).
 * `reference`: the `grants` the OLD model writes for the same choice (with the same scope); `owner`: the owner as seen now (absent: no clipping).
 */
export function buildPreset(preset: AreaPreset, catalogue: readonly PresetTool[], reference: Grants, owner?: Pick<AccessToken, "personal" | "coarse">): PresetResult | null {
  const { scope, maintenanceMarker } = PRESET_TABLE[preset];
  const levels = presetLevels(preset, catalogue, owner);
  const before = (t: ToolAccessInfo) => withinCeiling(t, scope) && isGranted(t, reference);
  const byName = new Map<string, ToolAccessInfo[]>();
  for (const t of catalogue) byName.set(t.name, [...(byName.get(t.name) ?? []), agreed(t)]);

  const grants: Grants = maintenanceMarker ? { [MAINTENANCE_PROFILE]: true } : {};
  // Never wider than the reference: what the levels alone would open and the reference did not give is refused.
  // (T-095 part 8) Never a `false` on a tool listed whatever the rights (`ALWAYS_LISTED`): by area it would refuse the access its own description; every core lists them anyway.
  for (const [name, tools] of byName) if (!ALWAYS_LISTED.has(name) && tools.some((t) => grantedByAreas(t, { scope, grants: {}, categoryLevels: levels }) && !before(t))) grants[name] = false;
  const after = (t: ToolAccessInfo) => withinCeiling(t, scope) && grantedByAreas(t, { scope, grants, categoryLevels: levels });
  // C3: an old core reading the row (grants + defaults) never allows what the new access does not.
  for (const [name, tools] of byName) if (!Object.hasOwn(grants, name) && !ALWAYS_LISTED.has(name) && tools.some((t) => withinCeiling(t, scope) && isGranted(t, grants) && !after(t))) grants[name] = false;

  for (const tools of byName.values()) for (const t of tools) {
    if (ALWAYS_LISTED.has(t.name)) continue;
    if (after(t) && !before(t)) return null;
    if (withinCeiling(t, scope) && isGranted(t, grants) && !after(t)) return null;
  }
  if (Object.values(grants).some((v) => v === true && !maintenanceMarker)) return null;
  return { preset, scope, levels, grants };
}

/** The areas that have at least one tool on this site (a tool withdrawn from MCP by its instance counts nowhere), in the fixed order. */
export function areasPresent(catalogue: readonly PresetTool[]): McpCategory[] {
  const here = new Set(catalogue.filter((t) => !t.instanceOptedOut).map((t) => categoryOf(t)));
  return MCP_CATEGORIES.filter((a) => here.has(a));
}

/** The groups of a summary « what this access can do »: the areas by level, highest level first; "none" last. Only `areas` are named (the areas of this site). */
export function presetSummaryGroups(levels: AreaLevels, areas: readonly McpCategory[]): { level: McpLevel; areas: McpCategory[] }[] {
  const order: McpLevel[] = ["manage", "publish", "prepare", "read", "none"];
  return order.map((level) => ({ level, areas: areas.filter((a) => ((Object.hasOwn(levels, a) ? levels[a] : undefined) ?? "none") === level) })).filter((g) => g.areas.length > 0);
}
