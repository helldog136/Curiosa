// `npm run test:extras`: runs the tests that read the modules repository (the map of the administration, the map of services, the placement of every module, the tool areas,
// the covers relay…) against the version of it that the CI uses (tests/extras-pin.json), whatever sits next to your checkout. Without it those tests skip on a machine that
// has no `../curiosa-extras`, and the guards are not seen. CURIOSA_EXTRAS_DIR=<folder> uses a folder of yours instead (it must hold modules/).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cloneExtras, isPinnedCheckout, readPin } from "./extras-pin.mjs";

/** The test files that read the modules repository (found by what they say, so a new one is picked up). */
export function extrasTestFiles(root = "tests") {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith(".test.mjs") && /CURIOSA_EXTRAS_DIR|findExtrasDir|catalogueIds\(/.test(fs.readFileSync(p, "utf8"))) out.push(p.split(path.sep).join("/")); } };
  walk(root);
  return out.sort();
}

export function main() {
  const pin = readPin();
  const dir = process.env.CURIOSA_EXTRAS_DIR || path.join(os.tmpdir(), `curiosa-extras-${pin.ref}`);
  if (process.env.CURIOSA_EXTRAS_DIR ? !fs.existsSync(path.join(dir, "modules")) : !(fs.existsSync(path.join(dir, "modules")) && isPinnedCheckout(dir, pin))) {
    if (process.env.CURIOSA_EXTRAS_DIR) { console.error(`CURIOSA_EXTRAS_DIR=${dir} holds no modules/ folder`); return 2; }
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`Cloning ${pin.repository} at ${pin.ref} into ${dir}`);
    if (cloneExtras(dir, pin) !== 0) return 1;
  }
  const files = extrasTestFiles();
  console.log(`${files.length} test files against ${dir} (${process.env.CURIOSA_EXTRAS_DIR ? "your folder" : pin.ref})`);
  return spawnSync(process.execPath, ["scripts/test.mjs", ...files], { stdio: "inherit", env: { ...process.env, CURIOSA_EXTRAS_DIR: dir } }).status ?? 1;
}

import { fileURLToPath } from "node:url";
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
