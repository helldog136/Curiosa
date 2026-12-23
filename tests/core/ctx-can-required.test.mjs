import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fakeCtx } from "../../testsupport/fakeCtx.mjs";

// `ctx.can` exists in every context since core 0.2.0 (false outside an administration context): the type says so, the real context builds it, and the test kit's fake context has it too.
test("ctx.can is required in ModuleContext, and the fake context of the test kit has it (false by default, overridable)", () => {
  const types = fs.readFileSync("src/core/modules/types.ts", "utf8");
  assert.match(types, /^\s+can\(rightId: string\): boolean;/m, "ModuleContext declares `can` as required");
  assert.doesNotMatch(types, /^\s+can\?\(rightId/m, "no optional `can?`");
  const ctx = fakeCtx({});
  assert.equal(typeof ctx.can, "function");
  assert.equal(ctx.can("any.right"), false);
  ctx.can = (id) => id === "x.edit";
  assert.equal(ctx.can("x.edit"), true);
});
