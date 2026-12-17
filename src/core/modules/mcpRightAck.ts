import { prisma } from "@/core/db";
import { setSetting } from "@/core/settings";
import { getActiveInstances } from "@/core/modules/registry";
import { actionRight } from "@/core/auth/rights";
import { ACK_KEY, BASELINE_KEY, EMPTY_ACK, parseAck, pendingFingerprint, pendingOf, withAgreed, type DeclaredTool, type RightState } from "@/core/services/mcp/rightAck";

/**
 * Storage of the baseline of declared module rights and of the owner's agreement to new ones (T-095, services/mcp/rightAck.ts holds the rule). Read by the module tool
 * providers on every list. The agreement is written ONLY by `agreeToPendingAction` (assistants page, right `core:mcp.tokens`); the baseline ONLY by
 * `recordRightBaselineOnce` (start-up, module install and update). No MCP tool and no module reaches either writer.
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
      out.set(`${mod.manifest.id}/${decl.name}`, { moduleId: mod.manifest.id, version: mod.manifest.version, name: decl.name, readOnly: decl.readOnly === true, destructive: decl.destructive === true, right });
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
