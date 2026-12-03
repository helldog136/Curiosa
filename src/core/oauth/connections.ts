import { prisma } from "@/core/db";
import { OAUTH_KIND } from "@/core/services/mcp/tokens";

/**
 * (T-022 part 3) What the lists show of a connection made without an access code (an access row of kind "oauth"): the assistant as the allow-list recognised it
 * (`OAuthGrant.identity`, never the name the application sent), the end of the access at the latest (`absoluteExpiresAt`), and whether it can still be used
 * (`live`: its grant is not revoked and not past that end, the same test as tokens.ts `oauthRowLive`). Rows of kind "key" are never looked up: a key has no entry here.
 */
export type ConnectionInfo = { identity: string; endsAt: Date; live: boolean };

export async function connectionsOf(rows: readonly { id: string; kind: string }[], now = new Date()): Promise<Map<string, ConnectionInfo>> {
  const ids = rows.filter((r) => r.kind === OAUTH_KIND).map((r) => r.id);
  if (ids.length === 0) return new Map();
  const grants = await prisma.oAuthGrant.findMany({ where: { apiTokenId: { in: ids } }, select: { apiTokenId: true, identity: true, absoluteExpiresAt: true, revokedAt: true } });
  return new Map(grants.map((g) => [g.apiTokenId, { identity: g.identity, endsAt: g.absoluteExpiresAt, live: !g.revokedAt && g.absoluteExpiresAt.getTime() > now.getTime() }]));
}
