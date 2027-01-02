// Module helper and checks for overlay elements (core 0.24.0): `ctx.overlay.tokens` / `tvFactor` / `tvTokens` (the function fifteen modules copied), and the
// advice rules "invisible at rest" and "readable" of the module:check kit, on faithful fake modules AND, when the modules repository is next to the core, on
// every module of it that offers elements (none must break: the rules are advice).
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const K = await import("@/core/overlays/moduleKit");
const { tokenValues } = await import("@/core/overlays/tokens");
const { TV_TYPE_SCALE } = await import("@/core/overlays/textScale");
const { fakeCtx } = await import("../../testsupport/fakeCtx.mjs");
const R = await import("../../testsupport/requirements/overlay.mjs");
after(() => R.closeBrowser());

test("tokens(query): the same values as the core page for every common style; empty without the style parameters; a hostile selector is refused", () => {
  for (const text of ["light", "dark"]) for (const surface of ["transparent", "soft"]) for (const corners of ["round", "square"]) {
    const css = K.elementTokens(new URLSearchParams({ "ov-text": text, "ov-surface": surface, "ov-corners": corners }));
    const v = tokenValues({ text, background: surface, corners });
    // (0.69.0) the four style tokens are exactly what they were, after the base layer of the other tokens
    assert.ok(css.endsWith(`:root{--ov-fg:${v["--ov-fg"]};--ov-surface:${v["--ov-surface"]};--ov-radius:${v["--ov-radius"]};--ov-border:${v["--ov-border"]}}`));
    assert.ok(css.startsWith("@layer ov-base{:root{--ov-accent:"));
  }
  assert.equal(K.elementTokens("ov-w=10"), "", "an address opened by hand: the module's own fallbacks apply");
  assert.equal(K.elementTokens("?ov-text=dark&ov-surface=weird"), K.elementTokens("ov-text=dark&ov-surface=transparent"), "an unknown surface is transparent");
  assert.match(K.elementTokens("ov-text=light", '[data-ov-region="element"]'), /@layer ov-base\{\[data-ov-region="element"\]\{--ov-accent:.*\}\}\[data-ov-region="element"\]\{--ov-fg:#ffffff/);
  assert.equal(K.elementTokens("ov-text=light", "x}body{color:red"), "");
  assert.equal(K.elementTokens({ "ov-text": "dark" }).includes("#111111"), true, "a plain object works too");
});

test("tvFactor and tvTokens: the factor in bounds (else 1) and the TV type scale of the core", () => {
  assert.equal(K.tvFactor("ov-tv=0.6667"), 0.6667); assert.equal(K.tvFactor("ov-tv=0"), 1); assert.equal(K.tvFactor("ov-tv=99"), 1); assert.equal(K.tvFactor(""), 1);
  const t = K.tvTokens("ov-tv=2");
  assert.match(t, /^--ov-tv:2;/);
  for (const [step, px] of Object.entries(TV_TYPE_SCALE)) assert.ok(t.includes(`--ov-text-${step}:calc(${px}px*var(--ov-tv))`), step);
});

test("ctx.overlay keeps the composition kit (0.19.0) and adds the element helpers; the test kit gives the real one; an older core has none", () => {
  for (const k of ["composeScript", "composeCss", "checkComposition", "resolveComposition", "copyPlacement", "tokens", "tvFactor", "tvTokens"]) assert.equal(typeof K.overlayKit[k], "function", k);
  assert.match(fs.readFileSync("src/core/modules/context.ts", "utf8"), /overlay: overlayKit,/);
  const ctx = fakeCtx({});
  assert.equal(ctx.overlay.tokens("ov-text=light"), K.elementTokens("ov-text=light"));
  assert.equal(typeof ctx.overlay.composeScript, "function");
  assert.equal(fakeCtx({ overlay: null }).overlay, undefined);
});

// ── The advice rules, on faithful fake modules ──────────────────────────────────────────────────────────────────────────────────────────────
const PAGE = {
  good: '<!doctype html><style>:root{--ov-fg:#fff}#p{background:var(--ov-surface,#222);color:var(--ov-fg,#fff);padding:12px}</style><div data-ov-region="element"><div id="p" data-ov-part="panel" hidden></div></div><script>/* shows the panel when data arrives */</script>',
  noData: '<!doctype html><style>#p{background:var(--ov-surface,#222);color:var(--ov-fg,#fff)}</style><div data-ov-region="element"><div id="p" data-ov-part="panel"><span data-ov-part="text">Aucune donnée</span></div></div>',
  emptyBox: '<!doctype html><style>#p{background:var(--ov-surface,#222);color:var(--ov-fg,#fff);height:80px;border:2px solid #fff}</style><div data-ov-region="element"><div id="p" data-ov-part="panel"></div></div>',
  hiddenByScript: '<!doctype html><style>#p{background:#222;height:80px}</style><div data-ov-region="element"><div id="p" data-ov-part="panel">x</div></div><script>document.getElementById("p").hidden = true</script>',
  inline016: '<!doctype html><style>[data-ov-part="card"]{background:var(--ov-surface,#223)}[data-ov-part="message"]{color:var(--ov-fg,#eee)}</style><div id="al-stage" style="--ov-fg:#ffffff;--ov-surface:transparent"><div data-ov-part="card" hidden><div data-ov-part="message"></div></div></div>',
  hardCoded: '<!doctype html><style>.box{background:#000;color:#fff}</style><div class="box" hidden></div>',
};
function fakeModule(pages) {
  const ids = Object.keys(pages);
  return {
    parsed: { ok: true, manifest: { id: "probe-mod", permissions: ["routes"], overlayElements: ids.map((id) => ({ id, label: id, fit: "fluid", followsStyle: id !== "hardCodedNoStyle", options: [] })) } },
    locales: { fr: {}, en: {} },
    definition: {
      overlayElements: Object.fromEntries(ids.map((id) => [id, (ctx) => ({ url: `/m/${ctx.instance.key}/element/${id}` })])),
      routes: { "element/:slug": (req, ctx) => new Response(pages[ctx.params.slug] ?? "", { headers: { "content-type": "text/html" } }) },
    },
  };
}
const rule = (id) => R.default.find((r) => r.id === id);

test("overlay.idle (advice): a page with a 'no data' text or an empty box is reported; a hidden panel (in the markup or by its script) passes", { timeout: 60000 }, async () => {
  assert.equal(rule("overlay.idle").level, "advice", "never refuses a module");
  const res = await rule("overlay.idle").run(fakeModule({ good: PAGE.good, noData: PAGE.noData, emptyBox: PAGE.emptyBox, hiddenByScript: PAGE.hiddenByScript }));
  const text = res.join("\n");
  assert.doesNotMatch(text, /"good"/);
  assert.match(text, /"noData"/);
  // A box drawn empty, or a panel the script hides, needs a real browser to be judged; without one (a CI runner without Chromium) the text check alone runs.
  if ((await R.paintedAtRest("<p>x</p>")) !== null) { assert.match(text, /"emptyBox"/); assert.doesNotMatch(text, /"hiddenByScript"/); }
  assert.deepEqual(await rule("overlay.idle").run({ parsed: { ok: true, manifest: { id: "x", overlayElements: [] } }, definition: {} }), { na: "the module offers no overlay page element" });
});

test("overlay.readable (advice): the 0.16.0 alerts bug (tokens written inline on an inner node) and a page that never reads the tokens are reported", () => {
  assert.equal(rule("overlay.readable").level, "advice");
  assert.deepEqual(R.readabilityProblems(PAGE.good), []);
  assert.match(R.readabilityProblems(PAGE.inline016).join(), /written inline on <div/);
  const hard = R.readabilityProblems(PAGE.hardCoded).join("\n");
  assert.match(hard, /never reads var\(--ov-fg\)/); assert.match(hard, /never read var\(--ov-surface\)/); assert.match(hard, /no part is marked/);
  assert.deepEqual(R.readabilityProblems('<html style="--ov-fg:#fff"><div data-ov-region="element" style="--ov-surface:#000" data-ov-part="panel">var(--ov-fg) var(--ov-surface)</div></html>'), [], "tokens on html or on the element node are right");
});

test("overlay.readable: a page that carries the core's animation engine draws its own text and panels from the tokens (nothing to report); any other page without var() is still reported", () => {
  const drawn = `<!doctype html><html><body><div id="st" data-ov-part="panel"></div><script>${K.overlayKit.animateScript()}</script><script>var A=window.CuriosaAnimate;A.mount(document.getElementById("st"),{state:{genre:"gauge"}})</script></body></html>`;
  assert.deepEqual(R.readabilityProblems(drawn), []);
  assert.match(R.readabilityProblems(drawn.replace(/<script>[\s\S]*<\/script>/, "<script>var A={}</script>")).join(), /never reads var\(--ov-fg\)/, "the engine must really be in the page");
  assert.match(R.readabilityProblems(drawn.replace(' data-ov-part="panel"', "")).join(), /no part is marked/, "the parts are still asked for");
  const named = '<html><body><div data-ov-part="panel"></div><!-- window.CuriosaAnimate = { --><script>/* win.CuriosaAnimate = { */\n// win.CuriosaAnimate = {\nvar t = "x"</script><p>window.CuriosaAnimate = {</p></body></html>';
  assert.match(R.readabilityProblems(named).join(), /never reads var\(--ov-fg\)/, "a comment or a text that names the engine does not carry it");
  const tail = '<html><body><div data-ov-part="panel"></div><script>var t = 1; // window.CuriosaAnimate = {\nvar u = "x"</script></body></html>';
  assert.match(R.readabilityProblems(tail).join(), /never reads var\(--ov-fg\)/, "a comment at the end of a line of code does not carry the engine");
  const quoted = `<html><body><div data-ov-part="panel"></div><script>var t = "x.CuriosaAnimate = {"; var v = 'a // b'; var w = \`y.CuriosaAnimate = {\`;</script></body></html>`;
  assert.match(R.readabilityProblems(quoted).join(), /never reads var\(--ov-fg\)/, "a string that contains the text does not carry the engine");
  assert.equal(R.codeOnly('a = "//x"; b = 1 // c\nd = \'it\\\'s\' /* e */ f').replace(/\s+/g, " "), 'a = ""; b = 1 d = \'\' f', "comments and string contents go, code stays (a // inside a string is not a comment)");
  const realEngine = `<html><body><div data-ov-part="panel"></div><script>var url="http://x"; window.CuriosaAnimate = {mount(){}};</script></body></html>`;
  assert.deepEqual(R.readabilityProblems(realEngine), [], "a real engine assignment after a string with // still counts");
});

test("appearance.literal (advice): a colour written as a value is reported; the five allowed cases and the tokens are not", () => {
  const r = rule("appearance.literal");
  assert.equal(r.level, "advice", "never refuses a module");
  const found = (css) => R.appearanceLiterals(`<style>${css}</style>`);
  assert.equal(found(".a{color:#ffffff;background:rgb(10,20,30)}").length, 2);
  assert.equal(found(".a{color:var(--ov-fg);background:var(--ov-surface,#14171c);border:1px solid var(--ov-border,rgba(255,255,255,.3))}").length, 0, "tokens, with any fallback, are the right way");
  assert.equal(found("@layer ov-base{:root{--ov-accent:#e8a23b}} :root{--ov-danger:#ff0000}").length, 0, "declaring a token is not a literal");
  assert.equal(found("@media print{.a{color:#000;background:#fff}}").length, 0, "1 printing");
  assert.equal(found("img.pic{background:#222} [data-ov-part=\"media\"]{background:#000} .thumb{border:1px solid #333}").length, 0, "2 the frame of a picture or a video");
  assert.equal(found(".tw{background:#9146ff} .dc{color:#5865f2}").length, 0, "3 a third-party brand mark");
  assert.equal(found(".red{color:#ff0000} .yellow{color:#ffdd00}").length, 2, "a plain red or yellow is not a brand");
  assert.equal(found(":root{--series-1:#4caf50;--chart-grid:#ccc;--data-a:rgb(1,2,3)}").length, 0, "4 the colours of data");
  assert.equal(found(".veil{background:rgba(0,0,0,.4)} .glow{box-shadow:0 0 8px rgba(255,255,255,.5)}").length, 0, "5 a neutral veil of 50 % or less");
  assert.equal(found(".veil{background:rgba(0,0,0,.8)}").length, 1, "a heavier black is a panel, it belongs to the surface token");
  assert.equal(found(".v{background:rgba(20,30,40,.3)}").length, 1, "a tinted veil is not neutral");
  assert.equal(found(".g{background:rgba(128,128,128,.4)}").length, 0, "5 a neutral grey veil is allowed too");
  assert.equal(found(".g{background:rgba(128,128,128,.8)}").length, 1, "a heavy grey is a panel");
  assert.equal(found(".qr{background:#fff;color:#000} [data-ov-part=\"qr\"]{background:#fff} canvas.code{background:#fff}").length, 0, "2 the frame of a QR code, like a picture");
  assert.equal(found(":root{--art-skin:#c8a27b;--art-line:rgb(1,2,3)}").length, 0, "4 the colours of a drawing (--art-*)");
  assert.match(found(".g{color:var(--ov-accent,#9146ff)}").join(), /--ov-accent falls back on #9146ff, the base is #e8a23b/, "a fallback is the core's base value");
  assert.equal(found(".g{color:var(--ov-accent,#E8A23B);background:var(--ov-danger,#f87171)}").length, 0);
  assert.equal(R.appearanceLiterals(`<div style="color:#abcdef">x</div>`).length, 1, "inline styles are read too");
  assert.equal(R.appearanceLiterals(`<script>el.style.color="#abcdef"</script>`).length, 0, "scripts are not read (advice, not a parser)");
});

// ── The modules repository, when it is next to the core ─────────────────────────────────────────────────────────────────────────────────────
const KNOWN_UNREADABLE = ["sponsor-ticker premium"];
const extras = [process.env.CURIOSA_EXTRAS_DIR].filter(Boolean).find((d) => fs.existsSync(path.join(d, "modules")));
test("modules repository: every module that offers elements passes both advice rules, except the generative maze (it always plays)", { skip: extras ? false : "set CURIOSA_EXTRAS_DIR to the modules repository (or run `npm run test:extras`) to run it", timeout: 300000 }, async () => {
  const { loadModuleDir } = await import("../../testsupport/loader.mjs");
  const found = [];
  for (const id of fs.readdirSync(path.join(extras, "modules")).sort()) {
    const file = path.join(extras, "modules", id, "module.json");
    if (!fs.existsSync(file) || !JSON.parse(fs.readFileSync(file, "utf8")).overlayElements?.length) continue;
    const m = await loadModuleDir(path.join(extras, "modules", id));
    for (const r of ["overlay.idle", "overlay.readable"]) { const res = await rule(r).run(m); if (Array.isArray(res) && res.length) found.push(`${id} ${r}: ${res.join("; ")}`); }
  }
  // "Invisible at rest" (advice) has two modes: in a real browser the page's script runs and only the generative maze (it always plays) is reported; WITHOUT a browser (the CI) the
  // rule reads the markup alone and also reports the countdown, whose markup says "0 days 0 hours…" until its script hides it. Those two are known; any other element fails.
  const IDLE_KNOWN = ["maze-overlay", "countdown"];
  assert.deepEqual(found.filter((f) => / overlay\.idle: /.test(f) && !IDLE_KNOWN.includes(f.split(" ")[0])), [], "a new element that paints something at rest");
  // "Readable" (advice): one element written after the readability advice does not read the tokens yet (the four drawn by the core's animation engine are not in the list: the engine reads the tokens itself): a RATCHET, not a skip: the list may only shrink (fixing one makes this test ask for
  // it to be removed here), a new element that does not read them fails. They are the modules' to fix (a change in the modules repository).
  const unreadable = found.filter((f) => / overlay\.readable: /.test(f)).flatMap((f) => [...f.matchAll(/element "([^"]+)"/g)].map((m) => `${f.split(" ")[0]} ${m[1]}`));
  assert.deepEqual([...new Set(unreadable)].sort(), KNOWN_UNREADABLE, "elements whose text and panels do not read the readability tokens (var(--ov-fg), var(--ov-surface))");
  assert.deepEqual(found.filter((f) => !/ overlay\.(idle|readable): /.test(f)), [], "nothing else fails");
});
