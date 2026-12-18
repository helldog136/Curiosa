import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { useTestDb } from "../helpers/db.mjs";

// (T-095, part 1) Themes and levels of assistant rights: the pure model (categories.ts) and the `category` of every core tool (coreTools.ts).
// Nothing here changes a right: canUse (access.ts) does not read this model yet.
const db = await useTestDb();
const C = await import("@/core/services/mcp/categories");
const { CORE_TOOL_ROWS } = await import("@/core/services/mcp/coreTools");
const { CORE_RESERVED } = await import("@/core/auth/rights");
const { PERSONAL_FORBIDDEN_RIGHTS, neverUnderFullPowers } = await import("@/core/services/mcp/access");
const { listMcpToolCatalogue } = await import("@/core/platform");
test.after(() => db.close());

// The overlay-skin tools exist only on a site that uses overlays: one overlay page makes them part of the catalogue.
await (await import("@/core/overlays/store")).createPage({ name: "Overlay", width: 1920, height: 1080 });
const catalogue = await listMcpToolCatalogue();
const core = catalogue.filter((t) => !t.instanceId);
const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8"));
const fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));

// Module tools as their manifests declare them (curiosa-extras), seen through an instance key.
const mod = (instanceId, t) => ({ readOnly: false, ...t, name: `${instanceId}__${t.name}`, instanceId });
const contacts = (t) => mod("contacts", t);
const cv = (t) => mod("cv", t);
const alerts = (t) => mod("alerts-overlay", t);
const blog = (t) => mod("blog", t);

// ── The lists ────────────────────────────────────────────────────────────────────────────────────────────────────────────

test("themes: ten, in a fixed order, `other` last; levels: none < read < prepare < publish < manage", () => {
  assert.deepEqual([...C.MCP_CATEGORIES], ["content", "appearance", "audience", "live", "partners", "shop", "people", "connections", "upkeep", "other"]);
  assert.deepEqual([...C.MCP_LEVELS], ["none", "read", "prepare", "publish", "manage"]);
  assert.deepEqual(C.MCP_LEVELS.map(C.levelRank), [0, 1, 2, 3, 4]);
  assert.ok(C.levelCovers("publish", "prepare") && C.levelCovers("publish", "publish") && !C.levelCovers("prepare", "publish") && !C.levelCovers("none", "read"));
  assert.ok(C.isMcpCategory("live") && !C.isMcpCategory("stream") && !C.isMcpCategory(undefined));
  assert.ok(C.isMcpLevel("prepare") && !C.isMcpLevel("write"));
});

test("words: every theme and every level has a name in EN and FR (exact parity, no variable)", () => {
  const keys = [C.AREA_WORD_KEY, ...C.MCP_CATEGORIES.map(C.categoryLabelKey), ...C.MCP_LEVELS.map(C.levelLabelKey)];
  for (const k of keys) {
    assert.equal(typeof en[k], "string", `${k} is missing in en.json`);
    assert.equal(typeof fr[k], "string", `${k} is missing in fr.json`);
    assert.ok(en[k].length > 0 && en[k].length <= 60 && fr[k].length <= 60, `${k}: a short name`);
    assert.ok(!/[{}:!]/.test(en[k] + fr[k]), `${k}: no variable, colon or exclamation mark`);
  }
  assert.equal(fr["aim.areaLevel.prepare"], "Préparer");
  assert.equal(fr["aim.area.live"], "En direct");
  assert.equal(fr[C.AREA_WORD_KEY], "Domaine");
  assert.equal(en[C.AREA_WORD_KEY], "Area");
  assert.ok(!Object.keys(en).some((k) => k.startsWith("aim.theme")), "the visible word is area, never theme");
  const themeKeys = (d) => Object.keys(d).filter((k) => k.startsWith("aim.area")).sort();
  assert.deepEqual(themeKeys(en), themeKeys(fr));
  assert.deepEqual(themeKeys(en), [...keys].sort(), "no stale theme key");
});

// ── levelOf ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

test("levelOf: module tools as their manifests declare them", () => {
  const cases = [
    [contacts({ name: "contacts_list", readOnly: true }), "read"],
    [contacts({ name: "contact_get_private", readOnly: true, default: false }), "manage"], // a sensitive read
    [contacts({ name: "contact_create", default: false }), "prepare"],
    [contacts({ name: "contact_delete", default: false, destructive: true }), "manage"],
    [cv({ name: "cv_read", readOnly: true }), "read"],
    [cv({ name: "cv_row_add" }), "prepare"],
    [cv({ name: "cv_row_publish", destructive: true }), "manage"], // destructive wins over publishing
    [alerts({ name: "alert_templates_get", readOnly: true, default: false }), "manage"],
    [alerts({ name: "reaction_media_upload_begin", uploads: true, default: false }), "prepare"],
    [alerts({ name: "reaction_set", default: false }), "prepare"],
    [alerts({ name: "reaction_media_delete", default: false, destructive: true }), "manage"],
    [mod("stream-story", { name: "story_prepare", publishes: true }), "publish"],
  ];
  for (const [tool, level] of cases) assert.equal(C.levelOf(tool), level, tool.name);
});

test("levelOf: the seven tools of the content engine", () => {
  const expected = { list_entries: "read", get_entry: "read", create_draft: "prepare", update_draft: "prepare", publish: "publish", unpublish: "publish", update_published_meta: "publish" };
  for (const [name, level] of Object.entries(expected)) assert.equal(C.levelOf(blog({ name, readOnly: level === "read" })), level, name);
  // The same name without an instance is not a content engine tool.
  assert.equal(C.levelOf({ name: "x__publish", readOnly: false }), "prepare");
});

test("levelOf: every core tool of the catalogue", () => {
  const expected = {
    manage: ["log_list", "maintenance_module_configure_advanced", "maintenance_skin_remove", "maintenance_module_update", "maintenance_modules_update_all", "maintenance_core_update",
      "maintenance_module_uninstall", "redirects_delete", "maintenance_module_install", "maintenance_instance_add", "maintenance_skin_install", "maintenance_skin_update", "maintenance_skins_update_all",
      "overlay_skin_rules_delete"],
    publish: ["navigation_set", "home_sections_set", "site_settings_set", "maintenance_skin_activate", "maintenance_font_set", "maintenance_skin_set_options", "maintenance_skin_customize"],
    prepare: ["maintenance_check_updates", "maintenance_backup_run", "maintenance_module_reinstall", "maintenance_module_restart", "maintenance_content_check_run", "maintenance_module_configure",
      "redirects_create", "redirects_update", "media_upload", "media_set_alt", "overlay_skin_rules_create", "overlay_skin_rules_update", "media_import"],
  };
  const byLevel = { read: [], prepare: [], publish: [], manage: [] };
  for (const t of core) byLevel[C.levelOf(t)].push(t.name);
  for (const level of ["manage", "publish", "prepare"]) assert.deepEqual(byLevel[level].sort(), [...expected[level]].sort(), level);
  // Every other core tool only reads.
  for (const name of byLevel.read) assert.equal(core.find((t) => t.name === name).readOnly, true, name);
  assert.equal(core.length, byLevel.read.length + byLevel.prepare.length + byLevel.publish.length + byLevel.manage.length);
});

test("levelOf: a request is publish only when it changes what the public sees; an unknown request is manage", () => {
  assert.equal(C.levelOf({ name: "something_new", readOnly: false, request: true }), "manage");
  assert.equal(C.levelOf(mod("x", { name: "ask", request: true })), "manage");
  for (const a of C.PUBLIC_REQUESTS) assert.ok(!/install|update|uninstall|remove|instance/.test(a), `${a} is not an install, update or removal`);
});

test("levelOf: a level is never below what the tool declares (read-only is never above read without a reason)", () => {
  for (const t of catalogue) {
    const l = C.levelOf(t);
    if (t.destructive) assert.equal(l, "manage", t.name);
    if (!t.readOnly) assert.notEqual(l, "read", `${t.name} writes: never level read`);
  }
});

// ── categoryOf ───────────────────────────────────────────────────────────────────────────────────────────────────────────

test("catalogue: every core tool has a row with a valid category, and every row is a tool of the catalogue", () => {
  const rows = new Map(CORE_TOOL_ROWS.map((r) => [r.name, r]));
  for (const r of CORE_TOOL_ROWS) assert.ok(C.isMcpCategory(r.category), `${r.name}: category « ${r.category} » (add it in coreTools.ts)`);
  const missing = core.filter((t) => !rows.get(t.name)?.category).map((t) => t.name);
  assert.deepEqual(missing, [], "add a row with its category in src/core/services/mcp/coreTools.ts");
  const names = new Set(core.map((t) => t.name));
  assert.deepEqual(CORE_TOOL_ROWS.filter((r) => !names.has(r.name)).map((r) => r.name), [], "stale rows");
  for (const t of core) assert.equal(C.categoryOf(t), rows.get(t.name).category, t.name);
});

test("categoryOf: core tools by theme", () => {
  const of = (name) => C.categoryOf({ name });
  assert.equal(of("maintenance_status"), "upkeep");
  assert.equal(of("maintenance_module_install"), "upkeep");
  assert.equal(of("navigation_set"), "appearance");
  assert.equal(of("maintenance_skin_activate"), "appearance");
  assert.equal(of("site_settings_set"), "appearance");
  assert.equal(of("media_upload"), "content");
  assert.equal(of("redirects_delete"), "content");
  assert.equal(of("log_list"), "people");
  // A module tool whose short name is a core tool's name does not take the core row.
  assert.equal(C.categoryOf(mod("x", { name: "navigation_set" })), "other");
});

test("categoryOf: module defaults (content type or block → content; overlay → live; else other), then what the module and the tool declare", () => {
  assert.equal(C.categoryOf(blog({ name: "create_draft" }), { type: "content" }), "content");
  assert.equal(C.categoryOf(mod("faq", { name: "faq_list" }), { type: "utility", content: true }), "content");
  assert.equal(C.categoryOf(alerts({ name: "reaction_set" }), { type: "overlay" }), "live");
  assert.equal(C.categoryOf(mod("polls", { name: "poll_create" }), { type: "widget" }), "other");
  assert.equal(C.categoryOf(mod("polls", { name: "poll_create" })), "other");
  assert.equal(C.categoryOf(mod("polls", { name: "poll_create" }), { type: "widget", mcpCategory: "audience" }), "audience");
  assert.equal(C.categoryOf(mod("polls", { name: "poll_create", category: "live" }), { mcpCategory: "audience" }), "live");
  // An unknown value is ignored: the next rule applies.
  assert.equal(C.categoryOf(mod("polls", { name: "poll_create", category: "stream" }), { type: "overlay", mcpCategory: "everything" }), "live");
});

// ── Condition C2: data about people ──────────────────────────────────────────────────────────────────────────────────────

test("C2: every tool of the closed list is in `people`, whatever the module or the tool declares", () => {
  const escapes = [{}, { type: "content" }, { type: "overlay" }, { mcpCategory: "partners" }, { mcpCategory: "content", content: true }];
  for (const short of C.PEOPLE_TOOLS) {
    for (const owner of escapes) {
      assert.equal(C.categoryOf(mod("any", { name: short, category: "content" }), owner), "people", `${short} with ${JSON.stringify(owner)}`);
    }
  }
  assert.equal(C.categoryOf({ name: "log_list" }), "people");
  for (const name of ["contacts_list", "contact_get", "contact_get_private", "contact_delete", "partner_get", "partner_link_contact", "log_list", "ha_journal", "wall_people", "commissions_list", "testimonials_list", "idea_box_list", "draw_status", "faq_asked_list", "game_suggestions_list", "guestbook_list"]) assert.ok(C.PEOPLE_TOOLS.has(name), name);
});

test("C2: catalogue: no tool of the closed list is outside `people` (core rows included)", () => {
  // Module tools as served (an instance key, the declared type): home automation, thank-you wall, commissions, reviews, idea box.
  const served = [mod("home-assistant", { name: "ha_journal", readOnly: true }), mod("thanks-wall", { name: "wall_people", readOnly: true }),
    mod("commissions", { name: "commissions_list", readOnly: true }), mod("testimonials", { name: "testimonials_list", readOnly: true }), mod("idea-box", { name: "idea_box_list", readOnly: true }),
    mod("audience", { name: "draw_status", readOnly: true }), mod("faq", { name: "faq_asked_list", readOnly: true }), mod("game-suggestions", { name: "game_suggestions_list", readOnly: true }),
    mod("guestbook", { name: "guestbook_list", readOnly: true })];
  for (const t of served) for (const type of ["overlay", "integration", "widget"]) assert.equal(C.categoryOf(t, { type, mcpCategory: "live" }), "people", t.name);
  const outside = [...core, ...served, ...[...C.PEOPLE_TOOLS].map((n) => mod("contacts", { name: n }))].filter((t) => C.isPeopleTool(t) && C.categoryOf(t, { type: "content" }) !== "people").map((t) => t.name);
  assert.deepEqual(outside, []);
  for (const r of CORE_TOOL_ROWS) if (C.PEOPLE_TOOLS.has(r.name)) assert.equal(r.category, "people", `${r.name}: its row must say people`);
});

test("C2: the two platform-named tools are left to their modules (the core names no platform), and declared people they stay people", () => {
  for (const name of ["twitch_events_list", "youtube_live_journal"]) {
    assert.equal(C.PEOPLE_TOOLS.has(name), false, `${name}: not in the core list`);
    assert.equal(C.categoryOf(mod("x", { name, readOnly: true, category: "people" }), { type: "overlay", mcpCategory: "live" }), "people", name);
  }
});

test("C2: the starting point « read everything » never opens `people`", () => {
  assert.equal(C.READ_ALL_START.people, "none");
  for (const c of C.MCP_CATEGORIES) if (c !== "people") assert.equal(C.READ_ALL_START[c], "read", c);
  assert.ok(Object.isFrozen(C.READ_ALL_START));
});

// ── Condition C1: what no theme may ever grant ───────────────────────────────────────────────────────────────────────────

test("C1: the reserved rights copied in categories.ts are exactly CORE_RESERVED", () => {
  assert.deepEqual([...C.RESERVED_RIGHTS].sort(), [...CORE_RESERVED].sort());
});

test("C1: no core tool tied to a reserved or forbidden right, or kept out of full powers, is theme-delegable", () => {
  let refused = 0;
  for (const r of CORE_TOOL_ROWS) {
    const right = r.requires.right;
    const tied = (typeof right === "string" && (CORE_RESERVED.includes(right) || PERSONAL_FORBIDDEN_RIGHTS.has(right))) || neverUnderFullPowers(r);
    if (tied) { refused++; assert.equal(C.isThemeDelegable({ name: r.name }), false, r.name); assert.equal(C.isThemeDelegable(r), false, r.name); }
  }
  assert.ok(refused >= 15, "the install, update and backup tools are among them");
  for (const name of ["maintenance_module_install", "maintenance_core_update", "maintenance_backup_run", "maintenance_check_updates", "maintenance_skin_install"]) {
    assert.equal(C.isThemeDelegable({ name }), false, name);
  }
  // The same holds on the catalogue as served (the requirement comes from the row when the tool does not carry it).
  for (const t of core) {
    const right = CORE_TOOL_ROWS.find((r) => r.name === t.name).requires.right;
    if (typeof right === "string" && CORE_RESERVED.includes(right)) assert.equal(C.isThemeDelegable(t), false, t.name);
  }
});

test("C1: a module tool tied to a reserved or forbidden right, or named like access management, is never theme-delegable", () => {
  for (const right of [...CORE_RESERVED, ...PERSONAL_FORBIDDEN_RIGHTS]) assert.equal(C.isThemeDelegable(mod("x", { name: "do_it", requires: { right } })), false, right);
  for (const name of ["token_create", "secret_get", "grants_set", "rights_list", "approval_set", "backup_restore", "mcp_enabled"]) {
    assert.equal(C.isThemeDelegable(mod("x", { name, requires: { right: "x:open" } })), false, name);
  }
});

test("C1: ordinary tools stay theme-delegable", () => {
  for (const name of ["navigation_set", "site_settings_set", "media_upload", "redirects_create", "maintenance_status", "maintenance_module_configure", "maintenance_my_access"]) {
    assert.equal(C.isThemeDelegable({ name }), true, name);
  }
  assert.equal(C.isThemeDelegable(cv({ name: "cv_row_add", requires: { right: "cv:open" } })), true);
  assert.equal(C.isThemeDelegable(blog({ name: "publish", requires: { right: "core:entries.publish" } })), true);
});
