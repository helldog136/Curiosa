// (core 0.66.0) The switch column of the entry list, on a real database and the real core code: who sees the column, how many times `read` runs, what the server action
// refuses (no right, entry not aimed at, unknown switch, a module that fails) and what it writes in the audit log. The session is chosen by the test.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";

const db = await useTestDb();
const { prisma } = db;
const A = await import("@/core/auth/access");
const R = await import("@/core/auth/roles");
const { createInstance } = await import("@/core/instanceService");
const { parseManifest } = await import("@/core/modules/manifest");
const { loadEntrySwitches } = await import("@/core/modules/entrySwitchesLoad");
const { setEntrySwitch } = await import("@/app/admin/(panel)/entries/switch-actions");
const { getInstanceByKey } = await import("@/core/instances");
const { RedirectError } = await import("next/navigation");
const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");

after(() => db.close());

const MANIFEST = {
  apiVersion: 2, id: "demo-switches", name: { en: "Demo switches", fr: "Démo interrupteurs" }, version: "1.0.0", main: "index.mjs",
  description: { en: "Demo switches: a test module.", fr: "Démo interrupteurs : un module pour les tests." }, author: "Tests", license: "MIT", icon: "🧪",
  permissions: ["admin"], settings: [],
  rights: [{ id: "featured.edit", label: { en: "Change what is featured", fr: "Changer la mise en avant" } }],
  entrySwitches: [{ id: "featured", for: { module: "blog" }, label: { en: "Featured", fr: "Mis en avant" }, help: { en: "Shown first on the site.", fr: "Affiché en premier sur le site." }, right: "featured.edit" }],
};
// The state lives in the provider (a Set on globalThis, shared with the test); `read` and `toggle` record how they were called.
const CODE = `
globalThis.demoSwitch ??= { on: new Set(), reads: [], toggles: [] };
export default {
  entrySwitches: {
    featured: {
      read(ctx, entries) {
        globalThis.demoSwitch.reads.push({ ids: entries.map((e) => e.id), can: ctx.can("featured.edit") });
        if (entries.some((e) => e.title === "Read fails")) throw new Error("boom");
        return Object.fromEntries(entries.map((e) => [e.id, globalThis.demoSwitch.on.has(e.id)]));
      },
      toggle(ctx, entry, on) {
        globalThis.demoSwitch.toggles.push({ id: entry.id, on, instance: entry.instance, path: entry.path });
        if (entry.title === "Refused") return { error: "Not now." };
        if (entry.title === "Throws") throw new Error("boom");
        if (on) globalThis.demoSwitch.on.add(entry.id); else globalThis.demoSwitch.on.delete(entry.id);
        return { ok: on ? "Featured." : "No longer featured." };
      },
    },
  },
};
`;

let T, blog, pages, provider;
const entry = async (instance, title, extra = {}) => prisma.entry.create({ data: { instanceId: instance.id, status: "published", sourceLocale: "en", translations: { create: [{ instanceId: instance.id, locale: "en", slug: title.toLowerCase().replace(/\W+/g, "-"), title }] }, ...extra }, include: { translations: true } });

beforeEach(async () => {
  await db.reset();
  globalThis.curiosaTestSession = null;
  globalThis.demoSwitch = { on: new Set(), reads: [], toggles: [] };
  for (const id of ["blog", "pages"]) await db.fixture(id);
  const dir = path.join(db.dir, "modules", "demo-switches");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "module.json"), JSON.stringify(MANIFEST));
  fs.writeFileSync(path.join(dir, "index.mjs"), CODE);
  await prisma.module.upsert({ where: { id: "demo-switches" }, create: { id: "demo-switches", source: "bundled", version: "1.0.0" }, update: {} });
  for (const id of ["blog", "pages"]) {
    const manifest = JSON.parse(fs.readFileSync(path.join(db.dir, "modules", id, "module.json"), "utf8"));
    const parsed = parseManifest(manifest);
    assert.ok(parsed.ok, parsed.error);
    await createInstance(prisma, { manifest: parsed.manifest, names: { en: id } });
  }
  const parsed = parseManifest(MANIFEST);
  assert.ok(parsed.ok, parsed.error);
  await createInstance(prisma, { manifest: parsed.manifest, names: { en: "demo-switches" } });
  const key = async (moduleId) => getInstanceByKey((await prisma.moduleInstance.findFirst({ where: { moduleId } })).key);
  [blog, pages, provider] = [await key("blog"), await key("pages"), await key("demo-switches")];
  const mk = (name, role) => prisma.user.create({ data: { email: `${name}@example.org`, name, role, passwordHash: "x" } });
  T = { owner: await mk("olive", "owner"), admin: await mk("adam", "admin"), editor: await mk("emma", "editor"), member: await mk("max", "editor") };
  await R.syncSystemAssignments();
});

const as = (u) => { globalThis.curiosaTestSession = u ? { user: { id: u.id, sv: u.sessionVersion ?? 0, role: "owner" } } : null; };
const load = async (u) => A.loadAdminUser(u.id, (await prisma.user.findUnique({ where: { id: u.id } })).sessionVersion);
async function customRole(rights, name) {
  const r = await R.createRole(T.owner.id, { name, description: "", rights });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.id;
}
const rows = (instance) => prisma.entry.findMany({ where: { instanceId: instance.id }, include: { translations: true }, orderBy: { createdAt: "asc" } });
const columnsFor = async (u, instance = blog) => loadEntrySwitches(instance, await rows(instance), "en", "en", await load(u));
const audit = async () => (await prisma.auditLog.findMany({ where: { action: { startsWith: "module." } } })).map((a) => a.action);

// ── Who sees the column ─────────────────────────────────────────────────────────────────────────────────────────────
test("the column: the owner and the Administration see it, with the state of each row and the texts of the manifest; `read` runs ONCE for all the rows shown", async () => {
  const [a, b, c] = [await entry(blog, "Alpha"), await entry(blog, "Beta"), await entry(blog, "Gamma")];
  globalThis.demoSwitch.on.add(b.id);
  for (const who of [T.owner, T.admin]) {
    globalThis.demoSwitch.reads.length = 0;
    const cols = await columnsFor(who);
    assert.equal(cols.length, 1, who.name);
    assert.deepEqual(cols[0].states, { [a.id]: false, [b.id]: true, [c.id]: false });
    assert.equal(cols[0].label, "Featured");
    assert.equal(cols[0].help, "Shown first on the site.");
    assert.equal(cols[0].switchId, "featured");
    assert.equal(globalThis.demoSwitch.reads.length, 1, "one call for three rows");
    assert.deepEqual(globalThis.demoSwitch.reads[0].ids.sort(), [a.id, b.id, c.id].sort());
    assert.equal(globalThis.demoSwitch.reads[0].can, true, "ctx.can works for the person who looks");
  }
  assert.equal((await loadEntrySwitches(blog, [], "en", "en", await load(T.admin))).length, 0, "no row, no call");
  assert.equal(globalThis.demoSwitch.reads.length, 1);
});

test("the column: the Editorial role has none and `read` is never even called; a custom role with the single right sees it, without any other module access", async () => {
  await entry(blog, "Alpha");
  assert.deepEqual(await columnsFor(T.editor), []);
  assert.equal(globalThis.demoSwitch.reads.length, 0, "no right, no call to the module");
  assert.deepEqual(await loadEntrySwitches(blog, await rows(blog), "en", "en", null), [], "nobody signed in");
  const writer = await customRole(["core:entries.edit"], "Writer");
  await R.setUserRoles(T.owner.id, T.member.id, [writer]);
  assert.deepEqual(await columnsFor(T.member), [], "may edit content, not the switch");
  const withRight = await customRole(["core:entries.edit", "demo-switches:featured.edit"], "Curator");
  await R.setUserRoles(T.owner.id, T.member.id, [withRight]);
  const cols = await columnsFor(T.member);
  assert.equal(cols.length, 1, "the declared right is enough: `demo-switches:open` is not needed");
  assert.equal(A.can(await load(T.member), "demo-switches:open"), false);
});

test("the column: never when the providing module is not active, never on a list it does not aim at, and a failing `read` hides only its column", async () => {
  await entry(blog, "Alpha"); await entry(pages, "Home");
  assert.deepEqual(await columnsFor(T.admin, pages), [], "the switch aims at blog, not at pages");
  assert.equal(globalThis.demoSwitch.reads.length, 0);
  await entry(blog, "Read fails");
  assert.deepEqual(await columnsFor(T.admin), [], "read threw: no half-drawn column (and no exception into the page)");
  await prisma.entry.deleteMany({ where: { instanceId: blog.id, translations: { some: { title: "Read fails" } } } });
  assert.equal((await columnsFor(T.admin)).length, 1);
  await prisma.moduleInstance.delete({ where: { id: provider.id } });
  assert.deepEqual(await columnsFor(T.admin), [], "provider without an instance: the list is what it was");
});

// ── The action ──────────────────────────────────────────────────────────────────────────────────────────────────────
test("the action: the Administration sets the state WANTED (twice the same is the same), the module is called with the entry re-read, the audit has no content", async () => {
  const e = await entry(blog, "Alpha");
  as(T.admin);
  const r1 = await setEntrySwitch(provider.id, "featured", e.id, true);
  assert.deepEqual(r1, { ok: "Featured." });
  const r2 = await setEntrySwitch(provider.id, "featured", e.id, true);
  assert.deepEqual(r2, { ok: "Featured." }, "a double click never undoes the first");
  assert.equal(globalThis.demoSwitch.on.has(e.id), true);
  assert.deepEqual(globalThis.demoSwitch.toggles[0], { id: e.id, on: true, instance: blog.key, path: `/${blog.basePath ?? "blog"}/alpha`.replace("//", "/") });
  assert.equal((await columnsFor(T.admin))[0].states[e.id], true, "the list now reads it");
  assert.deepEqual(await setEntrySwitch(provider.id, "featured", e.id, false), { ok: "No longer featured." });
  assert.equal((await columnsFor(T.admin))[0].states[e.id], false);
  assert.deepEqual((await audit()).sort(), [`module.${provider.key}.entry.featured.off`, `module.${provider.key}.entry.featured.on`, `module.${provider.key}.entry.featured.on`].sort());
  const log = JSON.stringify(await prisma.auditLog.findMany());
  assert.ok(!log.includes("Alpha"), "the title is not in the journal");
  const targets = (await prisma.auditLog.findMany({ where: { action: { startsWith: "module." } } })).map((a) => a.target);
  assert.deepEqual(targets, [e.id, e.id, e.id], "the journal names the entry (its id, never its title)");
});

test("the action: refused without the right (the Editorial role, a role without it), and the module is NOT called", async () => {
  const e = await entry(blog, "Alpha");
  for (const who of [T.editor, T.member]) {
    as(who);
    const res = await setEntrySwitch(provider.id, "featured", e.id, true);
    assert.deepEqual(res, { error: "This change needs an access you do not have. Ask the site administration." }, who.name);
  }
  assert.equal(globalThis.demoSwitch.toggles.length, 0);
  assert.deepEqual(await audit(), []);
  // The right removed in the meantime: refused at the next request, without signing out.
  const curator = await customRole(["core:entries.edit", "demo-switches:featured.edit"], "Curator");
  await R.setUserRoles(T.owner.id, T.member.id, [curator]);
  as(T.member);
  assert.equal((await setEntrySwitch(provider.id, "featured", e.id, true)).ok, "Featured.");
  assert.equal((await R.updateRole(T.owner.id, curator, { name: "Curator", rights: ["core:entries.edit"] })).ok, true);
  assert.match((await setEntrySwitch(provider.id, "featured", e.id, false)).error, /access you do not have/);
  assert.equal(globalThis.demoSwitch.on.has(e.id), true, "unchanged");
});

test("the action: refused for an entry the switch does not aim at, an unknown switch, a forged instance, an entry that does not exist, a non-boolean state", async () => {
  const onPages = await entry(pages, "Home"), onBlog = await entry(blog, "Alpha");
  const other = (await prisma.moduleInstance.findFirst({ where: { moduleId: "blog" } }));
  as(T.admin);
  const gone = { error: "This setting is no longer available. Reload the page." };
  assert.deepEqual(await setEntrySwitch(provider.id, "featured", onPages.id, true), gone, "entry of another module");
  assert.deepEqual(await setEntrySwitch(provider.id, "nope", onBlog.id, true), gone, "unknown switch");
  assert.deepEqual(await setEntrySwitch(other.id, "featured", onBlog.id, true), gone, "an instance that provides nothing");
  assert.deepEqual(await setEntrySwitch("forged", "featured", onBlog.id, true), gone);
  assert.deepEqual(await setEntrySwitch(provider.id, "featured", "no-such-entry", true), gone);
  for (const bad of ["true", 1, null, undefined, "on"]) assert.deepEqual(await setEntrySwitch(provider.id, "featured", onBlog.id, bad), { error: "Could not save. Reload the page and try again." }, String(bad));
  assert.equal(globalThis.demoSwitch.toggles.length, 0, "the module was never called");
  assert.deepEqual(await audit(), []);
});

test("the action: a refusal or a crash of the module is an error for the switch, the state stays where it was, nothing is audited, no stack reaches the browser", async () => {
  const refused = await entry(blog, "Refused"), throws = await entry(blog, "Throws");
  as(T.admin);
  assert.deepEqual(await setEntrySwitch(provider.id, "featured", refused.id, true), { error: "Not now." });
  const res = await setEntrySwitch(provider.id, "featured", throws.id, true);
  assert.deepEqual(res, { error: "Could not save. Reload the page and try again." });
  assert.ok(!JSON.stringify(res).includes("boom"));
  const cols = await columnsFor(T.admin);
  assert.deepEqual(cols[0].states, { [refused.id]: false, [throws.id]: false }, "back to the original state on the server too");
  assert.deepEqual(await audit(), []);
});

test("the action: nobody signed in is sent to the sign-in page, the module is never reached", async () => {
  const e = await entry(blog, "Alpha");
  as(null);
  await assert.rejects(setEntrySwitch(provider.id, "featured", e.id, true), (err) => err instanceof RedirectError);
  assert.equal(globalThis.demoSwitch.toggles.length, 0);
});

// ── Rendered with the real data ─────────────────────────────────────────────────────────────────────────────────────
test("rendered with the loader's output: one heading for the column, one switch per row with the state in its name; the row text carries no state word", async () => {
  const [a, b] = [await entry(blog, "Alpha"), await entry(blog, "Beta")];
  globalThis.demoSwitch.on.add(b.id);
  const [col] = await columnsFor(T.admin);
  const { EntrySwitchCell } = await import("@/components/admin/EntrySwitchCell");
  const { switchName } = await import("@/core/modules/entrySwitches");
  const out = [a, b].map((e) => renderToStaticMarkup(React.createElement(EntrySwitchCell, { instanceId: col.instanceId, switchId: col.switchId, entryId: e.id, on: col.states[e.id] === true,
    name: switchName("{title}: {label}", e.translations[0].title, col.label), onText: "on", offText: "off", failedText: "Could not save" })));
  assert.match(out[0], /aria-label="Alpha: Featured, off"/);
  assert.match(out[0], /aria-checked="false"/);
  assert.match(out[1], /aria-label="Beta: Featured, on"/);
  assert.match(out[1], /aria-checked="true"/);
});

// ── The Content page itself ─────────────────────────────────────────────────────────────────────────────────────────
const page = async (who, instance = blog) => {
  as(who);
  const { default: EntriesPage } = await import("@/app/admin/(panel)/entries/page");
  return renderToStaticMarkup(await EntriesPage({ searchParams: Promise.resolve({ c: instance.key }) }));
};

test("the Content page: the Administration gets a heading and one switch per row before the Edit button; the Editorial role gets the page as it was", async () => {
  const [a, b] = [await entry(blog, "Alpha"), await entry(blog, "Beta")];
  globalThis.demoSwitch.on.add(b.id);
  const html = await page(T.admin);
  assert.equal((html.match(/data-testid="entry-switch-heads"/g) ?? []).length, 1);
  assert.match(html, /data-testid="entry-switch-heads"[^>]*>[^<]*<span[^>]*>Featured/);
  assert.equal((html.match(/data-testid="entry-switch-group"/g) ?? []).length, 2, "the same group on every row");
  assert.equal((html.match(/w-28/g) ?? []).length, 3, "the heading and each row share the one fixed column width");
  assert.equal((html.match(/role="switch"/g) ?? []).length, 2, "one switch per row");
  assert.match(html, /aria-label="Alpha: Featured, off"/);
  assert.match(html, /aria-label="Beta: Featured, on"/);
  const rowsHtml = html.split("<li ").filter((r) => r.includes('role="switch"'));
  assert.equal(rowsHtml.length, 2);
  for (const r of rowsHtml) assert.ok(r.indexOf('role="switch"') < r.indexOf(">Edit</a>"), "in each row the switch comes before the Edit button, which stays last");

  assert.equal(globalThis.demoSwitch.reads.length, 1, "one read for the page");
  void a;
  globalThis.demoSwitch.reads.length = 0;
  const plain = await page(T.editor);
  assert.ok(!plain.includes("entry-switch-heads") && !plain.includes('role="switch"') && !plain.includes("Featured"));
  assert.ok(plain.includes("Alpha") && plain.includes("Beta"), "the list itself is intact");
  assert.equal(globalThis.demoSwitch.reads.length, 0);
  assert.ok(!(await page(T.admin, pages)).includes("Featured"), "another module's list has no column");
});
