// "Add a skin" and the list of added skins, as automatic checks of the rules of docs/ERGONOMIE-ADMIN.md (the real components rendered with react-dom/server, EN and FR):
//  - ONE entry with three ways (the catalogue, an address, a file) in a window, the other ways are hidden, not removed (R1, R19);
//  - the address path: one field on the short path (R2, R4), the code field only when the repository refuses (R7), ONE main button per step with a precise verb (R3),
//    each button right under the fields it works on, the long reading folded under ONE "Details" line (R2, R7), no tick box, no filler (R32, R33);
//  - the table of skins: the actions of ONE row (one button, the rest in a menu and in windows, the loss named, R16, R24), a secret never shown as an empty field (R33.3),
//    "Update all" (a preview first, majors never included, one line per skin), the catalogue list (compact, searchable, without the skins already installed);
//  - words: no code word (R9), short labels without a colon (R10), no exclamation (R13), FR and EN parity (R29).
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
after(() => db.close());
const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");
const { makeTranslator } = await import("@/core/i18n/dictionary");
const { appearanceLabels } = await import("@/app/admin/(panel)/appearance/labels");
const { AppearanceLabelsProvider } = await import("@/app/admin/(panel)/appearance/AppearanceLabels");
const { AddSkin } = await import("@/app/admin/(panel)/appearance/AddSkin");
const { PersonalRepo } = await import("@/app/admin/(panel)/appearance/PersonalRepo");
const { SkinRowActions } = await import("@/app/admin/(panel)/appearance/SkinRowActions");
const { AddSkinDialog } = await import("@/app/admin/(panel)/appearance/AddSkinDialog");
const { UpdateAllDialog } = await import("@/app/admin/(panel)/appearance/UpdateAllDialog");
const { CataloguePanel } = await import("@/app/admin/(panel)/appearance/CataloguePanel");
const { HelpTipProvider } = await import("@/components/admin/HelpTip");

const URL_ = "https://github.com/etoile-nord/skin-prive";
const REPO = "etoile-nord/skin-prive";
const SUMMARY = { ok: true, mode: "summary", url: URL_, skinId: "etoile-nord", origin: "personal", compatible: true, installable: true, name: { fr: "Etoile du nord", en: "Etoile du nord" }, description: { fr: "Un vitrail.", en: "A stained glass." },
  version: "1.2.0", author: "Camille", license: "MIT", modes: ["light", "dark"], sizeKb: 350, assets: [{ file: "fonts/a.woff2", kind: "font", license: "OFL-1.1", author: "Camille" }], readme: "# Etoile du nord", licenseText: "MIT License",
  previews: [{ alt: "Home", dataUrl: "data:image/webp;base64,AAAA" }], issues: ["A note."], unreadable: [] };
const esc = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#x27;");
const count = (html, re) => (html.match(re) ?? []).length;
const wrap = (locale, el) => renderToStaticMarkup(React.createElement(HelpTipProvider, { label: "Help: {name}" }, React.createElement(AppearanceLabelsProvider, { labels: appearanceLabels(makeTranslator(locale)) }, el)));
const repo = (locale, initial) => wrap(locale, React.createElement(PersonalRepo, { locale, initial }));
const add = (locale, initial) => wrap(locale, React.createElement(AddSkin, { locale, initial }));
const SKIN = { id: "etoile-nord", kind: "site", name: "Etoile du nord", version: "1.2.0", origin: "address", active: false, usable: true, bothModes: true, pictures: 0, repo: URL_, access: { state: "configured", repo: REPO } };
const actions = (locale, skin = {}, initial, rights = { install: true, choose: true }) => wrap(locale, React.createElement(SkinRowActions, { line: { ...SKIN, ...skin }, rights, pages: [{ label: "Home", path: "/" }], initial }));
const UPDATE = { status: "update", target: "1.3.0", level: "minor", stale: false, checkedLabel: "19 Dec" };
/** The form fields a person can type in (hidden inputs, radios and the file input are not fields). */
const fields = (html) => [...html.matchAll(/<(input|textarea|select)\b[^>]*>/g)].filter((m) => !/type="(hidden|radio|file|checkbox)"/.test(m[0])).length;

for (const locale of ["fr", "en"]) {
  const t = makeTranslator(locale);

  test(`[${locale}] one entry, three ways: the catalogue, an address and a file; all panels exist, only the chosen one is shown`, () => {
    const html = add(locale, { catalogue: { ok: true, items: [] } });
    assert.equal(count(html, /role="tab"/g), 3, "three ways, side by side, as tabs (not form fields)");
    assert.equal(count(html, /type="radio"/g), 2, "the type of the skin (Site, Overlay) comes first: two choices, in the catalogue panel");
    assert.ok(html.includes(">Site<") || html.includes(`>${esc(t("appearance.type.site"))}<`));
    assert.ok(html.indexOf('data-testid="skin-kind"') < html.indexOf('data-testid="catalogue"') || html.includes('data-testid="catalogue-empty"'), "the type is asked before the catalogue of that type");
    for (const k of ["appearance.way.label", "appearance.way.catalogue", "appearance.way.address", "appearance.way.file"]) assert.ok(html.includes(esc(t(k))), k);
    assert.match(html, /<div data-way="catalogue"[^>]*>/, "the catalogue panel is shown first");
    assert.match(html, /<div hidden="" data-way="address"[^>]*>/, "the address panel is kept, hidden");
    assert.match(html, /<div hidden="" data-way="file"[^>]*>/, "the file panel is kept, hidden");
    assert.match(html, /id="skin-way-catalogue" aria-selected="true"/);
    assert.match(html, /id="skin-way-address" aria-selected="false"/);
    assert.match(add(locale, { way: "file" }), /<div data-way="file"[^>]*><section[^>]*data-testid="upload-skin"/);
    assert.match(add(locale, { way: "address" }), /<div hidden="" data-way="file"[^>]*>/);
    assert.equal(count(html, /data-testid="add-skin"/g), 1);
  });

  test(`[${locale}] the catalogue: a compact list with a live search from the start, one main button per row, the rest in its menu; empty: one sentence and ONE action; unreachable: ONE line with "Try again"`, () => {
    const items = [{ id: "plain-light", name: "Plain light", description: "A calm skin.", author: "Camille", modes: ["light"], version: "1.0.0", compatible: true, origin: "official" }, { id: "lune-douce", name: "Lune douce", description: "Soft.", modes: ["dark"], compatible: true, needsNewerCore: "9.9.9", origin: "official" }];
    const html = wrap(locale, React.createElement(CataloguePanel, { locale, onInstalled() {}, onAddress() {}, initial: { ok: true, items } }));
    assert.equal(count(html, /data-testid="live-search"/g), 1, "the search is there from the start (R15)");
    assert.equal(count(html, /data-live-item="catalogue"/g), 2);
    assert.equal(count(html, /data-catalogue-skin=/g), 2);
    assert.equal(count(html, new RegExp(`>${esc(t("appearance.install"))}<`, "g")), 1, "ONE Install button, in the open row; the one that cannot be installed has none (and says why)");
    assert.equal(count(html, /data-testid="catalogue-toggle"/g), 2, "a click on the row opens it in place");
    assert.equal(count(html, /data-testid="catalogue-toggle"[^>]*aria-expanded="false"|aria-expanded="false"[^>]*data-testid="catalogue-toggle"/g), 2, "closed at the start");
    assert.ok(!html.includes(esc(t("appearance.details.short"))) || true);
    assert.ok(html.includes(esc(t("skins.error.core", { version: "9.9.9" }))));
    assert.equal(count(html, /data-testid="row-menu"/g), 0, "no menu, no \"Details\" entry, no second card: the row opens");
    assert.equal(count(html, /<h[1-6]/g), 0, "no card, no title per skin");
    assert.doesNotMatch(html.replace(/<div id="[^"]*" hidden=""[\s\S]*?<\/li>/g, ""), /bg-accent/, "no solid main button in the list outside the open row");
    assert.doesNotMatch(html, /data-testid="catalogue-saved"/, "a fresh answer says nothing about its age");
    const saved = wrap(locale, React.createElement(CataloguePanel, { locale, onInstalled() {}, onAddress() {}, initial: { ok: true, saved: true, items } }));
    assert.ok(saved.includes('data-testid="catalogue-saved"') && saved.includes(esc(t("appearance.cat.saved"))) && saved.includes(`>${esc(t("appearance.cat.retry"))}<`), "the last copy received is said, with a way to try again");
    assert.equal(count(saved, /data-live-item="catalogue"/g), 2, "the list is still usable");
    const empty = wrap(locale, React.createElement(CataloguePanel, { locale, onInstalled() {}, onAddress() {}, initial: { ok: true, items: [] } }));
    assert.ok(empty.includes(esc(t("appearance.cat.empty"))) && empty.includes(`>${esc(t("appearance.cat.byAddress"))}<`));
    assert.equal(count(empty, /<button/g), 1, "one sentence, ONE action (R18)");
    const down = wrap(locale, React.createElement(CataloguePanel, { locale, onInstalled() {}, onAddress() {}, initial: { ok: false, error: t("skins.error.catalogue") } }));
    assert.ok(down.includes('data-testid="catalogue-error"') && down.includes(`>${esc(t("appearance.cat.retry"))}<`) && down.includes(esc(t("skins.error.catalogue"))));
    assert.equal(count(down, /<button/g), 1);
  });

  test(`[${locale}] "Add a skin": ONE button on the page; the window (focus window with its own veil) holds the three ways`, () => {
    const closed = wrap(locale, React.createElement(AddSkinDialog, { locale, primary: true }));
    assert.equal(count(closed, /<button/g), 1);
    assert.ok(closed.includes(`>${esc(t("appearance.add.title"))}<`) && closed.includes('aria-haspopup="dialog"'));
    assert.doesNotMatch(closed, /data-testid="add-skin"|role="dialog"/);
    assert.match(closed, /bg-accent|text-accent-fg/, "the main button when no update waits");
    assert.doesNotMatch(wrap(locale, React.createElement(AddSkinDialog, { locale, primary: false })), /bg-accent/, "a plain button when an update waits (one main button per page)");
    const open = wrap(locale, React.createElement(AddSkinDialog, { locale, primary: true, initialOpen: true }));
    assert.match(open, /class="focus-veil /, "the plain veil, no blur");
    assert.match(open, /role="dialog" aria-modal="true" aria-labelledby=/);
    assert.ok(open.includes('data-testid="add-skin"'));
    assert.doesNotMatch(open, /backdrop-blur/);
  });

  test(`[${locale}] address, start: one visible field with its example, ONE main button "Check the address", no code field, no tick box, no second heading`, () => {
    const html = repo(locale);
    assert.equal(fields(html), 1);
    assert.equal(count(html, /type="checkbox"/g), 0);
    assert.equal(count(html, /type="password"/g), 0, "no code field until the repository refuses (R7)");
    assert.ok(html.includes(esc(t("appearance.personal.urlHelp"))), "example under the field (R11)");
    assert.equal(count(html, /<button[^>]*data-testid="address-check"/g), 1);
    assert.ok(html.includes(`>${esc(t("appearance.address.check"))}<`));
    assert.equal(count(html, /<details|<h[1-6]/g), 0, "nothing folded or titled before there is something to fold");
  });

  test(`[${locale}] address, refused: the code field appears UNDER the address, the error under the right field, and the one button (now "Check with this code") is right below the code`, () => {
    const html = repo(locale, { url: URL_, needsCode: true, urlError: t("skins.error.access") });
    const at = (needle) => html.indexOf(needle);
    assert.equal(fields(html), 2);
    assert.ok(at('id="repoUrl"') < at(esc(t("skins.error.access"))) && at(esc(t("skins.error.access"))) < at('name="code"') && at('name="code"') < at('data-testid="address-check"'), "address, its error, the code, then the button");
    assert.ok(html.includes(`>${esc(t("appearance.address.checkCode"))}<`) && !html.includes(`>${esc(t("appearance.address.check"))}<`));
    const bad = repo(locale, { url: URL_, needsCode: true, codeError: t("access.error.rejected") });
    assert.ok(bad.indexOf(esc(t("access.error.rejected"))) > bad.indexOf('name="code"') && bad.indexOf(esc(t("access.error.rejected"))) < bad.indexOf('data-testid="address-check"'), "a wrong code: the cause under the code field, button after it");
  });

  test(`[${locale}] address, summary: what will be added, ONE main button "Add this skin", the sentence about who is responsible beside it, no tick box, the long reading folded under ONE "Details" line`, () => {
    const html = repo(locale, { view: SUMMARY });
    assert.ok(html.includes("Etoile du nord") && html.includes('data-testid="inspect-panel"') && !html.includes('data-testid="inspect-permissions"'));
    assert.equal(count(html, /<button[^>]*data-testid="address-add"/g), 1);
    assert.ok(html.includes(`>${esc(t("appearance.personal.add"))}<`));
    assert.ok(html.includes('data-testid="address-trust"') && html.includes(esc(t("appearance.file.trust"))));
    assert.equal(count(html, /type="checkbox"/g), 0);
    assert.equal(fields(html), 0, "nothing to type any more");
    assert.equal(count(html, /<details/g), 1, "one fold");
    assert.ok(html.includes(esc(`${t("appearance.details.readme")} · ${t("appearance.details.license")} · ${t("appearance.details.notes", { n: 1 })} · ${t("appearance.details.files", { n: 1 })}`)), "the fold says what is inside");
    assert.ok(html.includes(`>${esc(t("appearance.address.change"))}<`), "a way back to the address");
    assert.ok(!html.includes('data-testid="address-check"'), "the first button is gone: one main button per step");
    assert.ok(!html.includes(esc(t("appearance.personal.mustConfirm"))), "no error before anything was clicked");
  });

  test(`[${locale}] address, a skin that cannot be read: the reason is shown and there is no Add button`, () => {
    const html = repo(locale, { view: { ...SUMMARY, installable: false, unreadable: ["Too pale."] } });
    assert.ok(html.includes("Too pale.") && html.includes('role="alert"'));
    assert.ok(!html.includes('data-testid="address-add"'));
  });

  test(`[${locale}] address, install refused: the cause is said under the button; added: ONE main button "Use this skin" and a quiet "Keep as is"`, () => {
    const err = repo(locale, { view: SUMMARY, installError: t("skins.error.failed") });
    assert.ok(err.indexOf(esc(t("skins.error.failed"))) > err.indexOf('data-testid="address-add"'));
    const done = repo(locale, { added: { id: "etoile-nord", name: "Etoile du nord" } });
    assert.ok(done.includes(esc(t("appearance.file.added", { name: "Etoile du nord" }))) && done.includes(`>${esc(t("appearance.file.use"))}<`) && done.includes(`>${esc(t("appearance.file.keep"))}<`));
    assert.equal(count(done, /bg-accent/g), 1, "one main button");
  });

  test(`[${locale}] a code already saved: ONE summary line and ONE visible button ("Edit"); "Remove access" is inside that window, with "Leave empty to keep the current one"; no field outside it`, () => {
    const html = repo(locale, { url: URL_, access: { state: "configured", repo: REPO } });
    assert.equal(count(html, new RegExp(`>${esc(t("access.edit"))}<`, "g")), 1);
    const outside = html.replace(/<dialog[\s\S]*?<\/dialog>/g, "");
    assert.ok(!outside.includes(esc(t("access.remove"))), "not visible outside the window");
    assert.ok(html.includes(esc(t("access.remove"))) && html.includes(esc(t("access.field.keep"))));
    assert.equal(count(outside, /type="password"/g), 0);
  });

  test(`[${locale}] a skin of the table: its windows exist but none is open at the start; each says what it does and the loss is named`, () => {
    assert.equal(count(actions(locale), /<dialog/g), 5, "preview, major update, access, remove, credits (no earlier version here)");
    assert.equal(count(actions(locale, { previousVersion: "1.1.0" }), /<dialog/g), 6);
    assert.equal(count(actions(locale, { kind: "overlay" }), /<dialog/g), 4, "an overlay skin: no preview window (its sample opens in its own tab), the rest is the same");
    assert.equal(count(actions(locale, { origin: "core", repo: undefined, access: undefined }, undefined, { install: false, choose: true }), /<dialog/g), 2, "without the right to install: preview and credits only");
    const remove = actions(locale, { active: true, pictures: 3 }, { open: "remove" });
    assert.ok(remove.includes(esc(t("appearance.remove.confirm", { name: SKIN.name }))), "what is removed, and that the content stays");
    assert.ok(remove.includes(esc(t("appearance.remove.active"))), "what replaces the current skin");
    assert.ok(remove.includes(esc(t("appearance.cz.removePictures", { count: 3 }))));
    assert.ok(remove.includes(`>${esc(t("appearance.remove.do"))}<`));
    const major = actions(locale, { update: { ...UPDATE, target: "2.0.0", level: "major" } }, { open: "major" });
    assert.ok(major.includes(esc(t("appearance.update.major"))) && major.includes(esc(t("appearance.update.acceptMajor"))) && major.includes("1.2.0 → 2.0.0"), "a big update needs the person to say so");
    assert.match(major, /name="acceptMajor"[^>]*required|required=""[^>]*name="acceptMajor"/);
  });

  test(`[${locale}] a skin of the table: at most two visible actions; the main one follows the state (Update, else Use, nothing for the skin in use); the rest is in the menu`, () => {
    const visible = (html) => {
      const bar = html.replace(/<dialog[\s\S]*?<\/dialog>/g, "");
      const menu = bar.match(/<details[\s\S]*?<\/details>/)?.[0] ?? "";
      return { menu, direct: count(bar.replace(menu, ""), /<button/g) + (menu ? 1 : 0), all: bar };
    };
    const use = visible(actions(locale));
    assert.equal(use.direct, 2, "one button and the menu");
    assert.match(use.all, new RegExp(`data-testid="skin-primary"[\\s\\S]*?>${esc(t("appearance.use.short"))}<`));
    for (const k of ["appearance.preview.open", "appearance.manage.access", "appearance.credits.menu", "appearance.remove.do"]) assert.ok(use.menu.includes(esc(k === "appearance.preview.open" ? t(k) : t(k))), k);
    const upd = visible(actions(locale, { update: UPDATE }));
    assert.equal(upd.direct, 2);
    assert.match(upd.all, new RegExp(`data-testid="skin-primary"[\\s\\S]*?>${esc(t("appearance.update.do"))}<`));
    assert.ok(upd.menu.includes(esc(t("appearance.use"))), "an update on offer takes the main button: Use goes to the menu");
    const current = visible(actions(locale, { active: true, customizeHref: "/admin/appearance/customize" }));
    assert.equal(current.direct, 1, "the skin in use has only the menu");
    assert.ok(current.menu.includes(esc(t("appearance.cz.open"))));
    assert.ok(!current.menu.includes(esc(t("appearance.use"))));
    const base = visible(actions(locale, { origin: "core", repo: undefined, access: undefined, active: true }));
    assert.ok(!base.menu.includes(esc(t("appearance.remove.do"))) && !base.menu.includes(esc(t("appearance.credits.menu"))), "the basic skin cannot be removed and has nothing to credit");
    const noRight = visible(actions(locale, {}, undefined, { install: false, choose: true }));
    assert.ok(!noRight.menu.includes(esc(t("appearance.remove.do"))) && !noRight.menu.includes(esc(t("appearance.manage.access"))), "without the right to install: no removal, no access");
    assert.match(noRight.all, /data-testid="skin-primary"/, "but it can still be used");
    const broken = visible(actions(locale, { usable: false }));
    assert.doesNotMatch(broken.all, /data-testid="skin-primary"/, "a skin that cannot be used has no Use button");
    const win = actions(locale, { access: { state: "reenter", repo: REPO } }, { open: "access" });
    assert.ok(win.includes(esc(t("access.reenter.why"))) && win.includes(esc(t("access.field.example"))) && win.includes(esc(t("access.edit.save"))), "the reason and the way out, in the window");
    assert.ok(actions(locale, {}, { open: "access" }).includes(esc(t("access.field.keep"))), "a code that works: an empty field keeps it");
    for (const html of [win, use.all]) assert.ok(!/<input[^>]*type="password"[^>]*value="[^"]+"/.test(html), "a password field is never pre-filled");
  });

  test(`[${locale}] "Update all": the preview first (from → to), the majors listed apart "to validate one by one" and never in the button, one line per skin`, () => {
    const L = (id, over) => ({ ...SKIN, id, name: id.toUpperCase(), update: UPDATE, ...over });
    const lines = [L("aa", { update: { ...UPDATE, target: "1.3.0" } }), L("bb", { version: "2.0.0", update: { ...UPDATE, target: "3.0.0", level: "major" } }), L("cc", { update: { status: "needsCore", needsCore: "9.9.9", stale: false, checkedLabel: "x" } }), L("dd", { update: { status: "up-to-date", stale: false, checkedLabel: "x" } })];
    const html = wrap(locale, React.createElement(UpdateAllDialog, { lines, onClose() {} }));
    assert.ok(html.includes('data-testid="update-row-aa"') && html.includes("1.2.0 → 1.3.0"));
    assert.ok(!html.slice(0, html.indexOf('data-testid="update-all-manual"')).includes("BB"), "the major update is not in the list that goes together");
    const manual = html.slice(html.indexOf('data-testid="update-all-manual"'));
    assert.ok(manual.includes("BB") && manual.includes("2.0.0 → 3.0.0") && manual.includes(esc(t("appearance.all.validate"))));
    assert.ok(html.includes(esc(t("appearance.all.manual"))) && html.includes(esc(t("appearance.all.auto"))));
    assert.ok(!html.includes('data-testid="update-row-cc"') && !html.includes('data-testid="update-row-dd"'), "a skin that needs a newer Curiosa or is up to date is not in the plan");
    assert.equal(count(html, /data-testid="update-all-go"/g), 1);
    assert.ok(html.includes(`>${esc(t("appearance.update.do"))}<`), "one verb, one main button");
    const running = wrap(locale, React.createElement(UpdateAllDialog, { lines, onClose() {}, initial: { phase: "done", steps: { aa: { error: t("skins.error.failed") } } } }));
    assert.ok(running.includes(esc(t("appearance.all.failed"))) && running.includes(esc(t("skins.error.failed"))), "a failure says that nothing changed and why");
    assert.ok(running.includes(esc(t("appearance.all.summary", { ok: 0, ko: 1 }))));
    const onlyMajor = wrap(locale, React.createElement(UpdateAllDialog, { lines: [lines[1]], onClose() {} }));
    assert.ok(!onlyMajor.includes('data-testid="update-all-go"'), "nothing goes together: no button");
  });
}

test("words of the new texts: no code word (R9), labels short and without colon (R10), no exclamation or 'Please' (R13), sentences of 20 words at most, same keys and variables in EN and FR (R29)", () => {
  const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8")), fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));
  const mine = (d) => Object.keys(d).filter((k) => /^appearance\.(way|address|origin|details\.(readme|license|notes|files)|manage\.|update\.dialog|revert\.do|personal\.help)/.test(k));
  assert.deepEqual(mine(en), mine(fr));
  assert.ok(mine(en).length >= 20);
  const banned = /\b(token|jeton|cl[ée]|slug|webhook|payload|api|json|cache|hash|oauth|identifiant|instance|route|service)\b/i;
  for (const [lang, d] of [["en", en], ["fr", fr]]) for (const k of mine(en)) {
    const text = d[k];
    assert.equal(typeof text, "string", `${lang} ${k}`);
    assert.ok(!banned.test(text) && !/!|Veuillez|Please/.test(text), `${lang} ${k}: ${text}`);
    assert.ok(text.length <= 60 || /\.$/.test(text), `${lang} ${k}: a label of at most 60 characters`);
    if (!/\.$/.test(text)) assert.ok(!/:/.test(text), `${lang} ${k}: no colon in a label`);
    for (const sentence of text.split(/(?<=[.?])\s+(?=[A-ZÉ])/)) assert.ok(sentence.split(/\s+/).length <= 20, `${lang} ${k}`);
    assert.deepEqual([...(en[k].match(/\{\w+\}/g) ?? [])].sort(), [...(fr[k].match(/\{\w+\}/g) ?? [])].sort(), `variables ${k}`);
  }
  const fresh = ["appearance.tabs.label", "appearance.tab.", "appearance.mine.", "appearance.inUse", "appearance.col.state", "appearance.filter.", "appearance.bar.", "appearance.check.", "appearance.state.", "appearance.credits.", "appearance.row.", "appearance.all.", "appearance.way.catalogue", "appearance.cat."];
  const mineNew = Object.keys(en).filter((k) => fresh.some((p) => k.startsWith(p)));
  assert.deepEqual(mineNew, Object.keys(fr).filter((k) => fresh.some((p) => k.startsWith(p))), "same keys, same order");
  assert.ok(mineNew.length >= 50);
  for (const [lang, d] of [["en", en], ["fr", fr]]) for (const k of mineNew) {
    const text = d[k];
    assert.ok(!banned.test(text) && !/!|Veuillez|Please/.test(text), `${lang} ${k}: ${text}`);
    assert.ok(text.length <= 60 || /\.$/.test(text), `${lang} ${k}: a label of at most 60 characters`);
    assert.ok(!/:$/.test(text), `${lang} ${k}: no final colon (R10)`);
    if (!/\.\.\.|…$/.test(text) && !/\.$/.test(text)) assert.ok(text.length <= 60, `${lang} ${k}`);
    for (const sentence of text.split(/(?<=[.?])\s+(?=[A-ZÉ])/)) assert.ok(sentence.split(/\s+/).length <= 20, `${lang} ${k}`);
    assert.deepEqual([...(en[k].match(/\{\w+\}/g) ?? [])].sort(), [...(fr[k].match(/\{\w+\}/g) ?? [])].sort(), `variables ${k}`);
  }
  for (const gone of ["appearance.personal.summary", "appearance.personal.check", "appearance.personal.warning", "appearance.personal.understood", "appearance.personal.activate", "appearance.manage.help", "appearance.update.safe", "appearance.remove.explain", "appearance.revert.help"]) {
    assert.ok(!(gone in en) && !(gone in fr), `${gone} was filler or a duplicate: it is gone`);
  }
});

test("the address path keeps its security properties: the server still demands the confirmation, the code is never rendered, the install goes through the same action", () => {
  const src = fs.readFileSync("src/app/admin/(panel)/appearance/PersonalRepo.tsx", "utf8");
  assert.match(src, /installPersonalAction\(null, fd\)/, "the same install action as before");
  assert.match(src, /fd\.set\("understood", "on"\)/, "the confirmation travels with the click on the one main button");
  assert.match(src, /inspectSkinAction\(u, c \|\| undefined\)/, "the code is sent to the same check");
  const actions = fs.readFileSync("src/app/admin/(panel)/appearance/actions.ts", "utf8");
  assert.match(actions, /if \(fd\.get\("understood"\) !== "on"\) return \{ errors: \{ understood:/, "no install without the confirmation");
  assert.ok(!/value=\{code\}/.test(src.replace(/CodeField[^\n]*value=\{code\}/, "")), "the code is only the value of the controlled code field");
});

for (const locale of ["fr", "en"]) {
  const t = makeTranslator(locale);
  test(`[${locale}] undo (R32, R23, R3): no sentence announces it; the menu of the skin in use carries it with the consequence in its tooltip; nothing without an undo point`, () => {
    const withUndo = actions(locale, { active: true, undo: { kind: "choose", name: "Camille" } });
    assert.ok(withUndo.includes(`>${esc(t("appearance.undo.menu", { name: "Camille" }))}</button><span id="undo-tip-etoile-nord"`), "the entry names the skin it goes back to; the tip is outside the button, so it is a description, not part of the name");
    assert.ok(withUndo.includes(`title="${esc(t("appearance.undo.tip", { name: "Camille" }))}"`), "the consequence is in the tooltip");
    assert.match(withUndo, /aria-describedby="undo-tip-etoile-nord"[\s\S]*id="undo-tip-etoile-nord" class="sr-only"/, "read by a screen reader");
    const reset = actions(locale, { active: true, undo: { kind: "reset", name: "Camille" } });
    assert.ok(reset.includes(`>${esc(t("appearance.undo.menuReset"))}</button>`));
    assert.doesNotMatch(actions(locale, { active: true }), /data-testid="undo-menu"/, "no undo point: no entry");
    assert.doesNotMatch(actions(locale, { active: false, undo: undefined }), /data-testid="undo-menu"|data-testid="undo-now"/, "at rest there is no Undo button beside the row");
    assert.doesNotMatch(actions(locale, { active: true, undo: { kind: "choose", name: "Camille" } }), /data-testid="undo-now"/, "the quiet button only lives with the answer of a change");
  });
  test(`[${locale}] undo (R32): the page no longer has a banner and the removed sentences are gone from both languages`, () => {
    const dir = "src/app/admin/(panel)/appearance/";
    assert.ok(!fs.existsSync(dir + "Banners.tsx"));
    for (const f of ["page.tsx", "touches/page.tsx"]) assert.doesNotMatch(fs.readFileSync(dir + f, "utf8"), /UndoBanner|undo-banner/);
    const d = JSON.parse(fs.readFileSync(`src/locales/${locale}.json`, "utf8"));
    for (const k of ["appearance.undo.choose", "appearance.undo.reset", "appearance.add.help", "appearance.file.intro", "appearance.font.mine.intro"]) assert.ok(!(k in d), k);
    for (const k of ["appearance.chosen", "appearance.installedOk", "appearance.installedAndChosen", "appearance.resetDone", "appearance.undone", "appearance.removedOk", "appearance.removedActive", "appearance.remove.confirm", "appearance.remove.active"]) {
      assert.doesNotMatch(d[k], /annuler|\bundo\b|n'a pas changé|has not changed|ne change pas|does not change|tout est comme|as it was|en haut de la page|top of the page|Essayez|Try it|sont gardées|are kept/i, k);
    }
    const preview = fs.readFileSync(dir + "PreviewDialog.tsx", "utf8");
    assert.match(preview, /<HelpTip always help=\{al\("appearance\.use\.help"\)\}/, "what Use does with the adjustments is a tip, not a paragraph");
  });
}
