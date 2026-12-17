import { prisma } from "@/core/db";
import { setSetting } from "@/core/settings";
import { getActiveInstances, getInstalledModules } from "@/core/modules/registry";
import { moduleToolCategory, moduleToolLevel } from "@/core/services/mcp/categories";
import { actionRight } from "@/core/auth/rights";
import { ACK_KEY, BASELINE_KEY, EMPTY_ACK, parseAck, pendingFingerprint, pendingOf, withAgreed, withAreas, type DeclaredTool, type RightState } from "@/core/services/mcp/rightAck";

/**
 * Storage of the baseline of declared module rights and of the owner's agreement to new ones (T-095, services/mcp/rightAck.ts holds the rule). Read by the module tool
 * providers on every list. The agreement is written ONLY by `agreeToPendingAction` (assistants page, right `core:mcp.tokens`); the baseline ONLY by
 * `recordRightBaselineOnce` (start-up, module install and update); the one-time completion of their areas ONLY by `recordAreasOnce` (same moments). No MCP tool and
 * no module reaches any of these writers.
 */
/** Read straight from the database, never from the settings cache (like full powers): an agreement or a restore takes effect on the very next request, in any process. */
export async function readRightState(): Promise<RightState> {
  try {
    const rows = await prisma.setting.findMany({ where: { key: { in: [BASELINE_KEY, ACK_KEY] }, locale: "" } });
    const value = (key: string) => rows.find((r) => r.key === key)?.value;
    return { baseline: parseAck(value(BASELINE_KEY)), ack: parseAck(value(ACK_KEY)) };
  } catch {
    return { baseline: EMPTY_ACK, ack: EMPTY_ACK };
  }
}

/** Every tool of an active module that declares a valid right (once per module, whatever the number of instances). */
export async function declaredModuleTools(): Promise<DeclaredTool[]> {
  const out = new Map<string, DeclaredTool>();
  for (const { mod } of await getActiveInstances()) {
    for (const decl of mod.manifest.mcp ?? []) {
      if (decl.right === undefined || typeof mod.def.mcp?.[decl.name] !== "function") continue;
      const right = actionRight(mod.manifest.id, decl.right);
      if (!right) continue;
      out.set(`${mod.manifest.id}/${decl.name}`, { moduleId: mod.manifest.id, version: mod.manifest.version, name: decl.name, readOnly: decl.readOnly === true, destructive: decl.destructive === true, right, area: moduleToolCategory(decl, mod.manifest), areaLevel: moduleToolLevel(decl, mod.manifest) });
    }
  }
  return [...out.values()];
}

/**
 * THE BASELINE, written once per site: what the installed modules declare at the first run of the guard (the rights that were already in force). Called at start-up
 * (instrumentation.ts) and before a module is installed or updated, so that a site where start-up could not write it still records it before any NEW declaration
 * arrives. Once a row exists (even an unreadable one: it then covers nothing, fail closed) it is never rewritten. Returns true when it wrote the row. Never throws.
 */
export async function recordRightBaselineOnce(): Promise<boolean> {
  try {
    if (await prisma.setting.findUnique({ where: { key_locale: { key: BASELINE_KEY, locale: "" } } })) return false;
    const declared = await declaredModuleTools();
    await prisma.setting.create({ data: { key: BASELINE_KEY, locale: "", value: JSON.stringify(withAgreed(EMPTY_ACK, declared)) } });
    return true;
  } catch {
    return false;
  }
}

/**
 * (T-095 part 5) THE ONE-TIME COMPLETION OF AREAS (rightAck.ts, AREAS): the baseline and the agreement written before areas were recorded get, for each entry
 * without area or level in the areas, the ones its tool has NOW (every installed module, with or without an instance), and are marked. Nothing that is open closes by this: each entry
 * records the area and level its tool already has. Called at start-up (instrumentation.ts) right after the baseline, and before every module install or update, so that a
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
  for (const mod of await getInstalledModules()) for (const decl of mod.manifest.mcp ?? []) out.set(`${mod.manifest.id}/${decl.name}`, { area: moduleToolCategory(decl, mod.manifest), areaLevel: moduleToolLevel(decl, mod.manifest) });
  return out;
}

export async function pendingAcks(): Promise<DeclaredTool[]> {
  return pendingOf(await readRightState(), await declaredModuleTools());
}

/**
 * Records the agreement to the tools pending NOW, only if they are exactly the ones the person saw (`fingerprint` of the card): a module updated in between
 * must be shown again first. Returns the tools agreed to, or null when the list changed (or nothing was pending).
 */
export async function agreeToPending(fingerprint: string): Promise<DeclaredTool[] | null> {
  const state = await readRightState();
  const pending = pendingOf(state, await declaredModuleTools());
  if (pending.length === 0 || pendingFingerprint(pending) !== fingerprint) return null;
  await setSetting(ACK_KEY, withAgreed(state.ack, pending));
  return pending;
}
