// `platformInfo` (core 0.54.0): a module says what its platform is called and which emoji its menu group has. It wins over the core's tables, which stay the FALLBACK
// (nothing is emptied in this release): a module that declares nothing looks exactly as before, and a malformed block is ignored.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const P = await import("@/core/modules/platform");
const M = await import("@/core/modules/menuPath");
const { parseManifest } = await import("@/core/modules/manifest");

const item = (o) => ({ id: o.id, moduleId: o.id, name: o.id, badge: 0, error: false, placement: "menu", menuOrder: 100, connector: false, groupLabels: {}, menuPath: M.parseMenuPath(o.path), platform: o.platform ?? null, platformInfo: o.platformInfo ?? null });
const group = (items, id, locale = "en") => M.buildMenuTree(items, locale).groups.find((g) => g.id === id);

test("parsePlatformInfo keeps a clean label and emoji, drops the rest, never throws", () => {
  assert.deepEqual(P.parsePlatformInfo({ label: " Acme Live ", icon: "🎮" }), { label: "Acme Live", icon: "🎮" });
  assert.deepEqual(P.parsePlatformInfo({ label: "Acme" }), { label: "Acme" });
  assert.deepEqual(P.parsePlatformInfo({ icon: "🎮" }), { icon: "🎮" });
  assert.equal(P.parsePlatformInfo({ label: "x".repeat(41), icon: "123456789" }), undefined, "too long");
  assert.equal(P.parsePlatformInfo({ label: "<b>Acme</b>" }), undefined, "no markup");
  assert.equal(P.parsePlatformInfo({ label: "", icon: "  " }), undefined);
  for (const bad of [null, undefined, 3, "twitch", [], [{ label: "a" }], { label: 4 }]) assert.equal(P.parsePlatformInfo(bad), undefined);
});

test("the label: the manifest first, then the core's table, then the identifier", () => {
  assert.equal(P.platformLabel("acme"), "Acme");
  assert.equal(P.platformLabel("acme", { label: "Acme Live" }), "Acme Live");
  assert.equal(P.platformLabel("acme", { icon: "🎮" }), "Acme", "an emoji alone changes no label");
  for (const [id, label] of Object.entries(P.PLATFORM_LABELS)) {
    assert.equal(P.platformLabel(id), label, `${id}: the table is unchanged`);
    assert.equal(P.platformLabel(id, undefined), label);
    assert.equal(P.platformLabel(id, null), label);
  }
});

test("manifest: platformInfo is read, and a malformed block does not fail the manifest", () => {
  const base = { apiVersion: 2, id: "acme-live", name: "Acme", version: "1.0.0", main: "index.mjs", platform: "acme" };
  const ok = parseManifest({ ...base, platformInfo: { label: "Acme Live", icon: "🎮" } });
  assert.ok(ok.ok, ok.ok ? "" : ok.error);
  assert.deepEqual(ok.manifest.platformInfo, { label: "Acme Live", icon: "🎮" });
  const bad = parseManifest({ ...base, platformInfo: "nope" });
  assert.ok(bad.ok, "a malformed block is ignored, never an error");
  assert.equal(bad.manifest.platformInfo, undefined);
  assert.equal(parseManifest(base).manifest.platformInfo, undefined);
});

test("menu group: without a declaration the tables answer exactly as before; with one, the module's words win", () => {
  const plain = group([item({ id: "a", path: "Twitch", platform: "twitch" })], "twitch");
  assert.equal(plain.title, "Twitch");
  assert.equal(plain.icon, "🟣");
  const unknown = group([item({ id: "b", path: "Acme", platform: "acme" })], "acme");
  assert.equal(unknown.title, "Acme");
  assert.equal(unknown.icon, M.groupIcon("nothing"), "the generic emoji");
  const own = group([item({ id: "b", path: "Acme", platform: "acme", platformInfo: { label: "Acme Live", icon: "🎮" } })], "acme");
  assert.equal(own.title, "Acme Live");
  assert.equal(own.icon, "🎮");
  const override = group([item({ id: "a", path: "Twitch", platform: "twitch", platformInfo: { label: "Chaîne", icon: "📺" } })], "twitch", "fr");
  assert.equal(override.title, "Chaîne");
  assert.equal(override.icon, "📺");
});

test("menu group: adminMenuLabels still wins over platformInfo, and the first module in id order decides", () => {
  const withLabels = { ...item({ id: "a", path: "Acme", platform: "acme", platformInfo: { label: "From info" } }), groupLabels: { acme: { en: "From labels" } } };
  assert.equal(group([withLabels], "acme").title, "From labels");
  const first = item({ id: "a", path: "Acme", platform: "acme", platformInfo: { label: "First" } });
  const second = item({ id: "b", path: "Acme", platform: "acme", platformInfo: { label: "Second" } });
  assert.equal(group([second, first], "acme").title, "First");
});

// The catalogue of the project (curiosa-extras) is not in this repository: when it sits next to it (or at CURIOSA_EXTRAS_DIR), every module is checked; otherwise this part is skipped.
const EXTRAS = process.env.CURIOSA_EXTRAS_DIR ?? path.resolve("..", "curiosa-extras");
const manifests = fs.existsSync(path.join(EXTRAS, "modules")) ? fs.readdirSync(path.join(EXTRAS, "modules")).map((d) => path.join(EXTRAS, "modules", d, "module.json")).filter((f) => fs.existsSync(f)) : [];
test("the whole catalogue (when present): every manifest still reads, and its platform label and menu group are those of the core's tables", { skip: manifests.length === 0 && "curiosa-extras is not next to this repository" }, () => {
  let withPlatform = 0;
  for (const f of manifests) {
    const raw = JSON.parse(fs.readFileSync(f, "utf8"));
    const r = parseManifest(raw);
    if (!r.ok) continue; // a module that asks for a newer core than this one: not read here
    const platform = P.platformOf(r.manifest);
    const info = P.platformInfoOf(r.manifest);
    if (platform) {
      withPlatform++;
      assert.equal(P.platformLabel(platform, info), P.platformLabel(platform), `${raw.id}: same label`);
    }
    if (r.manifest.adminMenu) {
      const make = (platformInfo) => item({ id: raw.id, path: r.manifest.adminMenu, platform, platformInfo });
      const a = M.buildMenuTree([make(null)], "en");
      const b = M.buildMenuTree([make(info ?? null)], "en");
      assert.deepEqual(b, a, `${raw.id}: same menu groups, labels and emoji`);
    }
  }
  assert.ok(withPlatform > 0, "the catalogue has modules with a platform");
});
