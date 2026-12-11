// MOTION AND GRADIENT TEXT: three automatic checks of the test kit (core 0.60.0), run on SOURCE files (CSS, TS, TSX, JS), never in a browser.
//
//   motion.infinite        an animation that never stops (`animation: … infinite`, `animation-iteration-count: infinite`, the Tailwind classes
//                          `animate-spin`, `animate-ping`, `animate-pulse`, `animate-bounce`, `animate-[… infinite …]`) ships its own reduced-motion guard:
//                          it is declared under `@media (prefers-reduced-motion: no-preference)` (Tailwind: `motion-safe:`), or the SAME stylesheet / string /
//                          class list stops it under `prefers-reduced-motion: reduce` (`animation: none`, Tailwind `motion-reduce:animate-none`).
//                          A site-wide safety net in another file does not count: the guard travels with the animation, so the piece stays calm when it is
//                          reused on a page that does not load that net (an overlay page, a module page).
//   motion.pause           a continuous scroll (marquee, ticker: an infinite animation whose keyframes move the content across, `translate` of 50 % / 100 px
//                          or more, or a keyframes name such as `marquee`, `ticker`, `crawl`, `scroll`) can be paused (WCAG 2.2.2): a rule
//                          `animation-play-state: paused` on `:hover` / `:focus` / `:focus-within` / a pause state (`[data-paused]`, `.paused`, `[aria-pressed]`),
//                          Tailwind `hover:[animation-play-state:paused]`, or `animationPlayState` driven by a control.
//   contrast.gradientText  a text painted with a gradient (`background-clip: text`, `bg-clip-text`, `WebkitBackgroundClip: "text"`) reaches 4.5:1 at BOTH ends of
//                          the gradient (and at every `via-` stop) against its effective background, measured with the contrast function of the core
//                          (`src/core/color.ts`). The background is read from a `contrast-bg: #rrggbb` note (a CSS comment in the rule, or `data-contrast-bg` /
//                          a comment on the same source line). When the stops are theme variables or the background is unknown, the gap is reported as
//                          `contrast.gradientText.manual` with its reason: to be checked by hand, never skipped in silence.
//
// It is a PROBE, not a proof: a line-based reader for TS/TSX/JS and a small brace parser for CSS. It finds the usual shapes; a ✅ means "nothing found".
//
// The RATCHET (same model as the R33 baseline): `compareToBaseline(gaps, known)` splits the known gaps (tolerated), the NEW ones (fail) and the ones that are
// gone (fail too: remove the line, the baseline only shrinks). A gap key is `<check> <file> #<hash of the source text>`: it does not move when lines are added above.
import fs from "node:fs";
import path from "node:path";
import { register } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { shortHash, compareToBaseline } from "./ergonomics.mjs";

export { compareToBaseline };

export const MOTION_CHECKS = {
  "motion.infinite": "WCAG 2.3.3 / reduced motion",
  "motion.pause": "WCAG 2.2.2",
  "contrast.gradientText": "WCAG 1.4.3",
  "contrast.gradientText.manual": "WCAG 1.4.3 (to check by hand)",
};
export const GRADIENT_TEXT_MIN = 4.5;

const SOURCE_EXT = /\.(css|tsx?|mjs|js)$/;
const NO_PREF = /prefers-reduced-motion\s*:\s*no-preference/i;
const REDUCE = /prefers-reduced-motion\s*:\s*reduce/i;
const SCROLL_NAME = /marquee|ticker|crawl|scroll/i;
const PAUSE_SELECTOR = /:hover|:focus|\[data-paused|\.paused|\[aria-pressed/;
const TW_INFINITE = /(?<![\w-])((?:[\w-]+:)*)animate-(spin|ping|pulse|bounce|\[[^\]\s]*infinite[^\]\s]*\])(?![\w-])/g;

/* ─────────────────────────── colours ─────────────────────────── */

const NAMED = { white: "#ffffff", black: "#000000" };
/** A literal colour as "#rrggbb", or null (theme variable, keyword, rgba with transparency...). */
export function literalColor(raw) {
  const s = String(raw).trim().toLowerCase();
  if (NAMED[s]) return NAMED[s];
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (!m) return null;
  return m[1].length === 3 ? `#${[...m[1]].map((c) => c + c).join("")}` : `#${m[1]}`;
}
const contrastBgOf = (text) => /contrast-bg\s*[:=]\s*["']?(#[0-9a-f]{3,6}|white|black)\b/i.exec(text)?.[1] ?? null;

/** Gradient stops of a CSS `…-gradient(…)` value: { colors: [...], unknown: reason | null }. */
function cssGradientStops(value) {
  const g = /(?:repeating-)?(?:linear|radial|conic)-gradient\((.*)\)/is.exec(value);
  if (!g) return { colors: [], unknown: /var\(/.test(value) ? `les couleurs viennent du thème (${/var\([^)]*\)/.exec(value)[0]})` : "le dégradé n'est pas écrit en clair" };
  if (/var\(/.test(g[1])) return { colors: [], unknown: `les couleurs viennent du thème (${/var\([^)]*\)/.exec(g[1])[0]})` };
  const colors = [...g[1].matchAll(/#[0-9a-f]{3,6}\b|\b(?:white|black)\b/gi)].map((m) => literalColor(m[0]));
  return colors.length >= 2 ? { colors, unknown: null } : { colors: [], unknown: "les couleurs du dégradé ne sont pas des couleurs écrites en clair (#rrggbb)" };
}
/** Tailwind stops (`from-[#hex]`, `via-white`, `to-black`) of a class list. */
function twGradientStops(line) {
  const stops = [...line.matchAll(/(?<![\w-])(?:[\w-]+:)*(from|via|to)-(\[[^\]]+\]|[a-z]+(?:-\d+)?)(?:\/\d+)?(?![\w-])/g)];
  if (!stops.length) return { colors: [], unknown: "aucune couleur de dégradé trouvée sur la ligne" };
  const colors = [];
  for (const s of stops) {
    const c = literalColor(s[2].replace(/^\[|\]$/g, ""));
    if (!c) return { colors: [], unknown: `la couleur « ${s[0]} » n'est pas une couleur écrite en clair (#rrggbb, white, black)` };
    colors.push(c);
  }
  return colors.length >= 2 ? { colors, unknown: null } : { colors: [], unknown: "le dégradé n'a pas deux couleurs écrites en clair" };
}

/* ─────────────────────────── CSS ─────────────────────────── */

/** A small CSS reader: rules (selector, enclosing at-rules, declarations with their line, raw text) and keyframes bodies. Comments are kept in `raw` only. */
export function parseCss(text) {
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  const lineAt = (i) => text.slice(0, i).split("\n").length;
  const rules = [];
  const keyframes = new Map();
  const stack = [];
  let start = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === "{") {
      const prelude = clean.slice(start, i).trim();
      if (/^@(-webkit-)?keyframes\b/i.test(prelude)) {
        let depth = 1, j = i + 1;
        for (; j < clean.length && depth; j++) depth += clean[j] === "{" ? 1 : clean[j] === "}" ? -1 : 0;
        keyframes.set(prelude.replace(/^@(-webkit-)?keyframes\s+/i, "").trim(), clean.slice(i + 1, j - 1));
        i = j - 1; start = j;
        continue;
      }
      const at = prelude.startsWith("@");
      const rule = at ? null : { selector: prelude, media: stack.filter((s) => s.at).map((s) => s.prelude), decls: [], from: start, to: i, line: lineAt(start + (clean.slice(start, i).length - clean.slice(start, i).trimStart().length)) };
      if (rule) rules.push(rule);
      stack.push({ at, prelude, rule });
      start = i + 1;
    } else if (ch === ";" || ch === "}") {
      const top = stack[stack.length - 1];
      const chunk = clean.slice(start, i);
      if (top?.rule && chunk.includes(":")) {
        const offset = start + (chunk.length - chunk.trimStart().length);
        const [prop, ...rest] = chunk.trim().split(":");
        top.rule.decls.push({ prop: prop.trim().toLowerCase(), value: rest.join(":").trim(), line: lineAt(offset) });
      }
      if (ch === "}") { const done = stack.pop(); if (done?.rule) done.rule.to = i; }
      start = i + 1;
    }
  }
  for (const r of rules) r.raw = text.slice(r.from, r.to + 1);
  return { rules, keyframes };
}

/** Largest move of a keyframes body: { pct, px } of the `translate…` values it contains. */
function travel(body) {
  let pct = 0, px = 0;
  for (const m of String(body).matchAll(/translate(?:3d|x|y)?\s*[:(]\s*([^;)}]*)/gi)) {
    for (const n of m[1].matchAll(/(-?\d*\.?\d+)(%|px)/g)) {
      const v = Math.abs(Number(n[1]));
      if (n[2] === "%") pct = Math.max(pct, v); else px = Math.max(px, v);
    }
  }
  return { pct, px };
}
const isScroll = (name, body) => SCROLL_NAME.test(name ?? "") || (() => { const t = travel(body); return t.pct >= 50 || t.px >= 100; })();
const lastCompound = (selector) => selector.split(",")[0].trim().split(/\s+|>|\+|~/).filter(Boolean).pop()?.replace(/:{1,2}[\w-]+(\([^)]*\))?/g, "") ?? "";

function cssGaps(text, file, contrast) {
  const { rules, keyframes } = parseCss(text);
  const out = [];
  const resets = rules.filter((r) => r.media.some((m) => REDUCE.test(m)) && r.decls.some((d) => /^animation(-name)?$/.test(d.prop) && /^none\b/i.test(d.value)));
  const pauses = rules.filter((r) => PAUSE_SELECTOR.test(r.selector) && r.decls.some((d) => d.prop === "animation-play-state" && /paused/i.test(d.value)));
  for (const r of rules) {
    if (r.media.some((m) => REDUCE.test(m))) continue;
    for (const d of r.decls) {
      const infinite = (d.prop === "animation" && /\binfinite\b/i.test(d.value)) || (d.prop === "animation-iteration-count" && /\binfinite\b/i.test(d.value));
      if (!infinite) continue;
      const snippet = `${r.selector} { ${d.prop}: ${d.value} }`;
      const guarded = r.media.some((m) => NO_PREF.test(m)) || resets.some((x) => x.selector.split(",").some((s) => s.trim() === "*" || r.selector.split(",").some((own) => own.trim() === s.trim() || s.includes(lastCompound(own)))));
      if (!guarded) out.push(gap("motion.infinite", file, d.line, snippet, `animation infinie sans garde « mouvement réduit » : ${snippet}`));
      const names = d.prop === "animation" ? d.value.split(",").map((part) => part.trim().split(/\s+/).find((tok) => keyframes.has(tok))).filter(Boolean) : r.decls.filter((x) => x.prop === "animation-name").map((x) => x.value.trim());
      if (names.some((n) => isScroll(n, keyframes.get(n)))) {
        const own = lastCompound(r.selector);
        if (!pauses.some((p) => p.selector.includes(own))) out.push(gap("motion.pause", file, d.line, snippet, `défilement continu sans pause possible : ${snippet}`));
      }
    }
    const clip = r.decls.find((d) => /^(-webkit-)?background-clip$/.test(d.prop) && /\btext\b/i.test(d.value));
    if (clip) {
      const bgDecl = r.decls.filter((d) => d.prop === "background-image" || d.prop === "background").pop();
      out.push(...gradientGap(file, clip.line, `${r.selector} { background-clip: text }`, bgDecl ? cssGradientStops(bgDecl.value) : { colors: [], unknown: "aucun dégradé dans la même règle" }, contrastBgOf(r.raw), contrast));
    }
  }
  return out;
}

/* ─────────────────────────── TS / TSX / JS (line by line) ─────────────────────────── */

function codeGaps(text, file, contrast) {
  const out = [];
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    const t = line.trim();
    if (/^(\/\/|\/\*|\*)/.test(t)) return;
    const n = i + 1;
    const pausable = /animation-play-state\s*:\s*paused|animationPlayState|\[animation-play-state:paused\]/.test(line);
    const reduceStops = (REDUCE.test(line) && /animation(-name)?\s*:\s*none/i.test(line)) || /motion-reduce:(animate-none|hidden)\b/.test(line);
    // CSS written in strings (template literals, <style>) and style objects
    for (const m of line.matchAll(/(animation(?:-iteration-count)?\s*:|animationIterationCount\s*:)([^;]*?)\binfinite\b/gi)) {
      if (/\banimation-name\b/i.test(m[0])) continue;
      const before = line.slice(0, m.index);
      const snippet = t.length > 160 ? `${line.slice(Math.max(0, m.index - 40), m.index + m[0].length + 10).trim()}` : t;
      if (!NO_PREF.test(before) && !reduceStops) out.push(gap("motion.infinite", file, n, snippet, `animation infinie sans garde « mouvement réduit » : ${excerpt(snippet)}`));
      const kf = [...line.matchAll(/@keyframes\s+([\w-]+(?:\$\{[^}]*\})?[\w-]*)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g)];
      if ((SCROLL_NAME.test(m[2]) || kf.some((k) => isScroll(k[1], k[2]))) && !pausable) out.push(gap("motion.pause", file, n, snippet, `défilement continu sans pause possible : ${excerpt(snippet)}`));
    }
    // Tailwind classes that loop
    for (const m of line.matchAll(TW_INFINITE)) {
      const variants = m[1];
      if (/motion-reduce:/.test(variants)) continue;
      const cls = m[0];
      if (!/motion-safe:/.test(variants) && !reduceStops) out.push(gap("motion.infinite", file, n, `${cls} | ${t}`, `classe « ${cls} » qui boucle sans « motion-safe: » ni « motion-reduce:animate-none » : ${excerpt(t)}`));
      if (SCROLL_NAME.test(cls) && !pausable) out.push(gap("motion.pause", file, n, `${cls} | ${t}`, `défilement continu sans pause possible : ${excerpt(t)}`));
    }
    // Text painted with a gradient
    const tw = /(?<![\w-])(?:[\w-]+:)*bg-clip-text(?![\w-])/.test(line);
    const css = /(-webkit-)?background-clip\s*:\s*text\b|(?:Webkit)?[Bb]ackgroundClip\s*:\s*["'`]text["'`]/.test(line);
    if (tw || css) {
      const stops = /-gradient\(/.test(line) ? cssGradientStops(line) : tw ? twGradientStops(line) : { colors: [], unknown: "aucun dégradé sur la même ligne" };
      out.push(...gradientGap(file, n, t, stops, contrastBgOf(line), contrast));
    }
  });
  return out;
}

/* ─────────────────────────── common ─────────────────────────── */

const excerpt = (s, max = 140) => { const x = String(s).replace(/\s+/g, " ").trim(); return x.length > max ? `${x.slice(0, max - 1)}…` : x; };
function gap(check, file, line, snippet, message, extra = {}) {
  return { check, rule: MOTION_CHECKS[check], file, line, where: `${file}:${line}`, snippet: String(snippet).replace(/\s+/g, " ").trim(), message: `${file}:${line} : ${message}`, ...extra };
}

function gradientGap(file, line, snippet, stops, bgRaw, contrast) {
  if (stops.unknown) return [gap("contrast.gradientText.manual", file, line, snippet, `texte en dégradé à vérifier à la main : ${stops.unknown}`, { reason: stops.unknown })];
  const bg = bgRaw && literalColor(bgRaw);
  if (!bg) return [gap("contrast.gradientText.manual", file, line, snippet, "texte en dégradé à vérifier à la main : fond non calculable (ajoutez une note « contrast-bg: #rrggbb »)", { reason: "fond non calculable sans note « contrast-bg »" })];
  if (typeof contrast !== "function") throw new TypeError("motionContrast: pass the contrast function of the core (src/core/color.ts) as `contrast`");
  const weak = stops.colors.map((c) => ({ c, r: contrast(c, bg) })).filter((x) => x.r < GRADIENT_TEXT_MIN);
  if (!weak.length) return [];
  const list = weak.map((x) => `${x.c} = ${x.r.toFixed(2)}:1`).join(", ");
  return [gap("contrast.gradientText", file, line, snippet, `texte en dégradé trop peu lisible sur ${bg} (au moins ${GRADIENT_TEXT_MIN}:1 aux deux extrémités) : ${list}`)];
}

/** Gaps of ONE source text. `file` is the path shown in the messages and used in the keys (relative, with "/"). */
export function scanSource(text, file, { contrast } = {}) {
  const gaps = file.endsWith(".css") ? cssGaps(text, file, contrast) : codeGaps(text, file, contrast);
  return withKeys(gaps);
}

function withKeys(gaps) {
  const seen = new Map();
  return gaps.map((g) => {
    const base = `${g.check} ${g.file} #${shortHash(g.snippet)}`;
    const k = (seen.get(base) ?? 0) + 1;
    seen.set(base, k);
    return { ...g, key: k > 1 ? `${base}~${k}` : base };
  });
}

/** Source files (CSS, TS, TSX, JS, MJS) under `dirs`, relative to `root`, sorted. */
export function sourceFiles(root, dirs = ["src"]) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== "node_modules") walk(p); } else if (SOURCE_EXT.test(e.name) && !/\.test\.\w+$/.test(e.name)) out.push(path.relative(root, p).replaceAll("\\", "/"));
    }
  };
  for (const d of dirs) if (fs.existsSync(path.join(root, d))) walk(path.join(root, d));
  return out.sort();
}

const CORE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** The WCAG contrast function of the core (`src/core/color.ts`), loaded with the alias hooks when they are not registered yet. */
export async function coreContrast() {
  try { return (await import("@/core/color")).contrast; } catch {
    register("./alias-hooks.mjs", pathToFileURL(path.join(CORE_DIR, "tests/helpers/")).href);
    return (await import("@/core/color")).contrast;
  }
}

/** Every gap of the three checks in the source files of `root` (default: the `src` folder). Keys are unique. */
export async function motionContrastGaps(root, { dirs = ["src"], contrast } = {}) {
  const fn = contrast ?? (await coreContrast());
  return sourceFiles(root, dirs).flatMap((f) => scanSource(fs.readFileSync(path.join(root, f), "utf8"), f, { contrast: fn }));
}

/** What to do, in plain words, for each check (failure messages). */
export const MOTION_FIX = {
  "motion.infinite": "déclarez l'animation sous « @media (prefers-reduced-motion: no-preference) » (Tailwind : « motion-safe:animate-… »), ou arrêtez-la dans le même fichier sous « prefers-reduced-motion: reduce » (« animation: none », Tailwind : « motion-reduce:animate-none »)",
  "motion.pause": "permettez la pause : « animation-play-state: paused » au survol et au focus (« :hover, :focus-within »), ou un bouton qui met en pause",
  "contrast.gradientText": "choisissez des couleurs de dégradé qui atteignent 4,5:1 sur le fond aux deux extrémités, ou un texte de couleur unie",
  "contrast.gradientText.manual": "écrivez les couleurs du dégradé en clair (#rrggbb) avec une note « contrast-bg: #rrggbb » pour le fond, afin que le contrôle mesure le contraste ; sinon, utilisez un texte de couleur unie",
};

/** Failure messages of a ratchet comparison, in French, with what to do. */
export function motionRatchetMessages({ fresh, stale }, baselineFile = "tests/motion-contrast-baseline.json") {
  return [
    ...fresh.map((g) => `NOUVEL écart ${g.check} (${g.rule}) — ${g.message}\n    → ${MOTION_FIX[g.check]}. La base ne s'allonge pas.`),
    ...stale.map((k) => `l'écart « ${k} » a disparu : retirez cette ligne de ${baselineFile} (la base ne fait que rétrécir)`),
  ];
}
