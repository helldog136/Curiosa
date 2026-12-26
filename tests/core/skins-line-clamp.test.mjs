// `line-clamp` (docs/SKINS.md §6.3) : 3 à 6 lignes, seulement sur le titre ou le lien d'une carte ; le cœur écrit lui-même `display`, `overflow` et la forme préfixée.
import test from "node:test";
import assert from "node:assert/strict";

const { sanitizeSkinCss } = await import("@/core/skins/sanitize");
const run = (css) => sanitizeSkinCss(css, { skinId: "clamp-test" });
const codes = (r) => r.issues.map((i) => i.code);
const CARD = '[data-skin-part="card"]';

test("line-clamp 3 sur le titre d'une carte : accepté, display/overflow/préfixe écrits par le cœur", () => {
  const r = run(`${CARD} [data-skin-part="heading"]{line-clamp:3;color:#123456}`);
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  assert.match(r.css, /color:#123456;display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;-webkit-line-clamp:3;line-clamp:3/);
});

test("line-clamp 6 sur le lien d'une carte et d'un list-item : accepté", () => {
  for (const host of ["card", "list-item"]) {
    const r = run(`[data-skin-part="${host}"] [data-skin-part="link"]{line-clamp:6}`);
    assert.equal(r.ok, true, `${host}: ${JSON.stringify(r.issues)}`);
    assert.match(r.css, /-webkit-line-clamp:6/);
  }
});

test("le cœur pose display après les autres déclarations de la règle (le skin ne peut pas le contredire)", () => {
  const r = run(`${CARD} [data-skin-part="heading"]{line-clamp:4;display:flex}`);
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  assert.ok(r.css.lastIndexOf("display:-webkit-box") > r.css.indexOf("display:flex"));
});

test("valeurs refusées : 1, 2, 7, décimal, mot-clé", () => {
  for (const v of ["1", "2", "7", "3.5", "none", "3 4", "0"]) {
    const r = run(`${CARD} [data-skin-part="heading"]{line-clamp:${v}}`);
    assert.equal(r.ok, false, v);
    assert.ok(codes(r).includes("value-not-allowed"), `${v}: ${codes(r)}`);
    assert.doesNotMatch(r.css, /line-clamp|-webkit-box/);
  }
});

test("hors titre/lien de carte : refusé (prose, bouton, carte elle-même, nav, hors carte, pseudo-élément)", () => {
  for (const sel of [
    `${CARD} [data-skin-part="prose"]`, `${CARD} [data-skin-part="button"]`, CARD, '[data-skin-part="heading"]',
    '[data-skin-region="header"] [data-skin-part="nav-link"]', `${CARD} [data-skin-part="heading"]::after`,
  ]) {
    const r = run(`${sel}{line-clamp:3}`);
    assert.equal(r.ok, false, sel);
    assert.ok(codes(r).includes("line-clamp-scope"), `${sel}: ${codes(r)}`);
    assert.doesNotMatch(r.css, /line-clamp|-webkit-box/, sel);
  }
});

test("frères d'une carte (+ et ~) : refusés ; descendant et enfant : acceptés", () => {
  for (const sel of [`${CARD} + [data-skin-part="heading"]`, `${CARD} ~ [data-skin-part="link"]`, `${CARD} [data-skin-part="prose"] + [data-skin-part="heading"]`]) {
    const r = run(`${sel}{line-clamp:3}`);
    assert.equal(r.ok, false, sel);
    assert.ok(codes(r).includes("line-clamp-scope"), `${sel}: ${codes(r)}`);
  }
  for (const sel of [`${CARD} > [data-skin-part="heading"]`, `${CARD} [data-skin-part="card-body"] > [data-skin-part="link"]`]) assert.equal(run(`${sel}{line-clamp:3}`).ok, true, sel);
});

test("la forme préfixée et ses compagnons restent refusés quand le skin les écrit", () => {
  for (const d of ["-webkit-line-clamp:3", "-webkit-box-orient:vertical", "display:-webkit-box"]) {
    const r = run(`${CARD} [data-skin-part="heading"]{${d}}`);
    assert.equal(r.ok, false, d);
  }
});

test("line-clamp hors règle (keyframes, @supports) : refusé", () => {
  const r = run(`@media (prefers-reduced-motion: no-preference){@keyframes k{from{line-clamp:3}to{line-clamp:4}}}`);
  assert.equal(r.ok, false);
});
