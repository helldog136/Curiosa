import crypto from "node:crypto";
import { prisma } from "@/core/db";
import type { ClientMeta } from "./clientMeta";

/**
 * REGISTERED OAUTH CLIENTS (RFC 7591, T-022). A registration only writes a row: the client has no power until a signed-in person approves it (next part).
 * Hence strict bounds:
 *  - a client never approved is deleted after 24 hours;
 *  - at most 200 clients never approved: at the cap the OLDEST one is evicted (never a refusal: an attacker filling the table cannot block honest registrations);
 *  - a client approved then unused for 90 days, with no live grant left, is deleted;
 *  - `client_id`: 128 random bits.
 */
export const MAX_UNAPPROVED = 200;
export const UNAPPROVED_TTL_MS = 24 * 60 * 60_000;
export const APPROVED_IDLE_MS = 90 * 24 * 60 * 60_000;

/** Deletes the expired clients (see above). Returns how many. */
export async function sweepClients(now = Date.now()): Promise<number> {
  const stale = await prisma.oAuthClient.deleteMany({ where: { approvedAt: null, createdAt: { lt: new Date(now - UNAPPROVED_TTL_MS) } } });
  const idle = await prisma.oAuthClient.findMany({ where: { approvedAt: { not: null } }, select: { id: true, approvedAt: true, lastUsedAt: true } });
  const old = idle.filter((c) => (c.lastUsedAt ?? c.approvedAt!).getTime() < now - APPROVED_IDLE_MS).map((c) => c.id);
  let gone = 0;
  if (old.length) {
    const live = new Set((await prisma.oAuthGrant.findMany({ where: { clientId: { in: old }, revokedAt: null, absoluteExpiresAt: { gt: new Date(now) } }, select: { clientId: true } })).map((g) => g.clientId));
    gone = (await prisma.oAuthClient.deleteMany({ where: { id: { in: old.filter((id) => !live.has(id)) } } })).count;
  }
  return stale.count + gone;
}

/** Writes a new client (metadata already checked). Returns its id, the issue time and how many old unapproved clients were evicted to make room. */
export async function registerClient(meta: ClientMeta, now = Date.now()): Promise<{ id: string; issuedAt: number; evicted: number }> {
  await sweepClients(now);
  let evicted = 0;
  const waiting = await prisma.oAuthClient.count({ where: { approvedAt: null } });
  if (waiting >= MAX_UNAPPROVED) {
    const oldest = await prisma.oAuthClient.findMany({ where: { approvedAt: null }, orderBy: { createdAt: "asc" }, take: waiting - MAX_UNAPPROVED + 1, select: { id: true } });
    evicted = (await prisma.oAuthClient.deleteMany({ where: { id: { in: oldest.map((c) => c.id) }, approvedAt: null } })).count;
  }
  const id = crypto.randomBytes(16).toString("base64url");
  const issuedAt = Math.floor(now / 1000);
  await prisma.oAuthClient.create({
    data: { id, kind: "dcr", identity: meta.identity, name: meta.name, redirectUris: JSON.stringify(meta.redirectUris), grantTypes: JSON.stringify(meta.grantTypes), scope: meta.scope, createdAt: new Date(now) },
  });
  return { id, issuedAt, evicted };
}
