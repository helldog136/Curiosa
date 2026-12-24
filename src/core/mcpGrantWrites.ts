import { prisma } from "@/core/db";
import { listMcpToolCatalogue } from "@/core/platform";
import { raisesRights, mayRaise } from "@/core/personalAi/raise";
import { getTokenGrants, saveTokenGrants } from "@/core/services/mcp/tokens";
import { setApprovalMode } from "@/core/maintenance/settings";
import type { ApprovalMode } from "@/core/maintenance/settings";
import type { Grants } from "@/core/services/mcp/access";

/**
 * (T-132 PR 1b) The writes of the admin pages that can GIVE MORE to an assistant, with the rule of raise.ts inside: who is not allowed to raise this access
 * (not its owner, not the site owner) may only reduce. What counts as "more" is computed here, from the access and the catalogue of NOW (`canUse`), not from a flag the
 * caller sends. Returns false when refused (nothing written).
 */
export async function saveGrantsAs(actorId: string, tokenId: string, grants: Grants): Promise<boolean> {
  if (!(await mayRaise(actorId, tokenId))) {
    const [before, catalogue] = await Promise.all([getTokenGrants(tokenId), listMcpToolCatalogue()]);
    if (!before || raisesRights(before, { ...before, grants }, catalogue)) return false;
  }
  await saveTokenGrants(tokenId, grants);
  return true;
}

/** "Act without asking" is a raise: only whoever may raise the access sets it (asking first is always accepted). */
export async function setApprovalModeAs(actorId: string, tokenId: string, mode: ApprovalMode): Promise<boolean> {
  if (mode === "direct" && !(await mayRaise(actorId, tokenId))) return false;
  const row = await prisma.apiToken.findUnique({ where: { id: tokenId }, select: { id: true } });
  if (!row) return false;
  await setApprovalMode(tokenId, mode);
  return true;
}
