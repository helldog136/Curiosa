// (core 0.66.0) `ctx.viewer`: who looks at the administration, `{ id, name }` and nothing else, null in every other context. Real database and real core code.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { useTestDb } from "../helpers/db.mjs";

const db = await useTestDb();
const { prisma } = db;
const { buildContext, forViewer, asAssistant } = await import("@/core/modules/context");
const { getActiveInstances } = await import("@/core/modules/registry");
const { createInstance } = await import("@/core/instanceService");
const { parseManifest } = await import("@/core/modules/manifest");
const { fakeCtx } = await import("../../testsupport/index.mjs");

after(() => db.close());

const manifest = JSON.parse(fs.readFileSync("tests/fixtures/extras/modules/demo-journal/module.json", "utf8"));
let active;
beforeEach(async () => {
  await db.reset();
  await db.fixture("demo-journal");
  const parsed = parseManifest(manifest);
  assert.ok(parsed.ok, parsed.error);
  await createInstance(prisma, { manifest: parsed.manifest, names: { en: "journal" } });
  active = (await getActiveInstances()).find((a) => a.mod.manifest.id === "demo-journal");
  assert.ok(active);
});
const ctxOf = () => buildContext(active.mod, active.instance, "en");

// A person with ONE right of this module only (a custom role): the identity must not depend on holding any right.
const person = (rights = []) => ({
  id: "u-camille", email: "camille@example.org", name: "Camille", level: "none", roles: ["custom:one-right"], rights: new Set(rights),
  locale: "en", advanced: false, totp: false, passkeys: 0, twoFactor: false, needsTwoFactor: false, mustChangePassword: false,
});

test("a context built outside the administration has nobody: public page, route, task, overlay, service and assistant all read null", async () => {
  const ctx = await ctxOf();
  assert.equal(ctx.viewer, null);
  assert.equal(ctx.can("anything"), false);
  assert.equal(asAssistant(await ctxOf(), "Camille's assistant").viewer, null, "an assistant is not a person who looks at the administration");
});

test("forViewer names the person with `id` and `name` only: never the e-mail, the level, the roles or the rights", async () => {
  const ctx = forViewer(await ctxOf(), person([`${active.mod.manifest.id}:open`]));
  assert.deepEqual(ctx.viewer, { id: "u-camille", name: "Camille" });
  assert.deepEqual(Object.keys(ctx.viewer).sort(), ["id", "name"]);
  assert.ok(!JSON.stringify(ctx.viewer).includes("example.org"), "no e-mail");
  assert.ok(Object.isFrozen(ctx.viewer), "a module cannot change it");
});

test("a custom role with a single right gets an identity too, and `can` still answers per right", async () => {
  const mod = active.mod.manifest.id;
  const one = forViewer(await ctxOf(), person([`${mod}:open`]));
  assert.equal(one.viewer.id, "u-camille");
  assert.equal(one.can("open"), true);
  assert.equal(one.can("other.right"), false);
  const none = forViewer(await ctxOf(), person([]));
  assert.equal(none.viewer.id, "u-camille", "the identity does not depend on holding a right");
  assert.equal(none.can("open"), false);
});

test("no person: forViewer(null) gives null, and two contexts never share a viewer", async () => {
  assert.equal(forViewer(await ctxOf(), null).viewer, null);
  const a = forViewer(await ctxOf(), person());
  const b = await ctxOf();
  assert.equal(b.viewer, null, "naming a person on one context leaves the others alone");
  assert.notEqual(a, b);
});

test("the test kit's fake context has `viewer: null` and a test can name a person", () => {
  const ctx = fakeCtx({});
  assert.equal(ctx.viewer, null);
  assert.equal(Object.assign(ctx, { viewer: { id: "u-camille", name: "Camille" } }).viewer.name, "Camille");
});

test("an account without a name: `name` is whatever the account holds, never the e-mail or its local part", async () => {
  const ctx = forViewer(await ctxOf(), { ...person(), name: "" });
  assert.deepEqual(ctx.viewer, { id: "u-camille", name: "" });
  assert.ok(!JSON.stringify(ctx.viewer).includes("camille@") && !JSON.stringify(ctx.viewer).includes("example.org"));
});
