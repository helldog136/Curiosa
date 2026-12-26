// Empty home page (audit I15): a site whose home shows no section gave a big blank area between the header and the footer. Now the person who MAY open the page of the home
// sections sees one sentence and one button to it (R18, R35); everybody else gets exactly the markup of before (nothing added). The session is read only in the empty case.
// Real Chromium at 1280 and 390 px, light and dark (skipped with the reason written when there is no Chromium).
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Writable } from "node:stream";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const { prisma } = db;
const React = (await import("react")).default;
const { renderToPipeableStream } = await import("react-dom/server");
const { HomeEmpty } = await import("@/components/site/HomeEmpty");
const { emptyHomeHref } = await import("@/core/homeEmpty");
const { HOME_HREF } = await import("@/core/adminLinks");
const Acc = await import("@/core/auth/access");
const R = await import("@/core/auth/roles");

after(() => db.close());

const html = (el) => new Promise((resolve, reject) => {
  let out = "";
  const sink = new Writable({ write(c, _e, cb) { out += c.toString(); cb(); } });
  const stream = renderToPipeableStream(el, { onAllReady() { stream.pipe(sink); sink.on("finish", () => resolve(out)); }, onError: reject, onShellError: reject });
});

let T;
beforeEach(async () => {
  await db.reset();
  const mk = (name, role) => prisma.user.create({ data: { email: `${name}@example.org`, name, role, passwordHash: "x", locale: "en" } });
  T = { owner: await mk("camille", "owner"), admin: await mk("lune_douce", "admin"), editor: await mk("etoile_nord", "editor"), plain: await mk("aube", "none") };
  await R.syncSystemAssignments();
});
const load = async (u) => Acc.loadAdminUser(u.id, (await prisma.user.findUnique({ where: { id: u.id } })).sessionVersion);

test("the address is the page of the home sections, whatever the module or the skin", () => {
  assert.equal(HOME_HREF, "/admin/home");
  assert.equal(emptyHomeHref(null), null, "the public: nothing");
});

test("R35: only a person who may open the home sections page gets the way there (the page's own gate decides, not the role name)", async () => {
  assert.equal(emptyHomeHref(await load(T.owner)), "/admin/home", "owner");
  assert.equal(emptyHomeHref(await load(T.admin)), "/admin/home", "administration");
  assert.equal(emptyHomeHref(await load(T.editor)), null, "writing team: the page asks for the administration level");
  // A custom role with ONE right that is not the page's: nothing (the page asks for the administration level; a stray right opens nothing here).
  const made = await R.createRole(T.owner.id, { name: "One right", description: "", rights: ["core:entries.edit"] });
  assert.ok(made.ok, "the custom role exists");
  assert.ok((await R.setUserRoles(T.owner.id, T.plain.id, [made.id])).ok, "and is given to the person");
  const plain = await load(T.plain);
  assert.ok(plain.rights.has("core:entries.edit") && plain.level === "none", "the person has exactly that right");
  assert.equal(emptyHomeHref(plain), null, "one unrelated right");
  // Same answer as the gate of the page itself.
  const { canOpen } = await import("@/core/adminAccess");
  for (const u of [T.owner, T.admin, T.editor, T.plain]) { const a = await load(u); assert.equal(emptyHomeHref(a) !== null, canOpen(a, "/admin/home")); }
});

test("a person who must still change a temporary password gets nothing (currentUser answers null for them)", () => {
  const src = fs.readFileSync(new URL("../../src/core/permissions.ts", import.meta.url), "utf8");
  assert.match(src, /if \(user\?\.mustChangePassword && !opts\.allowForced\) return null;/);
  const page = fs.readFileSync(new URL("../../src/app/(site)/page.tsx", import.meta.url), "utf8");
  assert.match(page, /emptyHomeHref\(await currentUser\(\)\)/, "no allowForced: a forced session is the public");
});

test("markup: one sentence and ONE link to the page; no heading, no second action", async () => {
  const out = await html(React.createElement(HomeEmpty, { text: "No block is shown on the home page.", button: "Add a block", href: "/admin/home" }));
  assert.deepEqual([...out.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/g)].map((m) => [m[1], m[2]]), [["/admin/home", "Add a block"]]);
  assert.equal((out.match(/<p /g) ?? []).length, 1);
  assert.doesNotMatch(out, /<h[1-6]|<button|<form|<script/);
  assert.match(out, /data-skin-part="button"[^>]*data-btn="primary"|data-btn="primary"[^>]*data-skin-part="button"/, "the skin parts every skin knows");
});

test("the public page: the owner zone is drawn only in the empty case, only for a link the person may open, and nothing else changes", () => {
  const src = fs.readFileSync(new URL("../../src/app/(site)/page.tsx", import.meta.url), "utf8");
  assert.match(src, /const addHref = shown\.length === 0 \? emptyHomeHref\(await currentUser\(\)\) : null;/, "the session is read ONLY when no section is shown");
  assert.match(src, /\{addHref && t && <HomeEmpty /, "no link: nothing is drawn (React renders no node for null)");
  assert.match(src, /export const dynamic = "force-dynamic";/, "the page was dynamic already: no change of caching for the public");
  assert.match(src, /<div data-skin-part="home-flow" className="vh-flow">/, "the container is the one of before");
  assert.match(src, /\{shown\.map\(\(s, n\) => \(/, "the sections are drawn as before");
});

test("texts: both languages, same keys, no placeholder, short, neutral, no reassurance; the button reuses the admin word", () => {
  const en = JSON.parse(fs.readFileSync(new URL("../../src/locales/en.json", import.meta.url), "utf8"));
  const fr = JSON.parse(fs.readFileSync(new URL("../../src/locales/fr.json", import.meta.url), "utf8"));
  for (const k of ["site.homeEmpty", "home.addBlock"]) {
    assert.ok(en[k] && fr[k], k);
    assert.deepEqual(en[k].match(/\{[^}]+\}/g), fr[k].match(/\{[^}]+\}/g), `${k}: same variables`);
    assert.ok(en[k].length <= 60 && fr[k].length <= 60, `${k}: short`);
    assert.doesNotMatch(`${en[k]}${fr[k]}`, /[:!]|Veuillez|Please/, k);
  }
  assert.equal(fr["site.homeEmpty"], "Aucun bloc ne s'affiche sur l'accueil.");
  assert.equal(en["site.homeEmpty"], "No block is shown on the home page.");
});

/* ───────────── real Chromium ───────────── */
let pw = null;
try { const lib = await import("../../scripts/visual/lib/playwright.mjs"); pw = { chromium: lib.loadPlaywright().chromium, path: lib.chromiumPath(), args: lib.CHROMIUM_ARGS }; } catch { pw = null; }
const skipBrowser = pw ? false : "Chromium or playwright not found: the real render is not tried";

test("real browser: the zone fills the empty area, the button is a 44 px target, no horizontal overflow (1280 and 390 px, light and dark)", { skip: skipBrowser, timeout: 180000 }, async () => {
  const { coreCss } = await import("../../testsupport/skins/bench/corecss.mjs");
  const css = await coreCss();
  const markup = await html(React.createElement("div", { "data-skin-part": "home-flow", className: "vh-flow" }, React.createElement(HomeEmpty, { text: "Aucun bloc ne s'affiche sur l'accueil.", button: "Ajouter un bloc", href: "/admin/home" })));
  const browser = await pw.chromium.launch({ executablePath: pw.path, args: pw.args });
  try {
    for (const scheme of ["light", "dark"]) for (const width of [1280, 390]) {
      const ctxB = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme });
      const p = await ctxB.newPage();
      await p.setContent(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style></head><body class="min-h-screen bg-bg text-fg antialiased"><main id="content">${markup}</main></body></html>`);
      const m = await p.evaluate(() => {
        const a = document.querySelector("[data-home-empty] a").getBoundingClientRect();
        const z = document.querySelector("[data-home-empty]").getBoundingClientRect();
        const flow = document.querySelector(".vh-flow").getBoundingClientRect();
        return { aH: a.height, aW: a.width, zW: z.width, flowW: flow.width, scroll: document.documentElement.scrollWidth, inner: window.innerWidth, zH: z.height };
      });
      const tag = `${scheme} ${width}`;
      assert.ok(m.aH >= 44 - 0.5, `${tag}: button height ${m.aH}`);
      assert.ok(m.scroll <= m.inner, `${tag}: no horizontal overflow`);
      assert.ok(Math.abs(m.zW - m.flowW) < 1, `${tag}: the zone takes the full width of the flow (${m.zW} / ${m.flowW})`);
      assert.ok(m.zH > 150, `${tag}: the zone gives the page a body, not a thin line (${m.zH})`);
      await ctxB.close();
    }
  } finally { await browser.close(); }
});
