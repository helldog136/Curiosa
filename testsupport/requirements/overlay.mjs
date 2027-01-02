// Requirements on the OVERLAY PAGE ELEMENTS of a module (`overlayElements` of module.json, docs/OVERLAY-ELEMENTS.md). Without elements, everything is "not applicable".
// (core 0.24.0) Two advice rules join the mandatory one: "invisible at rest" (it lived only in the modules repository) and "readable" (the tokens of the look
// reach every part). Advice only: a module is never refused for them, the report says what to change.
import { makeCtx } from "../probes.mjs";
import { HOSTILE } from "../probes.mjs";
import { loadCore } from "../core.mjs";
import { fakeCtx } from "../fakeCtx.mjs";

/** An option value from its declaration (default, or a hostile / extreme value). */
function optionValues(options, mode) {
  return Object.fromEntries((options ?? []).map((o) => {
    if (mode === "defaults") {
      if (o.type === "boolean") return [o.id, o.default ?? false];
      if (o.type === "number") return [o.id, o.default ?? o.min ?? 0];
      if (o.type === "choice") return [o.id, o.default ?? o.choices[0].value];
      return [o.id, o.default ?? ""];
    }
    if (o.type === "text") return [o.id, HOSTILE.slice(0, o.maxLength ?? 200)];
    if (o.type === "number") return [o.id, o.max ?? 1e9];
    if (o.type === "boolean") return [o.id, true];
    return [o.id, o.choices[o.choices.length - 1].value];
  }));
}

const sizeOf = (d) => (d.fit === "scale" ? d.size : { width: Math.round((d.referenceHeight ?? 1080) * (d.ratios ? (d.ratios.min + d.ratios.max) / 2 : 1.78)), height: d.referenceHeight ?? 720 });

/** The page of an element when nothing happens: a context with no data at all (no topic, no entry, no row), the address the module answers, then its route or its overlay. */
export async function idlePage(m, d) {
  const manifest = m.parsed.manifest;
  const ctx = fakeCtx({ moduleId: manifest.id, key: "probe", basePath: "probe", locale: "fr", defaultLocale: "fr", locales: ["fr", "en"], messages: m.locales.fr ?? m.locales.en ?? {}, permissions: manifest.permissions ?? [], settings: {} });
  const size = sizeOf(d);
  const style = d.followsStyle === false ? null : { text: "light", surface: "transparent", corners: "round" };
  const answer = await m.definition.overlayElements[d.id](ctx, { element: d.id, fit: d.fit, width: size.width, height: size.height, style, options: optionValues(d.options, "defaults"), lang: "fr" });
  if (!answer?.url) return null;
  // The address exactly as the core builds it for a page (ov-w, ov-h, ov-fit, ov-lang, the style, ov-tv, the options).
  const { parseAddress, finalAddress } = await import("@/core/overlays/address");
  const base = parseAddress(answer);
  if (!base) return null;
  const decl = { ...d, followsStyle: d.followsStyle !== false };
  const full = finalAddress(base, { decl, layout: { iframeW: size.width, iframeH: size.height }, style: { text: "light", background: "transparent", corners: "round" }, options: optionValues(d.options, "defaults"), lang: "fr", tv: 1 });
  const url = new URL(full, "https://site.test");
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] === "m" && parts[1] === "probe") {
    const { matchModuleRoute } = await import("@/core/modules/pageMeta");
    const hit = matchModuleRoute(m.definition.routes, parts.slice(2));
    if (!hit) return null;
    const res = await hit.handler(new Request(url), Object.assign(ctx, { params: hit.params }));
    return res instanceof Response ? res.text() : null;
  }
  if (parts[0] === "overlays" && typeof m.definition.overlay === "function") {
    const o = await m.definition.overlay(ctx, { query: url.searchParams });
    return o ? `<style>${o.css ?? ""}</style>${o.html ?? ""}<script>${o.script ?? ""}</script>` : null;
  }
  return null;
}
/** What a person could read in a page: no style, no script, no tag. */
const visibleText = (html) => String(html).replace(/<head[\s\S]*?<\/head>/g, "").replace(/<title[\s\S]*?<\/title>/g, "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<script[\s\S]*?<\/script>/g, "").replace(/<template[\s\S]*?<\/template>/g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*\bhidden\b[^>]*>[\s\S]*?<\/[a-z]+>/g, "").replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/\s+/g, " ").trim();
let chromium;
async function browser() {
  if (chromium !== undefined) return chromium;
  try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); const pw = lib.loadPlaywright(); chromium = await pw.chromium.launch({ executablePath: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }); } catch { chromium = null; }
  return chromium;
}
/** Every node that paints something after the page script ran (background, border, shadow or text), in a real Chromium; null without one. */
export async function paintedAtRest(html, size = { width: 900, height: 300 }) {
  const b = await browser();
  if (!b) return null;
  const page = await b.newPage({ viewport: { width: Math.min(1920, size.width), height: Math.min(1080, size.height) } });
  try {
    await page.route("**/*", (r) => r.fulfill({ status: 404, body: "" }));
    await page.setContent(html, { waitUntil: "load", timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(300);
    return await page.evaluate(() => [...document.querySelectorAll("body, body *")].filter((n) => {
      const s = getComputedStyle(n), r = n.getBoundingClientRect();
      if (s.display === "none" || s.visibility === "hidden" || r.width === 0 || r.height === 0) return false;
      for (let x = n; x && x.nodeType === 1; x = x.parentElement) if (getComputedStyle(x).opacity === "0") return false;
      const bg = s.backgroundColor;
      return (bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent" && n !== document.body) || (parseFloat(s.borderTopWidth) > 0 && s.borderTopColor !== "rgba(0, 0, 0, 0)") || s.boxShadow !== "none" || [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
    }).map((n) => n.id ? `#${n.id}` : n.getAttribute("data-ov-part") ? `[data-ov-part="${n.getAttribute("data-ov-part")}"]` : n.tagName.toLowerCase()).slice(0, 6));
  } finally { await page.close(); }
}
export async function closeBrowser() { if (chromium) await chromium.close(); chromium = undefined; }

const requirements = [
  {
    id: "overlay.elements", level: "mandatory", group: "overlay",
    title: "Declared overlay elements are served, with valid addresses",
    what: "Every element of `overlayElements` (module.json) has its function in `overlayElements` of the code, and the reverse; every function answers a site address (a path starting with `/`, never an external address) or null, even with extreme or hostile options.",
    why: "The core asks your module, on the server, for the address of each element. An external or malformed address is refused (an empty frame in OBS); a function that throws on an unexpected option makes the element disappear from the stream.",
    fix: "Declare each element on both sides with the same id. Answer { url: `/m/${ctx.instance.key}/…` }; validate the options you receive (ignore unknown ones); answer null when the element is not available.",
    async run(m) {
      const decls = m.parsed?.ok ? m.parsed.manifest.overlayElements : m.manifest?.overlayElements;
      const fns = m.definition?.overlayElements;
      if (!decls?.length && !fns) return { na: "the module offers no overlay page element" };
      if (!m.parsed?.ok) return { skip: "invalid module.json" };
      const out = [];
      const ids = new Set((decls ?? []).map((d) => d.id));
      for (const d of decls ?? []) if (typeof fns?.[d.id] !== "function") out.push(`element "${d.id}" is declared in module.json but the code has no function overlayElements.${d.id}`);
      for (const k of Object.keys(fns ?? {})) if (!ids.has(k)) out.push(`the code serves element "${k}", which is not declared in "overlayElements" of module.json`);
      await loadCore();
      const { parseAddress } = await import("@/core/overlays/address");
      for (const d of decls ?? []) {
        const fn = fns?.[d.id];
        if (typeof fn !== "function") continue;
        for (const mode of ["defaults", "hostile"]) {
          const ctx = makeCtx(m, { mode: "filled", locale: "fr" });
          const size = sizeOf(d);
          const request = { element: d.id, fit: d.fit, width: size.width, height: size.height, style: d.followsStyle === false ? null : { text: "light", surface: "transparent", corners: "round" }, options: optionValues(d.options, mode), lang: "fr" };
          try {
            const answer = await Promise.race([fn(ctx, request), new Promise((_, rej) => setTimeout(() => rej(new Error("too slow (more than 8 s)")), 8000).unref())]);
            if (answer === null) continue;
            if (!answer || typeof answer.url !== "string") { out.push(`element "${d.id}" answers neither null nor { url }`); continue; }
            if (parseAddress && !parseAddress(answer)) out.push(`element "${d.id}" answers an address the core refuses ("${String(answer.url).slice(0, 60)}"): a site path, without spaces or "..", is expected`);
          } catch (e) { out.push(`element "${d.id}" throws with ${mode === "hostile" ? "extreme or hostile" : "default"} options: ${String(e?.message ?? e).slice(0, 100)}`); }
        }
      }
      return [...new Set(out)];
    },
  },
  {
    id: "overlay.idle", level: "advice", group: "overlay",
    title: "An element with nothing to say is invisible on stream",
    what: "Rendered with no data at all (no draw, no poll, no event, nothing planned), each element's page shows nothing: no title, no \"no data\" text, no empty box with a background, a border or a shadow. Checked in a real Chromium when one is installed, else on the page text.",
    why: "An overlay element sits on top of a game all stream long. A box or a \"Nothing yet\" text at rest hides the game and looks broken; the core never paints the frame around your element, so only your page decides.",
    fix: "Start the panel `hidden` (or `display:none`) and show it when there is something to show; write no placeholder text. A scene that always plays (a generative animation) can ignore this advice.",
    async run(m) {
      const decls = m.parsed?.ok ? m.parsed.manifest.overlayElements : null;
      if (!decls?.length) return { na: "the module offers no overlay page element" };
      await loadCore();
      const out = [];
      for (const d of decls) {
        if (typeof m.definition?.overlayElements?.[d.id] !== "function") continue;
        let html;
        try { html = await Promise.race([idlePage(m, d), new Promise((_, rej) => setTimeout(() => rej(new Error("too slow")), 8000).unref())]); } catch { continue; }
        if (typeof html !== "string") continue;
        const painted = await paintedAtRest(html, sizeOf(d)).catch(() => null);
        if (painted && painted.length) out.push(`element "${d.id}" paints something at rest: ${painted.join(", ")}`);
        else if (painted === null) { const text = visibleText(html); if (text) out.push(`element "${d.id}" shows text at rest: "${text.slice(0, 60)}"`); }
      }
      await closeBrowser();
      return out;
    },
  },
  {
    id: "overlay.readable", level: "advice", group: "overlay",
    title: "The look of the page reaches every part of the element",
    what: "An element that follows the common style reads `--ov-fg` and `--ov-surface` (with a fallback), marks its parts with `data-ov-part`, and declares its own `--ov-*` tokens only on `:root` or on the `data-ov-region=\"element\"` node, never inline on another node.",
    why: "A skin, the \"Opaque\" background and the readability default of a page reach `:root` and the element node. A token written inline on an inner node (the 0.16.0 alerts bug) hides them from everything inside: white text with no background over a bright game.",
    fix: "Use `ctx.overlay.tokens(query)` (core 0.24.0) for the `:root` rule, or put your tokens on `[data-ov-region=\"element\"]`; draw backgrounds with `var(--ov-surface, …)` and text with `var(--ov-fg, …)` on parts named `panel`, `card`, `title`, `text`…",
    async run(m) {
      const decls = (m.parsed?.ok ? m.parsed.manifest.overlayElements : null)?.filter((d) => d.followsStyle !== false);
      if (!decls?.length) return { na: "no overlay element follows the common style" };
      await loadCore();
      const out = [];
      for (const d of decls) {
        if (typeof m.definition?.overlayElements?.[d.id] !== "function") continue;
        let html;
        try { html = await Promise.race([idlePage(m, d), new Promise((_, rej) => setTimeout(() => rej(new Error("too slow")), 8000).unref())]); } catch { continue; }
        if (typeof html !== "string") continue;
        out.push(...readabilityProblems(html).map((p) => `element "${d.id}": ${p}`));
      }
      return out;
    },
  },
  {
    id: "appearance.literal", level: "advice", group: "overlay",
    title: "The colours of the element come from the tokens, not from the code",
    what: "In each element page's CSS (style blocks and inline `style=`), a colour that is written as a value (`#e8a23b`, `rgb(…)`) instead of `var(--ov-…)`, and a `var(--ov-accent|danger|warn, …)` whose fallback is not the core's base value (core 0.69.0). Five cases are allowed and not counted: printing (`@media print`), the frame of a picture, a video or a QR code, the colour of a third-party brand mark, the colours of data and of a drawing (`--data-*`, `--series-*`, `--chart-*`, `--art-*`) and a neutral grey, black or white veil (alpha 50 % or less).",
    why: "The look of an overlay is the skin's: a colour written in the code does not follow it, and looks wrong beside it. The base of the core (`ctx.overlay.baseTokens`) already gives every token a value, so the element never needs its own.",
    fix: "Write `var(--ov-accent, #e8a23b)` (the fallback is the core's base value), `var(--ov-danger)`, `var(--ov-warn)`, `var(--ov-muted)`, `var(--ov-bar-track)`, `var(--ov-celebrate)`, `var(--ov-accent-2)`; read them in a script with `getComputedStyle`. A colour that is really data or a brand mark stays as it is.",
    async run(m) {
      const decls = m.parsed?.ok ? m.parsed.manifest.overlayElements : null;
      if (!decls?.length) return { na: "the module offers no overlay page element" };
      await loadCore();
      const out = [];
      for (const d of decls) {
        if (typeof m.definition?.overlayElements?.[d.id] !== "function") continue;
        let html;
        try { html = await Promise.race([idlePage(m, d), new Promise((_, rej) => setTimeout(() => rej(new Error("too slow")), 8000).unref())]); } catch { continue; }
        if (typeof html !== "string") continue;
        const found = appearanceLiterals(html);
        if (found.length) out.push(`element "${d.id}": ${found.length} colour${found.length > 1 ? "s" : ""} written in the code instead of the tokens (first: ${found.slice(0, 3).join("; ")})`);
      }
      return out;
    },
  },
];

/** Third-party brand colours (closed list): a mark of another service keeps its own colour. */
const BRAND_COLOURS = new Set(["#9146ff", "#772ce8", "#5865f2", "#53fc18", "#1da1f2", "#1877f2", "#ff4500", "#ee1d52", "#69c9d0", "#1db954", "#f96854"]);
const MEDIA_SELECTOR = /\b(img|video|canvas|iframe|svg|picture|audio)\b|\[data-ov-part=["']?(media|image|video|cover|thumb|avatar|logo)|\.(media|image|video|cover|thumb|avatar|logo|poster|qr|qrcode)\b|\bqr(code)?\b|\[data-ov-part=["']?qr/i;
/** The base value of the tokens a fallback is written for (overlays/baseTokens.ts `BASE_HEX`). */
const BASE_FALLBACKS = { "--ov-accent": "#e8a23b", "--ov-danger": "#f87171", "--ov-warn": "#fbbf24" };

const stripBlock = (css, head) => {
  let out = css, at;
  while ((at = out.search(head)) !== -1) {
    const open = out.indexOf("{", at);
    if (open === -1) break;
    let depth = 0, i = open;
    for (; i < out.length; i++) { if (out[i] === "{") depth++; else if (out[i] === "}" && --depth === 0) break; }
    out = out.slice(0, at) + out.slice(i + 1);
  }
  return out;
};
const hex6 = (h) => { const v = h.toLowerCase(); return v.length === 4 ? "#" + v.slice(1).split("").map((c) => c + c).join("") : v; };

/** The colours an element page writes in its CSS instead of reading a token, with the five allowed cases left out (exported for tests). Each entry reads `value in selector`. */
export function appearanceLiterals(html) {
  const code = String(html);
  const css = [...code.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n")
    + "\n" + [...code.matchAll(/\bstyle="([^"]*)"/gi)].map((m) => `x{${m[1]}}`).join("\n");
  let body = css.replace(/\/\*[\s\S]*?\*\//g, "");
  body = stripBlock(body, /@media\s+print\b/);      // allowed case 1: printing
  body = stripBlock(body, /@layer\s+ov-base\b/);    // the core's own base layer
  const found = [];
  for (const [, selector, decl] of body.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
    const sel = selector.trim().replace(/\s+/g, " ");
    for (const one of decl.split(";")) {
      const at = one.indexOf(":");
      if (at === -1) continue;
      const name = one.slice(0, at).trim().toLowerCase(), raw = one.slice(at + 1).trim();
      if (!name || name.startsWith("--ov-")) continue;          // declaring a token is what an element is asked to do
      if (/^--(data|series|chart|art)-/.test(name)) continue;    // allowed case 4: colours of data and of a drawing
      if (/^(content|font|font-family|transition|animation|grid|counter)/.test(name)) continue;
      let value = raw.replace(/url\([^)]*\)/g, "");
      for (const [, token, fallback] of value.matchAll(/var\(\s*(--ov-[a-z0-9-]+)\s*,\s*(#[0-9a-f]{3,8})\s*\)/gi)) {
        const base = BASE_FALLBACKS[token.toLowerCase()];
        if (base && hex6(fallback) !== base) found.push(`${token} falls back on ${fallback}, the base is ${base} in ${sel.slice(0, 40)}`);
      }
      value = value.replace(/var\(\s*--ov-[a-z0-9-]+\s*(?:,\s*(?:#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\)|[a-z]+))?\s*\)/gi, "");
      const literals = value.match(/#[0-9a-f]{3,8}\b|\brgba?\([^)]*\)|\bhsla?\([^)]*\)/gi) ?? [];
      for (const lit of literals) {
        const low = lit.toLowerCase().replace(/\s+/g, "");
        if (MEDIA_SELECTOR.test(sel)) continue;                                   // allowed case 2: the frame of a picture or a video
        if (lit[0] === "#" && BRAND_COLOURS.has(hex6(lit))) continue;               // allowed case 3: a third-party brand mark
        const rgb = /^rgba?\((\d+),(\d+),(\d+)(?:[,/]([\d.]+%?))?\)$/.exec(low);
        if (rgb) {                                                                   // allowed case 5: a neutral grey, black or white veil (alpha 50 % or less)
          const neutral = rgb[1] === rgb[2] && rgb[2] === rgb[3];
          const a = rgb[4] === undefined ? 1 : rgb[4].endsWith("%") ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
          if (neutral && a <= 0.5) continue;
        }
        found.push(`${lit} in ${sel.slice(0, 40)}`);
      }
    }
  }
  return found;
}

/** A script with its comments (whole-line or at the end of a line) and the content of its strings removed: only what runs is left (exported for tests). Regular expression literals are not told apart: advice, not a parser. */
export function codeOnly(src) {
  const s = String(src);
  let out = "", i = 0;
  while (i < s.length) {
    const c = s[i], n = s[i + 1];
    if (c === "/" && n === "*") { const e = s.indexOf("*/", i + 2); i = e === -1 ? s.length : e + 2; out += " "; continue; }
    if (c === "/" && n === "/") { while (i < s.length && s[i] !== "\n") i++; continue; }
    if (c === '"' || c === "'" || c === "`") {
      out += c; i++;
      while (i < s.length && s[i] !== c) { if (s[i] === "\\") i++; if (c !== "`" && s[i] === "\n") break; i++; }
      out += c; i++; continue;
    }
    out += c; i++;
  }
  return out;
}

/** Static checks of an element page against the look of the core (exported for tests). */
export function readabilityProblems(html) {
  const out = [];
  const code = String(html);
  // (0.69.0) A page that carries the core's animation engine (`ctx.overlay.animateScript()`, which installs `window.CuriosaAnimate`) is painted by it: the engine reads
  // the tokens itself (`--ov-fg`, `--ov-surface`, `--ov-accent`, with the base of the core as fallback) and draws on a canvas, so the markup has no `var()` to show.
  // Read in the scripts only, with comments left out: a comment or a text that names it does not carry the engine.
  const scripts = codeOnly([...code.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).join("\n"));
  const drawnByKit = /\.CuriosaAnimate\s*=\s*\{/.test(scripts);
  if (!drawnByKit && !/var\(\s*--ov-fg\b/.test(code)) out.push("its text never reads var(--ov-fg): a skin or the readability default cannot set the text colour");
  if (!drawnByKit && !/var\(\s*--ov-surface\b/.test(code)) out.push("its panels never read var(--ov-surface): a skin or the readability default cannot give them a background");
  if (!/data-ov-part=/.test(code)) out.push("no part is marked with data-ov-part: the core cannot reach the panel and the texts");
  for (const tag of code.match(/<(?!html\b)[a-z][a-z0-9-]*\b[^>]*\bstyle="[^"]*--ov-[^"]*"[^>]*>/gi) ?? []) {
    if (/data-ov-region="element"/.test(tag)) continue;
    out.push(`a --ov-* token is written inline on <${tag.slice(1, 40).split(/\s/)[0]}>: everything inside misses the skin and the page look`);
    break;
  }
  return out;
}

export default requirements;
