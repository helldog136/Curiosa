import crypto from "node:crypto";
import { prisma } from "@/core/db";
import { getSetting, setSetting } from "@/core/settings";
import { forgetListSeen } from "./listSeen";
import { parseGrants, type Grants, type Scope } from "./access";
import { parseCategoryLevels, serializeCategoryLevels, type AreaLevels } from "./categories";
import { fullPowersIds, personalKeyPowerIds, setFullPowers } from "./fullPowers";
import { INERT_STATE, type OwnerState } from "./ownerCeiling";
import { resolveOwner } from "./ownerResolver";
import { canonicalResource, isOAuthOn, normaliseResource } from "./oauthSwitch";

export type TokenScope = Scope;

const hashOf = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

export async function isMcpEnabled(): Promise<boolean> {
  return (await getSetting<boolean>("mcp.enabled")) ?? true;
}

/**
 * Jetons autorisés à se connecter par adresse secrète (`/api/mcp/<jeton>`) : réglage du cœur, liste d'identifiants de jeton.
 * Désactivé par défaut, jeton par jeton ; pas de colonne en base, donc pas de migration.
 */
const URL_ACCESS_KEY = "mcp.urlTokens";

export async function urlAccessIds(): Promise<string[]> {
  const v = await getSetting<unknown>(URL_ACCESS_KEY);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

export async function isUrlAccessEnabled(id: string): Promise<boolean> {
  return (await urlAccessIds()).includes(id);
}

/** Active ou retire la connexion par adresse secrète d'un jeton. L'appelant vérifie que l'utilisateur est le propriétaire. */
export async function setUrlAccess(id: string, enabled: boolean): Promise<void> {
  // A personal AI never connects by a secret address (core 0.46.0): turning it on for an access that has an owner does nothing.
  if (enabled && (await isPersonalToken(id))) return;
  const ids = await urlAccessIds();
  if (ids.includes(id) === enabled) return;
  await setSetting(URL_ACCESS_KEY, enabled ? [...ids, id] : ids.filter((x) => x !== id));
}

/** Crée un jeton. Le texte en clair n'est renvoyé qu'ici : seul son hash est conservé. */
export async function createToken(name: string, scope: TokenScope, createdBy: string, options: { byUrl?: boolean; grants?: Grants; /** (0.46.0) The user who owns this access (a personal AI): never combined with the secret address. */ ownerId?: string; /** (T-095 part 7) Levels by area: the access is born in the NEW model. Absent: the old model, as before. */ categoryLevels?: AreaLevels } = {}): Promise<string> {
  const token = `vit_${crypto.randomBytes(32).toString("base64url")}`;
  if (options.ownerId && options.byUrl) throw new Error("a personal access cannot use a secret address");
  const row = await prisma.apiToken.create({ data: { name: name.slice(0, 80), hash: hashOf(token), prefix: token.slice(0, 8), scope, createdBy, ...(options.ownerId ? { ownerId: options.ownerId } : {}), ...(options.grants ? { grants: JSON.stringify(options.grants) } : {}), ...(options.categoryLevels ? { categoryLevels: serializeCategoryLevels(options.categoryLevels) } : {}) } });
  if (options.byUrl) await setUrlAccess(row.id, true);
  return token;
}

/** (T-022) Kinds of access rows: "key" (an access code made in the admin, every row before OAuth) and "oauth" (one row per OAuth grant). */
export const KEY_KIND = "key";
export const OAUTH_KIND = "oauth";

/**
 * (T-022) Creates THE access row of one OAuth grant (one row per grant, never per access token). Like a key it carries the owner, the level, the per-action grants and the pause,
 * so the owner's ceiling and every existing check apply unchanged. What makes it NOT a key:
 *  - its `hash` is the SHA-256 of 32 random bytes that are thrown away here: no value exists that `authenticateValue` could ever find (and it refuses kind "oauth" anyway);
 *  - `kind` "oauth", with its `grantId` and `clientId`; the OAuth access tokens (`vio_`) live in their own table (OAuthAccessToken) and are checked by their own function.
 * Name (N5): identity of the client (from the redirect allow-list, never the name the client sent) + owner + a short id of the grant, so that two grants never share a name.
 * The row is CREATED here and never looked up or updated by its name. Returns the row id.
 */
export async function createGrantAccessRow(input: { grantId: string; clientId: string; identity: string; ownerId: string; ownerName: string; scope: TokenScope; grants: Grants; createdBy: string; /** (T-095 part 7) Levels by area (the NEW model); absent: the old model. */ categoryLevels?: AreaLevels }): Promise<string> {
  const short = input.grantId.replace(/[^A-Za-z0-9]/g, "").slice(0, 8);
  const clean = (text: string, max: number) => text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
  let name = `${clean(input.identity, 40)} · ${clean(input.ownerName, 30) || "?"} · ${short}`;
  // A name is never reused (the journal attributes by name): on the rare clash, the full grant id makes it unique.
  if (await prisma.apiToken.findFirst({ where: { name }, select: { id: true } })) name = `${name}-${input.grantId.replace(/[^A-Za-z0-9]/g, "").slice(8, 32)}`;
  const thrownAway = crypto.randomBytes(32);
  const row = await prisma.apiToken.create({
    data: {
      name: name.slice(0, 120), hash: crypto.createHash("sha256").update(thrownAway).digest("hex"), prefix: "oauth", scope: input.scope, createdBy: input.createdBy,
      ownerId: input.ownerId, grants: JSON.stringify(input.grants), kind: OAUTH_KIND, grantId: input.grantId, clientId: input.clientId,
      ...(input.categoryLevels ? { categoryLevels: serializeCategoryLevels(input.categoryLevels) } : {}),
    },
  });
  thrownAway.fill(0);
  return row.id;
}

/** Identifiant d'un jeton à partir de son texte (juste après sa création). */
export async function findTokenId(token: string): Promise<string | null> {
  return (await prisma.apiToken.findUnique({ where: { hash: hashOf(token) }, select: { id: true } }))?.id ?? null;
}

export async function revokeToken(id: string): Promise<void> {
  const now = new Date();
  await prisma.apiToken.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: now } });
  // (T-022) An OAuth access row takes its grant (the refresh family) and every token of it along. Nothing to do for a key (no such rows).
  await revokeOAuthOfAccessRow(id, now);
  await setUrlAccess(id, false);
  await setFullPowers(id, false);
  await forgetListSeen(id);
}

/** (T-022) Revokes the grant of an OAuth access row and all its access and refresh tokens. Idempotent. */
export async function revokeOAuthOfAccessRow(apiTokenId: string, now = new Date(), reason = "revoked"): Promise<void> {
  const grants = await prisma.oAuthGrant.findMany({ where: { apiTokenId }, select: { id: true } });
  await prisma.oAuthGrant.updateMany({ where: { apiTokenId, revokedAt: null }, data: { revokedAt: now, revokedReason: reason } });
  await prisma.oAuthAccessToken.updateMany({ where: { apiTokenId, revokedAt: null }, data: { revokedAt: now } });
  if (grants.length) await prisma.oAuthRefreshToken.updateMany({ where: { grantId: { in: grants.map((g) => g.id) }, revokedAt: null }, data: { revokedAt: now } });
}

export type AuthedToken = {
  id: string; name: string; scope: TokenScope; grants: Grants; /** Full powers (fullPowers.ts): read from the database on every request, like the grants. */ fullPowers: boolean;
  /** (0.46.0) Only for a personal AI: its owner as seen on THIS request (rights, policy, paused...). Absent for an independent access. */
  personal?: OwnerState; ownerId?: string; /** (0.47.0) Coarse ceiling for undeclared module tools (an access that existed before owners were mandatory). */ coarse?: boolean;
  /** (T-022 part 2) Only for an OAuth access: the refusal of access-management tools applies (access.ts, `neverForPersonal`). */ oauth?: boolean;
  /** (T-038) A personal KEY that its owner gave full powers (access.ts, `keyPowers`). */ keyPowers?: boolean;
  /** (T-095 part 3) Levels by area: present ONLY for an access in the new model (`areasOf`). Absent = the old model, exactly as before. */ categoryLevels?: AreaLevels;
};

/**
 * (T-095 part 3) The levels by area of an access row, as `canUse` reads them: nothing at all for a row whose column is null (the OLD model: the object built for it is
 * exactly the one of before), `{ categoryLevels }` otherwise. A stored value that cannot be read gives `{ categoryLevels: {} }`: every area "none" (fail closed).
 */
export function areasOf(row: { categoryLevels?: string | null }): { categoryLevels?: AreaLevels } {
  const levels = parseCategoryLevels(row.categoryLevels);
  return levels === undefined ? {} : { categoryLevels: levels };
}

/** (T-095 part 3) The levels by area stored for an access: `undefined` for the old model (or an unknown or revoked access). */
export async function getTokenCategoryLevels(id: string): Promise<AreaLevels | undefined> {
  const row = await prisma.apiToken.findUnique({ where: { id }, select: { categoryLevels: true, revokedAt: true } });
  return row && !row.revokedAt ? parseCategoryLevels(row.categoryLevels) : undefined;
}

/**
 * (T-095 part 3) Stores the levels by area of an access (`null`: back to the old model). Strict: an unknown area or level throws and nothing is written.
 * No screen and no conversion calls this yet (later parts do, with their own checks and journal lines); the tests use it to put an access in the new model.
 */
export async function saveTokenCategoryLevels(id: string, levels: AreaLevels | null): Promise<void> {
  const value = levels === null ? null : serializeCategoryLevels(levels);
  await prisma.apiToken.updateMany({ where: { id, revokedAt: null }, data: { categoryLevels: value } });
}

/**
 * (T-095 part 4) Writes a conversion to rights by area (`areaConversion.ts`) in ONE statement: the levels and the new exceptions together, and only if the row is still
 * exactly the one the conversion was computed from (not revoked, still in the old model, same scope, same `grants` text, same owner, not legacy). Returns false when
 * nothing was written (the row changed in between, or was converted already). Strict: an unknown area or level throws and nothing is written.
 */
export async function convertTokenToAreas(id: string, from: { scope: string; grants: string; ownerId: string }, levels: AreaLevels, grants: Grants): Promise<boolean> {
  const value = serializeCategoryLevels(levels);
  const done = await prisma.apiToken.updateMany({
    where: { id, revokedAt: null, categoryLevels: null, coarseCeiling: false, scope: from.scope, grants: from.grants, ownerId: from.ownerId },
    data: { categoryLevels: value, grants: JSON.stringify(grants) },
  });
  return done.count === 1;
}

/**
 * (T-095 part 5) Writes new levels by area for an access ALREADY in the new model, in ONE statement, only if the row is still exactly the one the screen was computed
 * from (not revoked, same stored levels, same exceptions, same scope). The exceptions (`grants`) are never touched. Returns false when nothing was written.
 * Strict: an unknown area or level throws and nothing is written.
 */
export async function saveAreaLevelsIfUnchanged(id: string, from: { scope: string; grants: string; categoryLevels: string }, levels: AreaLevels): Promise<boolean> {
  const value = serializeCategoryLevels(levels);
  const done = await prisma.apiToken.updateMany({ where: { id, revokedAt: null, scope: from.scope, grants: from.grants, categoryLevels: from.categoryLevels }, data: { categoryLevels: value } });
  return done.count === 1;
}

/**
 * (T-095 part 6) Writes the exceptions per tool (`grants`) of an access ALREADY in the new model, in ONE statement, only if the row is still exactly the one the editor
 * was computed from (not revoked, same stored levels, same exceptions, same scope). The levels by area are never touched. Returns false when nothing was written.
 */
export async function saveGrantsIfUnchanged(id: string, from: { scope: string; grants: string; categoryLevels: string | null }, grants: Grants): Promise<boolean> {
  const done = await prisma.apiToken.updateMany({ where: { id, revokedAt: null, scope: from.scope, grants: from.grants, categoryLevels: from.categoryLevels }, data: { grants: JSON.stringify(grants) } });
  return done.count === 1;
}

/** Is this access a personal AI (does it belong to a user)? */
export async function isPersonalToken(id: string): Promise<boolean> {
  const row = await prisma.apiToken.findUnique({ where: { id }, select: { ownerId: true } });
  return !!row?.ownerId;
}

/** A personal AI that is NOT a legacy access (`coarseCeiling` off): it follows the site policy for "act without asking" and never holds full powers or a secret address. */
export async function isStrictPersonalToken(id: string): Promise<boolean> {
  const row = await prisma.apiToken.findUnique({ where: { id }, select: { ownerId: true, coarseCeiling: true } });
  return !!row?.ownerId && !row.coarseCeiling;
}

/** The user who owns this access, or null for an independent one (read from the access row). */
export async function ownerOfToken(id: string): Promise<string | null> {
  return (await prisma.apiToken.findUnique({ where: { id }, select: { ownerId: true } }))?.ownerId ?? null;
}

/** The owner of a personal access as seen now, with the access's own pause. Never throws: any failure is an inert owner. */
async function personalState(row: { ownerId: string; pausedAt: Date | null }): Promise<OwnerState> {
  if (row.pausedAt) return INERT_STATE(row.ownerId, "paused");
  return resolveOwner(row.ownerId);
}

const TOKEN_FORMAT = /^vit_[A-Za-z0-9_-]{20,}$/;

/** Authentification par en-tête : `Authorization: Bearer vit_…`. */
export async function authenticate(header: string | null): Promise<AuthedToken | null> {
  const match = /^Bearer (vit_[A-Za-z0-9_-]{20,})$/.exec(header ?? "");
  return match ? authenticateValue(match[1]!, false) : null;
}

/**
 * (0.54.0) The same key, read from the headers the AI products offer for a fixed credential: `Authorization: Bearer vit_…` first, then `x-api-key` and `x-auth-token`
 * (the standard names of the "Request headers" of claude.ai). The value may carry "Bearer " (the product sends it exactly as typed). It is the SAME token: same owner ceiling,
 * pause, revocation and journal. A header that is absent or malformed is ignored (no lookup, nothing said about it); the first well-formed one that is a known token wins.
 * The key is never compared in JavaScript (only its hash is looked up) and never written anywhere.
 */
export const KEY_HEADERS = ["authorization", "x-api-key", "x-auth-token"] as const;
export function credentialsFrom(headers: Headers): string[] {
  const found: string[] = [];
  for (const name of KEY_HEADERS) {
    const raw = headers.get(name);
    if (!raw) continue;
    const match = /^(?:Bearer )?(vit_[A-Za-z0-9_-]{20,})$/.exec(raw.trim());
    // `Authorization` keeps its strict form (the word Bearer is required there); the two others accept the bare key too.
    if (!match || (name === "authorization" && !/^Bearer /.test(raw.trim())) || found.includes(match[1]!)) continue;
    found.push(match[1]!);
  }
  return found;
}
export async function authenticateHeaders(headers: Headers): Promise<AuthedToken | null> {
  for (const key of credentialsFrom(headers)) {
    const token = await authenticateValue(key, false);
    if (token) return token;
  }
  return null;
}

/**
 * Authentification par adresse secrète : le jeton est le dernier segment de `/api/mcp/<jeton>`. Seuls les jetons dont
 * l'administrateur a activé cette option sont acceptés ; un jeton inconnu, mal formé, révoqué ou non autorisé par adresse
 * donne le même résultat (null) : rien ne permet de deviner lequel.
 */
export async function authenticateByUrl(value: string | null): Promise<AuthedToken | null> {
  return value && TOKEN_FORMAT.test(value) ? authenticateValue(value, true) : null;
}

async function authenticateValue(token: string, byUrl: boolean): Promise<AuthedToken | null> {
  const row = await prisma.apiToken.findUnique({ where: { hash: hashOf(token) } });
  // (T-022) Only a KEY is found by its value. An OAuth row has a thrown-away hash anyway; this is the second lock.
  if (!row || row.revokedAt || row.kind !== KEY_KIND) return null;
  // A secret address works only for an access that existed before owners were mandatory (coarseCeiling) or has no owner yet; a new access never has one.
  if (byUrl && ((row.ownerId && !row.coarseCeiling) || !(await isUrlAccessEnabled(row.id)))) return null;
  // Mise à jour discrète : une erreur ici ne doit jamais empêcher la requête.
  prisma.apiToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } }).catch(() => {});
  // Les accès sont relus en base à CHAQUE requête : modifier les droits d'un jeton est immédiat, sans le régénérer.
  const scope: TokenScope = row.scope === "write" ? "write" : "read";
  // A personal AI (0.46.0): never full powers; its owner is resolved on every request (fail closed).
  if (row.ownerId) return { id: row.id, name: row.name, scope, grants: parseGrants(row.grants), fullPowers: row.coarseCeiling && scope === "write" && (await fullPowersIds()).includes(row.id), ownerId: row.ownerId, coarse: row.coarseCeiling, personal: await personalState({ ownerId: row.ownerId, pausedAt: row.pausedAt }), ...(!row.coarseCeiling && scope === "write" && (await personalKeyPowerIds()).has(row.id) ? { keyPowers: true } : {}), ...areasOf(row) };
  return { id: row.id, name: row.name, scope, grants: parseGrants(row.grants), fullPowers: scope === "write" && (await fullPowersIds()).includes(row.id), ...areasOf(row) };
}

/**
 * (T-022 part 2) WHICH CREDENTIAL an MCP request carries, as far as OAuth is concerned. A key request is NEVER changed by this: only a request that carries an
 * OAuth access token (`vio_`) anywhere is looked at.
 *  - "none": no `vio_` at all: the request goes the key way, exactly as before (several keys keep their behaviour: the first known one wins);
 *  - "oauth": exactly `Authorization: Bearer vio_…` and nothing in `x-api-key` / `x-auth-token` (MCP 2025-11-25, "Token Requirements": the header form only);
 *  - "mixed" (review N6): a `vio_` together with any other credential header: refused (RFC 6750 §3.1 `invalid_request`, "uses more than one method to include an access token");
 *  - "misplaced": a lone `vio_` outside `Authorization: Bearer`: never accepted, answered 401 like an unknown token.
 */
export const OAUTH_ACCESS_FORMAT = /^vio_[A-Za-z0-9_-]{20,200}$/;
export type OAuthCredential = { kind: "none" } | { kind: "oauth"; value: string } | { kind: "mixed" } | { kind: "misplaced" };
/** Does this header value CARRY an OAuth access token: "vio_" at the very start of the value, or right after "Bearer " (never as a substring: a key `vit_` may contain "vio_"). */
const startsAsOAuth = (value: string): boolean => /^(?:Bearer\s+)?vio_/i.test(value);
export function oauthCredential(headers: Headers): OAuthCredential {
  const values = KEY_HEADERS.map((name) => (headers.get(name) ?? "").trim());
  if (!values.some(startsAsOAuth)) return { kind: "none" };
  const present = values.filter((v) => v.length > 0).length;
  if (present > 1) return { kind: "mixed" };
  // The scheme name is case-insensitive (RFC 9110 §11.1): "bearer vio_…" is accepted. Keys (`vit_`) keep their strict form of before (credentialsFrom).
  const match = /^Bearer (vio_[A-Za-z0-9_-]{20,200})$/i.exec(values[0]!);
  // A lone `vio_` in x-api-key / x-auth-token, or without the word Bearer: never accepted, answered like an unknown token (401).
  return match ? { kind: "oauth", value: match[1]! } : { kind: "misplaced" };
}

/**
 * (T-022 part 2, review N3) The OAuth access token of `Authorization: Bearer vio_…`. It is NEVER looked up by `authenticateValue` (a key is never paid for by OAuth, and an OAuth
 * row has no usable hash). Every check is made HERE, on this request, in this order: OAuth is on (the owner's switch, `mcp.enabled`, an https SITE_URL); the token is known, not
 * revoked, not expired; its audience is THIS site's MCP address; its grant exists, is the token's, is not revoked and is within its absolute end; the access row is that grant's,
 * kind "oauth", not revoked, with the grant's person as owner. Then the access is built EXACTLY like a personal key (same grants, same owner ceiling re-read now, same pause:
 * a paused access or a lost right answers 403 in server.ts, review N4). `id` is the ACCESS ROW's id: the 120 requests per minute, the per-action rights, the approval
 * setting and the hourly reserves are shared by all the tokens of one grant (condition C4). Null for anything unknown, expired or revoked (server.ts answers 401).
 */
export async function authenticateOAuth(value: string): Promise<AuthedToken | null> {
  if (!OAUTH_ACCESS_FORMAT.test(value)) return null;
  if (!(await isOAuthOn())) return null;
  const now = Date.now();
  const at = await prisma.oAuthAccessToken.findUnique({ where: { hash: hashOf(value) } });
  if (!at || at.revokedAt || at.expiresAt.getTime() <= now) return null;
  const resource = canonicalResource();
  if (!resource || normaliseResource(at.resource) !== resource) return null;
  const grant = await prisma.oAuthGrant.findUnique({ where: { id: at.grantId } });
  if (!grant || grant.revokedAt || grant.absoluteExpiresAt.getTime() <= now || grant.apiTokenId !== at.apiTokenId || normaliseResource(grant.resource) !== resource) return null;
  const row = await prisma.apiToken.findUnique({ where: { id: at.apiTokenId } });
  if (!row || row.revokedAt || row.kind !== OAUTH_KIND || row.grantId !== grant.id || !row.ownerId || row.ownerId !== grant.userId) return null;
  prisma.apiToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date(now) } }).catch(() => {});
  const scope: TokenScope = row.scope === "write" ? "write" : "read";
  return { id: row.id, name: row.name, scope, grants: parseGrants(row.grants), fullPowers: false, ownerId: row.ownerId, coarse: false, oauth: true, personal: await personalState({ ownerId: row.ownerId, pausedAt: row.pausedAt }), ...areasOf(row) };
}

// Limitation de débit en mémoire : 120 requêtes / minute / jeton.
const hits = new Map<string, number[]>();
/** Tests only. */
export function resetRateLimits(): void { hits.clear(); }
export function rateLimited(tokenId: string): boolean {
  const now = Date.now();
  const recent = (hits.get(tokenId) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(tokenId, recent);
  return recent.length > 120;
}

export async function getTokenGrants(id: string): Promise<{ scope: TokenScope; grants: Grants; fullPowers: boolean; personal?: OwnerState; ownerId?: string; coarse?: boolean; oauth?: boolean; keyPowers?: boolean; categoryLevels?: AreaLevels } | null> {
  const row = await prisma.apiToken.findUnique({ where: { id } });
  if (!row || row.revokedAt) return null;
  // (T-022) Every re-read during a tool call, and a request approved later, goes through here: an OAuth row counts only while OAuth is on and its grant is live.
  if (row.kind !== KEY_KIND && !(await oauthRowLive(row))) return null;
  const scope: TokenScope = row.scope === "write" ? "write" : "read";
  if (row.ownerId) return { scope, grants: parseGrants(row.grants), fullPowers: false, ownerId: row.ownerId, coarse: row.coarseCeiling, personal: await personalState({ ownerId: row.ownerId, pausedAt: row.pausedAt }), ...(row.kind === OAUTH_KIND ? { oauth: true } : {}), ...(row.kind === KEY_KIND && !row.coarseCeiling && scope === "write" && (await personalKeyPowerIds()).has(id) ? { keyPowers: true } : {}), ...areasOf(row) };
  return { scope, grants: parseGrants(row.grants), fullPowers: scope === "write" && (await fullPowersIds()).includes(id), ...areasOf(row) };
}

/**
 * (T-132 lot 1) The access of a row exactly as the SERVER sees it on a request (same fields as `authenticateValue` and `authenticateOAuth`): the owner as seen now, the
 * legacy flag, OAuth, personal-key powers, full powers. For the admin screens that SHOW what an access can do: they must read the same ceiling as the real calls, never a
 * bare access without its owner (which skips the ceiling). It reads, never writes; it does not check that the access is live (the callers list live rows).
 */
export type AccessRow = { id: string; scope: string; grants: string | null; kind: string; ownerId: string | null; coarseCeiling: boolean; pausedAt: Date | null; categoryLevels?: string | null };
export async function accessOfRow(row: AccessRow): Promise<Omit<AuthedToken, "id" | "name">> {
  const scope: TokenScope = row.scope === "write" ? "write" : "read";
  if (!row.ownerId) return { scope, grants: parseGrants(row.grants), fullPowers: scope === "write" && (await fullPowersIds()).includes(row.id), ...areasOf(row) };
  const personal = await personalState({ ownerId: row.ownerId, pausedAt: row.pausedAt });
  if (row.kind !== KEY_KIND) return { scope, grants: parseGrants(row.grants), fullPowers: false, ownerId: row.ownerId, coarse: false, oauth: true, personal, ...areasOf(row) };
  return { scope, grants: parseGrants(row.grants), fullPowers: row.coarseCeiling && scope === "write" && (await fullPowersIds()).includes(row.id), ownerId: row.ownerId, coarse: row.coarseCeiling, personal, ...(!row.coarseCeiling && scope === "write" && (await personalKeyPowerIds()).has(row.id) ? { keyPowers: true } : {}), ...areasOf(row) };
}

/** (T-022) An OAuth access row is usable only when: it is kind "oauth" with an owner and a grant, OAuth is on, and that grant is not revoked nor past its absolute end. */
async function oauthRowLive(row: { id: string; kind: string; ownerId: string | null; grantId: string | null }): Promise<boolean> {
  if (row.kind !== OAUTH_KIND || !row.ownerId || !row.grantId) return false;
  if (!(await isOAuthOn())) return false;
  const grant = await prisma.oAuthGrant.findUnique({ where: { id: row.grantId }, select: { apiTokenId: true, revokedAt: true, absoluteExpiresAt: true } });
  return !!grant && grant.apiTokenId === row.id && !grant.revokedAt && grant.absoluteExpiresAt.getTime() > Date.now();
}

/**
 * Sets the LEVEL of an access (scope and grants together). Any level change also turns full powers off: a level is a fresh start, never a level plus leftover powers.
 * (T-095 part 4) For the same reason it puts the access back in the OLD model (`categoryLevels` null): the boxes of a level are computed for the old rule, and areas left
 * from before would otherwise keep allowing what the new level leaves out.
 */
export async function saveTokenLevel(id: string, scope: TokenScope, grants: Grants): Promise<void> {
  await prisma.apiToken.updateMany({ where: { id, revokedAt: null }, data: { scope, grants: JSON.stringify(grants), categoryLevels: null } });
  await setFullPowers(id, false);
}

/**
 * (T-095 part 7) Sets the level of an access that is set BY AREA: scope, levels and exceptions together, from a preset (presets.ts), in one write. Like `saveTokenLevel`
 * it turns full powers off (a level is a fresh start), but the access STAYS in the new model: the levels of the new preset replace the old ones (none is kept by mistake).
 * Written only while the row is still in the new model and not revoked; returns false otherwise (nothing written).
 */
export async function saveTokenPreset(id: string, scope: TokenScope, grants: Grants, levels: AreaLevels): Promise<boolean> {
  const done = await prisma.apiToken.updateMany({ where: { id, revokedAt: null, categoryLevels: { not: null } }, data: { scope, grants: JSON.stringify(grants), categoryLevels: serializeCategoryLevels(levels) } });
  if (done.count !== 1) return false;
  await setFullPowers(id, false);
  return true;
}

export async function saveTokenGrants(id: string, grants: Grants): Promise<void> {
  await prisma.apiToken.updateMany({ where: { id, revokedAt: null }, data: { grants: JSON.stringify(grants) } });
}
