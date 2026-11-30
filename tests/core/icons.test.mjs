// The icon of a network: a simple-icons name, a short text, or one of the project's own icons (tried first, in resolveIcon only).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const { resolveIcon } = await import("@/core/icons");

test("curiosa: the project's own icon is found, is one closed shape on 24x24 and is not the full logo", () => {
  const r = resolveIcon("curiosa");
  assert.ok(r && "svg" in r, "an SVG path");
  assert.equal(r.title, "Curiosa");
  assert.equal((r.svg.match(/M/g) ?? []).length, 1, "one sub-path");
  assert.equal((r.svg.match(/Z/gi) ?? []).length, 1, "closed once");
  assert.match(r.svg, /^M[\d. ]+A/, "starts with a move then arcs: a ring, not the four blocks");
  const nums = [...r.svg.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  assert.ok(nums.every((n) => n >= 0 && n <= 24 + 12), "inside the 24x24 box (arc radii excepted)");
  assert.ok(r.svg.length < 400, "small");
  assert.deepEqual(resolveIcon("CURIOSA"), r, "case does not matter, like the other names");
});

test("the other names still work: simple-icons name, emoji text, empty, and object keys are not icons", () => {
  const gh = resolveIcon("github");
  assert.ok(gh && "svg" in gh && gh.title === "GitHub");
  assert.deepEqual(resolveIcon("💻"), { text: "💻" });
  assert.equal(resolveIcon(""), null);
  assert.equal(resolveIcon(null), null);
  for (const k of ["constructor", "toString", "hasOwnProperty", "__proto__"]) assert.deepEqual(resolveIcon(k), { text: k.slice(0, 8) }, `${k} is plain text`);
});

test("one place: the icon is written once in the core and the full logo is not copied into it", () => {
  const src = fs.readFileSync("src/core/icons.ts", "utf8");
  assert.equal((src.match(/curiosa:/g) ?? []).length, 1);
  const logo = fs.readFileSync("docs/brand/curiosa-mark.svg", "utf8");
  for (const piece of ["B8862B", "C4552D", "6E8B74", "1B1A2E"]) assert.ok(!src.includes(piece), `no brand colour ${piece} in icons.ts`);
  assert.ok(logo.includes("B8862B"));
});
