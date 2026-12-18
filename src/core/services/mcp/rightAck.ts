/**
 * OWNER AGREEMENT FOR NEWLY DECLARED MODULE RIGHTS (T-095, guard C-9-1). Pure logic, no dependency.
 *
 * Until a module declares `mcp[].right`, its tool is HIDDEN from a strict personal access and given to a legacy (`coarse`) one through the admin fallback
 * (ownerCeiling.ts). Declaring a right would open the tool to every existing personal access whose owner holds it, without anybody choosing it. The rule:
 *
 *   a right declared BEFORE this guard first ran on the site keeps its behaviour exactly; until the owner agrees, a tool with a NEW right gets exactly what
 *   a tool without a declared right gets (hidden from keys and connections, the admin fallback for a legacy access).
 *
 * Two site-wide settings, both shaped `{ tools: { "<module>/<tool>": { right, level, version, area, areaLevel } }, areas: true }` (level 1 read, 2 write,
 * 3 irreversible; `area`, `areaLevel` and `areas`: see AREAS below):
 *  - THE BASELINE (`BASELINE_KEY`): what the installed modules declared when the guard first ran on this site. Written ONCE (at start-up, and before any module
 *    install or update if start-up could not), never by a person, never by a module; only the one-time completion of its areas (`withAreas`) rewrites it. A restore keeps the site's own baseline and never reads one from a file.
 *  - THE AGREEMENT (`ACK_KEY`): what a holder of `core:mcp.tokens` agreed to on the AI assistants page.
 * A declaration is "covered" by an entry with the same right and a level at least as high. Not covered by the baseline = a NEW right (`rightIsNew`); new and not
 * covered by the agreement = PENDING (`ackPending`). So a new tool, a changed right or a higher level waits; a new version with the same tools does not (and a tool moved to another area, or whose level in the areas changed, waits too, see AREAS).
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
 * THE LEVEL IN THE AREAS (`areaLevel`, categories.ts `levelOf`: read, prepare, publish, manage). An area grants a tool by this level, so a module update that changes
 * its declared `mcp[].level` changes who gets it too. Each entry records the EFFECTIVE level (the computed level raised to the declared one), and any change of it, up
 * or down, makes the tool `areaPending` as well: one flag, named for what it closes (what an area would grant), set when the AREA or the LEVEL IN THE AREAS is not the
 * agreed one. The effective level is compared, not the declared text: a declared level equal to the computed one changes nothing an area grants, so adding or
 * removing it waits for nothing; any other added, removed, raised or lowered declared level changes the effective level and waits. A change of the computed level
 * (a sensitive read that becomes ordinary) waits for the same reason.
 * Migration: entries written before this rule have no area and no `areaLevel`. While a state is not marked `areas: true`, a missing one covers any value (exactly the
 * behaviour before the rule); `withAreas` completes such entries ONCE with the area and the level each tool has at that moment and marks the state (mcpRightAck.ts
 * `recordAreasOnce`: at start-up and before any module install or update, like the baseline). In a marked state, a missing one covers nothing (fail closed).
 *
 * ENGINE TOOLS (T-095 part 6). The content engine builds its tools (list_entries, get_entry, create_draft, update_draft, publish, unpublish, update_published_meta) for
 * every content instance (content/mcp.ts, content/engineTools.ts). Their right is fixed by the core, but their AREA comes from the module manifest (`mcpCategory`, or
 * its type) and their level in the areas from the core: an update can move them, with no right declared anywhere. The same rule applies to them: a change of the area
 * or of the level in the areas since the baseline or the agreement makes the tool `areaPending` (the same card, the same click). Nothing else: an engine tool is
 * never `ackPending` nor `rightIsNew` (its right is not a module's new declaration), so only what an AREA would grant is held back.
 * The KEY is the module and the kind (`<module>/content:<kind>`, `engineKey`), never the instance: a second blog of an agreed module serves the very tools the
 * owner already agreed to, in the same area at the same level, so it needs no click; anything a new instance could change (the area, the level) is the module's
 * and is checked anyway. A colon never appears in a module action name, so the key never meets a module's own tool. A content module installed later has no entry:
 * its engine tools wait for the click, like the new actions of any module added later.
 * Coverage is exact: an entry covers the tool when it records this very area and this very level (a missing one covers nothing; there is no older shape of them).
 * Migration: the baseline is marked `content: true` once it records the engine tools (`withEngineTools`, mcpRightAck.ts `recordEngineToolsOnce`, at start-up and
 * before any module install or update; a baseline written from now on is marked at once). While a READABLE baseline is not marked, engine tools are not checked
 * (exactly the behaviour before this rule, `RightState.engineOpen`); an absent, unreadable or malformed baseline checks them and covers none (fail closed).
 *
 * CORE TOOLS (T-095, deletions). A core tool added after rights by area (`agreement: true` in coreTools.ts) would be opened at once by every area that reaches its
 * level, with no click of the owner. Such a tool is keyed `@core/<tool>` (`coreKey`: a module id never starts with "@") and is `areaPending` until the AGREEMENT
 * records its area and its level in the areas (`coreFlags`, exact coverage, as for engine tools). The baseline never records one (nothing was in force before):
 * it waits on every site, existing or new, until a holder of `core:mcp.tokens` agrees on the same card. Only what an AREA would grant is held back.
 *
 * Fail closed: an absent, unreadable or malformed setting covers nothing (every declared right is then pending, until the owner agrees). Neither setting is ever
 * written in a backup (backup/export.ts); a restore drops the agreement carried by a file and keeps the site's own baseline (backup/conversion/stage.ts).
 */

export const ACK_KEY = "mcp.categoryAck";
export const BASELINE_KEY = "mcp.rightBaseline";

/** 1 read, 2 write, 3 irreversible. The same order as the levels of the audit (read < prepare/publish < manage), kept coarse on purpose. */
export type AckLevel = 1 | 2 | 3;
/** `area`: the area of assistant rights the tool had when it was agreed (categories.ts `McpCategory`); absent in an entry written before areas were recorded. */
/** `areaLevel`: the tool's effective level in the areas when it was agreed (categories.ts `levelOf`); absent in an entry written before it was recorded. */
export type AckEntry = { right: string; level: AckLevel; version: string; area?: string; areaLevel?: string };
/** `areas: true`: every entry was written with its area and its level in the areas, or completed once (`withAreas`); a missing one then covers nothing. */
/** `content: true` (baseline only): the engine tools of the content modules are recorded (ENGINE TOOLS above). */
export type AckState = { tools: Record<string, AckEntry>; areas?: true; content?: true };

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
    const { right, level, version, area, areaLevel } = e as Record<string, unknown>;
    if (typeof right !== "string" || right.length === 0 || !isLevel(level)) continue;
    out[key] = { right, level, version: typeof version === "string" ? version : "", ...(typeof area === "string" && area.length > 0 ? { area } : {}), ...(typeof areaLevel === "string" && areaLevel.length > 0 ? { areaLevel } : {}) };
  }
  return { tools: out, ...((v as { areas?: unknown }).areas === true ? { areas: true as const } : {}), ...((v as { content?: unknown }).content === true ? { content: true as const } : {}) };
}

/** (ENGINE TOOLS) Is this raw baseline a readable one written before engine tools were recorded? Only then are they left unchecked; anything else checks them. */
export function engineOpenOf(raw: unknown): boolean {
  let v = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return false; } }
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const tools = (v as { tools?: unknown }).tools;
  if (!tools || typeof tools !== "object" || Array.isArray(tools)) return false;
  return (v as { content?: unknown }).content !== true;
}

const covers = (e: { right: string; level: AckLevel } | undefined, right: string, level: AckLevel): boolean => !!e && e.right === right && e.level >= level;

/** Does this state cover the tool as declared now (same right, a level at least as high)? `right` is the FULL right (`<module>:<id>`). */
export function isAckPending(ack: AckState, moduleId: string, tool: { name: string; readOnly?: boolean; destructive?: boolean }, right: string | null | undefined): boolean {
  if (typeof right !== "string" || right.length === 0) return false;
  const key = ackToolKey(moduleId, tool.name);
  return !covers(Object.hasOwn(ack.tools, key) ? ack.tools[key] : undefined, right, ackLevelOf(tool));
}

const entryOf = (state: AckState, key: string): AckEntry | undefined => (Object.hasOwn(state.tools, key) ? state.tools[key] : undefined);
/** A recorded value covers the value of now; a missing one covers any value until the state is marked (`areas: true`), then none (see the top of the file). */
const coversValue = (state: AckState, recorded: string | undefined, now: string | undefined): boolean => now === undefined || (recorded === undefined ? state.areas !== true : recorded === now);
/** Does this entry of `state` cover the area and the level in the areas of now? */
const coversArea = (state: AckState, e: AckEntry, area: string, areaLevel: string | undefined): boolean => coversValue(state, e.area, area) && coversValue(state, e.areaLevel, areaLevel);

/** The baseline of the site and the owner's agreement, as read on each list. `engineOpen`: the baseline predates the engine tools (`engineOpenOf`): they are not checked. */
export type RightState = { baseline: AckState; ack: AckState; engineOpen?: true };
export const EMPTY_RIGHT_STATE: RightState = { baseline: EMPTY_ACK, ack: EMPTY_ACK };

/**
 * The flags a module tool carries for the owner ceiling. Nothing for a tool with no valid declared right (an invalid one is never met: an agreement could not help)
 * or with a right of the baseline; `rightIsNew` for a new right; `ackPending` too while the owner has not agreed to it.
 * `area` and `areaLevel` (the tool's area and level in the areas NOW, categories.ts `moduleToolCategory`, `moduleToolLevel`): `areaPending` when neither the baseline
 * nor the agreement covers the right AND this area AND this level (a tool moved, or whose level changed, since). Not set together with `ackPending`, which already
 * closes more. Without `area`, nothing of the areas is checked; without `areaLevel`, the level is not.
 */
export function rightFlags(state: RightState, moduleId: string, tool: { name: string; readOnly?: boolean; destructive?: boolean }, right: string | null | undefined, area?: string, areaLevel?: string): { rightIsNew?: true; ackPending?: true; areaPending?: true } {
  if (typeof right !== "string" || right.length === 0) return {};
  const key = ackToolKey(moduleId, tool.name);
  const level = ackLevelOf(tool);
  const base = entryOf(state.baseline, key);
  const agreed = entryOf(state.ack, key);
  const isNew = !covers(base, right, level);
  if (isNew && !covers(agreed, right, level)) return { rightIsNew: true, ackPending: true };
  const flags: { rightIsNew?: true; areaPending?: true } = isNew ? { rightIsNew: true } : {};
  if (area === undefined) return flags;
  const areaAgreed = (!isNew && coversArea(state.baseline, base!, area, areaLevel)) || (covers(agreed, right, level) && coversArea(state.ack, agreed!, area, areaLevel));
  return areaAgreed ? flags : { ...flags, areaPending: true };
}

/** The key of an engine tool of a content module: by module and kind, never by instance (see ENGINE TOOLS). */
export const engineKey = (moduleId: string, kind: string): string => ackToolKey(moduleId, `content:${kind}`);

/**
 * (ENGINE TOOLS) The flag an engine tool carries: `areaPending` when neither the baseline nor the agreement records this area AND this level in the areas for its
 * module and kind. Nothing while the baseline predates engine tools (`engineOpen`). Never `ackPending` nor `rightIsNew`.
 */
export function engineFlags(state: RightState, moduleId: string, kind: string, area: string, areaLevel: string): { areaPending?: true } {
  if (state.engineOpen === true) return {};
  return recordedFlags([state.baseline, state.ack], engineKey(moduleId, kind), area, areaLevel);
}

/** `areaPending` unless one of these states records this very area and this very level in the areas at `key` (exact coverage: engine and core tools). */
function recordedFlags(states: readonly AckState[], key: string, area: string, areaLevel: string): { areaPending?: true } {
  const agreed = states.some((s) => { const e = entryOf(s, key); return !!e && e.area === area && e.areaLevel === areaLevel; });
  return agreed ? {} : { areaPending: true };
}

/** (CORE TOOLS) The module id under which a guarded core tool is keyed: never a module's (a module id starts with a letter). */
export const CORE_ACK_MODULE = "@core";
/** (CORE TOOLS) The key of a guarded core tool in the agreement. */
export const coreKey = (name: string): string => ackToolKey(CORE_ACK_MODULE, name);

/** (CORE TOOLS) The flag a guarded core tool carries: `areaPending` until the AGREEMENT records this area and this level (the baseline never holds one). */
export function coreFlags(state: RightState, name: string, area: string, areaLevel: string): { areaPending?: true } {
  return recordedFlags([state.ack], coreKey(name), area, areaLevel);
}

/**
 * A tool declared by a module, as the agreement card and the admin action see it. `area`, `areaLevel`: its area and level in the areas now (categories.ts).
 * `engine`: a tool of the content engine (`name` is then its kind, the name the assistant sees after `<instance>__`); its key is `engineKey`.
 */
export type DeclaredTool = { moduleId: string; version: string; name: string; readOnly?: boolean; destructive?: boolean; right: string; area: string; areaLevel: string; engine?: true;
  /** (CORE TOOLS) A guarded core tool (`moduleId` is `CORE_ACK_MODULE`, `name` the tool's full name); its key is `coreKey`. */
  core?: true };

/** The key of a declared tool in the baseline and the agreement. */
export const declaredKey = (d: Pick<DeclaredTool, "moduleId" | "name" | "engine" | "core">): string => (d.core ? coreKey(d.name) : d.engine ? engineKey(d.moduleId, d.name) : ackToolKey(d.moduleId, d.name));

/** The tools still waiting (a new right, a higher level, another area or another level in the areas), sorted (module, then tool), each once even if the module has several instances. */
export function pendingOf(state: RightState, declared: readonly DeclaredTool[]): DeclaredTool[] {
  const seen = new Map<string, DeclaredTool>();
  for (const d of declared) {
    const f: { ackPending?: true; areaPending?: true } = d.core ? coreFlags(state, d.name, d.area, d.areaLevel) : d.engine ? engineFlags(state, d.moduleId, d.name, d.area, d.areaLevel) : rightFlags(state, d.moduleId, d, d.right, d.area, d.areaLevel);
    if (f.ackPending || f.areaPending) seen.set(declaredKey(d), d);
  }
  return [...seen.values()].sort((a, b) => a.moduleId.localeCompare(b.moduleId) || declaredKey(a).localeCompare(declaredKey(b)));
}

/** A short fingerprint of a pending list: the admin action refuses to agree to a list that changed after the page was drawn. */
export function pendingFingerprint(pending: readonly DeclaredTool[]): string {
  return pending.map((d) => `${declaredKey(d)}=${d.right}#${ackLevelOf(d)}~${d.area}^${d.areaLevel}@${d.version}`).join("|");
}

const lacksArea = (state: AckState): boolean => Object.values(state.tools).some((e) => e.area === undefined || e.areaLevel === undefined);

/**
 * The new agreement after the owner agreed to `pending` (also the baseline built from what is declared at the first run): every other entry is kept as it is.
 * The state is marked `areas: true` when it already was, or when it held no entry without area (an older entry is completed by `withAreas` only, never here).
 */
export function withAgreed(ack: AckState, pending: readonly DeclaredTool[]): AckState {
  const marked = ack.areas === true || !lacksArea(ack);
  const tools = { ...ack.tools };
  for (const d of pending) tools[declaredKey(d)] = { right: d.right, level: ackLevelOf(d), version: d.version, ...(typeof d.area === "string" && d.area.length > 0 ? { area: d.area } : {}), ...(typeof d.areaLevel === "string" && d.areaLevel.length > 0 ? { areaLevel: d.areaLevel } : {}) };
  return { tools, ...(marked ? { areas: true as const } : {}), ...(ack.content === true ? { content: true as const } : {}) };
}

/**
 * (ENGINE TOOLS) THE ONE-TIME RECORD of the engine tools in a baseline written before they were recorded: each engine tool installed NOW (`engine`) gets an entry with
 * the area and level it has, unless its key already has one, and the baseline is marked `content: true`. `null` when already marked. Nothing open closes by this.
 */
export function withEngineTools(baseline: AckState, engine: readonly DeclaredTool[]): AckState | null {
  if (baseline.content === true) return null;
  const fresh = engine.filter((d) => !Object.hasOwn(baseline.tools, declaredKey(d)));
  return { ...withAgreed(baseline, fresh), content: true };
}

/**
 * THE ONE-TIME MIGRATION of a state written before areas were recorded: every entry without area or level in the areas takes the one its tool has NOW (`now`, by
 * `<module>/<tool>`; a tool not installed now keeps none, so it covers nothing afterwards), and the state is marked. `null` when there is nothing to do (already
 * marked, or no entry missing one). An open tool stays open: its entry now records the very area and level it has.
 */
export function withAreas(state: AckState, now: ReadonlyMap<string, { area: string; areaLevel: string }>): AckState | null {
  if (state.areas === true || !lacksArea(state)) return null;
  const tools: Record<string, AckEntry> = {};
  for (const [key, e] of Object.entries(state.tools)) {
    const cur = now.get(key);
    const area = e.area ?? cur?.area;
    const areaLevel = e.areaLevel ?? cur?.areaLevel;
    tools[key] = { ...e, ...(area !== undefined ? { area } : {}), ...(areaLevel !== undefined ? { areaLevel } : {}) };
  }
  return { tools, areas: true, ...(state.content === true ? { content: true as const } : {}) };
}
