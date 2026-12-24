// (core 0.66.0) The module test kit serves a network module without code the way the core does: the `social.link` export comes from its `social` block,
// so the "announced topic has an export" check (def.matches) passes for it.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadModuleDir, checkModule, fakeCtx } from "../../testsupport/index.mjs";
import { makeTempDir } from "../helpers/tmp.mjs";

const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

const manifest = (over = {}) => ({
  apiVersion: 2, id: "demo-network", name: { en: "Demo network", fr: "Réseau d'essai" }, version: "1.0.0", minCore: "0.66.0", type: "social", instances: "multiple",
  description: { en: "A button to your profile on a demo network.", fr: "Un bouton vers votre profil sur un réseau d'essai." }, author: "Test author", license: "MIT", icon: "🔗",
  provides: [{ topic: "social.link" }],
  settings: [{ key: "profile", type: "text", label: { en: "Your profile address", fr: "Adresse de votre profil" }, example: "https://www.example.test/etoile_nord" }],
  social: { name: "Demo", icon: "demo", hosts: ["example.test"], template: "https://www.example.test/{h}", example: { en: "https://www.example.test/etoile_nord", fr: "https://www.example.test/etoile_nord" },
    shapes: [{ re: "^/@?([A-Za-z0-9_]{1,30})/?$", handle: true }] },
  ...over,
});
const dirOf = (m) => {
  const dir = makeTempDir("social-kit-");
  made.push(dir);
  fs.mkdirSync(path.join(dir, "demo-network"));
  fs.writeFileSync(path.join(dir, "demo-network", "module.json"), JSON.stringify(m));
  return path.join(dir, "demo-network");
};

test("the kit loads a network module without code with the core's social.link export, and it answers like the core", async () => {
  const loaded = await loadModuleDir(dirOf(manifest()));
  assert.equal(typeof loaded.definition.exports?.["social.link"], "function");
  const ctx = fakeCtx({ settings: { profile: "@etoile_nord" } });
  assert.deepEqual(await loaded.definition.exports["social.link"](ctx, {}), [{ label: "Demo · etoile_nord", url: "https://www.example.test/etoile_nord", icon: "demo" }]);
});

test("the conformance check 'the announced topic has an export' passes for it", async () => {
  const report = await checkModule(dirOf(manifest()), { siblings: [] });
  const matches = report.results.find((r) => r.id === "def.matches");
  assert.equal(matches?.status, "pass", JSON.stringify(matches));
});

test("a module that provides social.link without a social block gets no export from the kit (the manifest is refused instead)", async () => {
  const m = manifest(); delete m.social;
  const loaded = await loadModuleDir(dirOf(m));
  assert.equal(loaded.definition.exports?.["social.link"], undefined);
});
