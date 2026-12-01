/**
 * USAGE STATISTICS (opt-in, T-011 part A): the choice, the random id and the exact message that WOULD be sent. Nothing is sent by this file.
 *
 * What exists here: one setting (`usageStats.enabled`, see usageStatsKeys.ts), a random id made when the person says yes and erased when they say no (`stats.id`), and `buildPayload()`,
 * the only place that decides what the message holds: `{ v, id, core, modules: [{ id, version }] }`. The preview shown to the person is read from that same object,
 * so what they see is what would leave. The modules listed are the ones that come from the public catalogue: a module from a personal catalogue or an address
 * is never listed (its name could say who the site is). The id is random: not derived from the host, the address, the site name or any account.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "@/core/db";
import { hasRole, type AdminUser } from "@/core/auth/access";
import { record } from "@/core/auditRecord";
import { getSetting, setSetting, deleteSetting } from "@/core/settings";
import { readVersion } from "@/core/updates/service";
import { getCatalogue, moduleOrigin } from "@/core/modules/catalogue";
import { personalIndex } from "@/core/modules/personalCatalogues";
import { clearSchedule, requestForget, scheduleFirstSend } from "@/core/usageStatsSender";

import { STATS_DECIDED_KEY, STATS_ENABLED_KEY, STATS_ID_KEY } from "@/core/usageStatsKeys";
export { STATS_DECIDED_KEY, STATS_ENABLED_KEY, STATS_ID_KEY };

export type StatsPayload = { v: 1; id: string; core: string; modules: { id: string; version: string }[] };
export type StatsState = { enabled: boolean; decided: boolean };

/** A fresh random id: 24 characters, from 18 random bytes. */
export const newStatsId = (): string => randomBytes(18).toString("base64url");
export const STATS_ID_RE = /^[A-Za-z0-9_-]{24}$/;

export async function getStatsState(): Promise<StatsState> {
  return {
    enabled: (await getSetting<boolean>(STATS_ENABLED_KEY).catch(() => undefined)) === true,
    decided: (await getSetting<boolean>(STATS_DECIDED_KEY).catch(() => undefined)) === true,
  };
}

/** The question card is shown to the Administration (who sets the site up) while the question has no answer. Yes or No ends it for good. */
export async function statsQuestionVisible(user: AdminUser): Promise<boolean> {
  if (!hasRole(user, "admin")) return false;
  return !(await getStatsState()).decided;
}

/** The ids and versions of the installed modules that come from the public catalogue. FAIL-CLOSED: if the origin cannot be told, nothing is listed. */
export async function publicCatalogueModules(): Promise<{ id: string; version: string }[]> {
  try {
    const [rows, market, personal] = await Promise.all([prisma.module.findMany({ orderBy: { id: "asc" } }), getCatalogue({ staleOk: true }), personalIndex()]);
    if (!personal) return [];
    return rows
      .filter((r) => !personal.has(r) && moduleOrigin(r, market) === "catalogue")
      .map((r) => ({ id: r.id, version: r.version }));
  } catch { return []; }
}

/** The message, exactly. `id` is the saved id (a fresh one is shown only when none exists yet, as an example of its shape: it is saved when the person says yes). */
export async function buildPayload(opts: { id?: string } = {}): Promise<StatsPayload> {
  const saved = opts.id ?? (await getSetting<string>(STATS_ID_KEY).catch(() => undefined));
  return { v: 1, id: typeof saved === "string" && STATS_ID_RE.test(saved) ? saved : newStatsId(), core: readVersion(), modules: await publicCatalogueModules() };
}

/** Yes: makes the id (if none), turns it on, remembers the answer. */
export async function enableStats(actor: string): Promise<StatsPayload> {
  const existing = await getSetting<string>(STATS_ID_KEY).catch(() => undefined);
  const id = typeof existing === "string" && STATS_ID_RE.test(existing) ? existing : newStatsId();
  await setSetting(STATS_ID_KEY, id);
  await setSetting(STATS_ENABLED_KEY, true);
  await setSetting(STATS_DECIDED_KEY, true);
  await scheduleFirstSend();
  await record({ actor, action: "stats.on" });
  return buildPayload({ id });
}

/** No (or turn off): stops and ERASES the id. A later yes makes a new, unrelated id. */
export async function disableStats(actor: string): Promise<void> {
  const had = await getSetting<string>(STATS_ID_KEY).catch(() => undefined);
  await setSetting(STATS_ENABLED_KEY, false);
  await deleteSetting(STATS_ID_KEY);
  await setSetting(STATS_DECIDED_KEY, true);
  await clearSchedule();
  await record({ actor, action: "stats.off" });
  // Best effort and silent: the receiver also drops the line by itself 12 weeks after the last send.
  if (typeof had === "string") void requestForget(had).catch(() => {});
}
