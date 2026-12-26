import { prisma } from "@/core/db";
import { listMcpToolCatalogue } from "@/core/platform";
import { raisesRights, mayRaise } from "@/core/personalAi/raise";
import { getTokenGrants, saveGrantsIfUnchanged } from "@/core/services/mcp/tokens";
import type { Grants } from "@/core/services/mcp/access";

/**
 * (T-132 PR 1b) The writes of the admin pages that can GIVE MORE to an assistant, with the rule of raise.ts inside: who is not allowed to raise this access
 * (not its owner, not the site owner) may only reduce. What counts as "more" is computed here, from the access and the catalogue of NOW (`canUse`), not from a flag the
 * caller sends. Answers "ok" (written), "raise" (refused, nothing written) or "changed" (the access moved since the caller read it, nothing written).
 */
export async function saveGrantsAs(actorId: string, tokenId: string, grants: Grants): Promise<"ok" | "raise" | "changed"> {
  const [row, before, catalogue] = await Promise.all([
    prisma.apiToken.findUnique({ where: { id: tokenId }, select: { scope: true, grants: true, categoryLevels: true } }),
    getTokenGrants(tokenId), listMcpToolCatalogue(),
  ]);
  if (!row || !before) return "changed";
  if (!(await mayRaise(actorId, tokenId)) && raisesRights(before, { ...before, grants }, catalogue)) return "raise";
  return (await saveGrantsIfUnchanged(tokenId, row, grants)) ? "ok" : "changed";
}
