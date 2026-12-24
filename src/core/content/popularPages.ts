import { statsEnabled, dayOf } from "@/core/stats";
import { prisma } from "@/core/db";
import { pickName } from "@/core/instances";
import { runPage } from "@/core/modules/runtime";
import { getSiteConfig } from "@/core/settings";
import { lookupEntry, resolveSitePath } from "@/core/content/sitePath";
import { withLocale } from "@/core/links";

/** The 404 page offers at most this many pages, each seen at least MIN_VIEWS times over the last WINDOW_DAYS days (anonymous visit counters, stats.ts). */
export const POPULAR_LIMIT = 3;
export const MIN_VIEWS = 3;
export const WINDOW_DAYS = 30;
/** How many candidates are checked (each one must still answer) before giving up: a page that disappeared never takes the place of one that exists. */
const MAX_CANDIDATES = 12;
const CACHE_MS = 10 * 60_000;

export type PopularPage = { href: string; title: string };

/**
 * PURE. Counted paths (`/fr/a`, `/a`) merged by page (the language prefix removed), the home page and pages below the threshold dropped, most viewed first
 * (ties by path, so the answer is stable).
 */
export function rankPages(rows: readonly { key: string; views: number }[], locales: readonly string[], defaultLocale: string, minViews = MIN_VIEWS): { path: string; segments: string[]; views: number }[] {
  const total = new Map<string, number>();
  for (const r of rows) {
    let segments = r.key.split("/").filter(Boolean);
    if (segments.length > 0 && segments[0] !== defaultLocale && locales.includes(segments[0]!)) segments = segments.slice(1);
    if (segments.length === 0) continue;
    const path = "/" + segments.join("/");
    total.set(path, (total.get(path) ?? 0) + r.views);
  }
  return [...total.entries()]
    .filter(([, views]) => views >= minViews)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([path, views]) => ({ path, segments: path.split("/").filter(Boolean), views }));
}

type Candidate = { path: string; segments: string[]; views: number };
const g = globalThis as unknown as { curiosaPopularRanking?: { at: number; list: Candidate[] } };

/** The ranking (paths only, from the counters) is kept 10 minutes; what is shown is never kept: every page is checked again on each display. */
async function ranking(now: Date): Promise<Candidate[]> {
  const hit = g.curiosaPopularRanking;
  if (hit && now.getTime() - hit.at < CACHE_MS) return hit.list;
  const config = await getSiteConfig();
  const from = dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (WINDOW_DAYS - 1)));
  const rows = await prisma.visitDaily.findMany({ where: { kind: "page", day: { gte: from } }, select: { key: true, views: true } });
  const list = rankPages(rows, config.locales, config.defaultLocale).slice(0, MAX_CANDIDATES);
  g.curiosaPopularRanking = { at: now.getTime(), list };
  return list;
}

/**
 * The pages to offer on a 404, for this visitor's language: [] when the statistics are off or nothing qualifies (the 404 is then exactly the usual one).
 * Every candidate is checked as it is NOW, on every display: it must resolve to a page that answers (a list, a PUBLISHED entry, a module page that exists); short links,
 * /go addresses, missing or unpublished entries and anything the visit counters recorded for a page that never existed are dropped. Reads only.
 */
export async function popularPages(locale: string, now = new Date()): Promise<PopularPage[]> {
  if (!(await statsEnabled())) return [];
  const config = await getSiteConfig();
  const list: PopularPage[] = [];
  for (const c of await ranking(now)) {
    if (list.length >= POPULAR_LIMIT) break;
    const title = await titleOf(c.segments, locale, config.defaultLocale);
    if (title) list.push({ href: withLocale(c.path, locale, config.defaultLocale), title });
  }
  return list;
}

/** The title of a page that answers now, or null. */
async function titleOf(segments: string[], locale: string, defaultLocale: string): Promise<string | null> {
  try {
    const r = await resolveSitePath(segments);
    if (r.kind === "list") return pickName(r.active.instance, locale, defaultLocale);
    if (r.kind === "entry") {
      const found = await lookupEntry(r.active.instance, locale, r.slug);
      return found.kind === "found" && found.entry.title ? found.entry.title : null;
    }
    if (r.kind === "module") {
      const page = await runPage(r.active.instance.key, r.segments, locale);
      return page && page.title ? page.title : null;
    }
  } catch { /* a page that cannot be checked is not offered */ }
  return null;
}
