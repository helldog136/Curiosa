// The 59 shared vectors (input -> output) of the shares rule. The same file is replayed by the sponsor-ticker module so that both copies stay identical.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const S = await import("@/core/shares");
const { cas } = JSON.parse(fs.readFileSync("tests/fixtures/shares-vectors.json", "utf8"));

cas.forEach((c, n) => {
  test(`shares vector ${n}: ${c.op}${c.op === "set" ? ` #${c.i} -> ${c.to}` : ""} on ${c.in.length} item(s)`, () => {
    const ids = c.in.map((_, i) => `s${i}`);
    const values = Object.fromEntries(c.in.map((x, i) => [ids[i], x.v]));
    const locks = ids.filter((_, i) => c.in[i].l);
    const out = c.op === "equalize" ? S.splitEvenly(values, locks, ids) : S.moveShare(values, locks, ids[c.i], c.to, ids);
    assert.deepEqual(ids.map((id) => out[id]), c.out);
    assert.equal(c.out.reduce((a, b) => a + b, 0), 100);
  });
});
