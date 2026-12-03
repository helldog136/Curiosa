/**
 * RATE LIMITS OF THE OAUTH ENDPOINTS (T-022): sliding windows in memory, per process (one site = one process, like the 120 requests per minute of an access, tokens.ts).
 * The key is built by the caller: the visitor's address comes from `clientIp` (right-most untrusted hop of X-Forwarded-For, CURIOSA_TRUSTED_PROXIES), never the first one.
 * Bounded: at most MAX_KEYS keys are kept; the oldest ones go first.
 */
const MAX_KEYS = 10_000;
const store = ((globalThis as unknown as { curiosaOAuthHits?: Map<string, number[]> }).curiosaOAuthHits ??= new Map<string, number[]>());

export const LIMITS = {
  /** /register: per address and hour. The users of claude.ai share 160.79.104.0/21, so this is not lower. */
  register: { max: 60, windowMs: 60 * 60_000 },
  /** Registration journal lines, for the whole site and per hour: the base journal is never purged. */
  registerJournal: { max: 30, windowMs: 60 * 60_000 },
  /** /token: per address and minute. */
  token: { max: 30, windowMs: 60_000 },
  /** /revoke: per address and minute. */
  revoke: { max: 30, windowMs: 60_000 },
  /** /authorize: per address and minute (note §8). */
  authorize: { max: 60, windowMs: 60_000 },
  /** /token: failed exchanges per (client, address), 10 minutes (note §15 point 11: never per client alone, so nobody can lock out a public client). */
  tokenFailures: { max: 10, windowMs: 10 * 60_000 },
  /** Fetches of one client metadata document (CIMD), per minute. */
  cimd: { max: 10, windowMs: 60_000 },
} as const;

/** Counts one hit for `key` and says whether it is over the limit. */
export function overLimit(key: string, limit: { max: number; windowMs: number }, now = Date.now()): boolean {
  const recent = (store.get(key) ?? []).filter((t) => now - t < limit.windowMs);
  recent.push(now);
  store.delete(key);
  store.set(key, recent);
  if (store.size > MAX_KEYS) store.delete(store.keys().next().value!);
  return recent.length > limit.max;
}

/** How many hits `key` has in the window, without counting one more. */
export function recentHits(key: string, windowMs: number, now = Date.now()): number {
  return (store.get(key) ?? []).filter((t) => now - t < windowMs).length;
}

/** Tests only. */
export function resetOAuthLimits(): void { store.clear(); }
