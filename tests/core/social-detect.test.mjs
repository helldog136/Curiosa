// `detect: false` in the `social` block: the network is never guessed from a pasted address. A network without the key behaves as before.
import test from "node:test";
import assert from "node:assert/strict";

const { recognizeSocial, socialSourcesOf } = await import("@/core/socialRecognize");
const { parseSocialSpec } = await import("@/core/socialSpec");

// A network whose address is any site (the shape of the Curiosa network of the modules repository), and two ordinary ones.
const anySite = { name: "Curiosa", icon: "curiosa", hosts: null, template: null, shapes: [{ host: "^([a-z0-9][a-z0-9.-]*)$", fromHost: true, re: "^/?$", handle: true }] };
const github = { name: "GitHub", icon: "github", hosts: ["github.com"], template: "https://github.com/{h}" };
const sources = (extra = {}) => socialSourcesOf([{ id: "curiosa", social: parseSocialSpec({ ...anySite, ...extra }) }, { id: "github", social: parseSocialSpec(github) }]);

test("without the key a bare site address is proposed as the any-site network (the behaviour before)", () => {
  const out = recognizeSocial("https://monsite.example", sources());
  assert.deepEqual(out.map((r) => [r.kind, r.id]), [["match", "curiosa"]]);
});

test("detect: false: a bare site address, a blog link or a shop link is no longer proposed; other networks still are", () => {
  const s = sources({ detect: false });
  for (const text of ["https://monsite.example", "https://blog.example/", "https://boutique.example"]) assert.deepEqual(recognizeSocial(text, s).map((r) => r.kind), ["unknown"], text);
  assert.deepEqual(recognizeSocial("https://github.com/moi", s).map((r) => [r.kind, r.id]), [["match", "github"]]);
  assert.deepEqual(recognizeSocial("github.com/moi https://monsite.example", s).map((r) => [r.kind, r.id ?? null]), [["match", "github"], ["unknown", null]]);
});

test("the key is validated: a boolean is kept, anything else makes the block invalid and ignored", () => {
  assert.equal(parseSocialSpec({ ...anySite, detect: false })?.detect, false);
  assert.equal(parseSocialSpec({ ...anySite, detect: true })?.detect, true);
  assert.equal(parseSocialSpec({ ...anySite, detect: "no" }), undefined);
  assert.equal(parseSocialSpec(anySite)?.detect, undefined);
});
