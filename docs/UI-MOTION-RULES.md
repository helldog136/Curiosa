# Motion and finish rules

Twelve rules for any CSS that ships with the core, a module or a skin. Part 1 is motion (1 to 7), part 2 is finish (8 to 12). They are written for the person who writes the CSS and for the AI assistants that write it too.

## Scope

- These rules **add to** [SITE-MOTION.md](SITE-MOTION.md) (the **Site animations** setting and its sheet) and to [ERGONOMIE-ADMIN.md](ERGONOMIE-ADMIN.md) (R27 touch targets, R28 keyboard and screen reader). They never replace them: where one of those documents is stricter, it wins.
- Skin limits quoted below are the ones the skin sanitizer enforces (`BOUNDS` in `src/core/skins/allowlist.ts`, see [SKINS.md](SKINS.md)). A rule that is not a skin limit is a style rule: nothing refuses it, the review does.

## Motion

1. **Do not animate what people do hundreds of times a day.** Opening a menu by hand, typing, toggling a switch in a list: an effect on each use turns into delay. Animate the rare, the arriving, the changing.
2. **Ease out, never ease in.** A response must start at once and settle softly. Use the core token `--ease-out` when the page carries it (see SITE-MOTION.md), otherwise the plain `ease-out` keyword. A slow start reads as lag.
3. **Keep durations short.** Press feedback 100 to 160 ms, tooltip 125 to 200 ms, menu 150 to 250 ms, dialog or drawer 200 to 500 ms. Skin limits: a transition lasts at most `BOUNDS.maxTransitionMs`; an animation lasts at most `BOUNDS.maxAnimationMs`; it repeats at most `BOUNDS.maxAnimationIterations` times unless it is `infinite`; an infinite loop turns no faster than `BOUNDS.minLoopMs` per turn (about 3 times a second).
4. **Animate `transform` and `opacity` only.** They do not move the layout. Never write `transition: all`: list the properties. Never start from `scale(0)`: start from 0.9 or more. Skin limit: `scale()` stays between `BOUNDS.minScale` and `BOUNDS.maxScale`.
5. **Start visible, end natural.** Content never starts below 60 % opacity (skin limit: `BOUNDS.minContentOpacity`, also inside `@keyframes`), and the end state of an animation is the normal state of the element, so nothing stays hidden when the animation does not run.
6. **Hover only where hover exists.** Put hover effects under `@media (hover: hover) and (pointer: fine)`. On touch screens nothing may exist only on hover (R27).
7. **Respect reduced motion, and let people stop motion.** Every animation lives under `@media (prefers-reduced-motion: no-preference)`, or is cut under `reduce`. A motion that never ends has a pause (WCAG 2.2.2): hover, focus or a control.

## Finish

8. **Align numbers.** Prices, dates and counters use `font-variant-numeric: tabular-nums`. Never truncate a number or a date.
9. **Keep text and screens comfortable.** Running text is at most `65ch` wide. Input fields are at least 16 px (smaller triggers a zoom on iOS). Full-height blocks use `100dvh`. Never disable zoom (`user-scalable=no`).
10. **Make targets at least 44 px**, as R27 asks. When the visual is smaller, grow the hit area with a pseudo-element.
11. **Test the worst case.** A three-line title, a very long name, 0 items and 100 items. Check layout shift on a slow connection at 390 px and 1440 px.
12. **Check contrast where it is worst.** Text over a gradient or a pattern reaches 4.5:1 at the lightest and the darkest point of the area.

## What the test kit checks

`testsupport/motionContrast.mjs`, run by `tests/core/motion-contrast.test.mjs`, reads the source files of the core (CSS, TS, TSX, JS). It is a probe: "nothing found" is not a proof.

| Rule | Check |
|---|---|
| 7 (reduced motion) | `motion.infinite`: an animation that never stops carries its own guard (`no-preference`, or a reset under `reduce` in the same sheet; Tailwind `motion-safe:` / `motion-reduce:`) |
| 7 (pause) | `motion.pause`: a continuous scroll (marquee, ticker) can be paused on hover or focus, or by a control |
| 12 (contrast) | `contrast.gradientText`: gradient text reaches 4.5:1 at every stop; unknown colours are listed to check by hand |

Known gaps are listed in `tests/motion-contrast-baseline.json`. That list only shrinks: fix a gap, then remove its line. The other rules (1 to 6, 8 to 11) are **not** automatic: the review checks them. The skin limits quoted in rules 3 to 5 are enforced by the skin sanitizer, not by this kit.
