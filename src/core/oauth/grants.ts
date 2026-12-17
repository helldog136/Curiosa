import crypto from "node:crypto";
import { prisma } from "@/core/db";
import { resolvePersonalOwner } from "@/core/personalAi/owner";
import { isAccessLevel, levelsFor, personalLevelGrants } from "@/core/personalAi/service";
import { revokeAccess } from "@/core/personalAi/revoke";
import { setApprovalMode } from "@/core/maintenance/settings";
import { createGrantAccessRow, OAUTH_KIND, revokeOAuthOfAccessRow } from "@/core/services/mcp/tokens";
import { isOAuthOn, normaliseResource } from "@/core/services/mcp/oauthSwitch";
import { assistantFor, oauthJournal } from "./journal";

/**
 * THE TOKEN ENDPOINT'S TWO GRANTS (T-022, part 2). Public clients only: client authentication "none" (RFC 6749 §2.1, §3.2.1: `client_id` is sent, no secret; a request that
 * tries another method is `invalid_client`, RFC 6749 §5.2).
 *
 * authorization_code (RFC 6749 §4.1.3, RFC 7636 §4.6): the code is known, used ONCE (atomic consumption), not expired (60 s), of THIS client, the `redirect_uri` is IDENTICAL,
 * BASE64URL(SHA256(code_verifier)) equals the challenge (constant-time), `resource` if sent is the code's (RFC 8707 §2.2). A code presented a second time is a replay: the
 * access born from it is revoked (RFC 6749 §4.1.2: "SHOULD revoke (when possible) all tokens previously issued based on that authorization code").
 * Then: ONE access row per grant (kind "oauth", a thrown-away hash, tokens.ts), with the rights of the level chosen on the screen (the same computation as a new key, C5),
 * approval "human" written explicitly (C2: "act without asking" is never set by a consent), a grant whose absolute end is the life chosen on the screen (30/90/365 days).
 *
 * refresh_token (RFC 6749 §6; RFC 9700 §4.14.2, refresh token rotation): the token is known, of THIS client, not revoked, within its sliding end (30 days without use) and the
 * grant's absolute end; the grant, its access row, OAuth, `mcp.enabled` and the owner are live. It is ROTATED: the presented token is used up and a new pair is issued. A token
 * that was ALREADY used is a reuse: the whole family (grant, access row, every token) is revoked at once, with no grace window (review N1; RFC 9700 §4.14.2 "the
 * authorization server cannot determine which party submitted the invalid refresh token, it will revoke the active refresh token"). `scope` is ignored (note §18 point 6).
 *
 * Tokens: 256 random bits each, `vio_` (access, 1 hour) and `vir_` (refresh); only their SHA-256 is stored; they are shown once, in the answer, never journalled.
 */
export const ACCESS_MS = 60 * 60_000;
export const REFRESH_IDLE_MS = 30 * 24 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
const random = (bytes: number) => crypto.randomBytes(bytes).toString("base64url");
const sameText = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

export type TokenAnswer = { status: number; body: Record<string, unknown> };
const fail = (error: string, description: string, status = 400): TokenAnswer => ({ status, body: { error, error_description: description } });
const scopeText = (scope: string) => (scope === "write" ? "mcp:read mcp:write" : "mcp:read");

/** Issues a new access token and a new refresh token for a grant (the refresh one never outlives the grant's absolute end). */
async function issuePair(grant: { id: string; apiTokenId: string; resource: string; scope: string; absoluteExpiresAt: Date }, parentId: string | null, now: number) {
  const access = `vio_${random(32)}`;
  const refresh = `vir_${random(32)}`;
  await prisma.oAuthAccessToken.create({ data: { hash: sha256(access), grantId: grant.id, apiTokenId: grant.apiTokenId, resource: grant.resource, scope: grant.scope, expiresAt: new Date(now + ACCESS_MS) } });
  await prisma.oAuthRefreshToken.create({ data: { hash: sha256(refresh), grantId: grant.id, parentId, resource: grant.resource, scope: grant.scope, expiresAt: new Date(Math.min(now + REFRESH_IDLE_MS, grant.absoluteExpiresAt.getTime())) } });
  return { access_token: access, token_type: "Bearer", expires_in: Math.round(ACCESS_MS / 1000), refresh_token: refresh, scope: scopeText(grant.scope) };
}

/** Revokes a whole family: the grant (with its reason), its tokens, its access row and that row's pending requests. */
export async function revokeFamily(apiTokenId: string, reason: string, now = new Date()): Promise<void> {
  await revokeOAuthOfAccessRow(apiTokenId, now, reason);
  await revokeAccess(apiTokenId);
}

async function personName(userId: string): Promise<string> {
  return (await prisma.user.findUnique({ where: { id: userId }, select: { name: true } }))?.name ?? "?";
}

/** An owner who has LOST the right to a personal access (not merely a locked account): the OAuth access is revoked, not left inert (note §16, point 2). */
const LOST = new Set(["not_allowed", "policy_off", "owner_missing"]);

export async function exchangeCode(params: Map<string, string>, now = Date.now()): Promise<TokenAnswer> {
  const clientId = params.get("client_id") ?? "";
  const code = params.get("code") ?? "";
  const redirectUri = params.get("redirect_uri") ?? "";
  const verifier = params.get("code_verifier") ?? "";
  if (!clientId || !code || !redirectUri || !verifier) return fail("invalid_request", "client_id, code, redirect_uri and code_verifier are required.");
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return fail("invalid_request", "The code_verifier is not valid (RFC 7636).");
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) return fail("invalid_grant", "The code is not valid.");
  const row = await prisma.oAuthCode.findUnique({ where: { hash: sha256(code) } });
  if (!row) return fail("invalid_grant", "The code is not valid.");
  const replay = async () => {
    const again = await prisma.oAuthCode.findUnique({ where: { id: row.id }, select: { grantId: true } });
    const grant = again?.grantId ? await prisma.oAuthGrant.findUnique({ where: { id: again.grantId } }) : null;
    if (grant) {
      await revokeFamily(grant.apiTokenId, "code-replay", new Date(now));
      await oauthJournal("oauth.code.replay", `${assistantFor(grant.identity, await personName(grant.userId))}: a code was used twice, the access is removed`);
    }
    return fail("invalid_grant", "The code is not valid.");
  };
  if (row.usedAt) return replay();
  const consumed = await prisma.oAuthCode.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date(now) } });
  if (consumed.count !== 1) return replay();
  if (row.expiresAt.getTime() <= now || row.clientId !== clientId || row.redirectUri !== redirectUri) return fail("invalid_grant", "The code is not valid.");
  const resource = params.get("resource");
  if (resource !== undefined && normaliseResource(resource) !== normaliseResource(row.resource)) return fail("invalid_target", "The resource is not the one of the code.");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  if (!sameText(challenge, row.codeChallenge)) return fail("invalid_grant", "The code_verifier does not match.");
  if (!(await isOAuthOn())) return fail("invalid_grant", "The code is not valid.");
  const client = await prisma.oAuthClient.findUnique({ where: { id: clientId } });
  const user = await prisma.user.findUnique({ where: { id: row.userId }, select: { id: true, email: true, name: true } });
  if (!client || !user || !(await resolvePersonalOwner(user.id)).active) return fail("invalid_grant", "The code is not valid.");
  const level = isAccessLevel(row.level) ? row.level : "read";
  if (!(await levelsFor(user.id)).includes(level)) return fail("invalid_grant", "The person may no longer give this level.");
  // (T-095 part 7) By area, exactly like a new key of the same level (`categoryLevels` absent only if the preset could not be kept: the old model, as before).
  const { scope, grants, categoryLevels } = await personalLevelGrants(user.id, level);
  const grantId = random(16);
  const apiTokenId = await createGrantAccessRow({ grantId, clientId, identity: client.identity, ownerId: user.id, ownerName: user.name, scope, grants, createdBy: user.email, ...(categoryLevels ? { categoryLevels } : {}) });
  await setApprovalMode(apiTokenId, "human");   // C2: always "ask me first" at birth (it is also the default of a new id); only the admin can change it later, as for a key
  const grant = await prisma.oAuthGrant.create({
    data: { id: grantId, clientId, apiTokenId, userId: user.id, identity: client.identity, resource: row.resource, scope, createdAt: new Date(now), absoluteExpiresAt: new Date(now + row.days * DAY_MS) },
  });
  await prisma.oAuthCode.update({ where: { id: row.id }, data: { grantId } });
  await prisma.oAuthClient.update({ where: { id: clientId }, data: { lastUsedAt: new Date(now) } });
  const answer = await issuePair(grant, null, now);
  await oauthJournal("oauth.grant", `${assistantFor(client.identity, user.name)}: connected (level ${level}, ends in ${row.days} days)`);
  return { status: 200, body: answer };
}

export async function refreshGrant(params: Map<string, string>, now = Date.now()): Promise<TokenAnswer> {
  const clientId = params.get("client_id") ?? "";
  const presented = params.get("refresh_token") ?? "";
  if (!clientId || !presented) return fail("invalid_request", "client_id and refresh_token are required.");
  if (!/^vir_[A-Za-z0-9_-]{20,200}$/.test(presented)) return fail("invalid_grant", "The refresh token is not valid.");
  const row = await prisma.oAuthRefreshToken.findUnique({ where: { hash: sha256(presented) } });
  if (!row) return fail("invalid_grant", "The refresh token is not valid.");
  const grant = await prisma.oAuthGrant.findUnique({ where: { id: row.grantId } });
  if (!grant || grant.clientId !== clientId || grant.revokedAt || row.revokedAt) return fail("invalid_grant", "The refresh token is not valid.");
  const who = assistantFor(grant.identity, await personName(grant.userId));
  const reuse = async () => {
    await revokeFamily(grant.apiTokenId, "reuse", new Date(now));
    await oauthJournal("oauth.refresh.reuse", `${who}: a used refresh token came back, the access is removed`);
    return fail("invalid_grant", "The refresh token is not valid.");
  };
  if (row.usedAt) return reuse();
  if (row.expiresAt.getTime() <= now || grant.absoluteExpiresAt.getTime() <= now) return fail("invalid_grant", "The connection has ended. Connect the assistant again.");
  const resource = params.get("resource");
  if (resource !== undefined && normaliseResource(resource) !== normaliseResource(grant.resource)) return fail("invalid_target", "The resource is not the one of this connection.");
  if (!(await isOAuthOn())) return fail("invalid_grant", "The refresh token is not valid.");
  const access = await prisma.apiToken.findUnique({ where: { id: grant.apiTokenId } });
  if (!access || access.revokedAt || access.kind !== OAUTH_KIND || access.grantId !== grant.id || access.ownerId !== grant.userId) return fail("invalid_grant", "The refresh token is not valid.");
  const owner = await resolvePersonalOwner(grant.userId);
  if (!owner.active) {
    if (owner.inert && LOST.has(owner.inert)) {
      await revokeFamily(grant.apiTokenId, "right-lost", new Date(now));
      await oauthJournal("oauth.revoke", `${who}: the person may no longer have an assistant, the access is removed`);
    }
    return fail("invalid_grant", "The refresh token is not valid.");
  }
  const consumed = await prisma.oAuthRefreshToken.updateMany({ where: { id: row.id, usedAt: null, revokedAt: null }, data: { usedAt: new Date(now) } });
  if (consumed.count !== 1) return reuse();
  await prisma.oAuthGrant.update({ where: { id: grant.id }, data: { lastRefreshAt: new Date(now) } });
  await prisma.oAuthClient.updateMany({ where: { id: clientId }, data: { lastUsedAt: new Date(now) } });
  const answer = await issuePair(grant, row.id, now);
  // One line per access and per day: a client refreshes every hour, and the base journal is never purged.
  await oauthJournal("oauth.refresh", `${who}: connection renewed`, `refresh:${grant.id}`, DAY_MS);
  return { status: 200, body: answer };
}
