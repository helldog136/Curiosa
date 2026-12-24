import { prisma } from "@/core/db";
import { effectiveLevel, loadAdminUserById } from "@/core/auth/access";
import { canUse, type AccessToken, type ToolAccessInfo } from "@/core/services/mcp/access";

/**
 * (T-132 PR 1b) WHO MAY RAISE THE RIGHTS OF AN ASSISTANT. Giving more (a new access for someone, more rights, "act without asking") is done for oneself: the
 * actor must own the access. The OWNER OF THE SITE (the owner level, never a permission) keeps what they always had: they may raise any access. Reducing, pausing
 * and removing are never asked here (anyone who holds `core:mcp.tokens` keeps them). An access without owner is raised by the site owner only.
 * The check lives in the SERVICES that write (mcpAccess.ts, mcpAreaWrites.ts, mcpGrantWrites.ts), not in the pages: a page cannot forget it.
 */
export async function isSiteOwner(userId: string): Promise<boolean> {
  const found = await loadAdminUserById(String(userId ?? ""));
  return !!found && effectiveLevel(found.user) === "owner";
}

/** May this actor raise the rights of this existing access? */
export async function mayRaise(actorId: string, tokenId: string): Promise<boolean> {
  if (await isSiteOwner(actorId)) return true;
  const row = await prisma.apiToken.findUnique({ where: { id: String(tokenId ?? "") }, select: { ownerId: true } });
  return !!row?.ownerId && row.ownerId === String(actorId ?? "");
}

/** May this actor create an access that belongs to `ownerId`? Oneself always; someone else only for the site owner. */
export async function mayCreateFor(actorId: string, ownerId: string): Promise<boolean> {
  return String(actorId ?? "") === String(ownerId ?? "") || (await isSiteOwner(actorId));
}

/** Does this change give the access at least one tool it did not have? (the same `canUse` that the server applies on every request) */
export function raisesRights(before: AccessToken, after: AccessToken, catalogue: readonly (ToolAccessInfo & { instanceOptedOut?: boolean })[]): boolean {
  return catalogue.some((t) => !t.instanceOptedOut && canUse(t, after) && !canUse(t, before));
}
