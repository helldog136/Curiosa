// R38 (docs/ERGONOMIE-ADMIN.md), static part of the motion test: every animation or transition of the global CSS uses the motion tokens (one source), lasts 400 ms at
// most, moves only `opacity` and `transform`, never loops (but the waiting indicator), and every @keyframes is covered by `prefers-reduced-motion`.
// LEGACY lists what existed before the tokens: it can only SHRINK (a line that no longer matches fails, a new offender fails). Each entry says why it stays.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const css = fs.readFileSync("src/app/globals.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Flat list of { selector, media, decls } for every rule (the @media chain is kept as text); @keyframes are returned apart. */
function parse(text) {
  const rules = []; const keyframes = new Map();
  const walk = (src, media) => {
    let i = 0;
    while (i < src.length) {
      const open = src.indexOf("{", i);
      if (open < 0) break;
      const head = src.slice(i, open).trim();
      let depth = 1; let j = open + 1;
      while (j < src.length && depth) { if (src[j] === "{") depth++; else if (src[j] === "}") depth--; j++; }
      const body = src.slice(open + 1, j - 1);
      if (/^@media/.test(head) || /^@layer/.test(head) || /^@supports/.test(head)) walk(body, /^@media/.test(head) ? [...media, head] : media);
      else if (/^@keyframes/.test(head)) keyframes.set(head.replace(/^@keyframes\s+/, ""), body);
      else if (!head.startsWith("@")) rules.push({ selector: head, media, decls: [...body.matchAll(/([a-z-]+)\s*:\s*([^;{}]+)(?:;|$)/g)].map((m) => [m[1], m[2].trim()]) });
      i = j;
    }
  };
  walk(text, []);
  return { rules, keyframes };
}
const { rules, keyframes } = parse(css);
const MOTION = /^(animation|animation-duration|animation-name|animation-timing-function|animation-iteration-count|transition|transition-duration|transition-property|transition-timing-function)$/;
const uses = rules.flatMap((r) => r.decls.filter(([p]) => MOTION.test(p)).map(([p, v]) => ({ ...r, prop: p, value: v, key: `${r.selector} { ${p}: ${v} }` })));

/** Written before the tokens (R38 asks for them on what is new; these are moved to the tokens when their area is touched). */
const LEGACY = new Map([
  ["* { animation: none !important }", "the global reduced-motion switch"],
  ["* { transition: none !important }", "the global reduced-motion switch"],
  [":root[data-admin-festive=\"christmas\"] body::before { animation: none }", "turns an animation off"],
  [".curiosa-indeterminate { animation: curiosa-indeterminate 1.3s ease-in-out infinite }", "the waiting indicator: the one loop allowed"],
  [".cookie-tray { animation: cookie-tray-in 360ms cubic-bezier(0.22, 1, 0.36, 1) both }", "public site banner, not the administration"],
  [".cookie-tray[data-closing] { animation: cookie-tray-out 200ms ease-in both }", "public site banner, not the administration"],
  [".shares-seg { transition: flex-basis 0.2s ease-out }", "SharesField bar: moves a width (to be rewritten with its component)"],
  [".shares-row { transition: background-color 0.6s ease-out }", "SharesField row (to be rewritten with its component)"],
  [".shares-row[data-changed] { transition: none }", "turns a transition off"],
  [".shares-range::-webkit-slider-thumb { transition: transform 0.12s }", "SharesField thumb (to be moved to the tokens with its component)"],
  ["[data-accent2] [data-btn=\"primary\"] { transition: filter 0.15s }", "public site accent (to be moved to the tokens)"],
]);

const TOKEN_DUR = /^(var\(--dur-(press|fade|enter|pulse|panel)\)|calc\(var\(--dur-(press|fade|enter|pulse|panel)\) \* (var\(--dur-exit-k\)|\.\d+|0?\.\d+)\))$/;
const TOKEN_EASE = /^var\(--ease-(out|in|io)\)$/;

function problems(u) {
  if (u.value === "none" || /^none\b/.test(u.value)) return [];
  const out = [];
  const words = u.value.replace(/calc\([^)]*\)|var\([^)]*\)|cubic-bezier\([^)]*\)/g, (m) => m.replace(/\s+/g, "")).split(/\s+/);
  const raw = u.value.match(/calc\([^()]*(?:\([^()]*\)[^()]*)*\)|var\(--[a-z-]+\)|cubic-bezier\([^)]*\)|[^\s]+/g) ?? [];
  if (u.prop === "animation" || u.prop === "transition") {
    const durs = raw.filter((w) => /^(\d|\.)/.test(w) && /(ms|s)$/.test(w));
    if (durs.length) out.push(`hard-coded duration ${durs.join(", ")}`);
    if (!raw.some((w) => TOKEN_DUR.test(w))) out.push("no duration token (--dur-*)");
    if (!raw.some((w) => TOKEN_EASE.test(w))) out.push("no easing token (--ease-*)");
    if (/\binfinite\b/.test(u.value)) out.push("loops");
    if (u.prop === "animation") {
      const name = words.find((w) => keyframes.has(w));
      if (!name) out.push("names no known @keyframes");
      else for (const p of [...keyframes.get(name).matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1])) if (!["opacity", "transform"].includes(p)) out.push(`@keyframes ${name} moves ${p}`);
    } else {
      const props = raw.filter((w) => /^[a-z-]+$/.test(w) && !["ease", "linear"].includes(w));
      for (const p of props) if (!["opacity", "transform"].includes(p)) out.push(`transition on ${p}`);
      if (!props.length) out.push("transition without a property (would move everything)");
    }
  }
  if (/duration$/.test(u.prop) && !TOKEN_DUR.test(u.value)) out.push("duration without token");
  if (/timing-function$/.test(u.prop) && !TOKEN_EASE.test(u.value)) out.push("easing without token");
  return out;
}

test("R38: the motion tokens exist, none is above 400 ms, and reduced motion sets every duration to 1 ms", () => {
  const root = rules.filter((r) => r.selector === ":root" && !r.media.length).flatMap((r) => r.decls);
  const reduced = rules.filter((r) => r.selector === ":root" && r.media.some((m) => /prefers-reduced-motion:\s*reduce/.test(m))).flatMap((r) => r.decls);
  const durations = ["press", "fade", "enter", "pulse", "panel"];
  for (const d of durations) {
    const v = root.find(([p]) => p === `--dur-${d}`)?.[1];
    assert.match(v ?? "", /^\d+ms$/, `--dur-${d}`);
    assert.ok(parseInt(v, 10) <= 400, `--dur-${d} is ${v}: 400 ms at most`);
    assert.equal(reduced.find(([p]) => p === `--dur-${d}`)?.[1], "1ms", `--dur-${d} under reduced motion`);
  }
  assert.ok(Number(root.find(([p]) => p === "--dur-exit-k")?.[1]) <= 0.8 && Number(root.find(([p]) => p === "--dur-exit-k")?.[1]) >= 0.7, "an exit lasts 70 to 80 % of the entry");
  for (const e of ["out", "in", "io"]) assert.match(root.find(([p]) => p === `--ease-${e}`)?.[1] ?? "", /^cubic-bezier\(/, `--ease-${e}`);
});

test("R38: every animation and transition outside LEGACY uses the tokens, moves only opacity and transform, and does not loop", () => {
  const bad = uses.filter((u) => !LEGACY.has(u.key)).flatMap((u) => problems(u).map((p) => `${u.key}: ${p}`));
  assert.deepEqual(bad, [], "use var(--dur-*) and var(--ease-*), animate opacity/transform only (do NOT add to LEGACY)");
});

test("R38: LEGACY only shrinks: every entry still exists and is still an offender", () => {
  const keys = new Set(uses.map((u) => u.key));
  for (const [k, why] of LEGACY) {
    assert.ok(why.length > 15, `${k}: say why`);
    assert.ok(keys.has(k), `${k} is gone: remove it from LEGACY`);
  }
});

test("R38: the keyframes are covered by prefers-reduced-motion", () => {
  // The global switch removes every animation and transition under `reduce`...
  assert.ok(rules.some((r) => r.selector === "*" && r.media.some((m) => /prefers-reduced-motion:\s*reduce/.test(m)) && r.decls.some(([p, v]) => p === "animation" && /^none/.test(v))), "the global reduce rule exists");
  assert.ok(rules.some((r) => r.selector === "*" && r.media.some((m) => /prefers-reduced-motion:\s*reduce/.test(m)) && r.decls.some(([p, v]) => p === "transition" && /^none/.test(v))));
  // ...and the new success pulse is written for `no-preference` only (static by default).
  for (const u of uses.filter((x) => x.prop === "animation" && /motion-(pulse|ring)/.test(x.value))) assert.ok(u.media.some((m) => /prefers-reduced-motion:\s*no-preference/.test(m)), `${u.key} must sit in a no-preference block`);
  // every @keyframes is used by a rule (no dead motion)
  const used = new Set(uses.filter((u) => u.prop === "animation").flatMap((u) => u.value.split(/\s+/)));
  for (const name of keyframes.keys()) assert.ok(used.has(name), `@keyframes ${name} is not used`);
});

test("R38: the success pulse is one iteration, at most 5 % bigger, and the ring only fades", () => {
  const pulse = keyframes.get("motion-pulse");
  const scales = [...pulse.matchAll(/scale\(([\d.]+)\)/g)].map((m) => Number(m[1]));
  assert.ok(Math.max(...scales) <= 1.05, `overshoot ${Math.max(...scales)}`);
  assert.ok(/\b1 both\b/.test(uses.find((u) => u.key.startsWith(".motion-pulse[data-pulse] { animation"))?.value ?? ""), "one iteration");
  assert.deepEqual([...keyframes.get("motion-ring").matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]).filter((v, i, a) => a.indexOf(v) === i), ["opacity"]);
});

test("R38: no component writes its own duration or easing inline (style attribute, Tailwind arbitrary value)", () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : /\.(tsx|ts)$/.test(e.name) ? [`${d}/${e.name}`] : []));
  const found = [];
  for (const f of [...walk("src/components/admin"), ...walk("src/app/admin")]) {
    const src = fs.readFileSync(f, "utf8");
    for (const m of src.matchAll(/(?:transition|animation)(?:Duration|TimingFunction)?\s*:\s*["'`][^"'`]*\d(?:ms|s)\b|\bduration-\[|\bease-\[|\bdelay-\[/g)) found.push(`${f}: ${m[0]}`);
  }
  assert.deepEqual(found, [], "use the motion tokens (var(--dur-*), var(--ease-*)) in globals.css");
});

// Tailwind's `transition-colors` / `transition-all` animate colours (or everything) over 150 ms with a curve outside the tokens. In the administration a colour change is
// instant; motion is written in globals.css with the tokens. LEGACY_CLASSES lists the files that still carry one (file -> count): it can only SHRINK.
const LEGACY_CLASSES = new Map([]);
const adminFiles = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? adminFiles(`${d}/${e.name}`) : /\.(tsx|ts)$/.test(e.name) ? [`${d}/${e.name}`] : []));
const classCounts = new Map(
  [...adminFiles("src/components/admin"), ...adminFiles("src/app/admin")]
    .map((f) => [f, (fs.readFileSync(f, "utf8").match(/(?<![\w-])transition-(?:colors|all)(?![\w-])/g) ?? []).length])
    .filter(([, n]) => n > 0),
);

test("R38: the administration code uses neither `transition-colors` nor `transition-all` (LEGACY_CLASSES only shrinks)", () => {
  const bad = [...classCounts].filter(([f, n]) => n > (LEGACY_CLASSES.get(f) ?? 0)).map(([f, n]) => `${f}: ${n}`);
  assert.deepEqual(bad, [], "remove the class (instant colour change) or animate opacity/transform with the tokens in globals.css");
  for (const [f, n] of LEGACY_CLASSES) assert.ok((classCounts.get(f) ?? 0) === n, `${f} has fewer than ${n} now: lower or remove its LEGACY_CLASSES entry`);
});

test("R38: a window leaves with an opacity-only fade of 75 % of the entry, and the exit is wired into ModalWindow", () => {
  const exit = uses.find((u) => u.key.startsWith(".focus-veil[data-closing] { animation"));
  assert.ok(exit, "the exit rule exists");
  assert.deepEqual(problems(exit), []);
  assert.match(exit.value, /calc\(var\(--dur-fade\) \* var\(--dur-exit-k\)\)/);
  assert.deepEqual([...keyframes.get("modal-veil-out").matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]).filter((v, i, a) => a.indexOf(v) === i), ["opacity"]);
  const modal = fs.readFileSync("src/components/admin/ModalWindow.tsx", "utf8");
  assert.match(modal, /leaveWithFade\(veil\.current, realLeave\)/);
  const helper = fs.readFileSync("src/components/admin/modalExit.ts", "utf8");
  assert.match(helper, /prefers-reduced-motion: reduce/, "reduced motion leaves at once");
  assert.ok(Number(helper.match(/EXIT_CEILING_MS = (\d+)/)[1]) <= 400);
});
