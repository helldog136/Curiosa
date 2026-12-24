import { prisma } from "@/core/db";
import { setSetting } from "@/core/settings";
import { getActiveInstances, getInstalledModules } from "@/core/modules/registry";
import { moduleToolCategory, moduleToolLevel } from "@/core/services/mcp/categories";
import { actionRight } from "@/core/auth/rights";
import { ENGINE_TOOL_KINDS, engineToolArea, engineToolLevel, engineToolRight, engineToolsOf, type EngineModule } from "@/core/content/engineTools";
import { engineToolLabelKey, toolLabel } from "@/core/services/mcp/toolLabels";
import type { LocalizedString } from "@/core/modules/types";
import { bridgedDecls } from "@/core/modules/assistantActions";
import { bridgeToolRequirement, servedBridges } from "@/core/modules/adminBridge";
import { ACK_KEY, BASELINE_KEY, EMPTY_ACK, declaredKey, engineOpenOf, parseAck, pendingFingerprint, pendingOf, withAgreed, withAreas, withEngineTools, type DeclaredTool, type RightState } from "@/core/services/mcp/rightAck";

/**
 * Storage of the baseline of declared module rights and of the owner's agreement to new ones (T-095, services/mcp/rightAck.ts holds the rule). Read by the module tool
 * providers on every list. The agreement is written ONLY by `agreeToPendingAction` (assistants page, right `core:mcp.tokens`); the baseline ONLY by
 * `recordRightBaselineOnce` (start-up, module install and update: `recordRightStateOnce`); the one-time completion of their areas ONLY by `recordAreasOnce`, the one-time record of the content
 * engine's tools ONLY by `recordEngineToolsOnce` (same moments). No MCP tool and
 * no module reaches any of these writers.
 */
/** Read straight from the database, never from the settings cache (like full powers): an agreement or a restore takes effect on the very next request, in any process. */
export async function readRightState(): Promise<RightState> {
  try {
    const rows = await prisma.setting.findMany({ where: { key: { in: [BASELINE_KEY, ACK_KEY] }, locale: "" } });
    const value = (key: string) => rows.find((r) => r.key === key)?.value;
    // (T-095 part 6) A readable baseline written before engine tools were recorded leaves them unchecked; an absent or unreadable one checks them (fail closed).
    return { baseline: parseAck(value(BASELINE_KEY)), ack: parseAck(value(ACK_KEY)), ...(engineOpenOf(value(BASELINE_KEY)) ? { engineOpen: true as const } : {}) };
  } catch {
    return { baseline: EMPTY_ACK, ack: EMPTY_ACK };
  }
}

/**
 * Every tool of an active module that declares a valid right (once per module, whatever the number of instances). (T-095, the bridge) With the admin buttons the module
 * offers to assistants (`assistantActions`), keyed `<module>/<tool name>` like any tool, unless `bridged: false`: the BASELINE never records them, so a bridged button
 * always waits for the owner's agreement, on a new site as on an old one.
 */
export async function declaredModuleTools(opts: { bridged?: boolean } = {}): Promise<DeclaredTool[]> {
  const out = new Map<string, DeclaredTool>();
  for (const { mod } of await getActiveInstances()) {
    for (const decl of mod.manifest.mcp ?? []) {
      if (decl.right === undefined || typeof mod.def.mcp?.[decl.name] !== "function") continue;
      const right = actionRight(mod.manifest.id, decl.right);
      if (!right) continue;
      out.set(`${mod.manifest.id}/${decl.name}`, { moduleId: mod.manifest.id, version: mod.manifest.version, name: decl.name, readOnly: decl.readOnly === true, destructive: decl.destructive === true, right, area: moduleToolCategory(decl, mod.manifest), areaLevel: moduleToolLevel(decl, mod.manifest) });
    }
    if (opts.bridged === false) continue;
    for (const decl of servedBridges(mod)) {
      const right = bridgeToolRequirement(mod.manifest.id, decl).right;
      if (!right) continue;
      out.set(`${mod.manifest.id}/${decl.name}`, { moduleId: mod.manifest.id, version: mod.manifest.version, name: decl.name, readOnly: false, destructive: decl.destructive, right, area: moduleToolCategory(decl, mod.manifest), areaLevel: moduleToolLevel(decl, mod.manifest) });
    }
  }
  return [...out.values()];
}

/** (T-095 part 6) The engine tools of one content module, as the guard records them (content/engineTools.ts): by module and kind. */
const engineToolsOfModule = (manifest: EngineModule & { version: string }): DeclaredTool[] =>
  engineToolsOf(manifest).map((k) => ({ moduleId: manifest.id, version: manifest.version, name: k.kind, readOnly: k.readOnly, right: engineToolRight(k.kind), area: engineToolArea(k.kind, manifest), areaLevel: engineToolLevel(k, manifest.id), engine: true as const }));

/** (T-095 part 6) The engine tools served now: those of every content module with an active instance, once per module whatever the number of its instances. */
export async function declaredEngineTools(): Promise<DeclaredTool[]> {
  const out = new Map<string, DeclaredTool>();
  for (const { mod } of await getActiveInstances()) for (const d of engineToolsOfModule(mod.manifest)) out.set(declaredKey(d), d);
  return [...out.values()];
}

/**
 * (T-095 part 6) The engine tools of every installed content module, with or without an instance: what the baseline records (nothing that was in force closes).
 * A kind added after the guard (`agreement`, content/engineTools.ts) is never recorded here: it waits for the owner's agreement on every site.
 */
async function installedEngineTools(): Promise<DeclaredTool[]> {
  const later = new Set(ENGINE_TOOL_KINDS.filter((k) => k.agreement).map((k) => k.kind as string));
  return (await getInstalledModules()).flatMap((mod) => engineToolsOfModule(mod.manifest)).filter((d) => !later.has(d.name));
}

/**
 * (T-095, CORE TOOLS of rightAck.ts) The guarded core tools served NOW (`agreement: true` in coreTools.ts, listed by the core providers: a tool a site does not
 * offer, such as the overlay tools on a site without overlays, is not on the card). Read from the composition at call time (it loads no module).
 */
export async function declaredCoreTools(): Promise<DeclaredTool[]> {
  const { guardedCoreTools } = await import("@/core/platform");
  return guardedCoreTools();
}

/**
 * THE BASELINE, written once per site: what the installed modules declare at the first run of the guard (the rights that were already in force). Called at start-up
 * (src/core/startupSteps.ts) and before a module is installed or updated, so that a site where start-up could not write it still records it before any NEW declaration
 * arrives. Once a row exists (even an unreadable one: it then covers nothing, fail closed) it is never rewritten. Returns true when it wrote the row. Never throws.
 */
export async function recordRightBaselineOnce(): Promise<boolean> {
  try {
    if (await prisma.setting.findUnique({ where: { key_locale: { key: BASELINE_KEY, locale: "" } } })) return false;
    // (T-095, the bridge) Never the admin buttons offered to assistants: they wait for the owner's agreement, always.
    const declared = await declaredModuleTools({ bridged: false });
    // (T-095 part 6) With the engine tools of every installed content module, marked at once (rightAck.ts, ENGINE TOOLS).
    await prisma.setting.create({ data: { key: BASELINE_KEY, locale: "", value: JSON.stringify({ ...withAgreed(EMPTY_ACK, [...declared, ...await installedEngineTools()]), content: true }) } });
    return true;
  } catch {
    return false;
  }
}

/**
 * (T-095 part 5) THE ONE-TIME COMPLETION OF AREAS (rightAck.ts, AREAS): the baseline and the agreement written before areas were recorded get, for each entry
 * without area or level in the areas, the ones its tool has NOW (every installed module, with or without an instance), and are marked. Nothing that is open closes by this: each entry
 * records the area and level its tool already has. Called at start-up (src/core/startupSteps.ts) right after the baseline, and before every module install or update, so that a
 * module change comes after it. Each row is written only if it did not change since it was read (an agreement given meanwhile is never overwritten); a row already
 * marked, absent or unreadable is left alone. Returns the number of rows written. Never throws.
 */
export async function recordAreasOnce(): Promise<number> {
  try {
    const rows = await prisma.setting.findMany({ where: { key: { in: [BASELINE_KEY, ACK_KEY] }, locale: "" } });
    let areaNow: Map<string, { area: string; areaLevel: string }> | null = null;
    let written = 0;
    for (const row of rows) {
      const state = parseAck(row.value);
      if (state.areas === true || !Object.values(state.tools).some((e) => e.area === undefined || e.areaLevel === undefined)) continue;
      areaNow ??= await installedToolAreas();
      const next = withAreas(state, areaNow);
      if (!next) continue;
      written += (await prisma.setting.updateMany({ where: { key: row.key, locale: "", value: row.value }, data: { value: JSON.stringify(next) } })).count;
    }
    return written;
  } catch {
    return 0;
  }
}

/** The area and level in the areas of every tool of every installed module (`<module>/<tool>`), whether it declares a right or not. */
async function installedToolAreas(): Promise<Map<string, { area: string; areaLevel: string }>> {
  const out = new Map<string, { area: string; areaLevel: string }>();
  for (const mod of await getInstalledModules()) for (const decl of [...(mod.manifest.mcp ?? []), ...bridgedDecls(mod.manifest)]) out.set(`${mod.manifest.id}/${decl.name}`, { area: moduleToolCategory(decl, mod.manifest), areaLevel: moduleToolLevel(decl, mod.manifest) });
  return out;
}

/**
 * (T-095 part 6) THE ONE-TIME RECORD OF ENGINE TOOLS (rightAck.ts, ENGINE TOOLS): a baseline written before engine tools were recorded gets, for each engine tool of
 * every installed content module, the area and the level in the areas it has NOW, and is marked `content: true`. Nothing that is open closes by this. Called at
 * start-up (src/core/startupSteps.ts) after `recordAreasOnce`, and before every module install or update, so that a module change comes after it. Written only if the row
 * did not change since it was read; an absent, unreadable or already marked baseline is left alone (absent: `recordRightBaselineOnce` writes it marked). Returns
 * true when it wrote the row. Never throws.
 */
export async function recordEngineToolsOnce(): Promise<boolean> {
  try {
    const row = await prisma.setting.findUnique({ where: { key_locale: { key: BASELINE_KEY, locale: "" } } });
    if (!row || !engineOpenOf(row.value)) return false;
    const next = withEngineTools(parseAck(row.value), await installedEngineTools());
    if (!next) return false;
    return (await prisma.setting.updateMany({ where: { key: BASELINE_KEY, locale: "", value: row.value }, data: { value: JSON.stringify(next) } })).count > 0;
  } catch {
    return false;
  }
}

/**
 * THE THREE ONE-TIME RECORDS OF THE RIGHT STATE, in their only valid order: the baseline (`recordRightBaselineOnce`), then the areas (`recordAreasOnce`), then the content
 * engine's tools (`recordEngineToolsOnce`). THE one place that chains them: start-up (src/core/startupSteps.ts) and the module installer (before an install and before an
 * update, so that a module change comes after the records) call this and nothing else. Never throws; says what it did, so that start-up can log it.
 */
export async function recordRightStateOnce(): Promise<{ baseline: boolean; areas: number; engineTools: boolean }> {
  const baseline = await recordRightBaselineOnce();
  const areas = await recordAreasOnce();
  const engineTools = await recordEngineToolsOnce();
  return { baseline, areas, engineTools };
}

/**
 * (C-459-1) The short label of each tool of the agreement card, in the admin language (toolLabels.ts): the engine's locale key for a tool of the content engine, else
 * the module's `mcp[].label`, else a readable form of its name. Never the code name.
 */
export async function declaredToolLabels(tools: readonly DeclaredTool[], t: (key: string) => string, locale: string, defaultLocale: string): Promise<string[]> {
  const labels = new Map<string, LocalizedString | undefined>();
  if (tools.some((d) => !d.engine)) for (const mod of await getInstalledModules()) for (const decl of [...(mod.manifest.mcp ?? []), ...bridgedDecls(mod.manifest)]) labels.set(`${mod.manifest.id}/${decl.name}`, decl.label);
  // The module id in front: a module action is never read as a core tool of the same name.
  // A guarded core tool takes the core's label (`aim.label.<name>`): its name has no module in front.
  return tools.map((d) => toolLabel(d.core ? { name: d.name } : { name: `${d.moduleId}__${d.name}`, ...(d.engine ? { labelKey: engineToolLabelKey(d.name) } : { label: labels.get(`${d.moduleId}/${d.name}`) }) }, t, locale, defaultLocale));
}

/** Every tool the card may show: the module actions that declare a right, the content engine's tools (T-095 part 6) and the guarded core tools (T-095, deletions). */
async function declaredTools(): Promise<DeclaredTool[]> {
  return [...await declaredModuleTools(), ...await declaredEngineTools(), ...await declaredCoreTools()];
}

export async function pendingAcks(): Promise<DeclaredTool[]> {
  return pendingOf(await readRightState(), await declaredTools());
}

/**
 * Records the agreement to the tools pending NOW, only if they are exactly the ones the person saw (`fingerprint` of the card): a module updated in between
 * must be shown again first. Returns the tools agreed to, or null when the list changed (or nothing was pending).
 */
export async function agreeToPending(fingerprint: string): Promise<DeclaredTool[] | null> {
  const state = await readRightState();
  const pending = pendingOf(state, await declaredTools());
  if (pending.length === 0 || pendingFingerprint(pending) !== fingerprint) return null;
  await setSetting(ACK_KEY, withAgreed(state.ack, pending));
  return pending;
}
