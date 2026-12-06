import type { CSSProperties } from "react";

/**
 * SITE ANIMATIONS (core 0.58.0): the setting and the pure CSS that reveals blocks while the visitor scrolls and fades the page between two pages. No JavaScript at all.
 * Pure (no database): used by the admin form, the public layout, the server components that mark what may be revealed, and the tests. Documented in docs/SITE-MOTION.md.
 *
 * Three levels. A missing or damaged value is "none": a site that existed before this setting looks exactly as it did. A NEW site gets "soft" from the setup wizard.
 */
export const MOTION_KEY = "site.motion";
export const MOTION_LEVELS = ["none", "soft", "full"] as const;
export type MotionLevel = (typeof MOTION_LEVELS)[number];
/** Existing sites (and any unreadable stored value). */
export const MOTION_DEFAULT: MotionLevel = "none";
/** What the setup wizard writes for a new site. */
export const MOTION_NEW_SITE: MotionLevel = "soft";

export const isMotionLevel = (v: unknown): v is MotionLevel => (MOTION_LEVELS as readonly unknown[]).includes(v);

/** The stored value (anything, possibly damaged by hand or restored from an older backup) as a safe level. */
export function normalizeMotion(raw: unknown): MotionLevel {
  return isMotionLevel(raw) ? raw : MOTION_DEFAULT;
}

/** At most this many siblings are staggered ("full" level only): the fifth card and the next ones start with the fourth. */
export const REVEAL_STAGGER_MAX = 4;

/**
 * The attributes the server puts on something that may be revealed (only when the level is not "none"). `index` is the position among siblings of one block (the stagger).
 * Nothing is hidden by the attribute alone: the sheet below hides nothing in a browser without scroll-driven animations (`@supports`).
 */
export function revealAttrs(index = 0): { "data-reveal": string; style?: CSSProperties } {
  return index > 0 ? { "data-reveal": "", style: { "--rv-i": Math.min(index, REVEAL_STAGGER_MAX) } as CSSProperties } : { "data-reveal": "" };
}

/**
 * The motion tokens and rules of one level, as the text of a `<style>` element. EMPTY for "none": the page then carries no motion byte at all (identity with the site before the setting).
 *
 * - Tokens (on :root): `--dur-reveal` (the reveal, 300 ms soft / 500 ms full: the time a time-based animation of the same level takes, used for the reduced-motion fade of
 *   scripted skins), `--dur-page` (page fade, 150 / 220 ms), `--ease-out`, `--ease-in-out`, `--rv-y` (12 / 24 px), `--rv-end` and `--rv-step` (see below).
 * - Reveal: `animation-timeline: view()` ONLY under `@supports (animation-timeline: view())` and `prefers-reduced-motion: no-preference`. A scroll-driven animation has no clock: the
 *   300 / 500 ms are the tokens, and the equivalent in scroll is the share of the entry range (`--rv-end`: the first 64 px soft / 96 px full of entry, never more than the whole entry, so a block already partly on screen at load is complete after those pixels; the stagger moves each sibling by `--rv-step` (6 / 10 px), at
 *   most 4 steps). A browser without the feature keeps everything visible: no rule hides anything. Only `opacity` and the individual `translate` property move (never `transform`,
 *   which skins use for hover, never a layout property: no layout shift). `both` keeps the final state: the natural opacity of the element (an expired entry) comes back.
 * - Reduced motion: opacity only (no translation), same timeline. The core sheet cuts every animation under `reduce`; the `!important` rule below is the one exception (more specific).
 *   Every longhand is `!important` there: the `animation` shorthand RESETS `animation-timeline` and `animation-range`, so an important shorthand would wipe a normal range (seen in a real render).
 * - Page: `@view-transition { navigation: auto }` and a cross-fade of 150 / 220 ms. Browsers without it navigate as before.
 */
export function motionCss(level: MotionLevel): string {
  if (level === "none") return "";
  const full = level === "full";
  const [reveal, page, y, end, step] = full ? ["500ms", "220ms", "24px", "96px", "10px"] : ["300ms", "150ms", "12px", "64px", "6px"];
  // The reveal is measured in pixels of entry (never more than the whole entry): a tall block that is already partly on screen at load is complete once its first `--rv-end` pixels show.
  const range = (important: string) => `animation-range:entry calc(var(--rv-i,0)*var(--rv-step)) entry min(100%,calc(var(--rv-end) + var(--rv-i,0)*var(--rv-step)))${important};`;
  return [
    `:root{--dur-reveal:${reveal};--dur-page:${page};--ease-out:cubic-bezier(.22,1,.36,1);--ease-in-out:cubic-bezier(.65,0,.35,1);--rv-y:${y};--rv-end:${end};--rv-step:${step}}`,
    `@keyframes cu-reveal{from{opacity:0;translate:0 var(--rv-y)}}`,
    `@keyframes cu-reveal-fade{from{opacity:0}}`,
    `@keyframes cu-page-out{to{opacity:0}}`,
    `@keyframes cu-page-in{from{opacity:0}}`,
    `@supports (animation-timeline: view()){`,
    `@media screen and (prefers-reduced-motion:no-preference){:root[data-motion] [data-reveal]{animation:cu-reveal var(--ease-out) both;animation-timeline:view();${range("")}}}`,
    `@media screen and (prefers-reduced-motion:reduce){:root[data-motion] [data-reveal]{animation:cu-reveal-fade linear both !important;animation-timeline:view() !important;${range(" !important")}}}`,
    `}`,
    `@view-transition{navigation:auto}`,
    `::view-transition-old(root){animation:cu-page-out var(--dur-page) var(--ease-in-out) both}`,
    `::view-transition-new(root){animation:cu-page-in var(--dur-page) var(--ease-in-out) both}`,
  ].join("\n");
}
