import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";
import { findExtrasDir } from "../helpers/extras.mjs";

// (C-459-1) Every action has a SHORT LABEL in plain words on the screens of assistant rights (R12, R16, R33): a core tool from the core's locale files (EN and FR),
// a tool of the content engine from its kind, a module tool from `mcp[].label` in its manifest, else a readable form of its name — never the code name, never the
// long description.
const db = await useTestDb();
const { parseManifest } = await import("@/core/modules/manifest");
const { MODULE_API_VERSION } = await import("@/core/config");
const { CORE_TOOLS } = await import("@/core/services/mcp/coreTools");
const { ENGINE_TOOL_KINDS } = await import("@/core/content/engineTools");
const L = await import("@/core/services/mcp/toolLabels");
const { auditManifest } = await import("@/core/i18n/audit.mjs");
test.after(() => db.close());

const dict = Object.fromEntries(["en", "fr"].map((l) => [l, JSON.parse(fs.readFileSync(`src/locales/${l}.json`, "utf8"))]));
const tr = (lang) => (key) => dict[lang][key] ?? key;

// ── The core tools ───────────────────────────────────────────────────────────────────────────────────────────────────────

test("catalogue: every core tool and every tool of the content engine has a label in EN and FR, 40 characters at most, no colon, no underscore", () => {
  const keys = [...CORE_TOOLS.map((r) => L.coreToolLabelKey(r.name)), ...ENGINE_TOOL_KINDS.map((k) => L.engineToolLabelKey(k.kind))];
  assert.equal(CORE_TOOLS.length, 63, "the core tools counted here");
  assert.equal(keys.length, 71);
  for (const lang of ["en", "fr"]) {
    for (const key of keys) {
      const text = dict[lang][key];
      assert.equal(typeof text, "string", `${lang}: ${key} is missing`);
      assert.equal(L.toolLabelProblem(text), null, `${lang}: ${key} « ${text} » ${L.toolLabelProblem(text)}`);
      assert.match(text, /^\p{Lu}/u, `${lang}: ${key} starts with a capital letter`);
      assert.doesNotMatch(text, /[.!…]$/, `${lang}: ${key} ends without a full stop`);
    }
    // R12: two actions never share a label in the same list.
    const core = CORE_TOOLS.map((r) => dict[lang][L.coreToolLabelKey(r.name)]);
    assert.equal(new Set(core).size, core.length, `${lang}: two core tools share a label`);
    const engine = ENGINE_TOOL_KINDS.map((k) => dict[lang][L.engineToolLabelKey(k.kind)]);
    assert.equal(new Set(engine).size, engine.length, `${lang}: two engine tools share a label`);
  }
  // No label for a tool that does not exist (renamed or removed tools leave no dead key).
  for (const lang of ["en", "fr"]) for (const key of Object.keys(dict[lang]).filter((k) => k.startsWith("aim.label."))) assert.ok(keys.includes(key), `${lang}: ${key} names no tool`);
});

test("toolLabel: the engine's key, then the core key, then the module's label in the admin language, then a readable form of the name", () => {
  const en = tr("en"), fr = tr("fr");
  assert.equal(L.toolLabel({ name: "maintenance_module_install" }, fr, "fr", "fr"), "Installer un module");
  assert.equal(L.toolLabel({ name: "maintenance_module_install" }, en, "en", "fr"), "Install a module");
  assert.equal(L.toolLabel({ name: "news__create_draft", labelKey: L.engineToolLabelKey("create_draft") }, fr, "fr", "fr"), "Créer un brouillon");
  // A module tool: never read as a core tool of the same short name.
  assert.equal(L.toolLabel({ name: "obs__media_list" }, fr, "fr", "fr"), "Media list");
  const label = { en: "List the scenes", fr: "Liste des scènes" };
  assert.equal(L.toolLabel({ name: "obs__scenes_list", label }, fr, "fr", "en"), "Liste des scènes");
  assert.equal(L.toolLabel({ name: "obs__scenes_list", label }, en, "de", "en"), "List the scenes", "a language without text falls back to the site language");
  assert.equal(L.toolLabel({ name: "obs__scenes_list", label: "List the scenes" }, fr, "fr", "fr"), "List the scenes", "a plain string is English");
  // Fallback: never the code name with underscores, never the description.
  assert.equal(L.toolLabel({ name: "obs__scenes_list" }, fr, "fr", "fr"), "Scenes list");
  assert.equal(L.toolLabel({ name: "obs__scenes_list", label: { en: "scenes_list" } }, fr, "fr", "fr"), "Scenes list", "an unusable label is ignored");
  assert.equal(L.humanizeToolName("live__scene__switch_to"), "Scene switch to");
  assert.equal(L.humanizeToolName("x__a"), "A");
});

// ── The manifest key ─────────────────────────────────────────────────────────────────────────────────────────────────────

const base = (over = {}) => ({ apiVersion: MODULE_API_VERSION, id: "demo-labels", name: "Demo", version: "1.0.0", description: "A demo module.", main: "index.mjs", permissions: ["mcp"], ...over });
const tool = (over = {}) => ({ name: "scenes_list", description: "Lists the scenes.", readOnly: true, right: "open", ...over });

test("manifest: mcp[].label is optional, and accepted in every language or as a plain string", () => {
  for (const label of [undefined, { en: "List the scenes", fr: "Liste des scènes" }, { en: "List the scenes", fr: "Liste des scènes", de: "Szenen" }, "List the scenes", { en: "x".repeat(40) }]) {
    const r = parseManifest(base({ mcp: [tool(label === undefined ? {} : { label })] }));
    assert.ok(r.ok, `${JSON.stringify(label)}: ${r.error}`);
    assert.deepEqual(r.manifest.mcp[0].label, label);
  }
});

test("manifest: a label longer than 40 characters, with a colon, with an underscore, empty or equal to the action name is refused with the reason", () => {
  const cases = [
    [{ en: "x".repeat(41), fr: "Liste" }, /longer than 40 characters/],
    [{ en: "Scenes: list", fr: "Liste" }, /contains a colon/],
    [{ en: "scenes_list", fr: "Liste" }, /underscore/],
    [{ en: " ", fr: "Liste" }, /is empty/],
    [{ en: "Scenes list", fr: "" }, /is empty/],
    [{ en: "Ok", "not a language": "Liste" }, /label/],
    [{}, /1 to 30 languages/],
    [{ en: "Scenes", fr: "Scènes" }, /action name itself/, { name: "scenes" }],
    [42, /label/],
  ];
  for (const [label, pattern, over] of cases) {
    const r = parseManifest(base({ mcp: [tool({ ...over, label })] }));
    assert.equal(r.ok, false, JSON.stringify(label));
    assert.match(r.error, pattern, JSON.stringify(label));
  }
});

test("manifest texts: the label is read by people, so it needs English and French like every other label", () => {
  const gaps = (label) => auditManifest(base({ mcp: [tool({ label })] })).errors.filter((g) => g.path === "mcp:scenes_list.label").map((g) => `${g.lang} ${g.problem}`);
  assert.deepEqual(gaps({ en: "List the scenes", fr: "Liste des scènes" }), []);
  assert.deepEqual(gaps({ en: "List the scenes" }), ["fr missing"]);
  assert.deepEqual(gaps("List the scenes"), ["* untagged"]);
  assert.deepEqual(auditManifest(base({ mcp: [tool()] })).errors.filter((g) => g.path.startsWith("mcp:")), [], "no label: nothing to translate");
});

test("served tools: the module provider carries the label, the content engine its key, the assistant never sees either", async () => {
  const { moduleActionProvider } = await import("@/core/modules/mcpProvider");
  const { contentToolProvider } = await import("@/core/content/mcp");
  const { createInstance } = await import("@/core/instanceService");
  const { FIXTURE_MODULES } = await import("../helpers/fixtureModules.mjs");
  await db.fixture("blog");
  await createInstance(db.prisma, { manifest: FIXTURE_MODULES.find((b) => b.manifest.id === "blog").manifest, nickname: "News", names: { en: "News" } });
  const content = await contentToolProvider.list();
  assert.deepEqual(content.map((t) => t.labelKey).sort(), ENGINE_TOOL_KINDS.map((k) => L.engineToolLabelKey(k.kind)).sort());
  await db.fixture("demo-uploads");
  const file = path.join(db.dir, "modules", "demo-uploads", "module.json");
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  raw.mcp[0].label = { en: "Start sending a clip", fr: "Commencer l'envoi d'un clip" };
  fs.writeFileSync(file, JSON.stringify(raw));
  globalThis.curiosaModuleCache?.clear?.();
  const parsed = parseManifest(raw);
  assert.ok(parsed.ok, parsed.error);
  await createInstance(db.prisma, { manifest: parsed.manifest, nickname: "Clips", names: { en: "Clips" } });
  const served = (await moduleActionProvider.list()).filter((t) => t.moduleId === "demo-uploads");
  assert.deepEqual(served.map((t) => t.label ?? null), [raw.mcp[0].label, null, null]);
  assert.equal(L.toolLabel(served[0], tr("fr"), "fr", "en"), "Commencer l'envoi d'un clip");
  assert.equal(L.toolLabel(served[1], tr("fr"), "fr", "en"), "Clip upload chunk");
  // The MCP answer to `tools/list` names its fields one by one: the label is not one of them.
  const server = fs.readFileSync("src/core/services/mcp/server.ts", "utf8");
  assert.doesNotMatch(server, /\blabel(Key)?:\s*t\./);
});

// ── The modules repository (warning list, never a failure) ───────────────────────────────────────────────────────────────

const extras = findExtrasDir();
const skipExtras = extras ? false : "SKIPPED: no checkout of the modules repository (set CURIOSA_EXTRAS_DIR to a folder that holds modules/, or run `npm run test:extras`)";

test("modules repository: every declared label is valid; the actions still without a label are listed (a warning, not a failure)", { skip: skipExtras }, (t) => {
  const ids = fs.readdirSync(path.join(extras, "modules")).filter((id) => fs.existsSync(path.join(extras, "modules", id, "module.json"))).sort();
  const missing = [];
  let tools = 0;
  for (const id of ids) {
    const raw = JSON.parse(fs.readFileSync(path.join(extras, "modules", id, "module.json"), "utf8"));
    const r = parseManifest(raw);
    assert.ok(r.ok, `${id}: ${r.error}`);
    for (const d of r.manifest.mcp ?? []) {
      tools++;
      if (d.label === undefined) missing.push(`${id}.${d.name}`);
    }
  }
  t.diagnostic(`${missing.length} of ${tools} module actions have no label yet${missing.length ? `: ${missing.join(", ")}` : ""}`);
  if (missing.length) console.warn(`[mcp labels] ${missing.length} of ${tools} module actions have no label yet (mcp[].label)`);
});
