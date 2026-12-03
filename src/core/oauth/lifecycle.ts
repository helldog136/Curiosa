import { prisma } from "@/core/db";
import { resolvePersonalOwner } from "@/core/personalAi/owner";
import { KEY_KIND, OAUTH_KIND } from "@/core/services/mcp/tokens";
import { revokeFamily } from "./grants";
import { assistantFor, oauthJournal } from "./journal";

/**
 * LIFE CYCLE OF OAUTH ACCESSES (T-022 part 2, note §16 point 2, review C3/R13). Only rows of kind "oauth" are touched here: a KEY keeps its behaviour (it is paused by
 * sessions.ts, as before, never revoked by these functions).
 *  - `revokeOAuthOfUser`: sign out everywhere, password changed or reset, two-step reset, account suspended (every caller of `pausePersonalAccesses`): the person's OAuth
 *    accesses are REVOKED (a refresh family that may be stolen must not survive a compromise signal) and their armed window is closed;
 *  - `sweepOAuthOfLostOwners`: after a change of rights (roles, a role's rights, the per-person override): every OAuth access whose owner may no longer have a personal access
 *    is revoked. The refresh grant checks the same thing (grants.ts), and /api/mcp already answers 403 at once (owner ceiling re-read on every request).
 * Never throw: a failure here must not block a sign-out or a role change (the refresh check is the backstop).
 */
export async function revokeOAuthOfUser(userId: string, reason: string): Promise<number> {
  try {
    await prisma.oAuthArm.deleteMany({ where: { userId } });
    const rows = await prisma.apiToken.findMany({ where: { ownerId: userId, kind: OAUTH_KIND, revokedAt: null }, select: { id: true } });
    if (rows.length === 0) return 0;
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    for (const row of rows) {
      const grant = await prisma.oAuthGrant.findFirst({ where: { apiTokenId: row.id }, select: { identity: true } });
      await revokeFamily(row.id, reason);
      await oauthJournal("oauth.revoke", `${assistantFor(grant?.identity ?? "?", user?.name ?? "?")}: access removed (${reason})`);
    }
    return rows.length;
  } catch (error) {
    console.error("[oauth] revocation of a person's accesses failed:", (error as Error)?.name);
    return 0;
  }
}

const LOST = new Set(["not_allowed", "policy_off", "owner_missing"]);

export async function sweepOAuthOfLostOwners(): Promise<number> {
  try {
    const rows = await prisma.apiToken.findMany({ where: { kind: { not: KEY_KIND }, revokedAt: null, ownerId: { not: null } }, select: { ownerId: true } });
    let n = 0;
    for (const ownerId of new Set(rows.map((r) => r.ownerId!))) {
      const owner = await resolvePersonalOwner(ownerId);
      if (!owner.active && owner.inert && LOST.has(owner.inert)) n += await revokeOAuthOfUser(ownerId, "right lost");
    }
    return n;
  } catch (error) {
    console.error("[oauth] sweep of lost owners failed:", (error as Error)?.name);
    return 0;
  }
}
