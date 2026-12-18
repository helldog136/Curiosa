/**
 * (T-095 part 6) THE ADVANCED EDITOR OF AN ACCESS IN THE NEW MODEL: every action, grouped by AREA, with a choice in three states (pure logic: no database, no clock).
 *
 *   « Follows the area » (`area`)   no exception: the level of the area decides (`grantedByAreas`);
 *   « Always »            (`always`) exception `true`;
 *   « Never »             (`never`)  exception `false`.
 *
 * The page draws what `exceptionAreas` computes and `setToolExceptionAction` (assistants/actions.ts) writes one choice only if the same tool is computed again on the
 * server with the same answer (`fingerprint`). What each tool shows is computed by the REAL path: `effect` is `canUse` on the access as it is now (exception, area,
 * scope, owner's ceiling, what no area may open, a right waiting for the owner's agreement), never a copy of its rules.
 *
 * A choice that cannot do what it says is never offered (`blocked`, with its reason):
 *  - `always` on a tool that no area may open (`isThemeDelegable` false: a reserved right, a right an assistant never holds, a tool full powers never grant): `reserved`.
 *    The new model never hands such a tool out by a click here, whatever the owner holds;
 *  - `always` that `canUse` would still refuse: a writing tool on a read-only access (`scope`), a right waiting for the owner's agreement (`pending`), a right the owner
 *    of the access does not hold (`owner`; the owner's pause is ignored, as on the screen by area: a pause stops the access, it does not narrow its rights);
 *  - `always` on an access without owner (it may only lose rights, as everywhere else): `noOwner`; `area` there too when it would open the tool;
 *  - `area` on a tool whose `false` PROTECTS AN OLD CORE (`protects`): the area does not open the tool, and without the `false` an old core (which ignores the areas and
 *    reads `grants` plus the module defaults) would allow it. Removing that `false` would widen what a downgrade gives (condition C3, see areaConversion.ts), so the
 *    `false` stays and the choice says why. Once the area opens the tool, « follows the area » is offered again (an old core then allows what the new one allows).
 * `never` is always possible: it only takes away.
 */
import { ALWAYS_LISTED, canUse, defaultFor, grantedByAreas, withinCeiling, type Grants } from "./access";
import { areaRows, type ScreenAccess, type ScreenTool } from "./areaScreen";
import { fingerprintOf } from "./areaConversion";
import { categoryOf, isThemeDelegable, levelOf, levelRank, type McpCategory, type McpLevel, type ToolLevel } from "./categories";

export const EXCEPTION_STATES = ["area", "always", "never"] as const;
export type ExceptionState = (typeof EXCEPTION_STATES)[number];
export const isExceptionState = (v: unknown): v is ExceptionState => typeof v === "string" && (EXCEPTION_STATES as readonly string[]).includes(v);

/** Why a choice is not offered, or why « Always » has no effect. */
export type ChoiceBlock = "reserved" | "scope" | "pending" | "owner" | "paused" | "noOwner" | "protects";
/** Why « Always », the current choice, gives nothing. */
export type NoEffect = "scope" | "pending" | "owner" | "paused";
/** What the assistant gets now (the pill): allowed, not allowed, or waiting for the owner's agreement. */
export type ToolEffect = "allowed" | "refused" | "pending";

export type ExceptionTool = {
  name: string; title: string; area: McpCategory;
  /** The level the tool needs. */
  level: ToolLevel;
  /** The current choice. */
  state: ExceptionState;
  /** `canUse` on the access as it is now. */
  effect: ToolEffect;
  /** The tool's right waits for the owner's agreement. */
  pending: boolean;
  /** The choices not offered, with their reason (the current choice is never blocked). */
  blocked: Partial<Record<ExceptionState, ChoiceBlock>>;
  /** « Always » is the current choice but the assistant does not get the tool: why. */
  noEffect?: NoEffect;
  /** What the person saw: the server writes only if it computes the same value again. */
  fingerprint: string;
};
export type ExceptionArea = { area: McpCategory; level: McpLevel; tools: ExceptionTool[] };

/** The current choice for a tool. */
export function exceptionStateOf(grants: Grants, name: string): ExceptionState {
  if (!Object.hasOwn(grants, name)) return "area";
  return grants[name] === true ? "always" : "never";
}

/** The exceptions after a choice: `area` removes the exception, `always` / `never` write it in so many words. The caller checks the choice is offered first. */
export function grantsWithChoice(grants: Grants, name: string, state: ExceptionState): Grants {
  const next = { ...grants };
  if (state === "area") delete next[name];
  else next[name] = state === "always";
  return next;
}

const without = (grants: Grants, name: string): Grants => { const g = { ...grants }; delete g[name]; return g; };

/** Why `canUse` refuses a tool that carries the exception `true` (the owner as active), in the order a person can act on. */
function refusalOf(entries: readonly ScreenTool[], access: ScreenAccess): "scope" | "pending" | "owner" {
  if (entries.every((t) => !withinCeiling(t, access.scope))) return "scope";
  if (entries.some((t) => t.ackPending === true)) return "pending";
  return "owner";
}

/** One tool (all the entries of the catalogue that carry its name: one per instance at most, the core tools once). */
function toolView(name: string, entries: readonly ScreenTool[], access: ScreenAccess, area: McpCategory): ExceptionTool {
  const first = entries[0]!;
  const grants = access.grants;
  const state = exceptionStateOf(grants, name);
  const allowed = entries.some((t) => canUse(t, access));
  // Waiting for the owner's agreement: a new right (`ackPending`), or a tool moved to another area or whose level changed (`areaPending`, which only closes what an
  // area would grant: an exception still decides). The pill says it only when `canUse` refuses the tool.
  const pending = entries.some((t) => t.ackPending === true || t.areaPending === true);
  const effect: ToolEffect = allowed ? "allowed" : pending ? "pending" : "refused";
  const level = entries.reduce<ToolLevel>((m, t) => (levelRank(levelOf(t)) > levelRank(m) ? levelOf(t) : m), levelOf(first));
  // The owner as active: a pause stops the access, it does not narrow what may be chosen (same rule as the screen by area).
  const active: ScreenAccess = access.personal ? { ...access, personal: { ...access.personal, active: true } } : access;
  const always: ScreenAccess = { ...active, grants: { ...grants, [name]: true } };
  const blocked: Partial<Record<ExceptionState, ChoiceBlock>> = {};
  if (state !== "always") {
    if (!access.personal) blocked.always = "noOwner";
    else if (!entries.every((t) => isThemeDelegable(t))) blocked.always = "reserved";
    else if (!entries.some((t) => canUse(t, always))) blocked.always = refusalOf(entries, active);
  }
  if (state !== "area") {
    const rest = without(grants, name);
    const opens = (t: ScreenTool) => grantedByAreas(t, { scope: access.scope, grants: rest, categoryLevels: access.categoryLevels });
    const byArea = entries.some(opens);
    // C3: an old core reads `grants` + defaults. Without this `false` it would allow a tool (any of its entries) that the area, so the access, does not open.
    // (T-095 part 8) Not for a tool listed whatever the rights (`ALWAYS_LISTED`): an old core lists it with or without this `false`.
    if (state === "never" && !ALWAYS_LISTED.has(name) && entries.some((t) => defaultFor(t, rest) === true && !opens(t))) blocked.area = "protects";
    // An access without owner may only lose rights: handing a refused tool back to an area that opens it would widen it.
    else if (state === "never" && byArea && !access.personal) blocked.area = "noOwner";
  }
  let noEffect: NoEffect | undefined;
  if (state === "always" && !allowed) {
    // With the owner as active it would work: only the pause stops it.
    noEffect = entries.some((t) => canUse(t, always)) ? "paused" : refusalOf(entries, active);
  }
  const view = { name, title: first.title || name, area, level, state, effect, pending, blocked, ...(noEffect ? { noEffect } : {}) };
  return {
    ...view,
    fingerprint: fingerprintOf({
      view, scope: access.scope, area: access.categoryLevels[area] ?? "none", owner: access.personal ? 1 : 0,
      tools: entries.map((t) => `${categoryOf(t)}:${levelOf(t)}:${isThemeDelegable(t) ? 1 : 0}:${t.ackPending ? 1 : 0}:${t.areaPending ? 1 : 0}:${t.default ? 1 : 0}:${t.readOnly ? 1 : 0}`),
    }),
  };
}

/**
 * Every action of the site, grouped by area in the order of the screen by area (the largest first, `areaRows`), each with its choice, what the assistant gets now
 * and the choices not offered. A tool withdrawn from MCP by its instance is in no group (as on the screen by area).
 */
export function exceptionAreas(access: ScreenAccess, catalogue: readonly ScreenTool[]): ExceptionArea[] {
  const shown = catalogue.filter((t) => !t.instanceOptedOut);
  return areaRows(access, catalogue).map((row) => ({
    area: row.area, level: row.level,
    tools: row.tools.map((t) => toolView(t.name, shown.filter((x) => x.name === t.name), access, row.area)),
  }));
}

/** One tool of `exceptionAreas`, by name (what the server action reads again). */
export function exceptionToolOf(access: ScreenAccess, catalogue: readonly ScreenTool[], name: string): ExceptionTool | undefined {
  for (const area of exceptionAreas(access, catalogue)) for (const tool of area.tools) if (tool.name === name) return tool;
  return undefined;
}

/** The areas that start open (at most `max`): the ones with an exception or a tool waiting for agreement first, else the largest; the order on screen does not change. */
export function openAreas(areas: readonly ExceptionArea[], max = 5): Set<McpCategory> {
  const marked = areas.filter((a) => a.tools.some((t) => t.state !== "area" || t.effect === "pending"));
  const rest = areas.filter((a) => !marked.includes(a));
  return new Set([...marked, ...rest].slice(0, Math.max(0, max)).map((a) => a.area));
}
