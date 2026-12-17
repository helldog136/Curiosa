/**
 * OWNER AGREEMENT FOR NEWLY DECLARED MODULE RIGHTS (T-095, guard C-9-1). Pure logic, no dependency.
 *
 * Until a module declares `mcp[].right`, its tool is HIDDEN from a strict personal access and given to a legacy (`coarse`) one through the admin fallback
 * (ownerCeiling.ts). Declaring a right would open the tool to every existing personal access whose owner holds it, without anybody choosing it. The rule:
 *
 *   a right declared BEFORE this guard first ran on the site keeps its behaviour exactly; until the owner agrees, a tool with a NEW right gets exactly what
 *   a tool without a declared right gets (hidden from keys and connections, the admin fallback for a legacy access).
 *
 * Two site-wide settings, both shaped `{ tools: { "<module>/<tool>": { right, level, version, area } }, areas: true }` (level 1 read, 2 write, 3 irreversible;
 * `area` and `areas`: see AREAS below):
 *  - THE BASELINE (`BASELINE_KEY`): what the installed modules declared when the guard first ran on this site. Written ONCE (at start-up, and before any module
 *    install or update if start-up could not), never by a person, never by a module; only the one-time completion of its areas (`withAreas`) rewrites it. A restore keeps the site's own baseline and never reads one from a file.
 *  - THE AGREEMENT (`ACK_KEY`): what a holder of `core:mcp.tokens` agreed to on the AI assistants page.
 * A declaration is "covered" by an entry with the same right and a level at least as high. Not covered by the baseline = a NEW right (`rightIsNew`); new and not
 * covered by the agreement = PENDING (`ackPending`). So a new tool, a changed right or a higher level waits; a new version with the same tools does not (and a tool moved to another area waits too, see AREAS).
 *
 * Effect (ownerCeiling.ts), for a new right:
 *  - pending: a strict personal access (key, OAuth, personal key with full powers) does not see it, reads included; a legacy (`coarse`) access keeps exactly the
 *    admin fallback it had before the right existed.
 *  - agreed: a strict access needs the declared right; a legacy access keeps the fallback OR the declared right (the agreement never takes the fallback away).
 * Independent accesses never read `right`: nothing changes for them.
 *
 * AREAS (T-095 part 5). Rights can also be given BY AREA (categories.ts, `ApiToken.categoryLevels`): a module update that MOVES a tool to another area (same right,
 * same level) changes which access gets it, with no new right. So every entry also records the AREA the tool had (`area`), and a tool whose area is not the one of
 * a covering entry is `areaPending` until the owner agrees again (the same card, the same click). The rule is "any change of area waits": whether a move widens
 * anything depends on the levels of every access by area, which the owner may change at any time; a move to an area no access opens today would open the tool the
 * day the owner raises that area for other reasons. The inconvenience stays small: `areaPending` only closes what an AREA would grant (`grantedByAreas`, access.ts);
 * an access of the old model, full powers, an exception for the tool and the owner ceiling never read the area, so for them nothing changes.
 * Migration: entries written before this rule have no area. While a state is not marked `areas: true`, an entry without area covers any area (exactly the behaviour
 * before the rule); `withAreas` completes such entries ONCE with the area each tool has at that moment and marks the state (mcpRightAck.ts `recordAreasOnce`: at
 * start-up and before any module install or update, like the baseline). A marked state's entry without area covers no area (fail closed).
 *
 * Fail closed: an absent, unreadable or malformed setting covers nothing (every declared right is then pending, until the owner agrees). Neither setting is ever
 * written in a backup (backup/export.ts); a restore drops the agreement carried by a file and keeps the site's own baseline (backup/conversion/stage.ts).
 */

export const ACK_KEY = "mcp.categoryAck";
export const BASELINE_KEY = "mcp.rightBaseline";

/** 1 read, 2 write, 3 irreversible. The same order as the levels of the audit (read < prepare/publish < manage), kept coarse on purpose. */
export type AckLevel = 1 | 2 | 3;
/** `area`: the area of assistant rights the tool had when it was agreed (categories.ts `McpCategory`); absent in an entry written before areas were recorded. */
export type AckEntry = { right: string; level: AckLevel; version: string; area?: string };
/** `areas: true`: every entry was written with its area, or completed once (`withAreas`); an entry without area then covers no area. */
export type AckState = { tools: Record<string, AckEntry>; areas?: true };

export const EMPTY_ACK: AckState = { tools: {} };

export const ackToolKey = (moduleId: string, tool: string): string => `${moduleId}/${tool}`;

export function ackLevelOf(tool: { readOnly?: boolean; destructive?: boolean }): AckLevel {
  if (tool.destructive === true) return 3;
  return tool.readOnly === true ? 1 : 2;
}

const isLevel = (v: unknown): v is AckLevel => v === 1 || v === 2 || v === 3;

/** Never throws. Anything unexpected gives NO agreement (fail closed); a malformed entry is dropped on its own. */
export function parseAck(raw: unknown): AckState {
  let v = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return { tools: {} }; } }
  if (!v || typeof v !== "object" || Array.isArray(v)) return { tools: {} };
  const tools = (v as { tools?: unknown }).tools;
  if (!tools || typeof tools !== "object" || Array.isArray(tools)) return { tools: {} };
  const out: Record<string, AckEntry> = {};
  for (const [key, e] of Object.entries(tools as Record<string, unknown>)) {
    if (!key.includes("/") || !e || typeof e !== "object") continue;
    const { right, level, version, area } = e as Record<string, unknown>;
    if (typeof right !== "string" || right.length === 0 || !isLevel(level)) continue;
    out[key] = { right, level, version: typeof version === "string" ? version : "", ...(typeof area === "string" && area.length > 0 ? { area } : {}) };
  }
  return (v as { areas?: unknown }).areas === true ? { tools: out, areas: true } : { tools: out };
}

const covers = (e: { right: string; level: AckLevel } | undefined, right: string, level: AckLevel): boolean => !!e && e.right === right && e.level >= level;

/** Does this state cover the tool as declared now (same right, a level at least as high)? `right` is the FULL right (`<module>:<id>`). */
export function isAckPending(ack: AckState, moduleId: string, tool: { name: string; readOnly?: boolean; destructive?: boolean }, right: string | null | undefined): boolean {
  if (typeof right !== "string" || right.length === 0) return false;
  const key = ackToolKey(moduleId, tool.name);
  return !covers(Object.hasOwn(ack.tools, key) ? ack.tools[key] : undefined, right, ackLevelOf(tool));
}

const entryOf = (state: AckState, key: string): AckEntry | undefined => (Object.hasOwn(state.tools, key) ? state.tools[key] : undefined);
/** Does this entry of `state` cover the area? An entry without area covers any area until the state is marked (`areas: true`), then none (see the top of the file). */
const coversArea = (state: AckState, e: AckEntry, area: string): boolean => (e.area === undefined ? state.areas !== true : e.area === area);

/** The baseline of the site and the owner's agreement, as read on each list. */
export type RightState = { baseline: AckState; ack: AckState };
export const EMPTY_RIGHT_STATE: RightState = { baseline: EMPTY_ACK, ack: EMPTY_ACK };

/**
 * The flags a module tool carries for the owner ceiling. Nothing for a tool with no valid declared right (an invalid one is never met: an agreement could not help)
 * or with a right of the baseline; `rightIsNew` for a new right; `ackPending` too while the owner has not agreed to it.
 * `area` (the tool's area NOW, categories.ts `moduleToolCategory`): `areaPending` when neither the baseline nor the agreement covers the right AND this area
 * (a tool moved to another area since). Not set together with `ackPending`, which already closes more. Without `area`, the area is not checked.
 */
export function rightFlags(state: RightState, moduleId: string, tool: { name: string; readOnly?: boolean; destructive?: boolean }, right: string | null | undefined, area?: string): { rightIsNew?: true; ackPending?: true; areaPending?: true } {
  if (typeof right !== "string" || right.length === 0) return {};
  const key = ackToolKey(moduleId, tool.name);
  const level = ackLevelOf(tool);
  const base = entryOf(state.baseline, key);
  const agreed = entryOf(state.ack, key);
  const isNew = !covers(base, right, level);
  if (isNew && !covers(agreed, right, level)) return { rightIsNew: true, ackPending: true };
  const flags: { rightIsNew?: true; areaPending?: true } = isNew ? { rightIsNew: true } : {};
  if (area === undefined) return flags;
  const areaAgreed = (!isNew && coversArea(state.baseline, base!, area)) || (covers(agreed, right, level) && coversArea(state.ack, agreed!, area));
  return areaAgreed ? flags : { ...flags, areaPending: true };
}

/** A tool declared by a module, as the agreement card and the admin action see it. `area`: its area now (categories.ts `moduleToolCategory`). */
export type DeclaredTool = { moduleId: string; version: string; name: string; readOnly?: boolean; destructive?: boolean; right: string; area: string };

/** The tools still waiting (a new right, a higher level, or another area), sorted (module, then tool), each once even if the module has several instances. */
export function pendingOf(state: RightState, declared: readonly DeclaredTool[]): DeclaredTool[] {
  const seen = new Map<string, DeclaredTool>();
  for (const d of declared) {
    const f = rightFlags(state, d.moduleId, d, d.right, d.area);
    if (f.ackPending || f.areaPending) seen.set(ackToolKey(d.moduleId, d.name), d);
  }
  return [...seen.values()].sort((a, b) => a.moduleId.localeCompare(b.moduleId) || a.name.localeCompare(b.name));
}

/** A short fingerprint of a pending list: the admin action refuses to agree to a list that changed after the page was drawn. */
export function pendingFingerprint(pending: readonly DeclaredTool[]): string {
  return pending.map((d) => `${ackToolKey(d.moduleId, d.name)}=${d.right}#${ackLevelOf(d)}~${d.area}@${d.version}`).join("|");
}

const lacksArea = (state: AckState): boolean => Object.values(state.tools).some((e) => e.area === undefined);

/**
 * The new agreement after the owner agreed to `pending` (also the baseline built from what is declared at the first run): every other entry is kept as it is.
 * The state is marked `areas: true` when it already was, or when it held no entry without area (an older entry is completed by `withAreas` only, never here).
 */
export function withAgreed(ack: AckState, pending: readonly DeclaredTool[]): AckState {
  const marked = ack.areas === true || !lacksArea(ack);
  const tools = { ...ack.tools };
  for (const d of pending) tools[ackToolKey(d.moduleId, d.name)] = { right: d.right, level: ackLevelOf(d), version: d.version, ...(typeof d.area === "string" && d.area.length > 0 ? { area: d.area } : {}) };
  return marked ? { tools, areas: true } : { tools };
}

/**
 * THE ONE-TIME MIGRATION of a state written before areas were recorded: every entry without area takes the area its tool has NOW (`areaNow`, by `<module>/<tool>`;
 * a tool not installed now keeps none, so it covers no area afterwards), and the state is marked. `null` when there is nothing to do (already marked, or no entry
 * without area). An open tool stays open: its entry now records the very area it has.
 */
export function withAreas(state: AckState, areaNow: ReadonlyMap<string, string>): AckState | null {
  if (state.areas === true || !lacksArea(state)) return null;
  const tools: Record<string, AckEntry> = {};
  for (const [key, e] of Object.entries(state.tools)) {
    const area = e.area ?? areaNow.get(key);
    tools[key] = area !== undefined ? { ...e, area } : e;
  }
  return { tools, areas: true };
}
