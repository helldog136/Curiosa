import { FONT_MONO, FONT_SANS } from "../skins/tokens";

/**
 * BASE TOKENS of the overlays (core 0.69.0): the value of every `--ov-*` token when no skin says otherwise. ONE table, read by everything that needs a
 * default: the core page, the elements that use `ctx.overlay.tokens`, the skin sheet (for the tokens a skin does not define) and the animation engine.
 * The values are the ones of the default skin shipped with the core (`skins/basic`), so an element looks the same under a skin that forgot a token and
 * with no skin at all. A skin only ever OVERRIDES a value of this table; it never has to repeat it.
 *
 * The four style tokens (`--ov-fg`, `--ov-surface`, `--ov-radius`, `--ov-border`) are NOT here: they come from the common style (tokens.ts) and their
 * values are unchanged. Neither are the five the core derives from the skin's own surface and text (`--ov-surface-soft`, `--ov-surface-solid`, `--ov-fg-on-light`,
 * `--ov-fg-on-dark`, `--ov-outline`: skinSheet.ts `skinColors`).
 *
 * Pure (no database, no Next).
 */
export const BASE_ACCENT = "#e8a23b";

export const BASE_TOKENS: Readonly<Record<string, string>> = Object.freeze({
  "--ov-accent": BASE_ACCENT,
  "--ov-accent-fg": "#111111",
  "--ov-accent-2": "var(--ov-accent)",
  "--ov-celebrate": "var(--ov-fg)",
  "--ov-muted": "color-mix(in srgb, var(--ov-fg) 78%, transparent)",
  "--ov-bar-track": "color-mix(in srgb, var(--ov-fg) 20%, transparent)",
  "--ov-danger": "#f87171",
  "--ov-warn": "#fbbf24",
  "--ov-border-width": "1px",
  "--ov-shadow": "none",
  "--ov-text-shadow": "none",
  "--ov-space": "0.7em",
  "--ov-shape-cut": "14px",
  "--ov-surface-image": "none",
  "--ov-font": FONT_SANS,
  "--ov-font-heading": "var(--ov-font)",
  "--ov-font-mono": FONT_MONO,
  "--ov-weight": "400",
  "--ov-weight-heading": "600",
  "--ov-tracking": "0",
  "--ov-heading-transform": "none",
  "--ov-anim": "none",
  "--ov-anim-duration": "0.6s",
});

/**
 * The same base, as the `#rrggbb` the animation engine works in (it draws on a canvas and cannot read `var()`): what it uses for a token the page does not
 * give (animate/spec.ts `base`). `accent2` follows the accent and `celebrate` the text colour when the page gives them neither.
 */
export const BASE_HEX = Object.freeze({ fg: "#ffffff", surface: "#14171c", accent: BASE_ACCENT, danger: "#f87171", warn: "#fbbf24" });

const HEX = /^#[0-9a-f]{6}$/i;

/** The table, with the accent of the site when the person changed it (a valid `#rrggbb`). */
export function baseTokenValues(opts: { accent?: string | null | undefined } = {}): Record<string, string> {
  const v: Record<string, string> = { ...BASE_TOKENS };
  if (opts.accent && HEX.test(opts.accent)) v["--ov-accent"] = opts.accent.toLowerCase();
  return v;
}

/** The CSS layer the base lives in: anything written outside a layer (an element's own `:root`, a skin) wins over it, whatever the specificity. */
export const BASE_LAYER = "ov-base";

/** `@layer ov-base{<selector>{...}}`, optionally without some tokens (those a skin defines). */
export function baseTokensCss(selector = ":root", opts: { accent?: string | null | undefined; skip?: ReadonlySet<string> | readonly string[] } = {}): string {
  const skip = opts.skip ? new Set(opts.skip) : null;
  const decls = Object.entries(baseTokenValues(opts)).filter(([k]) => !skip || !skip.has(k)).map(([k, v]) => `${k}:${v}`);
  return decls.length ? `@layer ${BASE_LAYER}{${selector}{${decls.join(";")}}}` : "";
}
