// Motion and gradient text, as automatic checks of the test kit (testsupport/motionContrast.mjs), run on every source file of the core (src/: admin,
// public site, overlays; CSS, TS, TSX, JS):
//   motion.infinite        an infinite animation ships its own reduced-motion guard (no-preference, or stopped under reduce in the same file / class list)
//   motion.pause           a continuous scroll (marquee, ticker) can be paused (WCAG 2.2.2)
//   contrast.gradientText  a gradient text reaches 4.5:1 at both ends against its background; when that cannot be computed from the source, the gap is
//                          `contrast.gradientText.manual`, with its reason (to check by hand), never skipped
// RATCHET: tests/motion-contrast-baseline.json lists the known gaps. A NEW gap fails; a gap that is gone fails until its line is removed; the baseline never grows
// (every key must be one of FIRST_BASELINE, the list recorded when the checks were added). Fix the source, never the baseline.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { scanSource, motionContrastGaps, compareToBaseline, motionRatchetMessages, literalColor, parseCss, MOTION_CHECKS, MOTION_FIX, GRADIENT_TEXT_MIN } from "../../testsupport/motionContrast.mjs";

const { contrast } = await import("@/core/color");
const baseline = JSON.parse(fs.readFileSync("tests/motion-contrast-baseline.json", "utf8"));
const known = baseline.gaps.map((g) => g.key);

/** The baseline as it was recorded with the checks (core 0.60.0). It may only lose keys. */
const FIRST_BASELINE = [
  "motion.infinite src/components/admin/ComposeEditor.tsx #9b49b3",
  "motion.infinite src/components/admin/dashboard/Blocks.tsx #ae4636",
  "motion.pause src/app/globals.css #82240f",
  "contrast.gradientText.manual src/app/globals.css #5ec719",
];

const scan = (text, file) => scanSource(text, file, { contrast });
const checks = (text, file) => scan(text, file).map((g) => g.check).sort();

test("the core sources have no new motion or gradient-text gap (the baseline only shrinks)", async () => {
  const gaps = await motionContrastGaps(".", { contrast });
  const r = compareToBaseline(gaps, known);
  assert.deepEqual(motionRatchetMessages({ fresh: r.fresh, stale: [] }), [], "new gaps: fix the source (do not add them to tests/motion-contrast-baseline.json)");
  assert.deepEqual(motionRatchetMessages({ fresh: [], stale: r.stale }), [], "gaps that are gone: remove their lines from tests/motion-contrast-baseline.json");
  assert.equal(new Set(gaps.map((g) => g.key)).size, gaps.length, "keys are unique");
});

test("the baseline never grows: every key was in the first baseline; each line says where and why", () => {
  assert.ok(Array.isArray(baseline.gaps));
  assert.deepEqual(known.filter((k) => !FIRST_BASELINE.includes(k)), [], "a key that was not in the first baseline is growth: fix the source instead");
  assert.equal(new Set(known).size, known.length, "no duplicate");
  for (const g of baseline.gaps) {
    const check = g.key.split(" ")[0];
    assert.ok(check in MOTION_CHECKS, `${g.key}: unknown check`);
    assert.match(g.at, /^src\/.+:\d+$/, `${g.key}: where it was recorded`);
    assert.ok(g.key.includes(` ${g.at.replace(/:\d+$/, "")} `), `${g.key}: the place names the same file`);
    assert.ok(typeof g.note === "string" && g.note.length > 20, `${g.key}: say what it is${check.endsWith(".manual") ? " and why it cannot be measured" : ""}`);
  }
});

// ── the checks themselves, on invented sources ─────────────────────────────────────────────────────────────────────────────────────────────────
test("motion.infinite (CSS): an infinite animation fails without a guard; no-preference or a reset under reduce in the same file passes", () => {
  assert.deepEqual(checks(".spin { animation: spin 1s linear infinite; }", "a.css"), ["motion.infinite"]);
  assert.deepEqual(checks(".spin { animation-name: spin; animation-iteration-count: infinite; }", "a.css"), ["motion.infinite"]);
  assert.deepEqual(checks("@media (prefers-reduced-motion: no-preference) { .spin { animation: spin 1s linear infinite; } }", "a.css"), []);
  assert.deepEqual(checks(".spin { animation: spin 1s linear infinite; }\n@media (prefers-reduced-motion: reduce) { .spin { animation: none; } }", "a.css"), []);
  assert.deepEqual(checks(".spin { animation: spin 1s infinite; }\n@media (prefers-reduced-motion: reduce) { * { animation: none !important; } }", "a.css"), []);
  assert.deepEqual(checks(".spin { animation: spin 1s infinite; }\n@media (prefers-reduced-motion: reduce) { .other { animation: none; } }", "a.css"), ["motion.infinite"], "a reset of another element does not count");
  assert.deepEqual(checks(".pop { animation: pop 0.3s ease-out 2; }", "a.css"), [], "a finite animation is not concerned");
});

test("motion.infinite (TSX, TS, Tailwind, style objects): the same rule on a source line", () => {
  assert.deepEqual(checks('<span className="h-4 w-4 animate-spin" />', "a.tsx"), ["motion.infinite"]);
  assert.deepEqual(checks('<span className="animate-ping" />', "a.tsx"), ["motion.infinite"]);
  assert.deepEqual(checks('<span className="h-4 w-4 motion-safe:animate-spin" />', "a.tsx"), []);
  assert.deepEqual(checks('const BLOCK = "animate-pulse rounded-xl motion-reduce:animate-none";', "a.ts"), []);
  assert.deepEqual(checks('<div style={{ animation: "glow 2s ease-in-out infinite" }} />', "a.tsx"), ["motion.infinite"]);
  assert.deepEqual(checks('const css = `.x{animation:a 1s infinite}`;', "a.ts"), ["motion.infinite"]);
  assert.deepEqual(checks('const css = `@media (prefers-reduced-motion:no-preference){.x{animation:a 1s infinite}}`;', "a.ts"), []);
  assert.deepEqual(checks('<style>{`.x{animation:a 1s infinite}@media (prefers-reduced-motion:reduce){.x{animation:none}}`}</style>', "a.tsx"), []);
  assert.deepEqual(checks('// the old `.x{animation:a 1s infinite}` is gone', "a.ts"), [], "comments are not code");
  assert.deepEqual(checks('<div className="animate-fade-in" />', "a.tsx"), [], "a custom class that does not loop is not concerned");
});

test("motion.pause: a marquee needs a pause; a pause on hover or focus passes; a small drift is not a scroll", () => {
  const marquee = "@keyframes slide { from { transform: translateX(0); } to { transform: translateX(-100%); } }\n@media (prefers-reduced-motion: no-preference) { .ticker { animation: slide 20s linear infinite; } }";
  assert.deepEqual(checks(marquee, "a.css"), ["motion.pause"]);
  assert.deepEqual(checks(`${marquee}\n.ticker:hover, .ticker:focus-within { animation-play-state: paused; }`, "a.css"), []);
  assert.deepEqual(checks(`${marquee}\n.ticker[data-paused] { animation-play-state: paused; }`, "a.css"), [], "a pause button that sets a state");
  assert.deepEqual(checks("@keyframes drift { 50% { translate: 0 -3px; } }\n@media (prefers-reduced-motion: no-preference) { .badge { animation: drift 9s ease-in-out infinite; } }", "a.css"), []);
  assert.deepEqual(checks('<ul className="motion-safe:animate-[marquee_20s_linear_infinite]" />', "a.tsx"), ["motion.pause"]);
  assert.deepEqual(checks('<ul className="motion-safe:animate-[marquee_20s_linear_infinite] hover:[animation-play-state:paused] focus-within:[animation-play-state:paused]" />', "a.tsx"), []);
});

test("contrast.gradientText: both ends are measured with the contrast of the core; unknown colours or background are listed to check by hand", () => {
  const css = (stops, note = "/* contrast-bg: #ffffff */") => `.title { ${note} background-image: linear-gradient(90deg, ${stops}); -webkit-background-clip: text; background-clip: text; color: transparent; }`;
  assert.deepEqual(checks(css("#1d4ed8, #6d28d9"), "a.css"), [], "two dark ends on white");
  const weak = scan(css("#1d4ed8, #facc15"), "a.css");
  assert.deepEqual(weak.map((g) => g.check), ["contrast.gradientText"], "a yellow end on white");
  assert.match(weak[0].message, /#facc15 = 1\.\d\d:1/);
  assert.ok(contrast("#facc15", "#ffffff") < GRADIENT_TEXT_MIN && contrast("#1d4ed8", "#ffffff") >= GRADIENT_TEXT_MIN, "the reference values come from src/core/color.ts");
  const theme = scan(css("var(--v-accent), var(--v-accent2)"), "a.css");
  assert.deepEqual(theme.map((g) => g.check), ["contrast.gradientText.manual"]);
  assert.match(theme[0].reason, /thème/);
  assert.deepEqual(checks(css("#1d4ed8, #6d28d9", ""), "a.css"), ["contrast.gradientText.manual"], "no background note: to check by hand");
  assert.deepEqual(checks('<h2 className="bg-gradient-to-r from-[#1d4ed8] to-[#6d28d9] bg-clip-text text-transparent" data-contrast-bg="#ffffff">x</h2>', "a.tsx"), []);
  assert.deepEqual(checks('<h2 className="bg-gradient-to-r from-[#1d4ed8] via-[#ffffff] to-[#6d28d9] bg-clip-text text-transparent" data-contrast-bg="#ffffff">x</h2>', "a.tsx"), ["contrast.gradientText"], "a via- stop counts too");
  assert.deepEqual(checks('<h2 className="bg-gradient-to-r from-accent to-accent2 bg-clip-text text-transparent">x</h2>', "a.tsx"), ["contrast.gradientText.manual"]);
  assert.deepEqual(checks('<h2 style={{ backgroundImage: "linear-gradient(#000000, #222222)", WebkitBackgroundClip: "text" }} data-contrast-bg="#ffffff">x</h2>', "a.tsx"), []);
});

test("keys: stable when lines are added above, unique for identical lines, and the messages say what to do in French", () => {
  const one = scan('<i className="animate-spin" />', "a.tsx")[0];
  const moved = scan('\n\n// a comment\n<i className="animate-spin" />', "a.tsx")[0];
  assert.equal(one.key, moved.key);
  assert.notEqual(one.line, moved.line);
  const twice = scan('<i className="animate-spin" />\n<i className="animate-spin" />', "a.tsx");
  assert.deepEqual(twice.map((g) => g.key), [one.key, `${one.key}~2`]);
  const r = compareToBaseline([one], ["motion.pause a.css #000000"]);
  const msgs = motionRatchetMessages(r);
  assert.match(msgs[0], /^NOUVEL écart motion\.infinite .*a\.tsx:1 .*motion-safe/s);
  assert.match(msgs[1], /a disparu : retirez cette ligne/);
  for (const c of Object.keys(MOTION_CHECKS)) assert.ok(MOTION_FIX[c]?.length > 40, `${c}: what to do`);
});

test("helpers: literal colours and the small CSS reader", () => {
  assert.equal(literalColor("#ABC"), "#aabbcc");
  assert.equal(literalColor("white"), "#ffffff");
  assert.equal(literalColor("var(--v-accent)"), null);
  const { rules, keyframes } = parseCss("/* x */\n@media (a) {\n  .b { color: red; animation: k 1s infinite }\n}\n@keyframes k { to { opacity: 0 } }");
  assert.equal(rules.length, 1);
  assert.deepEqual(rules[0].media, ["@media (a)"]);
  assert.deepEqual(rules[0].decls.map((d) => [d.prop, d.line]), [["color", 3], ["animation", 3]]);
  assert.ok(keyframes.has("k"));
});
