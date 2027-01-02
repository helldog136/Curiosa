// The version of the modules repository (curiosa-extras) that the tests comparing the core with the catalogue run against: tests/extras-pin.json.
// One place reads and checks it: the CI (`node scripts/extras-pin.mjs clone <folder>`) and a developer (`npm run test:extras`, scripts/test-extras.mjs).
// The value is checked BEFORE anything is cloned: a public repository of this project and a release tag, nothing else (never a word that git could read as an option).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PIN_FILE = "tests/extras-pin.json";
const REPOSITORY = /^https:\/\/github\.com\/[\w.-]+\/curiosa-extras\.git$/;
const TAG = /^v\d+\.\d+\.\d+$/;

/** The pin, or an Error that says what is wrong. */
export function readPin(file = PIN_FILE) {
  let pin;
  try { pin = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { throw new Error(`${file}: cannot be read (${e.message})`); }
  if (typeof pin?.repository !== "string" || !REPOSITORY.test(pin.repository)) throw new Error(`${file}: "repository" must be https://github.com/<owner>/curiosa-extras.git`);
  if (typeof pin?.ref !== "string" || !TAG.test(pin.ref)) throw new Error(`${file}: "ref" must be a release tag such as v1.136.1`);
  return { repository: pin.repository, ref: pin.ref };
}

/** The arguments of `git clone` for a pin: the `--` keeps the address from ever being read as an option. */
export const cloneArgs = (pin, dir) => ["clone", "--depth", "1", "--branch", pin.ref, "--", pin.repository, dir];

/** Whether a folder left by an earlier run is really the pinned release: a git checkout of that very tag, with nothing changed or added, that belongs to the person running the tests
 *  (on a shared machine another user could have put modules there, and the tests would load them). */
export function isPinnedCheckout(dir, pin = readPin()) {
  try {
    const st = fs.statSync(dir);
    if (typeof process.getuid === "function" && st.uid !== process.getuid()) return false;
    const git = (...args) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
    const tag = git("describe", "--tags", "--exact-match", "HEAD");
    if (tag.status !== 0 || tag.stdout.trim() !== pin.ref) return false;
    const status = git("status", "--porcelain", "--untracked-files=all");
    return status.status === 0 && status.stdout.trim() === "";
  } catch { return false; }
}

/** Clones the pinned release into `dir` (which must not exist). Returns git's exit status. */
export function cloneExtras(dir, pin = readPin()) {
  return spawnSync("git", cloneArgs(pin, dir), { stdio: "inherit" }).status ?? 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, dir] = process.argv.slice(2);
  if (command !== "clone" || !dir) { console.error("usage: node scripts/extras-pin.mjs clone <folder>"); process.exit(2); }
  try { process.exit(cloneExtras(path.resolve(dir))); } catch (e) { console.error(String(e.message)); process.exit(2); }
}
