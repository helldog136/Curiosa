/**
 * USAGE STATISTICS, THE SENDER (T-011 part B). Once a week, and only while the person said yes: one POST with the exact message of `buildPayload()`.
 *
 * - Nothing leaves without a yes: every entry point first reads `usageStats.enabled`.
 * - The person never sees a failure: it goes to the server console only. One new try 6 hours later, then the next week.
 * - A restart does not multiply the sends: the next due time is a setting (`stats.next`), not a timer state.
 * - Withdrawing sends one best-effort deletion request (`DELETE`, the code only); the receiver also drops a line 12 weeks after its last send.
 * - The address is a constant; `CURIOSA_STATS_URL` replaces it (tests and a self-hosted receiver), and an EMPTY value turns every send off.
 */
import { getSetting, setSetting, deleteSetting } from "@/core/settings";
import { record } from "@/core/auditRecord";
import { CREDIT_SITE_URL } from "@/core/credit";
import { buildPayload, STATS_ENABLED_KEY, STATS_ID_RE } from "@/core/usageStats";

export const STATS_URL = `${CREDIT_SITE_URL}/m/pulse/ping`;
import { STATS_NEXT_KEY, STATS_TRIES_KEY } from "@/core/usageStatsKeys";
export { STATS_NEXT_KEY, STATS_TRIES_KEY };
export const WEEK_MS = 7 * 24 * 60 * 60_000;
export const FIRST_SEND_MS = 10 * 60_000;
export const RETRY_MS = 6 * 60 * 60_000;
export const SEND_TIMEOUT_MS = 8_000;
export const MAX_BODY_BYTES = 4096;
/** The receiver accepts 60 modules at most; a longer list is cut here so the message is never refused for its size. */
export const MAX_MODULES = 60;

const target = (): string => (process.env.CURIOSA_STATS_URL ?? STATS_URL).trim();

export type SendResult = "sent" | "failed" | "off" | "not-due";

async function post(method: "POST" | "DELETE", body: unknown, fetchImpl: typeof fetch, timeout: number): Promise<boolean> {
  const url = target();
  if (url === "") return false;
  const text = JSON.stringify(body);
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) return false;
  try {
    const res = await fetchImpl(url, { method, headers: { "Content-Type": "application/json", "User-Agent": "curiosa-stats" }, body: text, redirect: "error", signal: AbortSignal.timeout(timeout) });
    return res.ok;
  } catch { return false; }
}

/** Sends the message if the person said yes and the week is due. Never throws. */
export async function sendStatsIfDue(opts: { fetchImpl?: typeof fetch; now?: number } = {}): Promise<SendResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now();
  try {
    if ((await getSetting<boolean>(STATS_ENABLED_KEY)) !== true) return "off";
    const next = await getSetting<number>(STATS_NEXT_KEY);
    if (typeof next === "number" && now < next) return "not-due";
    const payload = await buildPayload();
    payload.modules = payload.modules.slice(0, MAX_MODULES);
    if (await post("POST", payload, fetchImpl, SEND_TIMEOUT_MS)) {
      await setSetting(STATS_NEXT_KEY, now + WEEK_MS);
      await setSetting(STATS_TRIES_KEY, 0);
      await record({ actor: "system:stats", action: "stats.send" });
      return "sent";
    }
    const tries = (await getSetting<number>(STATS_TRIES_KEY)) ?? 0;
    await setSetting(STATS_NEXT_KEY, now + (tries === 0 ? RETRY_MS : WEEK_MS));
    await setSetting(STATS_TRIES_KEY, tries === 0 ? 1 : 0);
    console.error("[stats] send failed, will try again later");
    return "failed";
  } catch (error) {
    console.error("[stats] send failed:", (error as Error)?.message);
    return "failed";
  }
}

/** Best effort: asks the receiver to forget this code. Silent on any failure. */
export async function requestForget(id: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  if (!STATS_ID_RE.test(id)) return false;
  return post("DELETE", { v: 1, id }, fetchImpl, 3_000);
}

/** First send, 10 minutes after the yes. */
export async function scheduleFirstSend(now = Date.now()): Promise<void> {
  await setSetting(STATS_NEXT_KEY, now + FIRST_SEND_MS);
  await setSetting(STATS_TRIES_KEY, 0);
}

export async function clearSchedule(): Promise<void> {
  await deleteSetting(STATS_NEXT_KEY);
  await deleteSetting(STATS_TRIES_KEY);
}
