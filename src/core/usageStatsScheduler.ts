import { sendStatsIfDue } from "./usageStatsSender";

const EVERY = 10 * 60_000;
const g = globalThis as unknown as { curiosaStatsScheduler?: boolean };

/** One timer per process, never holds the server open. Each tick only reads a setting; it sends only when the person said yes and the week is due. */
export function startStatsScheduler(): void {
  if (g.curiosaStatsScheduler) return;
  g.curiosaStatsScheduler = true;
  setInterval(() => { void sendStatsIfDue(); }, EVERY).unref();
}
