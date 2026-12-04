// Shares field (`kind: "shares"`, core 0.57.0): the pure rules (linked sliders, total always 100, locks), `normalizeShares`, the server checks of the items, the markup of the
// component (server render), FR/EN parity of its texts, the forbidden words (R9) and the proof that the other kinds did not change. The behaviour in a real browser (dragging,
// focus ring, 390 px, reduced motion) is NOT checked here.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");
const h = React.createElement;
const S = await import("@/core/shares");
const { cleanShareItems, cleanShareWords, sanitizeFormShares, SHARES_MAX_ITEMS } = await import("@/core/adminkit/shares");
const { AdminBlockForm } = await import("@/components/admin/AdminBlocks");
const { formLabels } = await import("@/components/admin/kitLabels");
const { makeTranslator } = await import("@/core/i18n/dictionary");
const { adminPageErgonomicsProblems } = await import("../../testsupport/index.mjs");
const { FORBIDDEN_WORDS } = await import("../../testsupport/ergonomics.mjs");
const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8"));
const fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));

const vals = (...n) => Object.fromEntries(n.map((v, i) => [`s${i}`, v]));
const list = (o) => Object.values(o);
const sum = (o) => list(o).reduce((a, b) => a + b, 0);

/* ───────────── the examples of the specification ───────────── */

test("moveShare: 50/30/20, the first to 70 -> 70/18/12 (largest remainder, in proportion)", () => {
  assert.deepEqual(list(S.moveShare(vals(50, 30, 20), [], "s0", 70)), [70, 18, 12]);
});

test("moveShare: 40/30(locked)/20/10, the first to 90 -> capped at 70 -> 70/30/0/0", () => {
  assert.deepEqual(list(S.moveShare(vals(40, 30, 20, 10), ["s1"], "s0", 90)), [70, 30, 0, 0]);
});

test("splitEvenly: three equal shares are 34/33/33, seven are 15/15/14 x5, locks keep their share", () => {
  assert.deepEqual(list(S.splitEvenly(vals(10, 10, 80), [])), [34, 33, 33]);
  assert.deepEqual(list(S.splitEvenly(vals(...Array(7).fill(1)), [])), [15, 15, 14, 14, 14, 14, 14]);
  assert.deepEqual(list(S.splitEvenly(vals(60, 20, 20), ["s0"])), [60, 20, 20]);
  assert.deepEqual(list(S.splitEvenly(vals(60, 30, 10, 0), new Set(["s0"]))), [60, 14, 13, 13], "100 - locks shared by the unlocked, earlier first");
});

test("moveShare: every other share locked -> the item takes what is left; locks summing to 100 -> the others are 0; a locked item moved by a tool obeys the other locks", () => {
  assert.deepEqual(list(S.moveShare(vals(40, 35, 25), ["s1", "s2"], "s0", 10)), [40, 35, 25], "nothing to give or take: the slider is disabled in the screen");
  assert.deepEqual(list(S.moveShare(vals(60, 40, 0), ["s0", "s1"], "s2", 50)), [60, 40, 0]);
  assert.deepEqual(list(S.moveShare(vals(40, 30, 30), ["s0"], "s0", 90)), [90, 5, 5], "a locked item set by a tool moves (the screen disables its slider)");
  assert.deepEqual(list(S.moveShare(vals(0, 0, 100), [], "s2", 40)), [30, 30, 40], "all the others at 0: equal shares");
  assert.deepEqual(list(S.moveShare(vals(100), [], "s0", 20)), [100], "a single item always has 100");
  assert.equal(S.maxShare(vals(40, 30, 20, 10), ["s1"], "s0"), 70);
  assert.equal(S.canMove(["s0", "s1", "s2"], ["s1", "s2"], "s0"), false);
  assert.equal(S.canMove(["s0", "s1", "s2"], ["s1"], "s0"), true);
});

test("moveShare and splitEvenly do not change their input and keep the display order", () => {
  const input = vals(50, 30, 20);
  const copy = { ...input };
  S.moveShare(input, ["s1"], "s0", 60);
  S.splitEvenly(input, []);
  assert.deepEqual(input, copy);
  assert.deepEqual(Object.keys(S.moveShare({ b: 50, a: 50 }, [], "a", 10, ["a", "b"])), ["a", "b"]);
});

test("ids such as constructor or __proto__ are plain keys", () => {
  const out = S.moveShare({ constructor: 50, ["__proto__"]: 50 }, [], "constructor", 70);
  assert.equal(out.constructor, 70);
  assert.equal(Object.getPrototypeOf(out), Object.prototype);
  assert.deepEqual(S.normalizeShares(["constructor", "toString"], JSON.stringify({ constructor: 30, toString: 70 })), { constructor: 30, toString: 70 });
});

/* ───────────── the properties, on 6000 random operations ───────────── */

test("6000 random operations: whole numbers, 0 to 100, total 100, locks intact, the moved value capped", () => {
  let seed = 20260612;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  let ops = 0;
  while (ops < 6000) {
    const n = int(1, 14);
    const ids = Array.from({ length: n }, (_, i) => `i${i}`);
    let values = S.normalizeShares(ids, rnd() < 0.5 ? undefined : JSON.stringify(Object.fromEntries(ids.map((id) => [id, int(0, 100)]))));
    assert.ok(S.isValidSplit(values), JSON.stringify(values));
    let locks = new Set();
    for (let k = 0; k < 40 && ops < 6000; k++, ops++) {
      const before = values;
      let movedId = null;
      const r = rnd();
      if (r < 0.2) {
        const id = ids[int(0, n - 1)];
        const next = new Set(locks);
        if (next.has(id)) next.delete(id); else next.add(id);
        locks = next;
        continue;
      }
      if (r < 0.3) {
        values = S.splitEvenly(values, locks, ids);
      } else {
        const id = ids[int(0, n - 1)];
        const v = int(-20, 130);
        movedId = id;
        const cap = S.maxShare(before, locks, id);
        values = S.moveShare(before, locks, id, v, ids);
        const others = ids.filter((x) => x !== id && !locks.has(x));
        assert.equal(values[id], others.length ? Math.max(0, Math.min(cap, v)) : cap, `moved value ${id} -> ${v} (cap ${cap})`);
      }
      assert.ok(S.isValidSplit(values), `${JSON.stringify(values)} after ${JSON.stringify([...locks])}`);
      assert.equal(sum(values), 100);
      assert.deepEqual(Object.keys(values), ids, "same ids, same order");
      for (const id of locks) if (id !== movedId) assert.equal(values[id], before[id], `lock ${id} intact`);
    }
  }
  assert.equal(ops, 6000);
});

test("the unlocked others keep their order of size when one item moves (in proportion)", () => {
  const out = S.moveShare(vals(10, 50, 30, 10), [], "s0", 40);
  assert.ok(out.s1 >= out.s2 && out.s2 >= out.s3, JSON.stringify(out));
  assert.equal(sum(out), 100);
});

/* ───────────── normalizeShares ───────────── */

test("normalizeShares: absent, empty, invalid or without any known id -> equal shares", () => {
  const ids = ["a", "b", "c"];
  for (const raw of [undefined, null, "", "   ", "not json", "[1,2,3]", "42", "null", "{}", JSON.stringify({ z: 50, y: 50 })]) assert.deepEqual(S.normalizeShares(ids, raw), { a: 34, b: 33, c: 33 }, String(raw));
  assert.deepEqual(S.normalizeShares([], "{}"), {});
  assert.deepEqual(S.normalizeShares(["a", "a", "b"], undefined), { a: 50, b: 50 }, "a repeated id counts once");
});

test("normalizeShares: a text that is already right comes back unchanged, from a string or an object", () => {
  const ok = { a: 50, b: 30, c: 20 };
  assert.deepEqual(S.normalizeShares(["a", "b", "c"], JSON.stringify(ok)), ok);
  assert.deepEqual(S.normalizeShares(["a", "b", "c"], ok), ok);
  assert.equal(S.writeShares(ok, ["a", "b", "c"]), JSON.stringify(ok));
  assert.deepEqual(Object.keys(S.normalizeShares(["c", "a", "b"], ok)), ["c", "a", "b"], "the order of ids");
});

test("normalizeShares: a new item arrives at floor(100/(n+1)) taken from the others in proportion", () => {
  assert.deepEqual(S.normalizeShares(["a", "b", "c", "d"], JSON.stringify({ a: 50, b: 30, c: 20 })), { a: 38, b: 22, c: 15, d: 25 });
  assert.deepEqual(S.normalizeShares(["a", "b", "c"], JSON.stringify({ a: 50, b: 50 })), { a: 34, b: 33, c: 33 }, "two to three: 33 for the new one, the others share 67");
  const two = S.normalizeShares(["a", "b", "c", "d"], JSON.stringify({ a: 60, b: 40 }));
  assert.equal(sum(two), 100);
  assert.equal(two.d, 25, "the last one arrives at floor(100/4); the one before it was at floor(100/3) and shrinks with the others");
  assert.ok(two.a > two.b, JSON.stringify(two));
  assert.deepEqual(S.normalizeShares(["a"], undefined), { a: 100 });
  assert.deepEqual(S.normalizeShares(["a", "b"], JSON.stringify({ a: 100 })), { a: 50, b: 50 });
});

test("normalizeShares: a removed item's share goes to the others in proportion; unknown ids are dropped", () => {
  assert.deepEqual(S.normalizeShares(["a", "c"], JSON.stringify({ a: 50, b: 30, c: 20 })), { a: 71, c: 29 });
  assert.deepEqual(S.normalizeShares(["a", "b"], JSON.stringify({ a: 40, b: 40, gone: 20 })), { a: 50, b: 50 });
  assert.deepEqual(S.normalizeShares(["a", "b"], JSON.stringify({ a: 0, b: 0 })), { a: 50, b: 50 }, "all at 0: equal");
});

test("normalizeShares: bad numbers are treated as absent, other totals are scaled to 100", () => {
  assert.deepEqual(S.normalizeShares(["a", "b"], JSON.stringify({ a: 30, b: "x" })), { a: 50, b: 50 }, "a bad value counts as a new item (floor(100/2) for it)");
  assert.deepEqual(S.normalizeShares(["a", "b"], JSON.stringify({ a: -5, b: 40 })), { a: 50, b: 50 });
  assert.deepEqual(S.normalizeShares(["a", "b"], JSON.stringify({ a: 1, b: 3 })), { a: 25, b: 75 });
  assert.deepEqual(S.normalizeShares(["a", "b"], JSON.stringify({ a: "30", b: "70" })), { a: 30, b: 70 });
  for (const out of [S.normalizeShares(["a", "b", "c"], JSON.stringify({ a: 33.4, b: 33.3, c: 33.3 })), S.normalizeShares(["a", "b", "c"], JSON.stringify({ a: 1e9, b: 1, c: 0 }))]) assert.ok(S.isValidSplit(out), JSON.stringify(out));
});

test("readPercent: whole numbers only, from 0 to the cap", () => {
  assert.deepEqual(S.readPercent("25", 70), { ok: true, value: 25 });
  assert.deepEqual(S.readPercent(" 0 ", 70), { ok: true, value: 0 });
  for (const bad of ["", "40.5", "-1", "abc", "1e2", "101", "1000"]) assert.deepEqual(S.readPercent(bad, 70), { ok: false, reason: "range" }, bad);
  assert.deepEqual(S.readPercent("75", 70), { ok: false, reason: "cap" });
  assert.deepEqual(S.readPercent("100", 100), { ok: true, value: 100 });
});

test("shareStyle: 8 hues, then hatches, then dots, then again (24 combinations)", () => {
  assert.deepEqual([0, 7, 8, 16, 24].map((i) => S.shareStyle(i)), [{ hue: 0, pattern: 0 }, { hue: 7, pattern: 0 }, { hue: 0, pattern: 1 }, { hue: 0, pattern: 2 }, { hue: 0, pattern: 0 }]);
  const seen = new Set(Array.from({ length: 24 }, (_, i) => JSON.stringify(S.shareStyle(i))));
  assert.equal(seen.size, 24);
});

test("labelFits: the label stays only where it fits (and always from 5 % before the bar is measured)", () => {
  assert.equal(S.labelFits(40, 0, 3, false), true);
  assert.equal(S.labelFits(4, 0, 3, false), false);
  assert.equal(S.labelFits(40, 300, 3, false), true);
  assert.equal(S.labelFits(3, 300, 12, false), false);
  assert.equal(S.labelFits(8, 300, 12, true), false, "a lock takes room too");
});

/* ───────────── what the server lets through ───────────── */

test("cleanShareItems: at most 60 items, unique text ids, a name, a logo only when it passes the image rules (alt required)", () => {
  const ok = cleanShareItems([{ id: "a", label: "Atelier Lune", image: { src: "/uploads/x.png", alt: "Logo Atelier Lune" } }, { id: "b", label: "Café Étoile" }]);
  assert.deepEqual(ok, [{ id: "a", label: "Atelier Lune", image: { src: "/uploads/x.png", alt: "Logo Atelier Lune" } }, { id: "b", label: "Café Étoile" }]);
  assert.deepEqual(cleanShareItems([{ id: "a", label: "A", image: { src: "https://evil.example/x.png", alt: "x" } }]), [{ id: "a", label: "A" }], "a host that is not declared");
  assert.deepEqual(cleanShareItems([{ id: "a", label: "A", image: { src: "/uploads/x.png" } }]), [{ id: "a", label: "A" }], "no alt, no image");
  assert.deepEqual(cleanShareItems([{ id: "a", label: "A", image: { src: "/admin/secret.png", alt: "x" } }]), [{ id: "a", label: "A" }]);
  assert.deepEqual(cleanShareItems([{ id: "a", label: "A", image: { src: "https://cdn.example.com/x.png", alt: "x" } }], ["cdn.example.com"])[0].image.src, "https://cdn.example.com/x.png");
  assert.deepEqual(cleanShareItems([{ id: "a", label: "A" }, { id: "a", label: "B" }, { id: "", label: "C" }, { id: 7, label: "D" }, { id: "e", label: "  " }, null, 3, { id: "x".repeat(65), label: "F" }]), [{ id: "a", label: "A" }]);
  assert.equal(cleanShareItems(Array.from({ length: 100 }, (_, i) => ({ id: `i${i}`, label: `Item ${i}` }))).length, SHARES_MAX_ITEMS);
  assert.deepEqual(cleanShareItems("nope"), []);
  assert.equal(cleanShareItems([{ id: "a", label: "x".repeat(500) }])[0].label.length, 120);
});

test("sanitizeFormShares: a form without a shares field is returned as is; addHref must be a page of the site", () => {
  const plain = { type: "adminForm", action: "a", submitLabel: "Save", fields: [{ name: "t", label: "T" }] };
  assert.equal(sanitizeFormShares(plain), plain);
  const f = (extra) => sanitizeFormShares({ ...plain, fields: [{ name: "s", label: "Split", kind: "shares", shares: [{ id: "a", label: "A" }], ...extra }] }).fields[0];
  assert.equal(f({ addHref: "/admin/x" }).addHref, "/admin/x");
  for (const bad of ["//evil.example", "https://evil.example", "javascript:alert(1)", "/a b", "/a\\b", "x"]) assert.equal(f({ addHref: bad }).addHref, undefined, bad);
  assert.deepEqual(f({ shares: undefined }).shares, []);
});

/* ───────────── the markup ───────────── */

const block = (extra = {}, items) => ({ type: "adminForm", action: "save", submitLabel: "Save the split", fields: [{ name: "split", label: "Share of each partner", kind: "shares", shares: items ?? [{ id: "a", label: "Atelier Lune" }, { id: "b", label: "Café Étoile" }, { id: "c", label: "Studio Brume" }, { id: "d", label: "Maison Aurore" }], ...extra }] });
const render = (b, lang = "en") => renderToStaticMarkup(h(AdminBlockForm, { instanceId: "i1", block: b, labels: formLabels(makeTranslator(lang), lang, b) }));

test("component: 4 items, equal shares at the start: card, total pill, split button, bar, written legend, search, one row each, hidden value", () => {
  const html = render(block());
  assert.match(html, /data-shares=""/);
  assert.match(html, /<h3[^>]*>Share of each partner/);
  assert.match(html, /Equal shares/);
  assert.doesNotMatch(html, /Total 100/, "no constant pill");
  assert.match(html, />Split evenly</);
  assert.match(html, /role="img" aria-label="Shares: Atelier Lune 25%, Café Étoile 25%, Studio Brume 25%, Maison Aurore 25%"/);
  assert.equal((html.match(/data-share-row=/g) ?? []).length, 4);
  assert.match(html, /type="search"[^>]*placeholder="Find an item"/);
  assert.match(html, /<label[^>]*class="sr-only"[^>]*>Find an item<\/label>/);
  assert.match(html, /<input type="hidden" name="split" value="\{&quot;a&quot;:25,&quot;b&quot;:25,&quot;c&quot;:25,&quot;d&quot;:25\}"\/>/);
  assert.match(html, /aria-label="Share of Atelier Lune"[^>]*aria-valuetext="25%"/);
  assert.match(html, /<span class="sr-only">Share of Atelier Lune<\/span>/);
  assert.match(html, /aria-pressed="false"[^>]*aria-label="Lock the share of Atelier Lune"/);
  assert.doesNotMatch(html, /Unlock the share|Frequency|Répartition/);
  assert.match(html, /<div role="status" aria-live="polite"[^>]*class="sr-only"[^>]*data-shares-status="">\s*<\/div>/, "a polite status region, empty at the first display");
  assert.match(html, /aria-label="Aide : Appearance frequency"|data-helptip/);
  assert.doesNotMatch(html, /More than all|Excluded|data-shares-empty/);
  // the sliders and percent fields are detached from the form: never posted, never validated by the browser
  for (const input of html.match(/<input type="(range|number|search)"[^>]*>/g)) { assert.match(input, /form="/); assert.doesNotMatch(input, / name=/); }
});

test("component: the saved split is used; 0 % is flagged Excluded; more than 50 % warns; the written legend names every item", () => {
  const html = render(block({ value: JSON.stringify({ a: 62, b: 38, c: 0, d: 0 }) }));
  assert.match(html, /Custom shares/);
  assert.equal((html.match(/data-shares-warn=/g) ?? []).length, 1);
  assert.match(html, /More than all the others combined\./);
  assert.equal((html.match(/data-shares-zero=""/g) ?? []).length, 2);
  assert.equal((html.match(/0% · Excluded/g) ?? []).length, 2);
  assert.match(html, /Studio Brume 0%/);
  assert.match(html, /Shares: Atelier Lune 62%, Café Étoile 38%, Studio Brume 0%, Maison Aurore 0%/);
  assert.equal((html.match(/class="shares-seg/g) ?? []).length, 2, "an item at 0 % has no segment");
});

test("component: no item -> a sentence (and the button only with addHref); one item -> 100 %, disabled, no lock, no warning", () => {
  const none = render(block({}, []));
  assert.match(none, /No item to share\./);
  assert.doesNotMatch(none, /Add an item|Split evenly|type="search"/);
  assert.match(render(block({ addHref: "/admin/x" }, [])), /<a href="\/admin\/x"[^>]*>Add an item<\/a>/);
  const one = render(block({ addHref: "/admin/x" }, [{ id: "a", label: "Atelier Lune" }]));
  assert.match(one, /Only one item: it takes 100%\./);
  assert.match(one, /<a href="\/admin\/x"[^>]*>Add a second item<\/a>/);
  assert.doesNotMatch(one, /aria-pressed|data-shares-warn|type="search"|Total 100%/);
  assert.match(one, /type="range"[^>]*disabled=""/);
  assert.match(one, /value="\{&quot;a&quot;:100\}"/);
});

test("component: French texts; the logo is an image with its alt, the initials otherwise; 13+ items fold the legend", () => {
  const html = render(block({}, [{ id: "a", label: "Atelier Lune", image: { src: "/uploads/x.png", alt: "Logo Atelier Lune" } }, { id: "b", label: "Café Étoile" }]), "fr");
  assert.match(html, /Parts égales/);
  assert.doesNotMatch(html, /Total 100/);
  assert.match(html, /Répartir également/);
  assert.match(html, /<img src="\/uploads\/x\.png" alt="Logo Atelier Lune"/);
  assert.match(html, /<span aria-hidden="true">CÉ<\/span>/);
  assert.match(html, /Verrouiller la part de Café Étoile/);
  assert.match(html, /aria-valuetext="50 %"/);
  assert.match(html, /aria-label="Part de Café Étoile"/);
  const many = Array.from({ length: 13 }, (_, i) => ({ id: `i${i}`, label: `Item ${i}` }));
  assert.match(render(block({}, many)), /<details[^>]*><summary[^>]*>Show the shares in writing<\/summary>/);
  assert.doesNotMatch(render(block({}, many.slice(0, 12))), /<details/);
});

test("component: an older call without the texts falls back to a text field holding the JSON (nothing breaks)", () => {
  const b = block({ value: '{"a":100}' });
  const html = renderToStaticMarkup(h(AdminBlockForm, { instanceId: "i1", block: b }));
  assert.doesNotMatch(html, /data-shares/);
  assert.match(html, /<input[^>]*name="split"[^>]*type="text"|<input[^>]*type="text"[^>]*name="split"/);
});

test("the form passes the ergonomics kit: one field for R4, no forbidden word, label short", () => {
  assert.deepEqual(adminPageErgonomicsProblems([block()]).filter((p) => ["R4", "R9", "R10", "R11", "R13"].includes(p.rule)), []);
});

/* ───────────── texts: FR/EN parity, forbidden words ───────────── */

const keysOf = (dict) => Object.keys(dict).filter((k) => k.startsWith("shares.")).sort();
const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test("texts: the same shares.* keys and the same {variables} in English and French; none empty", () => {
  assert.deepEqual(keysOf(en), keysOf(fr));
  assert.ok(keysOf(en).length >= 20);
  for (const k of keysOf(en)) {
    assert.ok(en[k].trim() && fr[k].trim(), k);
    assert.deepEqual(vars(en[k]), vars(fr[k]), k);
  }
});

test("texts: every text the component reads exists, and none is left unused", () => {
  const src = fs.readFileSync("src/components/admin/SharesField.tsx", "utf8");
  const used = new Set([...src.matchAll(/say\(labels, "([\w.]+)"/g)].map((m) => `shares.${m[1]}`).concat([...src.matchAll(/"(\w+)" : "(\w+)"/g)].flatMap((m) => [`shares.${m[1]}`, `shares.${m[2]}`])));
  for (const k of ["equalState", "customState", "errRange", "errCap", "noMatch", "restHint"]) used.add(`shares.${k}`);
  const labelKeys = fs.readFileSync("src/components/admin/kitLabels.ts", "utf8");
  for (const k of keysOf(en)) assert.ok(labelKeys.includes(`"${k.slice(7)}"`), `${k} is sent to the field`);
  for (const k of keysOf(en)) assert.ok(used.has(k) || src.includes(`"${k.slice(7)}"`), `${k} is used`);
});

test("texts: no forbidden word (R9), no exclamation mark, no reassurance, short sentences (R13, R32)", () => {
  const re = new RegExp(`(?<![\\p{L}])(${FORBIDDEN_WORDS.join("|")})(?![\\p{L}])`, "iu");
  for (const [lang, dict] of [["en", en], ["fr", fr]]) {
    for (const k of keysOf(dict)) {
      assert.doesNotMatch(dict[k], re, `${lang} ${k}`);
      assert.doesNotMatch(dict[k], /!/, `${lang} ${k}`);
      assert.doesNotMatch(dict[k], /veuillez|don't worry|ne vous inquiétez|rien n'est perdu|nothing is lost/i, `${lang} ${k}`);
      assert.ok(dict[k].split(/\s+/).length <= 20, `${lang} ${k}: 20 words at most`);
    }
  }
  for (const k of keysOf(fr)) assert.doesNotMatch(fr[k], /\d%/, `fr ${k}: the percent sign follows a space`);
});

test("texts: neutral words by default (no sponsor, no display), one notion 'Part de {n}', no constant pill, no changing lock label", () => {
  for (const [lang, dict] of [["en", en], ["fr", fr]]) {
    for (const k of keysOf(dict)) {
      assert.doesNotMatch(dict[k], /sponsor|affich|display|shown|appear|apparaît|fréquence|frequency|répartition/i, `${lang} ${k}`);
    }
    assert.equal("shares.lockOff" in dict || "shares.lockOn" in dict || "shares.total" in dict, false, lang);
  }
  assert.equal(en["shares.lock"], "Lock the share of {n}");
  assert.equal(fr["shares.lock"], "Verrouiller la part de {n}");
  assert.equal(fr["shares.slider"], "Part de {n}");
  assert.equal(fr["shares.pct"], fr["shares.slider"]);
  assert.equal(fr["shares.warn"], "Plus que tous les autres ensemble.");
  assert.equal(en["shares.warn"], "More than all the others combined.");
  assert.match(fr["shares.never"], /^Exclu$/);
});

test("errRange: the example is never above the bound (max 10 -> 10; max 100 -> 25; max 0 -> 0)", () => {
  const html = (max) => {
    const items = [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }];
    // Locked shares make the cap: the typed text is checked in the browser, here the sentence is built from the same call as the component.
    const t = en["shares.errRange"];
    return t.replace("{max}", String(max)).replace("{example}", String(Math.min(max, 25)));
  };
  assert.equal(html(10), "Enter a whole number between 0 and 10, for example 10.");
  assert.equal(html(100), "Enter a whole number between 0 and 100, for example 25.");
  assert.equal(html(0), "Enter a whole number between 0 and 0, for example 0.");
  const src = fs.readFileSync("src/components/admin/SharesField.tsx", "utf8");
  assert.match(src, /example: Math\.min\(cap, 25\)/);
  assert.match(fr["shares.errRange"], /par exemple \{example\}/);
  assert.doesNotMatch(en["shares.errRange"] + fr["shares.errRange"], /\b25\b/, "no fixed example in the text");
});

test("the lock: one fixed label and aria-pressed, the state by the padlock shape (closed or open)", () => {
  const html = render(block({ value: JSON.stringify({ a: 40, b: 30, c: 20, d: 10 }) }));
  const locks = html.match(/<button[^>]*data-share-lock="[^"]+"[^>]*>/g) ?? [];
  assert.equal(locks.length, 4);
  for (const b of locks) assert.match(b, /aria-pressed="false"/);
  const src = fs.readFileSync("src/components/admin/SharesField.tsx", "utf8");
  assert.match(src, /aria-pressed=\{isLocked\} aria-label=\{lockLabel\}/);
  assert.match(src, /tr\("lock", \{ n: item\.label \}\)/);
  assert.match(src, /<LockIcon closed=\{isLocked\}/);
});

test("the status region: polite, hidden, empty at the first display; the message is the 'bar' string, 12 items then '... and N more'", () => {
  const src = fs.readFileSync("src/components/admin/SharesField.tsx", "utf8");
  assert.match(src, /role="status" aria-live="polite"/);
  assert.match(src, /useState\(""\)/);
  assert.match(src, /ANNOUNCE_MAX = 12/);
  assert.match(src, /tr\("more", \{ n: items\.length - ANNOUNCE_MAX \}\)/);
  assert.equal(en["shares.bar"].replace("{list}", "A 40%, B 35%"), "Shares: A 40%, B 35%");
  assert.equal(fr["shares.bar"].replace("{list}", "A 40 %"), "Parts : A 40 %");
  assert.equal(fr["shares.more"].replace("{n}", "48"), "… et 48 autres");
  const html = render(block({}, Array.from({ length: 60 }, (_, i) => ({ id: `i${i}`, label: `Item ${i}` }))));
  assert.equal((html.match(/data-shares-status=""/g) ?? []).length, 1);
  assert.match(html, /data-shares-status="">\s*<\/div>/);
});

test("words: the module's own words replace the neutral ones; without words nothing changes; cleaned on the server", () => {
  const items = [{ id: "a", label: "Atelier Lune" }];
  const words = { search: "Find a partner", zeroT: "No partner.", oneT: "Only one partner.", oneB: "Add another partner", never: "Paused", warn: "Dominant", restHint: "Free another partner" };
  const withWords = render(block({ words, addHref: "/admin/x" }, items));
  assert.match(withWords, /Only one partner\./);
  assert.match(withWords, />Add another partner</);
  assert.doesNotMatch(withWords, /Only one item/);
  const two = render(block({ words, value: JSON.stringify({ a: 70, b: 30, c: 0 }) }, [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }]));
  assert.match(two, /placeholder="Find a partner"/);
  assert.match(two, /0% · Paused/);
  assert.match(two, /Dominant/);
  assert.doesNotMatch(two, /Excluded|More than all/);
  assert.equal(render(block({ words: undefined }, items)), render(block({}, items)));
  assert.deepEqual(cleanShareWords({ search: "  Find \n a   partner ", bogus: "x", never: 5, warn: "", tip: "x".repeat(500), noMatch: "<b>None</b>" }), { search: "Find a partner", tip: "x".repeat(120), noMatch: "<b>None</b>" });
  assert.deepEqual(cleanShareWords("nope"), {});
  assert.deepEqual(cleanShareWords(["a"]), {});
  assert.deepEqual(cleanShareWords({ constructor: "x", __proto__: "y" }), {});
  const plain = { type: "adminForm", action: "a", submitLabel: "Save", fields: [{ name: "s", label: "Share", kind: "shares", shares: [{ id: "a", label: "A" }], words: { zeroB: "Add", evil: "x" } }] };
  assert.deepEqual(sanitizeFormShares(plain).fields[0].words, { zeroB: "Add" });
  assert.equal("words" in sanitizeFormShares({ ...plain, fields: [{ ...plain.fields[0], words: { evil: "x" } }] }).fields[0], false);
  assert.match(render(block({ words: { search: "<b>x</b>" } }, [{ id: "a", label: "A" }, { id: "b", label: "B" }])), /placeholder="&lt;b&gt;x&lt;\/b&gt;"/, "escaped by React");
});

/* ───────────── nothing else changed ───────────── */

test("the other kinds render as before, and a form without a shares field gets no shares texts", () => {
  const b = { type: "adminForm", action: "save", submitLabel: "Save", fields: [
    { name: "title", label: "Title", example: "Opening night" },
    { name: "note", label: "Note", kind: "textarea" },
    { name: "mode", label: "Mode", kind: "segmented", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] },
    { name: "on", label: "Active", kind: "switch", value: "on" },
    { name: "count", label: "Count", kind: "number", min: 1, max: 9, unit: "items", value: "3" },
    { name: "who", label: "Who", kind: "select", options: [{ value: "x", label: "X" }] },
    { name: "keep", label: "Keep", kind: "checkbox" },
    { name: "h", label: "H", kind: "hidden", value: "7" },
  ] };
  const labels = formLabels(makeTranslator("en"), "en", b);
  assert.equal("shares" in labels, false);
  assert.deepEqual(Object.keys(labels).sort(), ["datetime", "dialog", "duration", "example", "fold", "hints", "invalid", "locale", "more", "period"].filter((k) => k in labels).sort());
  const html = render(b);
  assert.doesNotMatch(html, /data-shares|shares-/);
  assert.match(html, /<input[^>]*name="title"/);
  assert.match(html, /<textarea[^>]*name="note"/);
  assert.match(html, /type="radio"[^>]*name="mode"|name="mode"[^>]*type="radio"/);
  assert.match(html, /role="switch"/);
  assert.match(html, /<select[^>]*name="who"/);
  assert.match(html, /<input type="hidden" name="h" value="7"\/>/);
  assert.match(html, /Save/);
});

test("the module API: ctx.api.shares.normalize is the same rule (real api type and the test kit)", async () => {
  const { fakeCtx } = await import("../../testsupport/index.mjs");
  const ctx = fakeCtx({});
  assert.deepEqual(ctx.api.shares.normalize(["a", "b", "c"], undefined), { a: 34, b: 33, c: 33 });
  assert.deepEqual(ctx.api.shares.normalize(["a", "b"], '{"a":70,"b":30,"gone":5}'), { a: 70, b: 30 });
  const api = fs.readFileSync("src/core/modules/api.ts", "utf8");
  assert.match(api, /shares: \{ normalize: \(ids, raw\) => normalizeShares\(/);
});
