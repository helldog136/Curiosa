import { prisma } from "@/core/db";
import { getInstalledModules } from "@/core/modules/registry";
import { readRightState } from "@/core/modules/mcpRightAck";
import { getTokenGrants } from "@/core/services/mcp/tokens";
import type { AccessToken } from "@/core/services/mcp/access";
import { accessOf } from "@/core/auth/access";
import { rightsCatalogue, type RightDecl } from "@/core/auth/rights";
import type { LocalizedString } from "@/core/modules/types";
import { asBeforeInstall, changedTools, reachGroups, reachTools, type ReachGroup, type ReachManifest } from "./mcpReach";

/**
 * (T-095 part 8) The reach of a module for the sheet, read from the site: every access that can connect now (`getTokenGrants`: not revoked, a live OAuth grant, the
 * owner as seen now), the baseline and the agreement (`readRightState`), and the installed manifest when it is an update. The rule is in mcpReach.ts.
 * Never throws: a failure gives no line (the sheet then shows only the number of actions, as before).
 */
export async function siteAccesses(only?: string): Promise<AccessToken[]> {
  const rows = await prisma.apiToken.findMany({ where: { revokedAt: null, ...(only !== undefined ? { id: only } : {}) }, select: { id: true } });
  const out: AccessToken[] = [];
  for (const { id } of rows) { const t = await getTokenGrants(id); if (t) out.push(t); }
  return out;
}

/**
 * The accesses as they will be once `target` is installed: the owner of a personal access then also holds the rights of the target that their roles give (the module's
 * declared defaults for a predefined role, a custom role's stored rights of this module), exactly as `accessOf` computes them with the target in the catalogue. Before
 * the install these rights do not exist yet, so `getTokenGrants` cannot have them. Nothing else changes (the owner's pause, policy and tier are the ones read now).
 */
export async function accessesOnceInstalled(target: ReachManifest & { name?: LocalizedString; rights?: RightDecl[] | null }, installed: readonly { id: string; name: LocalizedString; rights?: RightDecl[] | null }[], only?: string): Promise<AccessToken[]> {
  const catalogue = rightsCatalogue([...installed.filter((m) => m.id !== target.id).map((m) => ({ moduleId: m.id, name: m.name, rights: m.rights ?? [] })), { moduleId: target.id, name: target.name ?? target.id, rights: target.rights ?? [] }]);
  const out: AccessToken[] = [];
  for (const t of await siteAccesses(only)) {
    const ownerId = (t as { ownerId?: string }).ownerId;
    if (!t.personal?.active || !ownerId) { out.push(t); continue; }
    const user = await prisma.user.findUnique({ where: { id: ownerId } });
    out.push(user ? { ...t, personal: { ...t.personal, rights: (await accessOf(user, catalogue)).rights } } : t);
  }
  return out;
}

/**
 * The lines for `target` (the version the sheet shows). Installed in another version: only the actions that this version adds or changes (`update`); installed in the same
 * version: nothing (the sheet shows what the module adds, nothing new). Not installed: every action (`install`).
 */
export async function moduleReach(target: ReachManifest & { name?: LocalizedString; rights?: RightDecl[] | null }): Promise<{ mode: "install" | "update"; groups: ReachGroup[] } | null> {
  try {
    const mods = await getInstalledModules();
    const all = mods.map((m) => m.manifest as ReachManifest);
    const installed = all.find((m) => m.id === target.id);
    if (installed && installed.version === target.version) return null;
    const tools = reachTools(target, asBeforeInstall(await readRightState(), all));
    const changes = changedTools(installed ?? null, tools);
    if (changes.length === 0) return installed ? { mode: "update", groups: [] } : null;
    const accesses = await accessesOnceInstalled(target, mods.map((m) => ({ id: m.manifest.id, name: m.manifest.name, rights: m.manifest.rights })));
    return { mode: installed ? "update" : "install", groups: reachGroups(changes, accesses) };
  } catch (e) {
    console.error("[catalogue] assistant reach failed:", (e as Error)?.message);
    return null;
  }
}

/**
 * (catalogue sheet for an assistant) The tools of `target` as served right after the install, and the caller's access as it will be then (`accessesOnceInstalled`).
 * Null when the access is gone.
 */
export async function reachForAccess(target: ReachManifest & { name?: LocalizedString; rights?: RightDecl[] | null }, tokenId: string): Promise<{ tools: ReturnType<typeof reachTools>; access: AccessToken } | null> {
  const mods = await getInstalledModules();
  const access = (await accessesOnceInstalled(target, mods.map((m) => ({ id: m.manifest.id, name: m.manifest.name, rights: m.manifest.rights })), tokenId))[0];
  if (!access) return null;
  return { tools: reachTools(target, asBeforeInstall(await readRightState(), mods.map((m) => m.manifest as ReachManifest))), access };
}
