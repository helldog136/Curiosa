import { actionRight } from "@/core/auth/rights";
import { engineToolArea, engineToolLevel, engineToolRight, engineToolsOf, type EngineModule } from "@/core/content/engineTools";
import { toolGrantedByDefault } from "@/core/modules/mcpProvider";
import { canUse, type AccessToken, type ToolAccessInfo } from "@/core/services/mcp/access";
import { levelRank, moduleToolCategory, moduleToolLevel, type McpCategory, type ToolLevel } from "@/core/services/mcp/categories";
import { CONTENT_EDIT, CONTENT_PUBLISH, declaredRequirement } from "@/core/services/mcp/ownerCeiling";
import { declaredKey, engineFlags, pendingOf, rightFlags, withAgreed, withAreas, withEngineTools, type DeclaredTool, type RightState } from "@/core/services/mcp/rightAck";
import { engineToolLabelKey, type LabelledTool } from "@/core/services/mcp/toolLabels";
import type { LocalizedString } from "@/core/modules/types";
import { bridgedDecls, bridgeRequirement, type AssistantActionDecl } from "@/core/modules/assistantActions";

/**
 * (T-095 part 8) WHAT THE ASSISTANTS WOULD GET FROM A MODULE, before it is installed or updated: the line of the module sheet « This module adds 3 actions to the area
 * Live (Prepare), granted to 2 assistants ». The caller passes the manifest, the rights state of the site (rightAck.ts) and the accesses.
 *
 * Every number is computed by the REAL path, never a copy of its rules: each action becomes the tool the module providers would serve (mcpProvider.ts for a module
 * action, content/mcp.ts for the content engine's tools: same name shape, default, requirement, area, declared level and guard flags), and `canUse` decides for each access.
 *  - `now`: the guard flags the tool would carry right after the install or the update, the owner's agreement as it is now (`rightFlags`, `engineFlags`). Installing
 *    is never an agreement: a new right, a move to another area or a new level in the areas waits (ackPending, areaPending).
 *  - `after`: the same flags once the owner agreed to what this module's actions would wait for (`withAgreed` on exactly those, the very function the agreement card uses).
 * An assistant COUNTS for a group when `canUse` gives it at least one action of the group. `now` ≤ `after` (the agreement only opens).
 * What a module declares but its code does not implement cannot be known before install: every declared action counts (the providers skip a missing handler).
 * No database and no clock here; the providers' own helpers are imported so that nothing is copied.
 */

/** What this file reads from a manifest (a `ParsedManifest` fits). */
export type ReachManifest = EngineModule & {
  id: string; version: string;
  mcp?: readonly { name: string; readOnly?: boolean; default?: boolean; destructive?: boolean; right?: string; category?: string; level?: string; label?: LocalizedString }[];
  /** (T-095, the bridge) The admin buttons offered to assistants (assistantActions.ts). */
  assistantActions?: readonly AssistantActionDecl[];
};

/** One action of the module, as the providers would serve it. `name` is the short name (the engine's kind for an engine tool). */
export type ReachAction = { name: string; engine?: true; /** (C-459-1) What names the action for a person (toolLabels.ts): the module's `mcp[].label`, or the engine's locale key. */ labelled: LabelledTool; area: McpCategory; level: ToolLevel; right: string | null; tool: ToolAccessInfo; declared?: DeclaredTool };

const PUBLISHING = /^(publish|unpublish|update_published_meta)$/;

/** Every action of the module (its own, then the content engine's), without the guard flags. */
function actionsOf(m: ReachManifest): ReachAction[] {
  const out: ReachAction[] = [];
  for (const decl of m.mcp ?? []) {
    const area = moduleToolCategory(decl, m);
    const level = moduleToolLevel(decl, m);
    const right = actionRight(m.id, decl.right);
    const requires = decl.right !== undefined ? declaredRequirement(m.id, decl.right, actionRight) : undefined;
    // The tool `moduleActionProvider` serves, with the module id as the instance (its key is unknown before install; the name rules only read the part after `__`).
    const tool: ToolAccessInfo = {
      name: `${m.id}__${decl.name}`, readOnly: decl.readOnly === true, default: toolGrantedByDefault(decl), destructive: decl.destructive === true,
      instanceId: m.id, moduleId: m.id, category: area, ...(requires ? { requires } : {}), ...(decl.level !== undefined ? { level: decl.level } : {}),
    };
    const declared: DeclaredTool | undefined = right ? { moduleId: m.id, version: m.version, name: decl.name, readOnly: decl.readOnly === true, destructive: decl.destructive === true, right, area, areaLevel: level } : undefined;
    out.push({ name: decl.name, labelled: { name: tool.name, ...(decl.label !== undefined ? { label: decl.label } : {}) }, area, level, right, tool, ...(declared ? { declared } : {}) });
  }
  // (T-095, the bridge) The admin buttons the module offers to assistants: served as mcpProvider.ts serves them (owner only, the button's requirement, request flag).
  for (const decl of bridgedDecls(m)) {
    const area = moduleToolCategory(decl, m);
    const level = moduleToolLevel(decl, m);
    const requires = bridgeRequirement(m.id, decl.right, actionRight);
    const tool: ToolAccessInfo = {
      name: `${m.id}__${decl.name}`, readOnly: false, default: false, destructive: decl.destructive, ...(decl.request ? { request: true } : {}),
      instanceId: m.id, moduleId: m.id, category: area, requires, ownerOnly: true, ...(decl.level !== undefined ? { level: decl.level } : {}),
    };
    const declared: DeclaredTool | undefined = requires.right ? { moduleId: m.id, version: m.version, name: decl.name, readOnly: false, destructive: decl.destructive, right: requires.right, area, areaLevel: level } : undefined;
    out.push({ name: decl.name, labelled: { name: tool.name, label: decl.label }, area, level, right: requires.right || null, tool, ...(declared ? { declared } : {}) });
  }
  for (const k of engineToolsOf(m)) {
    const area = engineToolArea(k.kind, m);
    const level = engineToolLevel(k, m.id);
    const right = engineToolRight(k.kind);
    // The tool content/mcp.ts serves for an instance of this module.
    const tool: ToolAccessInfo = {
      name: `${m.id}__${k.kind}`, readOnly: k.readOnly, default: k.default, destructive: false, ...(k.request ? { request: true } : {}),
      instanceId: m.id, moduleId: m.id, category: area, requires: PUBLISHING.test(k.kind) ? CONTENT_PUBLISH : CONTENT_EDIT,
    };
    out.push({ name: k.kind, engine: true, labelled: { name: tool.name, labelKey: engineToolLabelKey(k.kind) }, area, level, right, tool, declared: { moduleId: m.id, version: m.version, name: k.kind, readOnly: k.readOnly, right, area, areaLevel: level, engine: true } });
  }
  return out;
}

/** The guard flags of an action under `state` (exactly what the providers put on the served tool). */
function flagsOf(state: RightState, m: ReachManifest, a: ReachAction): Pick<ToolAccessInfo, "ackPending" | "rightIsNew" | "areaPending"> {
  if (a.engine) return engineFlags(state, m.id, a.name, a.area, a.level);
  return rightFlags(state, m.id, { name: a.name, readOnly: a.tool.readOnly, destructive: a.tool.destructive }, a.right, a.area, a.level);
}

/**
 * The rights state as the installer leaves it right BEFORE it installs or updates a module (mcpRightAck.ts: `recordAreasOnce`, then `recordEngineToolsOnce`, on every
 * install and update): the one-time completions are applied here with the installed modules, so that the sheet says what the install will really do. A state
 * already completed is returned as it is. (An absent baseline is written at the same moment from the installed modules: the target is in none of them either way.)
 */
export function asBeforeInstall(state: RightState, installed: readonly ReachManifest[]): RightState {
  const actions = installed.flatMap((m) => actionsOf(m));
  const now = new Map(actions.filter((a) => !a.engine).map((a) => [`${a.tool.moduleId}/${a.name}`, { area: a.area as string, areaLevel: a.level as string }]));
  const baseline = withAreas(state.baseline, now) ?? state.baseline;
  const ack = withAreas(state.ack, now) ?? state.ack;
  if (state.engineOpen !== true) return { baseline, ack };
  const engine = actions.flatMap((a) => (a.engine && a.declared ? [a.declared] : []));
  const unique = [...new Map(engine.map((d) => [declaredKey(d), d])).values()];
  return { baseline: withEngineTools(baseline, unique) ?? baseline, ack };
}

export type ReachTool = ReachAction & { now: ToolAccessInfo; after: ToolAccessInfo; waits: boolean };

/** Every action of the module, with the tool as served right after the install (`now`) and once the owner agreed (`after`). `waits`: held back until the agreement. */
export function reachTools(m: ReachManifest, state: RightState): ReachTool[] {
  const actions = actionsOf(m);
  const pending = pendingOf(state, actions.flatMap((a) => (a.declared ? [a.declared] : [])));
  const agreed: RightState = { ...state, ack: withAgreed(state.ack, pending) };
  return actions.map((a) => {
    const nowFlags = flagsOf(state, m, a);
    return { ...a, now: { ...a.tool, ...nowFlags }, after: { ...a.tool, ...flagsOf(agreed, m, a) }, waits: nowFlags.ackPending === true || nowFlags.areaPending === true };
  });
}

/** What an update changes for the assistants: the actions that are new, and those whose area, level in the areas, right or kind changed. */
export type ReachChange = "add" | "change";
export function changedTools(before: ReachManifest | null | undefined, after: readonly ReachTool[]): { tool: ReachTool; change: ReachChange }[] {
  if (!before) return after.map((tool) => ({ tool, change: "add" as const }));
  const old = new Map(actionsOf(before).map((a) => [`${a.engine ? "e" : "m"}:${a.name}`, a]));
  const out: { tool: ReachTool; change: ReachChange }[] = [];
  for (const tool of after) {
    const prev = old.get(`${tool.engine ? "e" : "m"}:${tool.name}`);
    if (!prev) out.push({ tool, change: "add" });
    else if (prev.area !== tool.area || prev.level !== tool.level || prev.right !== tool.right || prev.tool.readOnly !== tool.tool.readOnly || prev.tool.destructive !== tool.tool.destructive || prev.tool.request !== tool.tool.request) out.push({ tool, change: "change" });
  }
  return out;
}

/** One line of the sheet: `n` actions of one area at one level, granted to `after` assistants once the owner agrees, `now` of them without waiting. */
export type ReachGroup = { change: ReachChange; area: McpCategory; level: ToolLevel; names: string[]; labelled: LabelledTool[]; n: number; after: number; now: number };

/**
 * The lines of the sheet: one per kind of change, area and level (the largest area first, then the level, then the name), with the number of accesses that would get at
 * least one of its actions after the agreement (`after`) and right away (`now`), by `canUse`.
 */
export function reachGroups(changes: readonly { tool: ReachTool; change: ReachChange }[], accesses: readonly AccessToken[]): ReachGroup[] {
  const groups = new Map<string, { change: ReachChange; area: McpCategory; level: ToolLevel; tools: ReachTool[] }>();
  for (const { tool, change } of changes) {
    const key = `${change}|${tool.area}|${tool.level}`;
    (groups.get(key) ?? groups.set(key, { change, area: tool.area, level: tool.level, tools: [] }).get(key)!).tools.push(tool);
  }
  const count = (tools: readonly ReachTool[], side: "now" | "after") => accesses.filter((acc) => tools.some((t) => canUse(t[side], acc))).length;
  return [...groups.values()]
    .map((g) => ({ change: g.change, area: g.area, level: g.level, names: g.tools.map((t) => t.name), labelled: g.tools.map((t) => t.labelled), n: g.tools.length, after: count(g.tools, "after"), now: count(g.tools, "now") }))
    .sort((a, b) => (a.change === b.change ? 0 : a.change === "add" ? -1 : 1) || b.n - a.n || a.area.localeCompare(b.area) || levelRank(a.level) - levelRank(b.level));
}

