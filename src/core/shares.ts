/**
 * Field `kind: "shares"` of an `adminForm` (core 0.57.0): a split in whole percents, the total always 100, linked sliders. Pure rules (no DOM, no React, no disk), so that the
 * field, the server action of a module and the tests all use the same code.
 *
 * The value is a JSON text `{"<id>": <integer>, …}` (the ids of the items given to the field, 0 to 100 each, 100 in total), posted under the field's `name`.
 *
 * The rules (T-039 specification, section 2):
 *  - whole numbers only, 0 to 100, and the sum is ALWAYS 100;
 *  - moving one share to `v`: `v` is capped at `100 - (sum of the locked shares of the others)`; the rest is spread over the UNLOCKED others in proportion to their current
 *    values (all at 0: equal shares), by the largest remainder; a locked share never moves;
 *  - "split evenly": the unlocked items share `100 - (sum of the locks)` equally.
 */
export type ShareValues = Record<string, number>;
/** The locked ids: a Set, a list of ids, or a map `{ id: true }`. */
export type ShareLocks = ReadonlySet<string> | readonly string[] | Record<string, boolean>;

/** The share above which one item appears more often than all the others together. */
export const SHARES_DOMINANT = 50;
/** An item may be shown at most this often (the total, in percent). */
export const SHARES_TOTAL = 100;

const has = (values: object, id: string): boolean => Object.prototype.hasOwnProperty.call(values, id);
const at = (values: Record<string, number>, id: string): number => values[id] ?? 0;
const locked = (locks: ShareLocks | undefined): Set<string> =>
  !locks ? new Set() : locks instanceof Set ? new Set(locks) : Array.isArray(locks) ? new Set(locks as string[]) : new Set(Object.keys(locks).filter((k) => (locks as Record<string, boolean>)[k]));

/**
 * Spreads `total` (a whole number) over `weights` in proportion, in whole numbers, by the largest remainder (ties: the earlier item first). All weights at 0 (or none positive):
 * equal shares. The result always sums to `total`.
 */
export function splitTotal(total: number, weights: readonly number[]): number[] {
  const n = weights.length;
  if (!n) return [];
  const t = Math.max(0, Math.round(total));
  const w = weights.map((x) => (Number.isFinite(x) && x > 0 ? x : 0));
  const sum = w.reduce((a, b) => a + b, 0);
  const raw = w.map((x) => (sum > 0 ? (t * x) / sum : t / n));
  const base = raw.map(Math.floor);
  const left = t - base.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f || a.i - b.i);
  for (let k = 0; k < left; k++) { const o = order[k]; if (o) base[o.i] = (base[o.i] ?? 0) + 1; }
  return base;
}

/** The sum of the locked shares of every item except `except`. */
export function lockedTotal(values: ShareValues, locks: ShareLocks | undefined, except?: string): number {
  const l = locked(locks);
  let t = 0;
  for (const id of Object.keys(values)) if (l.has(id) && id !== except) t += at(values, id);
  return t;
}

/** The highest value `id` can take: 100 minus the locked shares of the others (never below 0). */
export function maxShare(values: ShareValues, locks: ShareLocks | undefined, id: string): number {
  return Math.max(0, SHARES_TOTAL - lockedTotal(values, locks, id));
}

const orderOf = (values: ShareValues, order?: readonly string[]): string[] => (order ? order.filter((id) => has(values, id)) : Object.keys(values));

/**
 * Moves the share of `id` to `v` and spreads the rest over the unlocked others. Returns NEW values (same order); `values` is not changed. The moved `id` is subject to the OTHER locks only (the screen disables a locked slider, but the rule stays usable by a tool that sets a share and locks it). When every
 * other item is locked, `id` takes everything that is left (its slider has nothing to give or take).
 * `order`: the display order of the ids (the tie-breaker of the largest remainder); `Object.keys(values)` by default.
 */
export function moveShare(values: ShareValues, locks: ShareLocks | undefined, id: string, v: number, order?: readonly string[]): ShareValues {
  const ids = orderOf(values, order);
  if (!has(values, id)) return { ...values };
  const l = locked(locks);
  const free = ids.filter((k) => k !== id && !l.has(k));
  const fixed = lockedTotal(values, l, id);
  const cap = Math.max(0, SHARES_TOTAL - fixed);
  let next: number = Number.isFinite(v) ? Math.max(0, Math.min(cap, Math.round(v))) : at(values, id);
  if (!free.length) next = cap;
  const parts = splitTotal(SHARES_TOTAL - next - fixed, free.map((k) => at(values, k)));
  return Object.fromEntries(ids.map((k): [string, number] => [k, k === id ? next : l.has(k) ? at(values, k) : (parts[free.indexOf(k)] ?? 0)]));
}

/** "Split evenly": the unlocked items share `100 - locks` equally (largest remainder, earlier first); locked shares stay. Returns NEW values. */
export function splitEvenly(values: ShareValues, locks: ShareLocks | undefined, order?: readonly string[]): ShareValues {
  const ids = orderOf(values, order);
  const l = locked(locks);
  const free = ids.filter((k) => !l.has(k));
  const parts = splitTotal(SHARES_TOTAL - lockedTotal(values, l), free.map(() => 1));
  return Object.fromEntries(ids.map((k): [string, number] => [k, l.has(k) ? at(values, k) : (parts[free.indexOf(k)] ?? 0)]));
}

/** The ids whose share is NOT locked and could still give or take: false when `id` is the only free one (its slider is then disabled). */
export const canMove = (ids: readonly string[], locks: ShareLocks | undefined, id: string): boolean => {
  const l = locked(locks);
  return !l.has(id) && ids.some((k) => k !== id && !l.has(k));
};

/** Reads the posted text (or an object): `{id: number}` with finite numbers only, `null` when it is not an object at all. Other entries are dropped. */
export function parseShares(raw: unknown): Record<string, number> | null {
  let data: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return null;
    try { data = JSON.parse(raw); } catch { return null; }
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const entries: [string, number][] = [];
  for (const [k, x] of Object.entries(data as Record<string, unknown>)) {
    const n = typeof x === "number" ? x : typeof x === "string" && x.trim() !== "" ? Number(x) : NaN;
    if (Number.isFinite(n) && n >= 0) entries.push([k, n]);
  }
  return Object.fromEntries(entries);
}

/**
 * The shares to use for the items `ids`, from what was saved (`raw`: the JSON text the form posted, or an object).
 *  - absent, invalid or empty: equal shares (34/33/33);
 *  - an id that is no longer in `ids` is dropped and its share goes to the others, in proportion;
 *  - a new id (in `ids`, not in `raw`) arrives at `floor(100 / (n + 1))`, n being how many there were before it, taken from the others in proportion;
 *  - the result is whole numbers, in the order of `ids`, and ALWAYS sums to 100 (largest remainder); a text that is already right comes back unchanged.
 * Locks are a matter of the screen only: they are not saved, so everything here is in proportion.
 */
export function normalizeShares(ids: readonly string[], raw?: unknown): Record<string, number> {
  const list = [...new Set(ids.map(String))];
  if (!list.length) return {};
  const saved = parseShares(raw);
  const known = saved ? list.filter((id) => has(saved, id)) : [];
  if (!saved || !known.length) { const even = splitTotal(SHARES_TOTAL, list.map(() => 1)); return Object.fromEntries(list.map((id, i) => [id, even[i] ?? 0])); }
  let ordered = known;
  let current = splitTotal(SHARES_TOTAL, known.map((id) => at(saved, id)));
  for (const id of list.filter((x) => !known.includes(x))) {
    const arrive = Math.floor(SHARES_TOTAL / (ordered.length + 1));
    current = [...splitTotal(SHARES_TOTAL - arrive, current), arrive];
    ordered = [...ordered, id];
  }
  const placed = Object.fromEntries(ordered.map((id, i) => [id, current[i] ?? 0]));
  return Object.fromEntries(list.map((id) => [id, placed[id] ?? 0]));
}

/** The text posted under the field's name (and the one a module saves): `{"<id>":<integer>,…}` in the order of `ids`. */
export const writeShares = (values: ShareValues, ids?: readonly string[]): string => JSON.stringify(Object.fromEntries((ids ?? Object.keys(values)).filter((k) => has(values, k)).map((k) => [k, at(values, k)])));

/** True when every share is a whole number from 0 to 100 and the total is 100 (the property all the operations keep). */
export const isValidSplit = (values: ShareValues): boolean => {
  const v = Object.values(values);
  return v.every((x) => Number.isInteger(x) && x >= 0 && x <= SHARES_TOTAL) && (v.length === 0 || v.reduce((a, b) => a + b, 0) === SHARES_TOTAL);
};

/** Is the split "equal shares" (no lock, every share within 1 of the others)? Drives the "Equal shares" / "Custom split" line. */
export function isEven(values: ShareValues, locks?: ShareLocks): boolean {
  const l = locked(locks);
  const v = Object.values(values);
  return v.length > 0 && l.size === 0 && Math.max(...v) - Math.min(...v) <= 1;
}

/** The text of the field's checks on one typed percent: the number, or a reason (`range` = not a whole number from 0 to 100; `cap` = above what the locks leave). */
export function readPercent(text: string, cap: number): { ok: true; value: number } | { ok: false; reason: "range" | "cap" } {
  const raw = text.trim();
  if (!/^\d{1,3}$/.test(raw)) return { ok: false, reason: "range" };
  const n = Number(raw);
  if (n > SHARES_TOTAL) return { ok: false, reason: "range" };
  return n > cap ? { ok: false, reason: "cap" } : { ok: true, value: n };
}

/** The sponsor-style palette: 8 hues, then hatches, then dots (24 combinations). `index` -> hue 0 to 7 and pattern 0 (plain), 1 (hatch), 2 (dots). */
export const shareStyle = (index: number): { hue: number; pattern: 0 | 1 | 2 } => ({ hue: index % 8, pattern: (Math.floor(index / 8) % 3) as 0 | 1 | 2 });

/** Does the "40 %" label fit in a bar segment of `value` percent? (Estimated from the width of the bar: the label is 13 px text, a lock adds 17 px.) */
export function labelFits(value: number, barWidth: number, segments: number, isLocked: boolean): boolean {
  if (barWidth <= 0) return value >= 5;
  const usable = Math.max(0, barWidth - 2 - 2 * Math.max(0, segments - 1));
  const width = (usable * value) / SHARES_TOTAL;
  const text = (String(value).length + 2) * 7.5;
  return width >= text + (isLocked ? 17 : 0) + 8;
}
