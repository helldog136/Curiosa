import crypto from "node:crypto";
import { prisma } from "@/core/db";
import { revokeAccess } from "@/core/personalAi/revoke";
import { expirePendingOfToken } from "@/core/maintenance/requests";
import { KEY_KIND } from "@/core/services/mcp/tokens";
import { oauthSwitchedOn, setOAuthEnabled } from "@/core/services/mcp/oauthSwitch";
import { assistantFor, oauthJournal } from "./journal";

/**
 * REVOCATION OF OAUTH ACCESSES (T-022).
 *  - `revokePresentedToken`: what /revoke does (RFC 7009). A token of ANOTHER client is ignored (§2.1); an unknown one is not an error (§2.2). Revoking a refresh token removes
 *    the whole access (the grant, its access and refresh tokens, its access row and that row's pending requests, through `revokeAccess`); revoking an access token removes it alone.
 *  - `revokeAllOAuth`: the emergency exit and the end of a restore. OAuth is switched OFF, every access row that is not a key is revoked (`revokeAccess`: its pending requests expire
 *    too), and the OAuth tables are emptied. Keys are never touched. `scripts/oauth-revoke.mjs revoke-all` does the same over SSH, without the site (before a downgrade).
 */
const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
const ACCESS = /^vio_[A-Za-z0-9_-]{20,200}$/;   // the same forms as tokens.ts (OAUTH_ACCESS_FORMAT) and grants.ts
const REFRESH = /^vir_[A-Za-z0-9_-]{20,200}$/;

const nameOf = async (userId: string) => (await prisma.user.findUnique({ where: { id: userId }, select: { name: true } }))?.name ?? "?";

export async function revokePresentedToken(token: string, clientId: string | null): Promise<boolean> {
  if (!clientId) return false;
  if (ACCESS.test(token)) {
    const row = await prisma.oAuthAccessToken.findUnique({ where: { hash: sha256(token) } });
    if (!row || row.revokedAt) return false;
    const grant = await prisma.oAuthGrant.findUnique({ where: { id: row.grantId }, select: { clientId: true, identity: true, userId: true } });
    if (!grant || grant.clientId !== clientId) return false;
    await prisma.oAuthAccessToken.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date() } });
    await oauthJournal("oauth.revoke", `${assistantFor(grant.identity, await nameOf(grant.userId))}: one access token revoked by the application`);
    return true;
  }
  if (REFRESH.test(token)) {
    const row = await prisma.oAuthRefreshToken.findUnique({ where: { hash: sha256(token) } });
    if (!row) return false;
    const grant = await prisma.oAuthGrant.findUnique({ where: { id: row.grantId }, select: { clientId: true, identity: true, apiTokenId: true, revokedAt: true, userId: true } });
    if (!grant || grant.clientId !== clientId || grant.revokedAt) return false;
    await revokeAccess(grant.apiTokenId);
    await oauthJournal("oauth.revoke", `${assistantFor(grant.identity, await nameOf(grant.userId))}: access removed by the application`);
    return true;
  }
  return false;
}

export async function revokeAllOAuth(actor: string): Promise<{ accesses: number; wasOn: boolean }> {
  const wasOn = await oauthSwitchedOn();
  // Written only when it was on: an absent setting already means off (a restore keeps the settings of the backup otherwise unchanged).
  if (wasOn) await setOAuthEnabled(false);
  const rows = await prisma.apiToken.findMany({ where: { kind: { not: KEY_KIND } }, select: { id: true, revokedAt: true } });
  let accesses = 0;
  for (const row of rows) {
    if (row.revokedAt) { await expirePendingOfToken(row.id); continue; }
    await revokeAccess(row.id);
    accesses++;
  }
  await prisma.oAuthAccessToken.deleteMany({});
  await prisma.oAuthRefreshToken.deleteMany({});
  await prisma.oAuthCode.deleteMany({});
  await prisma.oAuthGrant.deleteMany({});
  await prisma.oAuthArm.deleteMany({});
  const clients = (await prisma.oAuthClient.deleteMany({})).count;
  if (wasOn || accesses > 0 || clients > 0) {
    await oauthJournal("oauth.reset", `switched off by ${actor.slice(0, 120)}; ${accesses} access${accesses === 1 ? "" : "es"} removed, ${clients} application${clients === 1 ? "" : "s"} forgotten`);
  }
  return { accesses, wasOn };
}
