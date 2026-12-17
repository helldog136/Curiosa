// Builds tests/fixtures/mcp-old-model/baseline.json: what `canUse` answered BEFORE assistant rights by area existed (T-095, part 3), frozen once, so that
// tests/services/mcp-areas-storage.test.mjs proves the OLD model (an access with no `categoryLevels`) is IDENTICAL after the change, on any machine and in CI.
//
// The baseline must come from the code of BEFORE the change. Extract it, then run this script with the loader of the tests:
//   mkdir -p /some/dir && for f in access ownerCeiling coreTools categories; do git show <base>:src/core/services/mcp/$f.ts > /some/dir/$f.ts; done
//   sed -i -E 's#from "\./(access|ownerCeiling|coreTools|categories)"#from "./\1.ts"#' /some/dir/*.ts    (outside src/, the loader needs the extension)
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/helpers/register.mjs tests/fixtures/mcp-old-model/generate.mjs /some/dir [extras dir]
// The catalogue is written INTO the file (the core rows, the content engine's tools, the test modules and, when given, every module of the modules repository),
// so the test needs neither the old code nor the modules repository. Never regenerate it with the code of after the change: it would prove nothing.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const base = process.argv[2];
const extras = process.argv[3] ?? null;
if (!base) throw new Error("usage: generate.mjs <dir with the old access.ts> [modules repository]");
const old = await import(pathToFileURL(path.join(path.resolve(base), "access.ts")).href);
const { CORE_TOOL_ROWS } = await import(pathToFileURL(path.join(path.resolve(base), "coreTools.ts")).href);
// Metadata only (the area and level fields the new code reads): taken from the current vocabulary, never used to compute the baseline.
const { moduleToolCategory } = await import("@/core/services/mcp/categories");

/** Tools as the providers serve them (only the fields `canUse` and the new branch read). */
const tools = [];
for (const r of CORE_TOOL_ROWS) {
  const readOnly = r.profile === "read";
  tools.push({ name: r.name, readOnly, default: readOnly, destructive: false, ...(r.level3 ? { request: true } : {}), ...(r.name.startsWith("maintenance_") && readOnly ? { profileDefault: true } : {}) });
}
// The content engine (content/mcp.ts): 7 tools per instance; two instances of one module.
for (const key of ["blog", "blog-2"]) {
  for (const [name, readOnly] of [["list_entries", true], ["get_entry", true], ["create_draft", false], ["update_draft", false], ["publish", false], ["unpublish", false], ["update_published_meta", false]]) {
    tools.push({ name: `${key}__${name}`, readOnly, default: true, destructive: false, instanceId: `inst-${key}`, moduleId: "blog", requires: /^(publish|unpublish|update_published_meta)$/.test(name) ? { right: "core:entries.publish" } : { right: "core:entries.edit" }, category: "content" });
  }
}
function moduleTools(dir) {
  const out = [];
  for (const id of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, id, "module.json");
    if (!fs.existsSync(file)) continue;
    const m = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const d of Array.isArray(m.mcp) ? m.mcp : []) {
      if (!d || typeof d.name !== "string") continue;
      const right = typeof d.right === "string" ? (d.right.includes(":") ? d.right : `${m.id}:${d.right}`) : undefined;
      const tool = {
        name: `${m.id}__${d.name}`, readOnly: d.readOnly === true, default: d.destructive ? false : (d.default ?? d.readOnly === true), destructive: d.destructive === true,
        instanceId: `inst-${m.id}`, moduleId: m.id, ...(right ? { requires: { right } } : {}),
        category: moduleToolCategory(d, m), ...(typeof d.level === "string" ? { level: d.level } : {}),
      };
      out.push(tool);
      // A declared right in each state of the owner's agreement (rightAck.ts): new and pending, new and agreed.
      if (right) { out.push({ ...tool, rightIsNew: true, ackPending: true }); out.push({ ...tool, rightIsNew: true }); }
    }
  }
  return out;
}
tools.push(...moduleTools(path.resolve(here, "../extras/modules")));
if (extras) tools.push(...moduleTools(path.join(path.resolve(extras), "modules")));

const rightsOf = [...new Set(tools.flatMap((t) => (t.requires?.right ? [t.requires.right] : [])))].sort();
const half = rightsOf.filter((_, i) => i % 2 === 0);
const owners = {
  owner: { ownerId: "u-owner", active: true, tier: "owner", rights: [], fingerprint: "o" },
  admin: { ownerId: "u-admin", active: true, tier: "admin", rights: half, fingerprint: "a" },
  editor: { ownerId: "u-editor", active: true, tier: "editor", rights: ["core:entries.edit", ...rightsOf.filter((_, i) => i % 3 === 1)], fingerprint: "e" },
  inert: { ownerId: "u-inert", active: false, inert: "paused", tier: "none", rights: [], fingerprint: "inert:paused" },
};
const kinds = {
  independent: {},
  independentFull: { fullPowers: true },
  strictOwner: { personal: "owner" },
  strictAdmin: { personal: "admin" },
  strictEditor: { personal: "editor" },
  strictInert: { personal: "inert" },
  coarseAdmin: { personal: "admin", coarse: true },
  coarseEditor: { personal: "editor", coarse: true },
  coarseFull: { personal: "admin", coarse: true, fullPowers: true },
  keyPowers: { personal: "admin", keyPowers: true },
  oauth: { personal: "admin", oauth: true },
  oauthKeyPowers: { personal: "owner", oauth: true, keyPowers: true },
  coarseKeyPowers: { personal: "editor", coarse: true, keyPowers: true },
  strictFullFlag: { personal: "owner", fullPowers: true },
};
const names = tools.map((t) => t.name);
const grantSets = {
  none: {},
  everyThirdOn: Object.fromEntries(names.filter((_, i) => i % 3 === 0).map((n) => [n, true])),
  everyFourthOff: Object.fromEntries(names.filter((_, i) => i % 4 === 0).map((n) => [n, false])),
  maintenance: { [old.MAINTENANCE_PROFILE]: true },
  maintenanceMixed: { [old.MAINTENANCE_PROFILE]: true, ...Object.fromEntries(names.flatMap((n, i) => (i % 5 === 0 ? [[n, true]] : i % 7 === 0 ? [[n, false]] : []))) },
  allOn: Object.fromEntries(names.map((n) => [n, true])),
};

const ownerState = (k) => ({ ...owners[k], rights: new Set(owners[k].rights) });
const tokens = [];
for (const [kind, k] of Object.entries(kinds)) for (const scope of ["read", "write"]) for (const grants of Object.keys(grantSets)) {
  const token = { scope, grants: grantSets[grants], ...(k.fullPowers ? { fullPowers: true } : {}), ...(k.coarse ? { coarse: true } : {}), ...(k.oauth ? { oauth: true } : {}), ...(k.keyPowers ? { keyPowers: true } : {}), ...(k.personal ? { personal: ownerState(k.personal) } : {}) };
  tokens.push({ kind, scope, grants, ...(k.personal ? { owner: k.personal } : {}), allowed: tools.map((t) => (old.canUse(t, token) ? "1" : "0")).join("") });
}

const out = {
  $comment: "Frozen output of canUse BEFORE assistant rights by area (T-095 part 3), made by generate.mjs from the code of origin/dev f9f33f9c. Do not regenerate with newer code.",
  base: "f9f33f9c88e4f53ef5ac13df9c5b18e228f033f3",
  owners, kinds, grantSets: Object.fromEntries(Object.entries(grantSets).map(([k, v]) => [k, v])), tools, tokens,
};
fs.writeFileSync(path.join(here, "baseline.json"), JSON.stringify(out) + "\n");
console.log(`${tools.length} tools × ${tokens.length} accesses = ${tools.length * tokens.length} answers, ${tokens.reduce((n, t) => n + [...t.allowed].filter((c) => c === "1").length, 0)} allowed`);
