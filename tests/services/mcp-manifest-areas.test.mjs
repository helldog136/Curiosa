import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";
import { findExtrasDir } from "../helpers/extras.mjs";

// (T-095, part 2) Areas and levels in the module manifest: root `mcpCategory`, `mcp[].category`, `mcp[].level`. The manifest refuses an unknown area, a level below
// the computed one ("a module can make a tool stricter, never looser") and another area on a tool that is about people; the module tool provider and the content
// engine put the area (and the declared level) on the tools they serve. Nothing here changes a right: canUse does not read the areas yet.
const db = await useTestDb();
const { parseManifest } = await import("@/core/modules/manifest");
const C = await import("@/core/services/mcp/categories");
const { MODULE_API_VERSION } = await import("@/core/config");
test.after(() => db.close());

const base = (over = {}) => ({ apiVersion: MODULE_API_VERSION, id: "demo-areas", name: "Demo", version: "1.0.0", description: "A demo module.", main: "index.mjs", permissions: ["mcp"], ...over });
const tool = (over = {}) => ({ name: "thing_list", description: "Lists things.", readOnly: true, right: "open", ...over });
const parse = (over) => parseManifest(base(over));
const refused = (over, pattern, why) => {
  const r = parse(over);
  assert.equal(r.ok, false, why);
  if (pattern) assert.match(r.error, pattern, why);
  return r.error;
};

// ── The keys ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

test("the base manifest is accepted without any of the new keys", () => {
  const r = parse({ mcp: [tool()] });
  assert.ok(r.ok, r.error);
  assert.equal(r.manifest.mcpCategory, undefined);
});

test("mcpCategory: each of the ten areas is accepted; an unknown one refuses the manifest with the list of areas", () => {
  for (const c of C.MCP_CATEGORIES) { const r = parse({ mcpCategory: c, mcp: [tool()] }); assert.ok(r.ok, `${c}: ${r.error}`); assert.equal(r.manifest.mcpCategory, c); }
  for (const bad of ["stream", "People", "", "theme", 3, null]) {
    const error = refused({ mcpCategory: bad }, /mcpCategory/, String(bad));
    if (typeof bad === "string") assert.match(error, /unknown area: use one of content, appearance/);
  }
});

test("mcp[].category: each area is accepted on a tool; an unknown one is refused with its path", () => {
  for (const c of C.MCP_CATEGORIES) assert.ok(parse({ mcp: [tool({ category: c })] }).ok, c);
  refused({ mcp: [tool({ category: "stream" })] }, /mcp\.0\.category — unknown area/);
});

test("mcp[].level: the four tool levels only (never none, never another word)", () => {
  assert.deepEqual([...C.TOOL_LEVELS], ["read", "prepare", "publish", "manage"]);
  for (const bad of ["none", "write", "admin", "", 2]) refused({ mcp: [tool({ level: bad })] }, /mcp\.0\.level/, String(bad));
});

// ── Stricter, never looser ───────────────────────────────────────────────────────────────────────────────────────────────

test("level: a declared level at or above the computed one is accepted (stricter)", () => {
  const ok = [
    [tool({ level: "read" }), "read"], [tool({ level: "prepare" }), "prepare"], [tool({ level: "publish" }), "publish"], [tool({ level: "manage" }), "manage"],
    [tool({ name: "thing_set", readOnly: false, level: "prepare" }), "prepare"], [tool({ name: "thing_set", readOnly: false, level: "publish" }), "publish"],
    [tool({ default: false, level: "manage" }), "manage"],
    [tool({ name: "thing_delete", readOnly: false, destructive: true, level: "manage" }), "manage"],
  ];
  for (const [t, level] of ok) {
    const r = parse({ mcp: [t] });
    assert.ok(r.ok, `${t.name} ${t.level}: ${r.error}`);
    assert.equal(C.levelOf({ ...r.manifest.mcp[0], name: `demo-areas__${t.name}`, instanceId: "x", readOnly: t.readOnly === true }), level, `${t.name} ${t.level}`);
  }
});

test("level: a declared level below the computed one is refused (« a module can make a tool stricter, never looser »)", () => {
  const cases = [
    [tool({ name: "thing_set", readOnly: false, level: "read" }), "prepare"], // a write is never read
    [tool({ default: false, level: "read" }), "manage"], // a read kept off by default is manage
    [tool({ default: false, level: "publish" }), "manage"],
    [tool({ name: "thing_delete", readOnly: false, destructive: true, level: "publish" }), "manage"], // destructive is always manage
    [tool({ name: "thing_delete", readOnly: false, destructive: true, level: "read" }), "manage"],
    [tool({ name: "media_add", readOnly: false, uploads: true, level: "read" }), "prepare"], // receiving files is a write
  ];
  for (const [t, computed] of cases) {
    const error = refused({ permissions: ["mcp", "files"], mcp: [t] }, /mcp\.0\.level/, `${t.name} ${t.level}`);
    assert.match(error, new RegExp(`below the level this tool needs \\("${computed}"\\): a module can make a tool stricter, never looser`), t.name);
  }
});

test("levelOf: the declared level only ever raises the computed one, even when it reaches the model another way", () => {
  const t = { name: "m__thing_delete", instanceId: "m", readOnly: false, destructive: true };
  assert.equal(C.levelOf({ ...t, level: "read" }), "manage");
  assert.equal(C.levelOf({ ...t, destructive: false, level: "publish" }), "publish");
  assert.equal(C.levelOf({ ...t, destructive: false, level: "none" }), "prepare");
  assert.equal(C.levelOf({ ...t, destructive: false, level: "whatever" }), "prepare");
  assert.equal(C.computedLevelOf({ ...t, destructive: false, level: "manage" }), "prepare", "the computed level ignores the declaration");
});

// ── People first ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const sensitive = { rights: [{ id: "email.view", label: { en: "See e-mail addresses" }, sensitive: true }, { id: "notes.edit", label: { en: "Edit notes" } }] };

test("people: a tool on the core's closed list cannot declare another area (refused, with the reason)", () => {
  for (const name of ["contacts_list", "partner_get", "testimonials_list", "guestbook_list", "contact_delete"]) {
    const error = refused({ mcpCategory: "partners", mcp: [tool({ name, category: "partners" })] }, /mcp\.0\.category/, name);
    assert.match(error, /on the core's list of tools about people, so it is always in the area "people"/);
    assert.ok(parse({ mcpCategory: "partners", mcp: [tool({ name, category: "people" })] }).ok, `${name}: people is accepted`);
  }
});

test("people: a right marked sensitive does NOT force the area (only the closed list does)", () => {
  for (const right of ["email.view", "demo-areas:email.view"]) {
    const r = parse({ ...sensitive, mcp: [tool({ name: "address_get", right, category: "content" })] });
    assert.ok(r.ok, `${right}: ${r.error}`);
    assert.equal(C.moduleToolCategory(r.manifest.mcp[0], r.manifest), "content", right);
  }
  assert.equal(C.isForcedPeople({ name: "address_get" }), false);
});

test("people: the final list of tools forced into people is pinned (reads of private data, and one documented write)", () => {
  assert.deepEqual([...C.PEOPLE_TOOLS].sort(), [
    "audience_journal", "commissions_list", "contact_add_account", "contact_categories", "contact_create", "contact_delete", "contact_ensure_by_account", "contact_get", "contact_get_private",
    "contact_note", "contact_update", "contacts_list", "draw_status", "faq_asked_list", "game_suggestions_list", "guestbook_list", "ha_journal", "idea_box_list",
    "log_list", "partner_get", "partner_link_contact", "partner_unlink_contact", "supporters_file_contacts", "supporters_forget", "supporters_list",
    "testimonials_delete", "testimonials_list", "wall_people",
  ]);
  // testimonials_delete is a write on the list: forced into people, but its level stays the level of a destructive write, never a read.
  assert.equal(C.isForcedPeople({ name: "testimonials_delete" }), true);
  const del = parse({ mcpCategory: "audience", rights: [{ id: "reviews.delete", label: { en: "Delete reviews" }, sensitive: true }], mcp: [tool({ name: "testimonials_delete", readOnly: false, destructive: true, default: false, right: "reviews.delete" })] });
  assert.ok(del.ok, del.error);
  assert.equal(C.moduleToolCategory(del.manifest.mcp[0], del.manifest), "people");
  assert.equal(C.levelOf({ ...del.manifest.mcp[0], name: "testimonials__testimonials_delete", instanceId: "t", readOnly: false }), "manage");
  refused({ mcpCategory: "audience", mcp: [tool({ name: "testimonials_delete", readOnly: false, destructive: true, default: false, category: "audience" })] }, /on the core's list of tools about people/);
});

const NOT_FORCED = [["audience", "audience", ["draw_open", "draw_close", "draw_pick"]], ["twitch-bot", "live", ["reward_create", "reward_simulate", "reward_update", "timer_create", "timer_update"]]];

test("people: the actions tied to a sensitive right (draws, rewards, timers) are NOT forced and stay in their module's area", () => {
  for (const [id, area, names] of NOT_FORCED) {
    const r = parseManifest(base({ id, mcpCategory: area, rights: [{ id: "x.manage", label: { en: "Manage" }, sensitive: true }], mcp: names.map((name) => tool({ name, readOnly: false, default: false, right: "x.manage" })) }));
    assert.ok(r.ok, r.error);
    for (const d of r.manifest.mcp) {
      assert.equal(C.isForcedPeople(d), false, d.name);
      assert.equal(C.moduleToolCategory(d, r.manifest), area, `${id}.${d.name}`);
    }
  }
});

test("defaults without the keys: a content module or a content block → content, an overlay → live, else other", () => {
  const of = (m) => C.moduleToolCategory({ name: "thing_list" }, { id: "m", ...m });
  assert.equal(of({ type: "content" }), "content");
  assert.equal(of({ type: "utility", content: { display: "cards" } }), "content", "a manifest content block is an object");
  assert.equal(of({ type: "overlay" }), "live");
  assert.equal(of({ type: "widget" }), "other");
  assert.equal(of({ type: "widget", mcpCategory: "audience" }), "audience");
  assert.equal(of({ type: "widget", mcpCategory: "nope" }), "other");
});

// ── The tools as served ──────────────────────────────────────────────────────────────────────────────────────────────────

test("served tools: the module provider and the content engine put the area (and the declared level) on what they serve", async () => {
  const { moduleActionProvider } = await import("@/core/modules/mcpProvider");
  const { contentToolProvider } = await import("@/core/content/mcp");
  const { createInstance } = await import("@/core/instanceService");
  const { FIXTURE_MODULES } = await import("../helpers/fixtureModules.mjs");
  // A content module: the seven engine tools are in content (its type, no mcpCategory).
  await db.fixture("blog");
  await createInstance(db.prisma, { manifest: FIXTURE_MODULES.find((b) => b.manifest.id === "blog").manifest, nickname: "News", names: { en: "News" } });
  const content = await contentToolProvider.list();
  assert.equal(content.length, 8, "the engine serves its eight tools (T-095: delete_entry)");
  for (const t of content) { assert.equal(t.category, "content", t.name); assert.equal(C.categoryOf(t), "content", t.name); assert.equal(t.level, undefined, t.name); }
  // A module with tools, its manifest given an area and a stricter level on one tool.
  await db.fixture("demo-uploads");
  const file = path.join(db.dir, "modules", "demo-uploads", "module.json");
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  raw.mcpCategory = "live";
  raw.mcp[2].level = "publish";
  fs.writeFileSync(file, JSON.stringify(raw));
  globalThis.curiosaModuleCache?.clear?.();
  const parsed = parseManifest(raw);
  assert.ok(parsed.ok, parsed.error);
  await createInstance(db.prisma, { manifest: parsed.manifest, nickname: "Clips", names: { en: "Clips" } });
  const served = (await moduleActionProvider.list()).filter((t) => t.moduleId === "demo-uploads");
  assert.deepEqual(served.map((t) => [t.name.split("__")[1], t.category, t.level ?? null, C.categoryOf(t), C.levelOf(t)]), [
    ["clip_upload_begin", "live", null, "live", "prepare"],
    ["clip_upload_chunk", "live", null, "live", "prepare"],
    ["clip_upload_finish", "live", "publish", "live", "publish"],
  ]);
});

// ── Every module of the catalogue ────────────────────────────────────────────────────────────────────────────────────────

const extras = findExtrasDir();
const skipExtras = extras ? false : "SKIPPED: no checkout of the modules repository (set CURIOSA_EXTRAS_DIR to a folder that holds modules/, or run `npm run test:extras`)";

/** The two people tools whose names cite a platform: their modules put them in people, the core list does not name them (categories.ts). */
const PEOPLE_BY_MODULE_ONLY = ["twitch_events_list", "youtube_live_journal"];
/** Tools that their module ranges in another area and that the core forces into people (on the closed list): pinned, so that a change is seen. */
// Empty since the testimonials module ranges `testimonials_delete` in people itself (module 1.8.0 or older than the pin): nothing is forced over a module any more. A new entry here is a change to look at.
const FORCED_OVER_THE_MODULE = [];

test("catalogue: every published module is accepted, and every tool resolves to a valid area and level", { skip: skipExtras }, () => {
  const ids = fs.readdirSync(path.join(extras, "modules")).filter((id) => fs.existsSync(path.join(extras, "modules", id, "module.json"))).sort();
  assert.ok(ids.length >= 30, `${ids.length} modules`);
  const people = new Map();
  let tools = 0;
  for (const id of ids) {
    const raw = JSON.parse(fs.readFileSync(path.join(extras, "modules", id, "module.json"), "utf8"));
    const r = parseManifest(raw);
    assert.ok(r.ok, `${id}: ${r.error}`);
    for (const d of r.manifest.mcp ?? []) {
      tools++;
      const served = { ...d, name: `${id}__${d.name}`, instanceId: id, readOnly: d.readOnly === true, category: C.moduleToolCategory(d, r.manifest) };
      const area = C.categoryOf(served);
      const level = C.levelOf(served);
      assert.ok(C.isMcpCategory(area), `${id}.${d.name}: area ${area}`);
      assert.ok(C.isToolLevel(level), `${id}.${d.name}: level ${level}`);
      if (d.level) assert.equal(level, d.level, `${id}.${d.name}: the declared level is the level`);
      if (area === "people") people.set(d.name, { id, level, readOnly: d.readOnly === true, declared: d.category ?? r.manifest.mcpCategory });
    }
  }
  assert.ok(tools >= 150, `${tools} tools`);
  // Every tool of the core's closed list that a module serves, and the two platform-named ones, are in people; every read in people is level manage.
  const all = new Set();
  for (const id of ids) { const raw = JSON.parse(fs.readFileSync(path.join(extras, "modules", id, "module.json"), "utf8")); for (const d of raw.mcp ?? []) all.add(d.name); }
  const expected = [...C.PEOPLE_TOOLS].filter((n) => all.has(n)).concat(PEOPLE_BY_MODULE_ONLY);
  assert.deepEqual(expected.filter((n) => !people.has(n)), [], "tools about people outside the area people");
  // Every read in people is level manage (kept off by default), but the list of the address book's categories, which names no one.
  assert.deepEqual([...people].filter(([, t]) => t.readOnly && t.level !== "manage").map(([n]) => n), ["contact_categories"]);
  // The tools the core forces into people over what their module declares, and the actions of a sensitive right that are not forced.
  assert.deepEqual([...people].filter(([, t]) => t.declared !== "people").map(([n, t]) => `${t.id}.${n}`).sort(), FORCED_OVER_THE_MODULE);
  for (const [id, , names] of NOT_FORCED) for (const n of names) assert.ok(!people.has(n), `${id}.${n} is not in people`);
});
