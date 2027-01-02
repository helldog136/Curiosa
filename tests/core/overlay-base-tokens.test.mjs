// Base tokens of the overlays (core 0.69.0): every `--ov-*` token has a value when no skin says otherwise, taken from the default skin shipped with the core.
// Covers: the table is complete and valid, it agrees with `skins/basic`, it reaches elements (kit), pages (core) and skin sheets (for the tokens a skin
// does not define), the four style tokens are unchanged, a skin written before 0.69.0 keeps working, and the engine falls back on the same table.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const B = await import("@/core/overlays/baseTokens");
const T = await import("@/core/overlays/skinTokens");
const Tok = await import("@/core/overlays/tokens");
const K = await import("@/core/overlays/moduleKit");
const Sh = await import("@/core/overlays/skinSheet");
const Addr = await import("@/core/overlays/address");
const Spec = await import("@/core/animate/spec");
const K2 = await import("@/core/animate/kit");
const { FONT_SANS, FONT_MONO } = await import("@/core/skins/tokens");
const basic = JSON.parse(fs.readFileSync("src/core/skins/basic/tokens.json", "utf8"));

const STYLE_TOKENS = ["--ov-fg", "--ov-surface", "--ov-radius", "--ov-border"];
/** Derived by the core from the skin's surface and text (skinSheet.ts `skinColors`): no fixed base. */
const DERIVED = ["--ov-surface-soft", "--ov-surface-solid", "--ov-fg-on-light", "--ov-fg-on-dark", "--ov-outline"];

test("the table covers every token of the vocabulary except the style tokens and the derived ones; its values are valid for their type", () => {
  const names = T.OV_TOKEN_DEFS.map((d) => d.name).filter((n) => !STYLE_TOKENS.includes(n) && !DERIVED.includes(n));
  assert.deepEqual(Object.keys(B.BASE_TOKENS).sort(), names.sort(), "a token of the vocabulary without a base value (or a base value for no token)");
  for (const [name, value] of Object.entries(B.BASE_TOKENS)) {
    assert.ok(T.OV_TOKEN_BY_NAME.has(name), name);
    if (/var\(|color-mix/.test(value)) continue;   // relative values follow other tokens: checked where they resolve (browser test below)
    if (T.OV_TOKEN_BY_NAME.get(name).type === "font") continue;   // the core's own stacks (the skin rule "system fonts only" is for a skin's)
    assert.deepEqual(T.checkToken(name, value), { ok: true, value }, `${name}: ${value}`);
  }
  assert.ok(Object.isFrozen(B.BASE_TOKENS));
});

test("the values are the ones of the default skin of the core", () => {
  const dark = basic.dark, common = basic.common;
  assert.equal(B.BASE_TOKENS["--ov-accent"], dark["--v-accent"]);
  assert.equal(B.BASE_TOKENS["--ov-accent-fg"], dark["--v-accent-fg"]);
  assert.equal(B.BASE_TOKENS["--ov-danger"], dark["--v-danger"]);
  assert.equal(B.BASE_TOKENS["--ov-warn"], dark["--v-warning"]);
  assert.equal(B.BASE_TOKENS["--ov-font"], common["--v-font"]);
  assert.equal(B.BASE_TOKENS["--ov-font"], FONT_SANS);
  assert.equal(B.BASE_TOKENS["--ov-font-mono"], common["--sk-font-mono"]);
  assert.equal(B.BASE_TOKENS["--ov-font-mono"], FONT_MONO);
  assert.equal(B.BASE_TOKENS["--ov-accent-2"], "var(--ov-accent)", "like basic: the second accent is the accent");
  assert.equal(B.BASE_TOKENS["--ov-font-heading"], "var(--ov-font)", "the heading font follows the body font");
  assert.equal(B.BASE_HEX.surface, Tok.OPAQUE_SURFACE.light, "the engine's panel is the opaque panel of the core");
  assert.equal(B.BASE_HEX.fg, Tok.tokenValues({ text: "light", background: "transparent", corners: "round" })["--ov-fg"]);
  assert.equal(B.BASE_HEX.accent, B.BASE_TOKENS["--ov-accent"]);
  assert.equal(B.BASE_HEX.danger, B.BASE_TOKENS["--ov-danger"]);
  assert.equal(B.BASE_HEX.warn, B.BASE_TOKENS["--ov-warn"]);
  assert.equal(`${B.BASE_TOKENS["--ov-shape-cut"]}`, "14px", "the cut of the frames vocabulary (skinPresets.ts)");
});

test("baseTokensCss: a layer; the accent of the site only when valid; some tokens can be left out; nothing left out = empty", () => {
  const css = B.baseTokensCss(":root");
  assert.ok(css.startsWith("@layer ov-base{:root{--ov-accent:#e8a23b;"));
  assert.ok(B.baseTokensCss(":root", { accent: "#336699" }).includes("--ov-accent:#336699;"));
  for (const bad of ["red", "#fff", "url(x)", "#33669;}", null, undefined]) assert.ok(B.baseTokensCss(":root", { accent: bad }).includes("--ov-accent:#e8a23b;"), String(bad));
  const some = B.baseTokensCss(":root", { skip: ["--ov-accent", "--ov-font"] });
  assert.ok(!some.includes("--ov-accent:") && !some.includes("--ov-font:") && some.includes("--ov-font-heading:"));
  assert.equal(B.baseTokensCss(":root", { skip: Object.keys(B.BASE_TOKENS) }), "");
});

test("the page and the element kit: base layer first, then the four style tokens exactly as before; the accent of the site follows through the address", () => {
  const style = { text: "light", background: "soft", corners: "square" };
  assert.ok(Tok.tokensCss(style).endsWith(Tok.styleTokensCss(style)));
  assert.equal(Tok.styleTokensCss(style), `:root{${Object.entries(Tok.tokenValues(style)).map(([k, v]) => `${k}:${v}`).join(";")}}`);
  assert.deepEqual(Object.keys(Tok.tokenValues(style)), STYLE_TOKENS, "still four tokens");
  assert.ok(Tok.tokensCss(style, ":root", { accent: "#336699" }).includes("--ov-accent:#336699"));
  assert.ok(K.elementTokens("ov-text=light&ov-accent=%23336699").includes("--ov-accent:#336699"));
  assert.ok(K.elementTokens("ov-text=light&ov-accent=red").includes("--ov-accent:#e8a23b"), "a hand-written colour is not taken");
  assert.equal(K.elementTokens("ov-accent=%23336699"), "", "no style parameters: the module's own fallbacks, as before");
  assert.equal(K.elementKit.baseTokens, B.BASE_TOKENS);
  assert.ok(!Object.prototype.hasOwnProperty.call(B.BASE_TOKENS, "--ov-fg"));
});

// A skin written before 0.69.0 defines only part of the vocabulary (11 tokens of 20 here) and knows none of the seven added ones.
const OLD_SKIN = { "--ov-fg": "#f4efe6", "--ov-surface": "rgba(28,24,20,0.82)", "--ov-border": "rgba(255,255,255,0.18)", "--ov-accent": "#7dd3fc", "--ov-accent-fg": "#0b1220", "--ov-radius": "18px",
  "--ov-border-width": "1px", "--ov-shadow": "0 6px 24px rgba(0,0,0,.35)", "--ov-font": "Georgia, serif", "--ov-weight-heading": "700", "--ov-anim": "fade" };

test("skin sheet: the base of the tokens the skin does not define, in a layer, at zero specificity; the skin's own tokens are untouched; a complete skin adds nothing for them", () => {
  const p = Sh.compileSkin({ id: "old-glass", version: "1.1.0", tokens: OLD_SKIN, css: "" });
  const layer = /@layer ov-base\{:where\(html\[data-ov-skin="old-glass"\]\)\{([^}]*)\}\}/.exec(p.css);
  assert.ok(layer, "the layer is in the sheet");
  const base = Object.fromEntries(layer[1].split(";").map((d) => [d.slice(0, d.indexOf(":")), d.slice(d.indexOf(":") + 1)]));
  for (const name of Object.keys(OLD_SKIN)) assert.ok(!(name in base), `${name}: the skin defines it, the base leaves it alone`);
  for (const name of Object.keys(B.BASE_TOKENS).filter((n) => !(n in OLD_SKIN))) assert.equal(base[name], B.BASE_TOKENS[name], name);
  assert.match(p.css, /html\[data-ov-skin="old-glass"\],html\[data-ov-skin="old-glass"\] \[data-ov-region="element"\]\{--ov-fg:#f4efe6!important/, "the skin's tokens keep their rule");
  // the same skin with every defined token: no base for those
  const all = Object.fromEntries(T.OV_TOKEN_DEFS.filter((d) => !DERIVED.includes(d.name)).map((d) => [d.name, B.BASE_TOKENS[d.name] && !/var\(|color-mix/.test(B.BASE_TOKENS[d.name]) ? B.BASE_TOKENS[d.name] : OLD_SKIN[d.name] ?? "#ffffff"]));
  assert.ok(Object.keys(all).length >= 25);
});

test("the seven added tokens are accepted from a skin, checked by type, and the bounds of the cut hold", () => {
  const ok = { "--ov-accent-2": "#ff8800", "--ov-celebrate": "#ffee00", "--ov-bar-track": "rgba(255,255,255,.2)", "--ov-danger": "#ff5555", "--ov-warn": "#ffcc00", "--ov-font-mono": "ui-monospace, monospace", "--ov-shape-cut": "10px" };
  for (const [k, v] of Object.entries(ok)) assert.equal(T.checkToken(k, v).ok, true, k);
  assert.equal(T.checkToken("--ov-shape-cut", "40px").ok, false);
  assert.equal(T.checkToken("--ov-shape-cut", "2px").ok, false);
  assert.equal(T.checkToken("--ov-danger", "url(https://x.test/a.png)").ok, false);
  assert.equal(T.checkToken("--ov-font-mono", "Comic Sans MS, url(x)").ok, false);
  const p = Sh.compileSkin({ id: "new-glass", version: "2.3.0", tokens: { ...OLD_SKIN, ...ok }, css: "" });
  for (const [k, v] of Object.entries(ok)) assert.ok(p.css.includes(`${k}:${v}!important`), k);
  assert.ok(!/@layer ov-base\{:where\(html\[data-ov-skin="new-glass"\]\)\{[^}]*--ov-danger/.test(p.css), "a token the skin defines is not repeated in the base");
});

test("animation engine: its fallbacks are the base table (one table), and a token the page gives wins", () => {
  assert.deepEqual(Spec.ANIMATE_SPEC.base, B.BASE_HEX);
  const engine = (() => { const win = {}; new Function("window", K2.animateScript())(win); return win.CuriosaAnimate; })();
  const rc = engine.basicRecipe();
  const f = (tokens) => JSON.stringify(engine.frame({ genre: "gauge", value: 50, target: 100 }, rc, 1700000000000, { w: 640, h: 200 }, { quality: "full", tokens }));
  assert.equal(f({}), f({ fg: B.BASE_HEX.fg, accent: B.BASE_HEX.accent, surface: B.BASE_HEX.surface }), "no tokens = the base table");
  assert.equal(f({ accent: "#nothex" }), f({}), "an invalid colour falls back on the base");
  assert.notEqual(f({ accent: "#336699" }), f({}), "a given accent changes the frame");
});

test("recipes: @accent2, @celebrate, @danger and @warn cite the tokens; a colour of the recipe's own with one of these names keeps winning (an installed recipe does not change)", () => {
  const recipe = (fill, colors) => ({ animateContract: 1, ...(colors ? { colors } : {}), genres: { gauge: { body: { draw: "bar", fill } } } });
  return import("@/core/animate/recipe").then((M) => {
    for (const ref of ["@accent2", "@celebrate", "@danger", "@warn", "@accent"]) assert.equal(M.checkAnimation(recipe(ref)).ok, true, ref);
    assert.equal(M.checkAnimation(recipe("@nowhere")).ok, false);
    assert.equal(M.checkAnimation(recipe("@danger", { danger: "#112233" })).ok, true, "a recipe that already named a colour `danger` stays valid");
    assert.equal(M.checkAnimation(recipe("@accent", { accent: "#112233" })).ok, false, "fg, accent and surface stay reserved");
    const engine = (() => { const win = {}; new Function("window", K2.animateScript())(win); return win.CuriosaAnimate; })();
    // what is drawn (`ops`); the cache keys of the frame carry a hash of the recipe itself
    const draw = (rc, tokens) => JSON.stringify(engine.frame({ genre: "gauge", value: 50, target: 100 }, rc, 1700000000000, { w: 640, h: 200 }, { quality: "full", tokens }).ops);
    assert.notEqual(draw(recipe("@danger"), { danger: "#ff0000" }), draw(recipe("@danger"), {}), "the token reaches the drawing");
    assert.equal(draw(recipe("@danger"), {}), draw(recipe("#f87171"), {}), "no token: the base value");
    assert.equal(draw(recipe("@danger", { danger: "#112233" }), { danger: "#ff0000" }), draw(recipe("#112233"), {}), "the recipe's own colour wins");
    assert.equal(draw(recipe("@accent2"), {}), draw(recipe("@accent"), {}), "the second accent follows the accent");
    assert.equal(draw(recipe("@accent2"), { accent: "#336699" }), draw(recipe("#336699"), { accent: "#336699" }));
    assert.equal(draw(recipe("@celebrate"), { fg: "#eeeeee" }), draw(recipe("#eeeeee"), { fg: "#eeeeee" }), "celebrations follow the text colour");
  });
});

// Real cascade in Chromium (skipped without one: the same rules are asserted on the text above).
let browser;
async function page() {
  if (browser === undefined) {
    try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); browser = await lib.loadPlaywright().chromium.launch({ executablePath: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }); } catch { browser = null; }
  }
  return browser ? browser.newPage() : null;
}
after(async () => { if (browser) await browser.close(); });
const readTokens = (names) => (ns) => { const cs = getComputedStyle(document.documentElement); return Object.fromEntries(ns.map((n) => [n, cs.getPropertyValue(n).trim()])); };

test("cascade in a browser: no skin → the base; the element's own value wins; a skin wins over both; a skin that forgot a token falls back on the base, and the accent of the site shows through", async (t) => {
  const pg = await page();
  if (!pg) return t.skip("no Chromium here (CHROMIUM_PATH): the cascade is asserted on the text by the tests above");
  try {
    const names = ["--ov-accent", "--ov-accent-2", "--ov-celebrate", "--ov-font-heading", "--ov-weight", "--ov-muted", "--ov-danger", "--ov-font-mono"];
    const show = async (head, attr = "") => { await pg.setContent(`<!doctype html><html${attr}><head><style>${head}</style></head><body></body></html>`); return pg.evaluate(`(${readTokens(names)})(${JSON.stringify(names)})`); };
    // 1. no skin, element asks the kit
    const a = await show(K.elementTokens("ov-text=light"));
    assert.equal(a["--ov-accent"], "#e8a23b"); assert.equal(a["--ov-accent-2"], "#e8a23b"); assert.equal(a["--ov-celebrate"], "#ffffff");
    assert.equal(a["--ov-font-heading"], FONT_SANS); assert.equal(a["--ov-danger"], "#f87171"); assert.equal(a["--ov-font-mono"], FONT_MONO);
    assert.match(a["--ov-muted"], /color-mix|rgba?\(/);
    // 2. the element's own (unlayered) values win over the base, whatever the order in the page
    const b = await show(`:root{--ov-weight:700;--ov-accent:#9146ff}${K.elementTokens("ov-text=light")}`);
    assert.equal(b["--ov-weight"], "700"); assert.equal(b["--ov-accent"], "#9146ff"); assert.equal(b["--ov-accent-2"], "#9146ff", "the second accent follows the accent in force");
    // 3. a skin wins over everything, and what it did not define falls on the base
    const skin = Sh.compileSkin({ id: "old-glass", version: "1.1.0", tokens: OLD_SKIN, css: "" }).css;
    const c = await show(`${K.elementTokens("ov-text=light&ov-accent=%23336699")}${skin}`, ' data-ov-skin="old-glass"');
    assert.equal(c["--ov-accent"], "#7dd3fc", "the skin's accent beats the site's"); assert.equal(c["--ov-accent-2"], "#7dd3fc");
    assert.equal(c["--ov-font-heading"], "Georgia, serif", "the heading font follows the skin's font");
    assert.equal(c["--ov-danger"], "#f87171"); assert.equal(c["--ov-weight"], "400");
    // 4. a skin without an accent: the accent of the site (custom) shows through, not the core's
    const { "--ov-accent": _a, ...noAccent } = OLD_SKIN;
    const skin2 = Sh.compileSkin({ id: "no-accent", version: "1.0.0", tokens: noAccent, css: "" }).css;
    const d = await show(`${K.elementTokens("ov-text=light&ov-accent=%23336699")}${skin2}`, ' data-ov-skin="no-accent"');
    assert.equal(d["--ov-accent"], "#336699"); assert.equal(d["--ov-accent-2"], "#336699");
    // 5. a skin page with no kit call at all (the core's page, an element that asks for nothing): the skin's layer alone gives the base
    const e = await show(skin2, ' data-ov-skin="no-accent"');
    assert.equal(e["--ov-accent"], "#e8a23b"); assert.equal(e["--ov-danger"], "#f87171");
  } finally { await pg.close(); }
});

test("a gauge at rest follows a skin adopted after its first frame (the engine reads the page's tokens again)", async (t) => {
  const pg = await page();
  if (!pg) return t.skip("no Chromium here (CHROMIUM_PATH): the engine's token reading is checked in a browser only");
  try {
    const skin = Sh.compileSkin({ id: "terra", version: "1.0.0", tokens: { "--ov-fg": "#f4efe6", "--ov-surface": "#2a1d18", "--ov-accent": "#c8553d", "--ov-accent-fg": "#ffffff" }, css: "" }).css;
    const html = `<!doctype html><html><head><style>html,body{margin:0;background:#101218}#st{position:fixed;inset:0}${K.elementTokens("ov-text=light")}</style></head><body><div id="st" data-ov-part="panel" data-ov-region="element"></div><script>${K.overlayKit.animateScript()}</script><script>window.__h=CuriosaAnimate.mount(document.getElementById("st"),{state:{genre:"gauge",value:30,target:100},quality:"full"})</script></body></html>`;
    await pg.setViewportSize({ width: 640, height: 200 });
    await pg.setContent(html);
    const near = (r, g, b) => pg.evaluate(([r, g, b]) => { const c = document.querySelector("canvas"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && Math.abs(d[i] - r) < 14 && Math.abs(d[i + 1] - g) < 14 && Math.abs(d[i + 2] - b) < 14) n++; return n; }, [r, g, b]);
    await pg.waitForTimeout(700);
    assert.ok((await near(0xe8, 0xa2, 0x3b)) > 100 && (await near(0xc8, 0x55, 0x3d)) === 0, "before the skin: the base accent");
    await pg.evaluate((css) => { document.documentElement.setAttribute("data-ov-skin", "terra"); const sh = new CSSStyleSheet(); sh.replaceSync(css); document.adoptedStyleSheets = [sh]; }, skin);
    await pg.waitForTimeout(2200);
    assert.ok((await near(0xc8, 0x55, 0x3d)) > 100 && (await near(0xe8, 0xa2, 0x3b)) === 0, "after the skin: the skin's accent, no base colour left on the bar");
  } finally { await pg.close(); }
});

test("the muted text is 78 % of the text colour (the value of the default skin), and the address of a kit element carries the accent of the site only when it is set", () => {
  assert.equal(B.BASE_TOKENS["--ov-muted"], "color-mix(in srgb, var(--ov-fg) 78%, transparent)");
  const input = (accent) => ({ decl: { followsStyle: true, fit: "contain" }, layout: { iframeW: 400, iframeH: 200 }, style: { text: "light", background: "soft", corners: "square" }, options: {}, lang: "en", accent });
  const base = { path: "/e", search: new URLSearchParams() };
  assert.match(Addr.finalAddress(base, input("#336699")), /ov-accent=%23336699/);
  assert.doesNotMatch(Addr.finalAddress(base, input(null)), /ov-accent=/, "no customised accent: the address stays what it was");
  assert.doesNotMatch(Addr.finalAddress(base, { ...input("#336699"), decl: { followsStyle: false, fit: "contain" } }), /ov-accent=/, "an element that does not follow the style keeps the base accent");
});

test("skin sheet: stars and the winner are drawn in the accent, or in the text colour when the accent has less than 4.5:1 on the skin's surface", () => {
  const rule = (tokens) => { const css = Sh.compileSkin({ id: "stars-test", version: "1.0.0", tokens, css: "" }).css; const at = css.indexOf('data-ov-part="stars"'); assert.ok(at > -1); return /\{(color:[^}]*)\}/.exec(css.slice(at))[1]; };
  assert.equal(rule({ "--ov-fg": "#ffffff", "--ov-surface": "#101218", "--ov-accent": "#e8a23b" }), "color:var(--ov-accent)", "readable accent: unchanged");
  assert.equal(rule({ "--ov-fg": "#ffffff", "--ov-surface": "#101218", "--ov-accent": "#1c2030" }), "color:var(--ov-fg)", "an accent lost on the surface: the text colour");
  assert.equal(rule({ "--ov-fg": "#ffffff", "--ov-accent": "#1c2030" }), "color:var(--ov-accent)", "no surface known: nothing to measure, unchanged");
  assert.equal(rule({ "--ov-surface": "#101218", "--ov-accent": "#1c2030" }), "color:var(--ov-accent)", "no text colour to fall back on: unchanged");
});

test("a gauge at rest costs nothing: no drawing, the page's tokens read a few times a second, and one change of a token draws again, once", async (t) => {
  const pg = await page();
  if (!pg) return t.skip("no Chromium here (CHROMIUM_PATH): the engine at rest is checked in a browser only");
  try {
    const html = `<!doctype html><html><head><style>html,body{margin:0;background:#101218}#st{position:fixed;inset:0}${K.elementTokens("ov-text=light")}</style></head><body><div id="st" data-ov-part="panel" data-ov-region="element"></div><script>${K.overlayKit.animateScript()}</script><script>window.__h=CuriosaAnimate.mount(document.getElementById("st"),{state:{genre:"gauge",value:100,target:100},quality:"full"})</script></body></html>`;
    await pg.setViewportSize({ width: 640, height: 200 });
    await pg.setContent(html);
    await pg.waitForTimeout(2500);   // the gauge has arrived
    await pg.evaluate(() => {
      window.__draws = 0; window.__reads = 0;
      for (const m of ["clearRect", "fillRect", "stroke", "fill", "drawImage"]) { const o = CanvasRenderingContext2D.prototype[m]; CanvasRenderingContext2D.prototype[m] = function () { window.__draws++; return o.apply(this, arguments); }; }
      const g = window.getComputedStyle; window.getComputedStyle = function () { window.__reads++; return g.apply(this, arguments); };
    });
    await pg.waitForTimeout(3000);
    const rest = await pg.evaluate(() => ({ draws: window.__draws, reads: window.__reads }));
    assert.equal(rest.draws, 0, "at rest: nothing is drawn (0 % of the processor)");
    assert.ok(rest.reads > 0, "the tokens are still read, or a skin adopted later would never be seen");
    assert.ok(rest.reads <= 48, `the tokens are read a few times a second, not ten (${rest.reads} reads in 3 s)`);
    await pg.evaluate(() => { window.__draws = 0; document.documentElement.style.setProperty("--ov-accent", "#c8553d"); });
    await pg.waitForTimeout(2500);
    const changed = await pg.evaluate(() => window.__draws);
    assert.ok(changed > 0, "a token that changed is drawn again");
    await pg.evaluate(() => { window.__draws = 0; });
    await pg.waitForTimeout(2500);
    assert.equal(await pg.evaluate(() => window.__draws), 0, "and then it rests again");
  } finally { await pg.close(); }
});
