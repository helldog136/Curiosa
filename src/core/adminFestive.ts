/**
 * FESTIVE DECORATION OF THE ADMIN: a sober December look (accent colours and a thin garland under the top of the page), a dimension of its own,
 * independent of the light/dark/auto theme. Pure module (no database, no request): the layout reads the site setting, the cookie and the site
 * time zone, and asks `festiveActive` whether `<html data-admin-festive="christmas">` is written.
 *
 * - The period is a NAMED CONSTANT, evaluated with the period logic of the admin kit (`parsePeriod` + `periodContains`, the same rules as a
 *   `period` setting "every year"), on the day of the SITE time zone. Not editable in v1 (R7).
 * - Two switches turn it off: the site setting `admin.festive` ("off" for everyone) and the cookie `curiosa_admin_festive` ("off" for this browser).
 * - Only the EXISTING accent tokens change (`FESTIVE_ACCENTS`); no token is added or removed, and the state tokens (ok, warn, danger) keep their values.
 */
import { parsePeriod, periodContains, type Period } from "./adminkit/values";
import type { AdminScheme, AdminToken } from "./adminTheme";

/** The festive periods, by id, in the stored "every year" format of a `period` setting (`MM-DD/MM-DD`). */
export const FESTIVE_PERIODS = { christmas: "12-01/12-31" } as const;
export type FestiveId = keyof typeof FESTIVE_PERIODS;
export const FESTIVE_IDS = Object.keys(FESTIVE_PERIODS) as FestiveId[];

/** The cookie of the per-person switch (this browser only), like the admin theme. */
export const FESTIVE_COOKIE = "curiosa_admin_festive";
/** The site setting that turns the decoration off for everyone. */
export const FESTIVE_SETTING = "admin.festive";
export const FESTIVE_CHOICES = ["auto", "off"] as const;
export type FestiveChoice = (typeof FESTIVE_CHOICES)[number];

/** A stored or sent choice: "off" only when it says so; anything else (absent, unknown) is the default, "auto". */
export const parseFestivePreference = (v: unknown): FestiveChoice => (v === "off" ? "off" : "auto");

const PARSED: Record<FestiveId, Period> = Object.fromEntries(
  FESTIVE_IDS.map((id) => {
    const r = parsePeriod(FESTIVE_PERIODS[id]);
    if (!r.ok) throw new Error(`festive period ${id}: ${r.reason}`);
    return [id, r.period];
  }),
) as Record<FestiveId, Period>;

const dayFormats = new Map<string, Intl.DateTimeFormat>();
/** Year, month and day of an instant in a time zone (an unknown zone falls back to UTC, never throws). */
function dayIn(now: Date, timeZone: string): { y: number; m: number; d: number } {
  let f = dayFormats.get(timeZone);
  if (!f) {
    try { f = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" }); } catch { f = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", year: "numeric", month: "numeric", day: "numeric" }); }
    if (dayFormats.size > 20) dayFormats.clear();
    dayFormats.set(timeZone, f);
  }
  const o: Record<string, number> = {};
  for (const p of f.formatToParts(now)) if (p.type !== "literal") o[p.type] = Number(p.value);
  return { y: o.year!, m: o.month!, d: o.day! };
}

/** The festive period of this instant, on the day of the site time zone, or null. */
export function festiveFor(now: Date, timeZone: string): FestiveId | null {
  const day = dayIn(now, timeZone);
  return FESTIVE_IDS.find((id) => periodContains(PARSED[id], day)) ?? null;
}

/** What the layout writes on `<html data-admin-festive>`: the period, only if neither the site setting nor this browser's cookie says "off". */
export function festiveActive(o: { now: Date; timeZone: string; site: unknown; cookie: unknown }): FestiveId | null {
  if (parseFestivePreference(o.site) === "off" || parseFestivePreference(o.cookie) === "off") return null;
  return festiveFor(o.now, o.timeZone);
}

/** The tokens a festive period may change: the accent family only. */
export const FESTIVE_TOKENS = ["--cur-accent", "--cur-accent-fg", "--cur-accent-text", "--cur-accent-tint", "--cur-focus"] as const satisfies readonly AdminToken[];

/**
 * Accent values during a festive period. Christmas: a deep frosted blue-green for everything that carries text (buttons, links, active menu item),
 * kept at least 30° of OKLCH hue away from success (green), warning (amber) and error (red) so that an accent never reads as a state; the focus
 * ring is gold (shared palette with the skins), and red only appears in the garland, which carries no text.
 * Every value is tested (tests/core/admin-festive.test.mjs): text 4.5:1 (7:1 for high contrast) on the background, surfaces, tint and hover; accent and focus 3:1.
 */
export const FESTIVE_ACCENTS: Record<FestiveId, Record<AdminScheme, Record<(typeof FESTIVE_TOKENS)[number], string>>> = {
  christmas: {
    light: { "--cur-accent": "#0a5878", "--cur-accent-fg": "#ffffff", "--cur-accent-text": "#094c68", "--cur-accent-tint": "#e0eef4", "--cur-focus": "#8a5a00" },
    dark: { "--cur-accent": "#63bbdb", "--cur-accent-fg": "#111111", "--cur-accent-text": "#96d2ea", "--cur-accent-tint": "#14303d", "--cur-focus": "#f2c14e" },
  },
};
