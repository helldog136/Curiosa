import crypto from "node:crypto";
import { prisma } from "../db";
import { getAuthSecret } from "../secret";
import { record } from "../auditRecord";
import { FAILURE_CHAIN_MS, HOUR, LOCK_HOURS, MAX_FAILURES, STRIKES_FORGOTTEN_MS } from "../auth/lockout";

/**
 * FAILED-ATTEMPT LIMITER FOR MODULES — `ctx.api.rateLimit` (no permission: it can only ever touch rows of the calling module).
 *
 * It REUSES the tiers of the sign-in limiter (auth/lockout.ts): MAX_FAILURES wrong attempts in a row block the key for LOCK_HOURS[0] hours, the next series for the
 * next tier (Fibonacci, capped), a pause of more than FAILURE_CHAIN_MS between two failures starts a new series, and STRIKES_FORGOTTEN_MS without a failure lowers the tiers.
 * A block is never permanent. State lives in the `AuthLock` table (survives a restart), under a row key that cannot collide with the sign-in rows (`ip:` / `email:`):
 *   rl:<module id>:<scope>:<HMAC of the key>
 * The module id comes from the core, never from the module, so a module cannot read, count or reset another module's counters nor the sign-in ones. The key the module
 * gives (a code, a fingerprint, anything) is stored only as a keyed hash; the audit line carries the scope, the tier and the end of the block, never the key.
 *
 * `fail` is ONE SQL statement (insert or update with the tier arithmetic in the statement): concurrent failures all count, there is no read-then-write.
 * Call `check` BEFORE looking at the attempt, `fail` when it was wrong, `succeed` when it was right.
 */
export const RATE_SCOPE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
export const RATE_KEY_MAX = 500;

export type RateCheck = { allowed: boolean; retryAfterSec: number };
export type RateFail = RateCheck & { blocked: boolean };
export type RateLimitApi = {
  check(scope: string, key?: string): Promise<RateCheck>;
  fail(scope: string, key?: string): Promise<RateFail>;
  succeed(scope: string, key?: string): Promise<void>;
};

const GLOBAL = "*";
const rowKey = (moduleId: string, scope: string, key: string | undefined): string => {
  if (typeof scope !== "string" || !RATE_SCOPE_RE.test(scope)) throw new TypeError("rateLimit: scope must be 1 to 40 letters, digits, '.', '_' or '-'");
  const k = key === undefined || key === "" ? GLOBAL : key;
  if (typeof k !== "string" || k.length > RATE_KEY_MAX) throw new TypeError(`rateLimit: key must be a string of at most ${RATE_KEY_MAX} characters`);
  const h = crypto.createHmac("sha256", getAuthSecret()).update(`rl|${moduleId}|${scope}|${k}`).digest("hex").slice(0, 32);
  return `rl:${moduleId}:${scope}:${h}`;
};

const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const tierSql = (): string => `CASE (s0 + 1) ${LOCK_HOURS.map((h, i) => `WHEN ${i + 1} THEN ${h}`).join(" ")} ELSE ${LOCK_HOURS[LOCK_HOURS.length - 1]} END`;

/** The single statement behind `fail`. `?` is the row key, the time (ms) is an inlined integer. Old column values are read inside the statement, so two concurrent failures never overwrite each other. */
const failSql = (t: number): string => {
  const N = String(Math.trunc(t));
  const resetAll = `(lastFailureAt IS NOT NULL AND ${N} - lastFailureAt > ${STRIKES_FORGOTTEN_MS})`;
  const resetRun = `(lastFailureAt IS NOT NULL AND ${N} - lastFailureAt > ${FAILURE_CHAIN_MS})`;
  const f0 = `(CASE WHEN ${resetRun} THEN 0 ELSE failures END)`;
  const s0 = `(CASE WHEN ${resetAll} THEN 0 ELSE strikes END)`;
  const trip = `(${f0} + 1 >= ${MAX_FAILURES})`;
  const hours = tierSql().replaceAll("s0", s0);
  return `INSERT INTO AuthLock (key, failures, strikes, lastFailureAt, lockedUntil, updatedAt) VALUES (?, 1, 0, ${N}, NULL, ${N})
ON CONFLICT(key) DO UPDATE SET
  failures = CASE WHEN ${trip} THEN 0 ELSE ${f0} + 1 END,
  strikes = CASE WHEN ${trip} THEN ${s0} + 1 ELSE ${s0} END,
  lockedUntil = CASE WHEN ${trip} THEN ${N} + (${hours}) * ${HOUR} ELSE lockedUntil END,
  lastFailureAt = ${N}, updatedAt = ${N}
RETURNING failures, strikes, lockedUntil`;
};

export function createRateLimit(owner: { moduleId: string }, now: () => number = Date.now): RateLimitApi {
  const { moduleId } = owner;
  const retry = (until: number | null, t: number): RateCheck => (until && until > t ? { allowed: false, retryAfterSec: Math.ceil((until - t) / 1000) } : { allowed: true, retryAfterSec: 0 });
  return {
    async check(scope, key) {
      const row = await prisma.authLock.findUnique({ where: { key: rowKey(moduleId, scope, key) } });
      return retry(row?.lockedUntil ? row.lockedUntil.getTime() : null, now());
    },
    async fail(scope, key) {
      const id = rowKey(moduleId, scope, key);
      const t = now();
      const rows = await prisma.$queryRawUnsafe<{ failures: unknown; strikes: unknown; lockedUntil: unknown }[]>(failSql(t), id);
      const r = rows[0];
      const until = r?.lockedUntil ? num(r.lockedUntil) : null;
      // This failure tripped a tier exactly when the series counter went back to 0.
      const blocked = !!r && num(r.failures) === 0;
      if (blocked) {
        await record({ actor: `module:${moduleId}`, kind: "module", module: moduleId, action: "ratelimit.locked", target: scope, data: { scope, strikes: num(r.strikes), until: new Date(until ?? t).toISOString() } });
      }
      if (Math.random() < 0.02) {
        // Housekeeping: forget this module's idle rows (no block running, nothing for a week).
        // A range on the primary key (key >= prefix AND key < prefix with its last character incremented), not a substr() scan of the whole table.
        const prefix = `rl:${moduleId}:`;
        const end = `${prefix.slice(0, -1)}${String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1)}`;
        await prisma.$executeRawUnsafe(`DELETE FROM AuthLock WHERE key >= ? AND key < ? AND (lockedUntil IS NULL OR lockedUntil < ${Math.trunc(t)}) AND lastFailureAt < ${Math.trunc(t) - STRIKES_FORGOTTEN_MS}`, prefix, end).catch(() => 0);
      }
      return { ...retry(until, t), blocked };
    },
    async succeed(scope, key) {
      await prisma.authLock.deleteMany({ where: { key: rowKey(moduleId, scope, key) } });
    },
  };
}
