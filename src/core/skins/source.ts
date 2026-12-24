/**
 * FETCHING A SKIN FROM A GIT REPOSITORY (docs/SKINS.md §5.6, §10): the same safeguards as modules, taken as they are from `gitSource.ts` (shared with `modules/installer.ts`).
 *   - address `https://host/owner/repo[.git][#tag-or-commit[:folder]]`, hosts of MODULES_ALLOWED_HOSTS (the same setting: it is the list of trusted git hosts of the
 *     installation, not a setting of modules), never a user name or a query in the address;
 *   - local repositories (file://) only when CURIOSA_ALLOW_LOCAL_MODULES=1 (development and tests);
 *   - shallow fetch (`--depth 1`), no git hook, `ext` protocol closed, 90 s delay;
 *   - a folder of a repository that holds several: never outside the repository (symbolic links resolved).
 * Nothing is run: only files are read.
 */
import fs from "node:fs";
import path from "node:path";
import { SKINS_DIR } from "../config";
import { git, isCommitRef, isInside, latestRemoteTag, parseRepoUrl, remoteHead, sameRepo, shallowCheckout, type ParsedRepo } from "../gitSource";

export type SkinRepo = ParsedRepo;

const ERROR_MAP: Record<string, string> = {
  "modules.error.url": "skins.error.url",
  "modules.error.ref": "skins.error.ref",
  "modules.error.subdir": "skins.error.subdir",
  "modules.error.local": "skins.error.local",
  "modules.error.host": "skins.error.host",
};

/** Same as `parseRepoUrl` (the one address check, host included), with the reasons worded for skins. */
export function parseSkinRepoUrl(input: string): { ok: true; repo: SkinRepo } | { ok: false; error: string } {
  const r = parseRepoUrl(input);
  return r.ok ? r : { ok: false, error: ERROR_MAP[r.error] ?? "skins.error.url" };
}

/** Full address (`repository#ref:folder`) of a skin repository. */
export const repoAddress = (r: { url: string; ref?: string | null; subdir?: string | null }): string =>
  `${r.url}${r.ref || r.subdir ? `#${r.ref ?? ""}${r.subdir ? `:${r.subdir}` : ""}` : ""}`;

export const sameRepoUrl = sameRepo;

export type Fetched = {
  /** The skin's folder, inside a temporary folder (removed by `cleanup`). */
  root: string;
  commit: string;
  /** Git fingerprint of the CONTENT of the skin's folder (changes only when this skin changes). */
  tree: string;
  cleanup: () => void;
};

/**
 * Fetches (shallowly) the repository at a tag, a branch or a commit, and puts the skin's folder in a temporary folder of `data/skins`
 * (same disk as the installation: the final swap is a plain rename). Throws when the repository is unreachable or the folder is not in it.
 */
export async function fetchSkinSource(url: string, ref: string | null | undefined, subdir: string | null | undefined): Promise<Fetched> {
  fs.mkdirSync(SKINS_DIR, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(SKINS_DIR, ".incoming-"));
  const cleanup = () => fs.rmSync(tmp, { recursive: true, force: true });
  try {
    const checkout = path.join(tmp, "repo");
    await shallowCheckout(url, ref, checkout);
    const root = subdir ? path.join(checkout, subdir) : checkout;
    if (subdir && !isInside(checkout, root)) throw Object.assign(new Error("subdir"), { code: "skins.error.nosubdir" });
    const commit = await git(["rev-parse", "HEAD"], checkout);
    const tree = await git(["rev-parse", subdir ? `HEAD:${subdir}` : "HEAD^{tree}"], checkout);
    return { root, commit, tree, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

/** Highest stable tag of the repository, or null: `vX.Y.Z`, or `<id>/vX.Y.Z` when `prefix` is `<id>/` (a repository that holds several skins). */
export const latestStableTag = latestRemoteTag;

export { isCommitRef, remoteHead };
