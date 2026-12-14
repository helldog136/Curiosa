/**
 * DASHBOARD: the December invitation to turn on the "Christmas mode" of the site's skin (the PUBLIC site, not the admin).
 *
 * A card is drawn only when ALL of these hold (the pure decision is `festiveSkinInvite`, the server read is `loadFestiveSkinInvite`):
 *  1. the festive period of the admin is on (`festiveFor`, src/core/adminFestive.ts: 1 to 31 December, in the SITE time zone);
 *  2. the ACTIVE skin declares, in its `customize` section, a control of id `noel` and of type `toggle` (presence of the control, never a list of skins);
 *  3. its resolved value (stored value or the skin's default) is off;
 *  4. this browser has not answered "Later" this year (cookie `curiosa_admin_festive_invite`, value = the year, kept until 1 January in the site time zone);
 *  5. the person may open Appearance › Customize (`adminCtx("admin")`): checked by the dashboard (R35) AND by the action, which never trusts the card being hidden.
 *
 * Turning it on (`enableFestiveSkin`) does exactly what the "Save" button of the Customize page does: the full set of effective values, with `noel` on, goes through
 * `saveCustom` (the same checks, the same journal line, only differences from the defaults stored). There is no draft to publish: the preview of that page writes nothing.
 */
import { festiveFor, type FestiveId } from "../adminFestive";
import { dayKey, siteTimezone, zonedToUtc } from "../siteTime";
import type { CustomizeDecl, ToggleControl } from "../skins/customizeSpec";

/** The id a skin gives its Christmas switch (`customize.groups[].controls[]`, type `toggle`, boolean value). */
export const FESTIVE_SKIN_CONTROL = "noel";
/** "Later", for this browser only, until the end of the festive period: the value is the year it was answered in. */
export const FESTIVE_INVITE_COOKIE = "curiosa_admin_festive_invite";

/** The Christmas switch of a skin's customization, or null (absent, or not a toggle). */
export function festiveToggleOf(decl: CustomizeDecl | null | undefined): ToggleControl | null {
  for (const g of decl?.groups ?? []) for (const c of g.controls) if (c.id === FESTIVE_SKIN_CONTROL) return c.type === "toggle" ? c : null;
  return null;
}

/** The year of the site's current day (the festive period never crosses a year). */
const siteYear = (now: Date, timeZone: string): string => dayKey(now, timeZone).slice(0, 4);

/** Has this browser answered "Later" during this year's period? Any other value (absent, a former year, garbage) is no answer. */
export const answeredLater = (cookie: unknown, now: Date, timeZone: string): boolean => typeof cookie === "string" && cookie === siteYear(now, timeZone);

/** The cookie "Later" writes: the year, kept until 1 January 00:00 of the next year on the site's clocks (at least one minute). */
export function laterCookie(now: Date, timeZone: string): { value: string; maxAge: number } {
  const year = siteYear(now, timeZone);
  const end = zonedToUtc(`${String(Number(year) + 1).padStart(4, "0")}-01-01`, "00:00", timeZone);
  const maxAge = end ? Math.ceil((end.getTime() - now.getTime()) / 1000) : 31 * 24 * 3600;
  return { value: year, maxAge: Math.max(60, Math.min(maxAge, 32 * 24 * 3600)) };
}

export type InviteInput = {
  now: Date;
  timeZone: string;
  /** The `customize` section of the ACTIVE skin (null: basic, or a skin without customization). */
  decl: CustomizeDecl | null | undefined;
  /** Its resolved values (`loadResolved(def).resolved.values`, defaults included). */
  values: Record<string, unknown> | null | undefined;
  cookie: unknown;
  /** The person may open Appearance › Customize. */
  allowed: boolean;
};

/** Pure: the festive period the card invites for, or null (no card). */
export function festiveSkinInvite(o: InviteInput): FestiveId | null {
  if (!o.allowed) return null;
  const festive = festiveFor(o.now, o.timeZone);
  if (!festive) return null;
  const ctl = festiveToggleOf(o.decl);
  if (!ctl) return null;
  const value = o.values && Object.hasOwn(o.values, ctl.id) ? o.values[ctl.id] : ctl.default;
  if (value === true) return null;
  if (answeredLater(o.cookie, o.now, o.timeZone)) return null;
  return festive;
}

/** The active skin's definition and resolved customization (null: basic, or a skin that no longer loads). */
async function activeCustomization() {
  const { activeSkinId } = await import("../skins/service");
  const { definitionOf } = await import("../skins/appearanceView");
  const { loadResolved } = await import("../skins/customizeStore");
  const def = await definitionOf(await activeSkinId());
  if (!def?.customize) return null;
  const loaded = await loadResolved(def);
  return loaded ? { def: { id: def.id, version: def.version, customize: def.customize }, ...loaded } : null;
}

/** Server read for the dashboard. `allowed` comes from the page (`canOpen` on the Customize page): without it nothing is read. */
export async function loadFestiveSkinInvite(o: { allowed: boolean; cookie: unknown; now?: Date }): Promise<{ skinId: string; festive: FestiveId } | null> {
  if (!o.allowed) return null;
  const now = o.now ?? new Date();
  const timeZone = await siteTimezone();
  // Cheap checks first: outside December, or after "Later", no skin is read.
  if (!festiveFor(now, timeZone) || answeredLater(o.cookie, now, timeZone)) return null;
  const cur = await activeCustomization();
  if (!cur) return null;
  const festive = festiveSkinInvite({ now, timeZone, decl: cur.def.customize, values: cur.resolved.values, cookie: o.cookie, allowed: true });
  return festive ? { skinId: cur.def.id, festive } : null;
}

export type EnableResult = { ok: true; skinId: string; changed: boolean } | { ok: false; reason: "no-control" | "refused" };

/**
 * Turns the Christmas switch of the ACTIVE skin on, through the same save as the Customize page: every other value stays as it is (the effective ones, so a
 * control renamed by the skin keeps its value), the chosen look stays, only `noel` changes. The caller checks the right (`adminCtx("admin")`).
 */
export async function enableFestiveSkin(actor: string): Promise<EnableResult> {
  const cur = await activeCustomization();
  const ctl = festiveToggleOf(cur?.def.customize);
  if (!cur || !ctl) return { ok: false, reason: "no-control" };
  const { saveCustom } = await import("../skins/customizeStore");
  const values = { ...cur.resolved.values, [ctl.id]: true };
  const r = await saveCustom(cur.def, { values, look: cur.stored?.look ?? null }, { actor });
  return r.ok ? { ok: true, skinId: cur.def.id, changed: r.changed } : { ok: false, reason: "refused" };
}
