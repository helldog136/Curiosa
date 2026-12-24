// Accès au cœur : où il est, quelle version il a, et ses fonctions (parseManifest…) — que la suite tourne depuis le cœur ou depuis un autre dépôt.
//
// Le code du cœur est en TypeScript avec des alias « @/… » : pour l'importer hors d'un serveur Next, il faut le chargeur de test (tests/helpers/alias-hooks.mjs).
//  - lancée par `node testsupport/check.mjs` : on l'enregistre ici ;
//  - lancée par les tests d'un autre dépôt (`--import <cœur>/tests/helpers/register.mjs`) : il est déjà enregistré, on n'y touche pas.
// Le dossier du cœur se déduit de l'emplacement de CE fichier : aucune position relative à supposer côté appelant.
import fs from "node:fs";
import path from "node:path";
import { register } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

export const CORE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const here = pathToFileURL(path.join(CORE_DIR, "tests/helpers/")).href;

let cached;
/** { dir, version, apiVersion, parseManifest, SLOTS, isCompatible, analyzeModuleSkin, skinParts, journal } — chargé une fois (`journal` : bornes et mise en forme du journal central, core/journal/events.ts). */
export async function loadCore() {
  if (cached) return cached;
  process.env.CURIOSA_CATALOGUE_RUNTIME ??= "0"; // jamais de réseau
  const attempt = () => Promise.all([import("@/core/modules/manifest"), import("@/core/config"), import("@/core/blocks"), import("@/core/modules/compat"), import("@/core/skins/moduleSkin"), import("@/core/skins/allowlist"), import("@/core/journal/events"), import("@/core/modules/places")]);
  let mods;
  try {
    mods = await attempt();
  } catch {
    register("./alias-hooks.mjs", here);
    mods = await attempt();
  }
  const [manifest, config, blocks, compat, moduleSkin, allowlist, journal, places] = mods;
  const pkg = JSON.parse(fs.readFileSync(path.join(CORE_DIR, "package.json"), "utf8"));
  cached = { dir: CORE_DIR, version: pkg.version, apiVersion: config.MODULE_API_VERSION, parseManifest: manifest.parseManifest, SLOTS: blocks.SLOTS, parseCoreVersion: compat.parseCoreVersion, isCompatible: compat.isCompatible, analyzeModuleSkin: moduleSkin.analyzeModuleSkin, skinParts: [...allowlist.PARTS], journal, places };
  return cached;
}

/** (core 0.19.0) The composition kit of the core (pure: nothing touches the database), for `fakeCtx().overlay`. Null when it cannot be loaded (an older core). */
export async function loadComposeKit() {
  // (core 0.24.0) The whole `ctx.overlay`: the composition kit and the element helpers (tokens, TV factor).
  try { return (await import("@/core/overlays/moduleKit")).overlayKit; } catch { /* the alias hooks are not registered yet */ }
  try { register("./alias-hooks.mjs", here); return (await import("@/core/overlays/moduleKit")).overlayKit; } catch { return null; }
}

/** (core 0.38.0) `ctx.search`, the matching rule of the live search (pure), for `fakeCtx().search`. Null when it cannot be loaded (an older core). */
export async function loadSearchKit() {
  try { return (await import("@/core/modules/searchKit")).searchKit; } catch { /* the alias hooks are not registered yet */ }
  try { register("./alias-hooks.mjs", here); return (await import("@/core/modules/searchKit")).searchKit; } catch { return null; }
}

/** (core 0.57.0) `normalizeShares`, the rule of the `shares` field (pure), for `fakeCtx().api.shares`. Null when it cannot be loaded (an older core). */
export async function loadSharesKit() {
  try { return (await import("@/core/shares")).normalizeShares; } catch { /* the alias hooks are not registered yet */ }
  try { register("./alias-hooks.mjs", here); return (await import("@/core/shares")).normalizeShares; } catch { return null; }
}

/** (core after 0.65.0) `socialProfile` (reads a pasted profile address with a `social` block) and `parseSocialSpec` (validates that block), for `fakeCtx().api.social`. Null when they cannot be loaded (an older core). */
export async function loadSocialKit() {
  const load = async () => ({ socialProfile: (await import("@/core/modules/socialLink")).socialProfile, parseSocialSpec: (await import("@/core/socialSpec")).parseSocialSpec });
  try { return await load(); } catch { /* the alias hooks are not registered yet */ }
  try { register("./alias-hooks.mjs", here); return await load(); } catch { return null; }
}
