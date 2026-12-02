# Site animations (scroll reveal)

The **Site animations** setting (Admin › Appearance) makes cards, panels and content blocks of the **public pages** appear softly while the visitor scrolls. Three levels: **None**, **Soft**, **Full**. Core 0.54.0.

| | None | Soft | Full |
|---|---|---|---|
| What happens | nothing: the markup and the page are exactly what they were | blocks fade in and rise 12 px, 450 ms | blocks fade in and rise 24 px, 750 ms, siblings of one list staggered by 70 ms (at most 4 steps) |

- Setting key: `site.motion` (`none`, `soft`, `full`). A missing or unknown value is `none`: **a site that existed before this setting is unchanged**. The setup wizard writes `soft` for a **new** site. A restored backup keeps what it had.
- It is a site-wide setting, not a skin touch-up: it is saved by its own form on the Appearance page (`saveMotion`) and survives a change of skin.
- Not exposed to AI assistants yet (the MCP site settings tool is a separate piece of work).

## How it works

1. **Server.** `<html data-motion="soft|full">` is written by the public layout (nothing at level none). `Blocks` (public pages only, through its `reveal` prop) and `EntryList` mark what may be revealed with `data-reveal` (and `--rv-i`, the sibling index capped at 4). Marked: entry cards (cards and rows, not chips), swatch / download / copy cards, panels (not video panels), Markdown blocks, the long article block, embeds. Never marked: the first block of a page (`reveal="after-first"`, no delay for the largest paint), the header, menu, footer, banner, cookie tray, forms, tables, headings. The admin (`kit`, admin panels, entry sections) and the overlays never ask for it.
2. **Script.** `/skins/reveal.js` (core, same origin, fingerprinted, immutable, under 1 KB, never inline), loaded at the end of `<body>` only when the level is not none. It shows what is on screen at once without animation, observes the rest with an IntersectionObserver (threshold 10 %, 8 % off the bottom, **once**), and sets `data-motion-js` on `<html>` **last**, inside try/catch.
3. **CSS** (`src/app/globals.css`). An element is hidden only under `html[data-motion-js][data-motion]`, on screen, with `prefers-reduced-motion: no-preference`. State lives in the `data-in` attribute (`0` waiting, empty = animate now, `1` shown at once): React never rewrites an attribute it does not own, unlike a class. The animation is `cu-reveal` (`from` only, `backwards`): it uses `opacity` and the individual `translate` property, **never `transform`** (skins use it for hover), so a card's natural opacity (an expired entry at 60 %) comes back after the animation. No `will-change`, no layout property, no layout shift.

## Fallbacks (nothing may stay invisible)

- No JavaScript, script blocked or not loaded: the flag is never set, nothing is hidden.
- No IntersectionObserver, or an error while installing the observers: the flag is set last, so nothing is hidden.
- `prefers-reduced-motion: reduce`: the script does not set the flag, the CSS rule does not apply, and the core rule that cuts every animation stays on top.
- Printing: nothing is hidden (the rule is `screen` only).
- Focus (Tab) and `#anchor`: the target and its parents are shown at once. Content added later by the page (a search result) is shown at once if on screen, observed like the rest otherwise.
- Safety: 2.5 s after load, if the observer never answered, or if the page scrolled and nothing was revealed, everything is shown.

## Order of the sheets (verified)

The core sheet (`globals.css`, a stylesheet link hoisted by React) comes **before** the layout's inline `<style>` that carries the skin sheet. The reveal rules have a specificity of (0,4,1), above the skin rules (`:root[data-skin="…"] …` is (0,3,0)), so the result does not depend on the order. A skin must not set `animation` or `opacity` on `[data-reveal]` elements; `transform` and `transition` (hover, float) are untouched and combine with the reveal.

## Not part of this piece

Page-to-page transition (`@view-transition`), the skin ceiling `supports.contentMotion`, and the assistant (MCP) exposure.
