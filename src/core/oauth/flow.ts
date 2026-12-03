import crypto from "node:crypto";
import { prisma } from "@/core/db";
import { record } from "@/core/auditRecord";
import { getAuthSecret } from "@/core/secret";
import { ACCOUNT_CONNECT_HREF } from "@/core/adminLinks";
import { resolvePersonalOwner } from "@/core/personalAi/owner";
import { checkPersonalPassword, isAccessLevel, levelsFor, type AccessLevel } from "@/core/personalAi/service";
import { canonicalResource, isOAuthOn, normaliseResource, oauthOrigin, oauthUrls } from "@/core/services/mcp/oauthSwitch";
import { isAllowedCimd, resolveCimdClient } from "./cimd";
import { assistantFor, oauthJournal } from "./journal";
import { LIMITS, overLimit } from "./limits";
import { sameRedirect, type ClientIdentity } from "./redirects";

/**
 * THE APPROVAL OF AN OAUTH CONNECTION (T-022, part 2): the armed window, /authorize, and the person's decision. Pure server logic: the route and the pages only call it.
 *
 *  1. ARM (condition C3, note §16): the person presses "Connect an assistant" on THEIR account page and types their password again (the same check as creating a key).
 *     They choose which assistant they expect (claude.ai, chatgpt.com, a program on this computer). The window lasts 10 minutes, is used ONCE, belongs to that person,
 *     that session (`sessionVersion`: "sign out everywhere" closes it) and that browser (a random `__Host-` cookie; only its SHA-256 is stored). One window per person;
 *     arming again replaces it. One journal line.
 *  2. /authorize (RFC 6749 §4.1.1, RFC 7636, RFC 8707): refused outside a live window of THIS browser. The client and its redirect address are checked FIRST: when either
 *     is wrong, the browser goes to an error page on this site, never to the address (RFC 6749 §4.1.2.1; RFC 9700 §4.11.2, open redirectors). PKCE S256 is required, "plain"
 *     and a missing challenge are refused (OAuth 2.1 draft §4.1.1; MCP 2025-06-18 "Authorization Code Protection"). `resource` must be THIS site's MCP address (RFC 8707 §2;
 *     MCP 2025-06-18 "Resource Parameter Implementation"). `scope` is not used (note §18 point 6: what claude.ai and ChatGPT send is not verified; the screen decides).
 *     The request is kept on the server on the window (one at a time: a second one replaces the first and the screen says so); the browser only carries an opaque id.
 *  3. DECIDE: the signed-in person of that window, in that browser, with the form's anti-forgery value, allows (a level among `levelsFor`, "read" by default, condition
 *     C1; a life of 30, 90 or 365 days, 90 by default) or refuses. The window is consumed atomically either way. Allowing makes a code: 256 random bits, only its SHA-256
 *     stored, valid 60 seconds, used once (RFC 6749 §4.1.2: "a maximum authorization code lifetime of 10 minutes is RECOMMENDED"; we keep 60 s, note §7). The answer
 *     carries `code`, `state` and `iss` (RFC 9207).
 * Specifications read on 2026-12-03: RFC 6749 https://www.rfc-editor.org/rfc/rfc6749 ; RFC 7636 https://www.rfc-editor.org/rfc/rfc7636 ; RFC 9700
 * https://www.rfc-editor.org/rfc/rfc9700 ; RFC 9207 https://www.rfc-editor.org/rfc/rfc9207 ; MCP authorization 2025-06-18
 * https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization (and 2025-11-25, same rules on these points).
 */
export const WINDOW_MS = 10 * 60_000;
export const CODE_MS = 60_000;
export const ARM_COOKIE = "__Host-curiosa-oauth-window";
export const IDENTITIES: readonly ClientIdentity[] = ["claude.ai", "chatgpt.com", "loopback"];
export const LIFETIMES = [30, 90, 365] as const;
export const DEFAULT_DAYS = 90;
export const isIdentity = (v: unknown): v is ClientIdentity => (IDENTITIES as readonly unknown[]).includes(v);

const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
const random = (bytes: number) => crypto.randomBytes(bytes).toString("base64url");
const sameText = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/* ───────────── Clients ───────────── */

export type KnownClient = { id: string; identity: ClientIdentity; name: string; redirectUris: string[]; kind: "dcr" | "cimd" };

/** A registered client (RFC 7591) or an allowed metadata document (CIMD, exact address). Null when unknown. */
export async function findClient(clientId: string): Promise<KnownClient | null> {
  if (!clientId || clientId.length > 200) return null;
  if (isAllowedCimd(clientId)) {
    const r = await resolveCimdClient(clientId);
    return r.ok ? { id: clientId, identity: r.client.identity, name: r.client.name, redirectUris: r.client.redirectUris, kind: "cimd" } : null;
  }
  const row = await prisma.oAuthClient.findUnique({ where: { id: clientId } });
  if (!row || !isIdentity(row.identity)) return null;
  let uris: unknown;
  try { uris = JSON.parse(row.redirectUris); } catch { return null; }
  return Array.isArray(uris) ? { id: row.id, identity: row.identity, name: row.name, redirectUris: uris.filter((u): u is string => typeof u === "string"), kind: "dcr" } : null;
}

/* ───────────── 1. Arm ───────────── */

export type ArmFailure = "off" | "not_allowed" | "password" | "limited" | "identity" | "missing";
export type ArmResult = { ok: true; cookie: string; expiresAt: Date } | { ok: false; reason: ArmFailure };

export async function armWindow(input: { userId: string; sessionVersion: number; identity: unknown; password: unknown }, now = Date.now()): Promise<ArmResult> {
  if (!(await isOAuthOn())) return { ok: false, reason: "off" };
  if (!isIdentity(input.identity)) return { ok: false, reason: "identity" };
  const user = await prisma.user.findUnique({ where: { id: String(input.userId ?? "") }, select: { id: true, email: true, name: true, sessionVersion: true } });
  if (!user) return { ok: false, reason: "missing" };
  if (user.sessionVersion !== input.sessionVersion) return { ok: false, reason: "missing" };
  if (!(await resolvePersonalOwner(user.id)).active) return { ok: false, reason: "not_allowed" };
  const pw = await checkPersonalPassword(user.id, input.password);
  if (pw !== "ok") return { ok: false, reason: pw };
  const cookie = random(32);
  const expiresAt = new Date(now + WINDOW_MS);
  await prisma.oAuthArm.deleteMany({ where: { userId: user.id } });   // one window per person: arming again replaces the previous one
  await prisma.oAuthArm.create({ data: { id: random(16), userId: user.id, sessionVersion: user.sessionVersion, bindingHash: sha256(cookie), identity: input.identity, createdAt: new Date(now), expiresAt } });
  await record({ actor: user.email, kind: "person", action: "oauth.arm", target: `${assistantFor(input.identity, user.name)}: connection window open for 10 minutes` }, { max: { target: 300 } });
  return { ok: true, cookie, expiresAt };
}

/** The value of the window cookie in a `Cookie` header (or null). */
export function armCookieFrom(cookieHeader: string | null): string | null {
  for (const part of (cookieHeader ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === ARM_COOKIE) {
      const v = part.slice(i + 1).trim();
      return /^[A-Za-z0-9_-]{43}$/.test(v) ? v : null;
    }
  }
  return null;
}

async function liveArmByCookie(cookie: string | null, now: number) {
  if (!cookie) return null;
  const arm = await prisma.oAuthArm.findUnique({ where: { bindingHash: sha256(cookie) } });
  return arm && !arm.usedAt && arm.expiresAt.getTime() > now ? arm : null;
}

/* ───────────── 2. /authorize ───────────── */

export type AuthorizeOutcome = { kind: "page"; error: string } | { kind: "client"; url: string } | { kind: "approve"; requestId: string };

/** RFC 6749 §4.1.2.1: an error sent back to the client, once its redirect address is known to be the registered one. Always with `state` and `iss` (RFC 9207). */
export function clientRedirect(redirectUri: string, params: Record<string, string | null | undefined>): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") url.searchParams.set(k, v);
  const issuer = oauthOrigin();
  if (issuer) url.searchParams.set("iss", issuer);
  return url.toString();
}

const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;   // RFC 7636 §4.2: BASE64URL(SHA256(verifier)), always 43 characters

/** What /authorize does with these parameters, for a browser that carries (or not) a window cookie. The gate (switch, Host) is checked by the caller. */
export async function authorizeRequest(query: URLSearchParams, cookieHeader: string | null, ip: string, now = Date.now()): Promise<AuthorizeOutcome> {
  if (overLimit(`authorize:${ip}`, LIMITS.authorize, now)) return { kind: "page", error: "busy" };
  const seen = new Set<string>();
  for (const key of query.keys()) { if (seen.has(key)) return { kind: "page", error: "request" }; seen.add(key); }   // RFC 6749 §3.1: never twice
  const p = (k: string) => query.get(k) ?? "";
  const client = await findClient(p("client_id"));
  if (!client) return { kind: "page", error: "client" };
  const redirectUri = p("redirect_uri");
  if (!redirectUri || !client.redirectUris.some((registered) => sameRedirect(registered, redirectUri))) return { kind: "page", error: "client" };
  const state = p("state");
  if (state.length > 500) return { kind: "page", error: "request" };
  const back = (error: string, description: string): AuthorizeOutcome => ({ kind: "client", url: clientRedirect(redirectUri, { error, error_description: description, state }) });
  if (p("response_type") !== "code") return back("unsupported_response_type", "Only the code flow is supported.");
  if (p("code_challenge_method") !== "S256" || !CHALLENGE.test(p("code_challenge"))) return back("invalid_request", "PKCE with S256 is required.");
  const resource = canonicalResource();
  if (!resource || !p("resource") || normaliseResource(p("resource")) !== resource) return back("invalid_target", "The resource must be this site's MCP address.");
  const arm = await liveArmByCookie(armCookieFrom(cookieHeader), now);
  if (!arm) return { kind: "page", error: "window" };
  if (arm.identity !== client.identity) return { kind: "page", error: "identity" };
  const requestId = random(16);
  const done = await prisma.oAuthArm.updateMany({
    where: { id: arm.id, usedAt: null },
    data: { requestId, clientId: client.id, redirectUri, codeChallenge: p("code_challenge"), state, resource, requestedAt: new Date(now), ...(arm.requestId ? { replaced: { increment: 1 } } : {}) },
  });
  return done.count === 1 ? { kind: "approve", requestId } : { kind: "page", error: "window" };
}

/** The address of the approval page, from SITE_URL only. */
export function approvalUrl(query: { req?: string; error?: string }): string {
  const origin = oauthOrigin() ?? "";
  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v) as [string, string][]).toString();
  return `${origin}${ACCOUNT_CONNECT_HREF}${qs ? `?${qs}` : ""}`;
}

/* ───────────── 3. The approval screen and the decision ───────────── */

/** The anti-forgery value of the form: bound to the request AND to the browser's window cookie (RFC 6749 §10.12; RFC 9700 §4.7). Never stored. */
export function approvalCsrf(requestId: string, cookie: string): string {
  return crypto.createHmac("sha256", getAuthSecret()).update(`oauth-approve\u0000${requestId}\u0000${sha256(cookie)}`).digest("base64url");
}

export type PendingView = {
  requestId: string; identity: ClientIdentity; clientName: string; destinationHost: string; ageSeconds: number; replaced: number;
  levels: AccessLevel[]; csrf: string; firstTime: boolean;
};
export type PendingFailure = "off" | "window" | "not_allowed";

/** The pending request, as the signed-in person may see it on the approval page. Every binding is checked: person, session, browser, live window. */
export async function pendingApproval(input: { userId: string; sessionVersion: number; cookie: string | null; requestId: string }, now = Date.now()): Promise<{ ok: true; view: PendingView } | { ok: false; reason: PendingFailure }> {
  if (!(await isOAuthOn())) return { ok: false, reason: "off" };
  const arm = await boundArm(input, now);
  if (!arm) return { ok: false, reason: "window" };
  const client = await findClient(arm.clientId!);
  if (!client) return { ok: false, reason: "window" };
  const levels = await levelsFor(input.userId);
  if (levels.length === 0) return { ok: false, reason: "not_allowed" };
  const firstTime = (await prisma.oAuthGrant.count({ where: { userId: input.userId, clientId: client.id } })) === 0;
  return {
    ok: true,
    view: {
      requestId: arm.requestId!, identity: client.identity, clientName: client.name, destinationHost: new URL(arm.redirectUri!).hostname,
      ageSeconds: Math.max(0, Math.round((now - (arm.requestedAt?.getTime() ?? now)) / 1000)), replaced: arm.replaced, levels, csrf: approvalCsrf(arm.requestId!, input.cookie!), firstTime,
    },
  };
}

async function boundArm(input: { userId: string; sessionVersion: number; cookie: string | null; requestId: string }, now: number) {
  if (!input.cookie || !/^[A-Za-z0-9_-]{22}$/.test(String(input.requestId ?? ""))) return null;
  const arm = await prisma.oAuthArm.findUnique({ where: { requestId: input.requestId } });
  if (!arm || arm.usedAt || arm.expiresAt.getTime() <= now || !arm.clientId || !arm.redirectUri) return null;
  if (arm.userId !== input.userId || arm.sessionVersion !== input.sessionVersion || !sameText(arm.bindingHash, sha256(input.cookie))) return null;
  const user = await prisma.user.findUnique({ where: { id: input.userId }, select: { sessionVersion: true } });
  return user && user.sessionVersion === input.sessionVersion ? arm : null;
}

export type DecideInput = { userId: string; sessionVersion: number; cookie: string | null; requestId: string; csrf: unknown; allow: boolean; level?: unknown; days?: unknown };
export type DecideResult = { ok: true; redirect: string } | { ok: false; reason: PendingFailure | "csrf" };

/** The person's decision. Consumes the window either way (used once). Allowing writes a code; the access itself is created when the client exchanges it (grants.ts). */
export async function decideRequest(input: DecideInput, now = Date.now()): Promise<DecideResult> {
  if (!(await isOAuthOn())) return { ok: false, reason: "off" };
  const arm = await boundArm(input, now);
  if (!arm) return { ok: false, reason: "window" };
  if (typeof input.csrf !== "string" || !sameText(input.csrf, approvalCsrf(arm.requestId!, input.cookie!))) return { ok: false, reason: "csrf" };
  const consumed = await prisma.oAuthArm.updateMany({ where: { id: arm.id, usedAt: null, requestId: arm.requestId }, data: { usedAt: new Date(now) } });
  if (consumed.count !== 1) return { ok: false, reason: "window" };
  const client = await findClient(arm.clientId!);
  if (!client || !client.redirectUris.some((r) => sameRedirect(r, arm.redirectUri!))) return { ok: false, reason: "window" };
  const user = await prisma.user.findUnique({ where: { id: input.userId }, select: { email: true, name: true } });
  if (!user) return { ok: false, reason: "window" };
  const who = assistantFor(client.identity, user.name);
  if (!input.allow) {
    await oauthJournal("oauth.refuse", `${who}: connection refused`);
    return { ok: true, redirect: clientRedirect(arm.redirectUri!, { error: "access_denied", error_description: "The person refused the connection.", state: arm.state }) };
  }
  // C1: "read" unless the person chose more; never above what they can do now.
  const level: AccessLevel = isAccessLevel(input.level) ? input.level : "read";
  if (!(await levelsFor(input.userId)).includes(level)) return { ok: false, reason: "not_allowed" };
  const days = LIFETIMES.find((d) => String(d) === String(input.days ?? DEFAULT_DAYS)) ?? DEFAULT_DAYS;
  const code = random(32);
  await prisma.oAuthCode.create({
    data: { hash: sha256(code), clientId: client.id, redirectUri: arm.redirectUri!, codeChallenge: arm.codeChallenge!, resource: arm.resource!, scope: "", userId: input.userId, expiresAt: new Date(now + CODE_MS), level, days },
  });
  // A CIMD client has no row yet: one is written now, so that the client can be listed and swept like a registered one.
  await prisma.oAuthClient.upsert({
    where: { id: client.id },
    create: { id: client.id, kind: client.kind, identity: client.identity, name: client.name, redirectUris: JSON.stringify(client.redirectUris), approvedAt: new Date(now), lastUsedAt: new Date(now) },
    update: { lastUsedAt: new Date(now) },
  });
  await prisma.oAuthClient.updateMany({ where: { id: client.id, approvedAt: null }, data: { approvedAt: new Date(now) } });
  await oauthJournal("oauth.approve", `${who}: connection approved (level ${level}, ${days} days)`);
  return { ok: true, redirect: clientRedirect(arm.redirectUri!, { code, state: arm.state }) };
}

/** The addresses an assistant is given at arming time: the MCP address to paste (from SITE_URL only). */
export function mcpAddress(): string | null {
  return oauthUrls()?.resource ?? null;
}
