# Site animations (scroll reveal and page fade)

The **Site animations** setting (Admin › Appearance) makes cards, panels and content blocks of the **public pages** appear softly while the visitor scrolls, and fades the page between two pages. Three levels: **None**, **Soft**, **Full**. **No JavaScript**: the whole feature is one small stylesheet.

| | None | Soft | Full |
|---|---|---|---|
| What the page carries | nothing: the HTML and the CSS are exactly what they were | the sheet below | the sheet below |
| Reveal | none | fade and 12 px rise, 300 ms token | fade and 24 px rise, 500 ms token, siblings staggered (at most 4 steps) |
| Page fade (`@view-transition`) | none | 150 ms | 220 ms |
| Visitor asks for less motion | none | fade only, no movement | fade only, no movement |

- Setting key: `site.motion` (`none`, `soft`, `full`). A missing or unknown value is `none`: **a site that existed before this setting is unchanged, byte for byte**. The setup wizard writes `soft` for a **new** site. A restored backup keeps what it had.
- It is a site-wide setting, not a skin touch-up: it is saved by its own form on the Appearance page (`saveMotion`) and survives a change of skin.
- An AI assistant reads and changes it with `site_settings_get` / `site_settings_set` (argument `animations`), like the other site settings: same approval setting of the access, old value in the journal.

## How it works

1. **Server.** At level soft or full the public layout writes `<html data-motion="soft|full">` and appends the sheet (`motionCss(level)` in `src/core/motionConfig.ts`) to the existing `<style>`, after the skin sheet. At level none **nothing at all** is added: the page is byte for byte the page of before (checked against the previous core build, same data). `Blocks` (public pages only, through its `reveal` prop) and `EntryList` mark what may be revealed with `data-reveal` (and `--rv-i`, the sibling index capped at 4), only when the level is not none. Marked: entry cards (cards and rows, not chips), swatch / download / copy cards, panels (not video panels), Markdown blocks, the long article block, embeds. Never marked: the first block of a page (`reveal="after-first"`), the header, menu, footer, banner, cookie tray, forms, tables, headings. The admin and the overlays never ask for it.
2. **Reveal (CSS).** `animation-timeline: view()` with `animation-range: entry …`, only under `@supports (animation-timeline: view())` and `@media screen and (prefers-reduced-motion: no-preference)`. A scroll-driven animation has no clock, so the durations are tokens (`--dur-reveal`: 300 / 500 ms) and the scroll equivalent is a number of pixels of entry (`--rv-end`: 64 px soft, 96 px full, never more than the whole entry; `--rv-step`: 6 px / 10 px per sibling), so a block already partly on screen at load is complete once its first pixels show. An element already on screen when the page opens is already past its range: shown, no flash. `animation-fill-mode: both` keeps the natural opacity of the element (an expired entry) afterwards. Only `opacity` and the individual `translate` property move, never `transform` (skins use it for hover) and never a layout property: no layout shift.
3. **Reduced motion.** Under `prefers-reduced-motion: reduce` the same timeline runs an **opacity-only** fade (no translation) when the level is not none. The core rule that cuts every animation (`* { animation: none !important }`) stays; the reveal rule is `!important` and more specific, so it is the one exception. At level none nothing is animated, as before.
4. **Page fade.** `@view-transition { navigation: auto }` plus a cross-fade of `--dur-page` (150 / 220 ms) on `::view-transition-old/new(root)`: opacity only. A browser without view transitions navigates as before.
5. **Tokens** (on `:root`, level soft or full only): `--dur-reveal`, `--dur-page`, `--ease-out`, `--ease-in-out`, `--rv-y`, `--rv-end`, `--rv-step`.

## Fallbacks (nothing may stay invisible)

- **A browser without `animation-timeline: view()`**: the `@supports` block is skipped; no rule hides anything (no `opacity: 0` exists outside keyframes). Content is simply visible.
- **No JavaScript**: the feature does not use any, so nothing changes.
- **Printing**: the reveal rules are `screen` only.
- **Not scrollable or end of page**: the end of the range is capped at the whole entry (`min(100%, …)`), so an element fully on screen is complete.
- **Scrolling back up** replays the animation in reverse (the element fades out as it leaves by the bottom edge): inherent to a scroll-driven animation.

## Skins

The sheet is added after the skin sheet and uses `:root[data-motion] [data-reveal]` (0,3,0). A skin must not set `animation` or `opacity` on `[data-reveal]` elements; `transform` and `transition` (hover, float) are untouched and combine with the reveal. Skins that animate on their own keep working.

## Not part of this piece

Hover lift, blurred header and sticky stacked cards (study T-050, later pieces), the skin ceiling `supports.contentMotion`.

See also: [UI-MOTION-RULES.md](UI-MOTION-RULES.md) for the motion and finish rules of any CSS.
