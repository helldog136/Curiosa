/**
 * THE GIT AND REPOSITORY PLUMBING that the module installer and the skin installer share (nothing here is about a module or a skin):
 *   - the address of a repository, checked once (`parseRepoUrl`: https, allowed hosts, no credentials or query; each side gives its own texts to the reasons);
 *   - the bounded git call with the repository access code (`git`, `gitWithCode`, `gitCheckAccess`, `gitBlob`);
 *   - a shallow checkout of a reference, the tags of a remote and the highest stable one, the head of a remote, the commit of a reference read without a download;
 *   - the path check (`isInside`) and the comparison of two repository addresses (`sameRepo`).
 * The modules installer (`modules/installer.ts`) re-exports these names, so nobody who imported them from there changes.
 */
import { isSafeGitRef } from "./gitRef";
import { GIT_NO_LFS_ARGS, gitChildEnv } from "./gitEnv";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { accessCodeFor, accessEnv, accessEnvLegacy, accessTarget, GIT_LEGACY_HELPER, GitAccessError, hasAnyAccess, scrub, testSeam } from "./gitAccess";
import { classifyGitFailure, isAccessKind, parseGitVersion, supportsEnvConfig, type GitFailure } from "./gitFailure";
import { compareVersions, pickLatestTag, PREFIXED_TAG_RE, TAG_RE } from "./updates/versions";

const run = promisify(execFile);
const DEFAULT_HOSTS = "github.com,gitlab.com,codeberg.org,bitbucket.org";

/** A repository of a module or a skin: `subdir` = its folder in a repository that holds several (absent = at the root). */
export type ParsedRepo = { url: string; ref?: string; subdir?: string };

/** Folder of a module or a skin in a repository: 1 to 3 levels, plain names, never ".." nor an absolute path. */
export const SUBDIR_RE = /^[A-Za-z0-9][\w.-]{0,60}(\/[A-Za-z0-9][\w.-]{0,60}){0,2}$/;
export const isSubdir = (v: unknown): v is string => typeof v === "string" && SUBDIR_RE.test(v);

/**
 * Accepts https://host/owner/repo[.git][#ref]. Only the hosts of MODULES_ALLOWED_HOSTS are allowed ("*" = all). A module (or a skin) can live in a FOLDER of a
 * repository that holds several: `https://host/owner/repo#tag:folder` (or `#:folder` for the default branch). Local repositories (file://) are accepted only
 * when CURIOSA_ALLOW_LOCAL_MODULES=1, for development. The reasons are the keys `modules.error.*`; the skin side words them its own way (`skins/source.ts`).
 */
export function parseRepoUrl(input: string): { ok: true; repo: ParsedRepo } | { ok: false; error: string } {
  const [rawUrl = "", fragment] = input.trim().split("#");
  const [rawRef, subdir] = fragment === undefined ? [undefined, undefined] : fragment.split(":");
  const ref = rawRef === "" ? undefined : rawRef;
  if (ref !== undefined && !isSafeGitRef(ref)) return { ok: false, error: "modules.error.ref" };
  if (subdir !== undefined && !isSubdir(subdir)) return { ok: false, error: "modules.error.subdir" };
  if (fragment !== undefined && fragment.split(":").length > 2) return { ok: false, error: "modules.error.ref" };
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, error: "modules.error.url" };
  }
  if (url.protocol === "file:") {
    if (process.env.CURIOSA_ALLOW_LOCAL_MODULES !== "1") return { ok: false, error: "modules.error.local" };
    return { ok: true, repo: { url: url.href, ref, ...(subdir ? { subdir } : {}) } };
  }
  // Une erreur par cause, pour que le message dise quoi changer (avec un exemple) : voir modules.error.url* dans les textes.
  if (url.protocol === "http:") return { ok: false, error: "modules.error.urlHttp" };
  if (url.protocol !== "https:") return { ok: false, error: "modules.error.url" };
  if (url.username || url.password) return { ok: false, error: "modules.error.urlCreds" };
  if (url.search) return { ok: false, error: "modules.error.urlQuery" };
  const allowed = (process.env.MODULES_ALLOWED_HOSTS || DEFAULT_HOSTS).split(",").map((h) => h.trim().toLowerCase());
  const host = url.hostname.toLowerCase();
  if (!allowed.includes("*") && !allowed.includes(host)) {
    return { ok: false, error: host.startsWith("www.") && allowed.includes(host.slice(4)) ? "modules.error.urlWww" : "modules.error.host" };
  }
  // The address of a PAGE of the repository (…/tree/master/folder, …/blob/…) copied from the browser is not the address of the repository.
  if (/^\/[\w.-]+\/[\w.-]+\/(tree|blob|commit|commits|releases|issues|pull|pulls|archive|wiki|actions|-)(\/|$)/.test(url.pathname)) return { ok: false, error: "modules.error.urlPage" };
  if (!/^\/[\w.-]+(\/[\w.-]+){1,3}(\.git)?\/?$/.test(url.pathname)) return { ok: false, error: "modules.error.url" };
  url.hash = "";
  return { ok: true, repo: { url: url.href.replace(/\/$/, ""), ref, ...(subdir ? { subdir } : {}) } };
}

// The environment of every git child: an allow-list, never a copy of process.env (src/core/gitEnv.ts).

/** `hardened`: a code is attached to this call (0.42.0). Git then follows no redirect (a redirect re-sends the header to the new address) and speaks https only. */
function gitArgs(args: string[], hardened = false, legacy = false): string[] {
  const protocolFile = process.env.CURIOSA_ALLOW_LOCAL_MODULES === "1" ? "always" : "never";
  return [
    "-c", "protocol.ext.allow=never",
    "-c", `protocol.file.allow=${protocolFile}`,
    "-c", "core.hooksPath=/dev/null",
    ...GIT_NO_LFS_ARGS,
    "-c", "credential.helper=",   // (0.42.0) no helper of the machine ever stores or hands out a credential
    ...(hardened && legacy ? ["-c", `credential.helper=${GIT_LEGACY_HELPER}`] : []),   // (0.47.0) git < 2.31 only: the code reaches git through this helper and the environment, see gitAccess.ts
    ...(hardened ? ["-c", "http.followRedirects=false", "-c", "protocol.allow=never", "-c", "protocol.https.allow=always", ...(testSeam.loopback ? ["-c", "protocol.http.allow=always"] : [])] : []),
    ...args,
  ];
}

/**
 * (0.47.0) Does the git of this server read GIT_CONFIG_COUNT/KEY_n/VALUE_n (git ≥ 2.31)? Older ones ignore them silently: the header was never sent and every private
 * repository answered "authentication failed". Asked once per PATH; an answer that cannot be read counts as recent (the header path is the normal one).
 */
const versionMemo = new Map<string, boolean>();
async function envConfigWorks(): Promise<boolean> {
  const { PATH: key = "" } = process.env;   // keyed by PATH: the git that runs is the one found there
  const known = versionMemo.get(key);
  if (known !== undefined) return known;
  let works = true;
  try { works = supportsEnvConfig(parseGitVersion((await run("git", ["--version"], { timeout: 10_000, env: gitChildEnv(), maxBuffer: 4096 })).stdout)); } catch { works = true; }
  versionMemo.set(key, works);
  return works;
}

const NETWORK_COMMANDS = new Set(["fetch", "clone", "ls-remote", "pull"]);

/** The git command of `args` (first word that is neither an option nor the value of `-c`). */
function subcommandOf(args: string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "-c") { i++; continue; }
    if (a.startsWith("-")) continue;
    return a;
  }
  return undefined;
}

/** The repository address a command will contact: an https address among its arguments, or the `origin` of the checkout it runs in. */
async function remoteOf(args: string[], cwd?: string): Promise<string | undefined> {
  const direct = args.find((a) => /^https?:\/\//i.test(a));
  if (direct) return direct;
  if (!cwd) return undefined;
  try {
    const { stdout } = await run("git", gitArgs(["config", "--get", "remote.origin.url"]), { cwd, timeout: 10_000, env: gitChildEnv(), maxBuffer: 4096 });
    return stdout.trim() || undefined;
  } catch { return undefined; }
}

/**
 * The code for this call, and the environment that carries it. Network commands get it for the repository they contact. Commands that only READ a checkout get it too
 * when the checkout's `origin` has a saved code: a partial clone (`--filter=blob:none`, used by the extension fiche) fetches missing files from `origin` during `show`,
 * `ls-tree` or `sparse-checkout`, and those requests need the header as much as the clone did.
 */
async function authFor(args: string[], cwd: string | undefined, env: Record<string, string> | undefined, override?: { url: string; code: string }): Promise<{ code: string | null; env: Record<string, string>; legacy: boolean }> {
  let url = override?.url;
  if (!url) {
    const cmd = subcommandOf(args);
    if (cmd && NETWORK_COMMANDS.has(cmd)) url = await remoteOf(args, cwd);
    else if (cwd && (await hasAnyAccess().catch(() => false))) url = await remoteOf([], cwd);
  }
  if (!url || !accessTarget(url)) return { code: null, env: {}, legacy: false };
  const code = override?.code ?? await accessCodeFor(url).catch(() => null);
  if (!code) return { code: null, env: {}, legacy: false };
  return (await envConfigWorks())
    ? { code, env: accessEnv(url, code, gitChildEnv(env)), legacy: false }
    : { code, env: accessEnvLegacy(code), legacy: true };
}

/**
 * THE ONLY PLACE git is started with a repository access code (0.42.0, src/core/gitAccess.ts). The code (saved sealed for that exact repository, or `override` for the
 * check of a code the owner has just pasted) goes into the CHILD environment as a header scoped to that repository address: not in argv (visible in `ps` and in
 * error texts), not in the address, not in `.git/config` (a module checkout stays on disk). The scoping is defence in depth only: real git re-applies its extra headers
 * after a redirect, so a call that carries a code also forbids redirects and any protocol but https. Every failure is cleaned before it leaves: the code and its encoded
 * form are removed, and a refusal by the host (wrong code, no access, repository not found: GitHub says "not found" for a private one) becomes a `GitAccessError`
 * that carries no text from git, so all of them read the same.
 */
async function runGit(args: string[], cwd: string | undefined, env: Record<string, string> | undefined, timeoutMs: number, override?: { url: string; code: string }): Promise<string> {
  const auth = await authFor(args, cwd, env, override);
  const code = auth.code;
  try {
    const { stdout } = await run("git", gitArgs(args, !!code, auth.legacy), { cwd, timeout: timeoutMs, env: gitChildEnv({ ...(env ?? {}), ...auth.env }), maxBuffer: 1024 * 1024 });
    return stdout.trim();
  } catch (error) {
    const e = error as { stderr?: unknown; message?: string; killed?: boolean; signal?: string; code?: unknown };
    const stderr = typeof e.stderr === "string" ? e.stderr : "";
    const failure = classifyGitFailure(scrub(stderr, code), { credentialsSent: !!code, timedOut: !!e.killed || e.signal === "SIGTERM", missing: e.code === "ENOENT" });
    if (isAccessKind(failure.kind)) throw new GitAccessError(failure);
    const clean = new Error(scrub(e.message ?? "git failed", code)) as Error & { stderr?: string; killed?: boolean; signal?: string; failure?: GitFailure };
    clean.stderr = scrub(stderr, code);
    clean.killed = e.killed;
    clean.signal = e.signal;
    clean.failure = failure;
    throw clean;
  }
}

export async function git(args: string[], cwd?: string, env?: Record<string, string>, timeoutMs = 90_000): Promise<string> {
  return runGit(args, cwd, env, timeoutMs);
}

/**
 * (0.47.0) A git command with a code that is NOT saved yet (reading the catalogue of a repository the owner is about to add): the code goes to the child environment
 * exactly like a saved one, and is stored by nobody. With no `code`, the saved code of the repository is used, as for `git()`.
 */
export async function gitWithCode(args: string[], cwd: string | undefined, timeoutMs: number, override?: { url: string; code: string }): Promise<string> {
  return runGit(args, cwd, undefined, timeoutMs, override);
}

/** `git ls-remote` of one repository with a code that is NOT saved yet (the check of a code the owner has just pasted). Nothing is stored here. */
export async function gitCheckAccess(url: string, code: string): Promise<void> {
  await runGit(["ls-remote", "--", url, "HEAD"], undefined, undefined, 30_000, { url, code });
}

/**
 * RAW content of a file of a cloned repository (`rev:path`), or null when it does not exist or exceeds `maxBytes` (the size is asked BEFORE the content is read).
 * Short delay: meant for the small files of a module's page (its visuals), never for files of any size.
 */
export async function gitBlob(spec: string, cwd: string, maxBytes: number): Promise<Buffer | null> {
  try {
    const a1 = ["cat-file", "-s", spec], a2 = ["show", spec];
    const size = Number((await runRaw(a1, cwd, 30_000, 1024)).toString().trim());
    if (!Number.isInteger(size) || size <= 0 || size > maxBytes) return null;
    const stdout = await runRaw(a2, cwd, 30_000, maxBytes + 1024);
    return stdout.length === size ? stdout : null;
  } catch { return null; }
}

/** Raw output of a read of a checkout, with the same access handling as `git()` (a partial clone fetches the file from its origin). */
async function runRaw(args: string[], cwd: string, timeout: number, maxBuffer: number): Promise<Buffer> {
  const auth = await authFor(args, cwd, undefined);
  try {
    return (await run("git", gitArgs(args, !!auth.code, auth.legacy), { cwd, timeout, env: gitChildEnv(auth.env), maxBuffer, encoding: "buffer" })).stdout;
  } catch (error) {
    const stderr = scrub(String((error as { stderr?: unknown })?.stderr ?? ""), auth.code);
    const failure = classifyGitFailure(stderr, { credentialsSent: !!auth.code });
    if (isAccessKind(failure.kind)) throw new GitAccessError(failure);
    throw Object.assign(new Error(scrub((error as Error)?.message ?? "git failed", auth.code)), { failure });
  }
}


/** Is `child` really a folder INSIDE `parent` (symbolic links resolved)? Stops a module or skin folder that would point outside the repository. */
export function isInside(parent: string, child: string): boolean {
  try {
    const p = fs.realpathSync(parent);
    const c = fs.realpathSync(child);
    return c.startsWith(p + path.sep) && fs.lstatSync(child).isDirectory();
  } catch { return false; }
}

export const isCommitRef = (ref: string | null | undefined): boolean => !!ref && /^[0-9a-f]{7,40}$/i.test(ref);

/** Do these two repository addresses name the same repository (a trailing `.git` or slash and the case do not count)? */
export const sameRepo = (a: string | null | undefined, b: string | null | undefined): boolean => {
  const norm = (u: string | null | undefined) => (u ?? "").replace(/\.git$/, "").replace(/\/$/, "").toLowerCase();
  return norm(a) === norm(b);
};

/** A shallow copy of `url` at `ref` (a tag, a branch, a commit, or the default branch) into the empty folder `checkout`, detached: the one way a repository is downloaded to be read. */
export async function shallowCheckout(url: string, ref: string | null | undefined, checkout: string): Promise<void> {
  await git(["init", "-q", checkout]);
  await git(["remote", "add", "origin", url], checkout);
  await git(["fetch", "-q", "--depth", "1", "--", "origin", ref || "HEAD"], checkout).catch((e) => {
    if (ref && isCommitRef(ref)) return git(["fetch", "-q", "origin"], checkout);   // some servers refuse to hand out a lone commit
    throw e;
  });
  await git(["-c", "advice.detachedHead=false", "checkout", "-q", "--detach", isCommitRef(ref) ? ref! : "FETCH_HEAD"], checkout);
}

/** `git ls-remote --tags` of a repository (one line per tag). */
const lsRemoteTags = (url: string): Promise<string> => git(["ls-remote", "--tags", "--refs", "--", url]);

/** Every stable version (`vX.Y.Z`) of the repository, oldest first. */
export async function remoteTags(repoUrl: string, prefix = ""): Promise<string[]> {
  const out = await lsRemoteTags(repoUrl);
  // `prefix` ("" or "<id>/"): only that series, so the tags of another module of the same repository are never ours.
  const tags = out.split("\n").map((l) => l.split("refs/tags/")[1]?.trim()).filter((t): t is string => !!t && (prefix ? t.startsWith(prefix) && PREFIXED_TAG_RE.test(t) : TAG_RE.test(t)));
  return tags.sort(compareVersions);
}

/** Highest stable tag of the repository, or null: `vX.Y.Z`, or `<id>/vX.Y.Z` when `prefix` is `<id>/` (a repository that holds several modules or skins). */
export async function latestRemoteTag(repoUrl: string, prefix = ""): Promise<string | null> {
  return pickLatestTag(await lsRemoteTags(repoUrl), prefix);
}

/** Head commit of a branch, or of the default branch; null when it does not exist. */
export async function remoteHead(url: string, branch?: string | null): Promise<string | null> {
  const out = await git(["ls-remote", "--", url, branch ? `refs/heads/${branch}` : "HEAD"]);
  return out.split(/\s+/)[0] || null;
}

/**
 * The commit a reference points to on the remote, read WITHOUT downloading anything (one `ls-remote`), or null when it cannot be told for sure (the caller then
 * fetches). An annotated tag is read through its peeled line, so the answer is comparable with the commit stored at install time.
 */
export async function readRemoteCommit(url: string, ref: string | null | undefined): Promise<string | null> {
  try {
    const out = await git(["ls-remote", "--", url, ref || "HEAD", ...(ref ? [`${ref}^{}`] : [])], undefined, undefined, 30_000);
    const refs = new Map(out.split("\n").map((l) => l.trim().split(/\s+/)).filter((p) => p.length === 2 && /^[0-9a-f]{40}$/.test(p[0]!)).map((p) => [p[1]!, p[0]!]));
    if (!ref) return refs.get("HEAD") ?? null;
    return refs.get(`refs/tags/${ref}^{}`) ?? refs.get(`refs/tags/${ref}`) ?? refs.get(`refs/heads/${ref}`) ?? null;
  } catch { return null; }
}
