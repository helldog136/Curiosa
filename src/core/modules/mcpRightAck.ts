import { getSetting, setSetting } from "@/core/settings";
import { getActiveInstances } from "@/core/modules/registry";
import { actionRight } from "@/core/auth/rights";
import { ACK_KEY, parseAck, pendingFingerprint, pendingOf, withAgreed, type AckState, type DeclaredTool } from "@/core/services/mcp/rightAck";

/**
 * Storage of the owner agreement to newly declared module rights (T-095, rightAck.ts holds the rule). Read by the module tool providers on every list, written ONLY
 * by `agreeToPendingAction` (assistants page, right `core:mcp.tokens`): no MCP tool and no module reaches `agreeToPending`.
 */
export async function readAck(): Promise<AckState> {
  try { return parseAck(await getSetting(ACK_KEY)); } catch { return parseAck(undefined); }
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

export async function pendingAcks(): Promise<DeclaredTool[]> {
  return pendingOf(await readAck(), await declaredModuleTools());
}

/**
 * Records the agreement to the tools pending NOW, only if they are exactly the ones the person saw (`fingerprint` of the card): a module updated in between
 * must be shown again first. Returns the tools agreed to, or null when the list changed (or nothing was pending).
 */
export async function agreeToPending(fingerprint: string): Promise<DeclaredTool[] | null> {
  const ack = await readAck();
  const pending = pendingOf(ack, await declaredModuleTools());
  if (pending.length === 0 || pendingFingerprint(pending) !== fingerprint) return null;
  await setSetting(ACK_KEY, withAgreed(ack, pending));
  return pending;
}
