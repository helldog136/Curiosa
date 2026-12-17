import { isSafeGitRef } from "../gitRef";
import { GIT_NO_LFS_ARGS, gitChildEnv } from "../gitEnv";
import { execFile } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { Module } from "@prisma/client";
import { prisma } from "../db";
import { MODULES_DIR } from "../config";
import { parseManifest, type ParsedManifest } from "./manifest";
import { forgetModule, getModule, moduleDir, readGitManifest, verifyModuleLoad } from "./registry";
import { LoadCheckFailed, preflightModule } from "./loadCheck";
import { clearBlockedUpdate, noteBlockedUpdate as noteBlocked } from "./blockedUpdate";
import { staticImportsWarning } from "./staticImports";
import { i18nWarning, type I18nWarning } from "../i18n/moduleStatus";
import { findCatalogueEntry, getCatalogue, type CatalogueEntry } from "./catalogue";
import { hardNeeds, offerVersionOf, satisfiesVersion } from "./serviceVersions";
import { dependentsOf } from "./dependencies";
import { eraseOwnedFiles } from "../services/files";
import { eraseRetired, restoreModuleInstances, retireModuleInstances } from "./retired";
import { commitJournal, newJournal, satisfyRequirements, unwind, type DepOps, type Journal, type Missing } from "./dependencyInstaller";
import { ensureDefaultInstance } from "./defaultInstance";
import { eraseInstanceRows } from "../instanceLifecycle";
import { forgetAuto } from "./autoInstalled";
import { migrateModuleInstances, type MigrationOutcome } from "./dataMigrations";
import { incompatWithThisCore, requirementOf, type CoreRequirement } from "./compat";
import { classify, compareVersions, isReleaseTag, pickLatestTag, PREFIXED_TAG_RE, tagPrefix, TAG_RE, versionSignal, type UpdateLevel } from "../updates/versions";
import { opStep } from "../operations/tracker";
import { reconcileManaged } from "../managedRedirects";
import { accessCodeFor, accessEnv, accessEnvLegacy, accessTarget, GIT_LEGACY_HELPER, GitAccessError, hasAnyAccess, isGitAccessError, scrub, testSeam } from "../gitAccess";
import { classifyGitFailure, isAccessKind, parseGitVersion, supportsEnvConfig, type GitFailure } from "../gitFailure";

const run = promisify(execFile);

const MAX_MODULE_BYTES = 10 * 1024 * 1024;
const DEFAULT_HOSTS = "github.com,gitlab.com,codeberg.org,bitbucket.org";

/** Remarque sur un module qui s'installe : ses fichiers voisins sont importés de façon statique (fragile hors du cœur 0.2.13+, voir staticImports.ts). */
export type LoadWarning = { code: "staticImports"; files: string[] } | I18nWarning;

/**
 * Every note for a module that has just been installed or updated: neighbour files imported statically, texts missing in English or French.
 * A note is never a refusal (the module works; the missing texts fall back to English, never to another language by accident). The i18n note is also written to the log.
 */
export function loadWarnings(dir: string, id: string): LoadWarning[] {
  const out: LoadWarning[] = [];
  const statics = staticImportsWarning(dir);
  if (statics) out.push(statics);
  const i18n = i18nWarning(dir);
  if (i18n) {
    out.push(i18n);
    console.warn(`[i18n] module "${id}" is missing ${i18n.errors} text(s) in ${i18n.languages.join(" and ") || "English or French"} (e.g. ${i18n.examples.slice(0, 2).join("; ")}). Missing texts fall back to English.`);
  }
  return out;
}

export type InstallResult = {
  ok: true; id: string; migrations?: MigrationOutcome[];
  /** Ligne du journal d'audit quand la mise à jour a changé la SOURCE du module (module de base converti en module du catalogue). */
  auditTarget?: string;
  /** Modules apportés d'office par la cascade des dépendances (installés ou activés). */
  provided?: string[];
  /** Réinstallation d'un module dont les données avaient été gardées : clés des instances retrouvées telles quelles. */
  restored?: string[];
  /** Désinstallation en gardant les données : combien d'instances ont été rangées. */
  kept?: number;
  /** Mise à jour réussie, mais il manque encore de quoi faire fonctionner le module : à dire à l'administrateur. */
  missing?: Missing[];
  /** Réussite avec une remarque (jamais un refus) : voir staticImports.ts. */
  warnings?: LoadWarning[];
  /** Installation : la première instance créée (réglages par défaut). Absente si des données gardées sont revenues ou si l'appelant crée la sienne. */
  instance?: { id: string; key: string };
  /** Installation réussie, mais la première instance n'a pas pu être créée : le module reste sans copie, « Mettre en place » la crée. */
  instanceFailed?: true;
} | { ok: false; error: string; /** Erreur « modules.error.loadCheck » : raison courte (anglais, sans chemin) pour le journal et l'assistant ; JAMAIS à montrer telle quelle à la personne propriétaire. */ loadError?: string; /** Le contrôle de chargement a refusé la nouvelle version ET l'ancienne a été remise : le module tourne comme avant. */ rolledBack?: boolean; /** Détail structuré de ce qui manque (service, version, cause) quand l'erreur est « modules.error.requires ». */ missing?: Missing[]; /** Précision lisible (ex. les services manquants). */ detail?: string; /** Erreur « modules.error.core » : version du cœur que le module demande (voir compat.ts). */ needsCore?: string };

/** Le module demande un cœur plus récent que celui-ci : on refuse d'entrer ou de monter de version (jamais de désactiver un module déjà là). */
export class CoreTooOld extends Error {
  readonly needs: string;
  constructor(needs: string) { super("core too old"); this.needs = needs; }
}
const coreRefusal = (e: CoreTooOld): InstallResult => ({ ok: false, error: "modules.error.core", detail: e.needs, needsCore: e.needs });
/** Le contrôle de chargement (loadCheck.ts) a refusé le code. `rolledBack` : une ancienne version était en place et a été remise. */
const loadCheckRefusal = (e: LoadCheckFailed, rolledBack: boolean): InstallResult => ({ ok: false, error: "modules.error.loadCheck", loadError: e.reason, rolledBack });
/** Lève CoreTooOld si CE cœur ne satisfait pas l'exigence. */
function assertCore(requires: CoreRequirement | undefined): void {
  const inc = incompatWithThisCore(requires);
  if (inc) throw new CoreTooOld(inc.needs);
}

/** Dépôt d'un module : `subdir` = dossier du module dans un dépôt qui en regroupe plusieurs (absent = module à la racine). */
export type ParsedRepo = { url: string; ref?: string; subdir?: string };

/** Dossier d'un module dans un dépôt : 1 à 3 niveaux, noms simples, jamais « .. » ni chemin absolu. */
export const SUBDIR_RE = /^[A-Za-z0-9][\w.-]{0,60}(\/[A-Za-z0-9][\w.-]{0,60}){0,2}$/;
export const isSubdir = (v: unknown): v is string => typeof v === "string" && SUBDIR_RE.test(v);

/**
 * Accepte https://hôte/propriétaire/dépôt[.git][#ref]. Seuls les hôtes de
 * MODULES_ALLOWED_HOSTS sont autorisés ("*" = tous). Un module peut vivre dans un DOSSIER d'un dépôt qui en regroupe plusieurs :
 * `https://hôte/propriétaire/dépôt#étiquette:dossier` (ou `#:dossier` pour la branche par défaut). Les dépôts locaux
 * (file://) ne sont acceptés que si CURIOSA_ALLOW_LOCAL_MODULES=1, pour le
 * développement d'un module.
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
  // L'adresse d'une PAGE du dépôt (…/tree/master/dossier, …/blob/…) copiée depuis le navigateur n'est pas celle du dépôt.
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
 * Contenu BRUT d'un fichier d'un dépôt cloné (`rev:chemin`), ou null s'il n'existe pas ou dépasse `maxBytes` (la taille est demandée AVANT de lire le contenu).
 * Court délai : sert aux petits fichiers de la fiche d'une extension (ses visuels), jamais à des fichiers de taille libre.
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

export function dirSize(dir: string): number {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) throw Object.assign(new Error("symlinks are not allowed in a module"), { code: "modules.error.symlink" });
    total += entry.isDirectory() ? dirSize(full) : fs.statSync(full).size;
  }
  return total;
}

/** `child` est-il bien DANS `parent` (liens symboliques résolus) ? Empêche un dossier de module qui pointerait hors du dépôt. */
export function isInside(parent: string, child: string): boolean {
  try {
    const p = fs.realpathSync(parent);
    const c = fs.realpathSync(child);
    return c.startsWith(p + path.sep) && fs.lstatSync(child).isDirectory();
  } catch { return false; }
}

/** Copie les fichiers d'un module (sans .git ni node_modules) vers son dossier d'installation, par un dossier intermédiaire : jamais à moitié copié. */
export function copyModuleFiles(from: string, target: string): void {
  const staging = `${target}.incoming-${process.pid}`;
  try {
    fs.rmSync(staging, { recursive: true, force: true });
    fs.cpSync(from, staging, { recursive: true, filter: (src) => path.basename(src) !== ".git" && path.basename(src) !== "node_modules" });
    if (dirSize(staging) > MAX_MODULE_BYTES) throw Object.assign(new Error("size"), { code: "modules.error.size" });
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(staging, target);
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Pose le contenu de `FETCH_HEAD` (dépôt du module déjà récupéré dans `dir`) dans un dossier temporaire, SANS toucher au dossier du module, à son index ni à sa branche :
 * c'est là que le contrôle de chargement essaie le nouveau code avant tout échange. `cleanup` efface le dossier temporaire.
 */
async function stageFetchHead(dir: string): Promise<{ root: string; cleanup: () => void }> {
  fs.mkdirSync(MODULES_DIR, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(MODULES_DIR, ".incoming-stage-"));
  const root = path.join(tmp, "tree");
  const cleanup = () => fs.rmSync(tmp, { recursive: true, force: true });
  try {
    fs.mkdirSync(root);
    const env = { GIT_INDEX_FILE: path.join(tmp, "index") };
    await git(["read-tree", "FETCH_HEAD"], dir, env);
    await git(["checkout-index", "-a", "-f", `--prefix=${root}/`], dir, env);
    return { root, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

/** Contrôle de chargement dans un processus tout neuf (loadCheck.ts) du code posé dans `root`. Lève LoadCheckFailed. */
async function preflightOrThrow(root: string, manifest: ParsedManifest): Promise<void> {
  const r = await preflightModule(root, manifest);
  if (!r.ok) throw new LoadCheckFailed(r.reason);
}

/** Contrôle de chargement dans le processus du site, depuis une copie neuve, de la version décrite par `row` (fichiers déjà posés, ligne pas encore changée). Lève LoadCheckFailed. */
async function verifyOrThrow(row: { id: string; version: string; commit: string | null }): Promise<void> {
  const r = await verifyModuleLoad(row);
  if (!r.ok) throw new LoadCheckFailed(r.reason);
}

/** A refusal that carries the i18n key of its own plain sentence (`modules.error.*`): the catch blocks of the install and update flows say it as such (see `toInstallResult`). */
const refusal = (code: string) => Object.assign(new Error(code.split(".").pop()), { code });

type CandidateChecks = {
  /** The module id the candidate must have (absent = no check). */
  expectId?: string;
  /** What a different id is called: a repository that serves another module than announced, or an update whose manifest is not the module's. */
  idError?: "modules.error.idmismatch" | "modules.error.nomanifest";
  /** When to ask for a core recent enough: before the file checks ("first", an installation) or after them ("last", an update from a folder of a repository); false = the caller did it. */
  core?: "first" | "last" | false;
  /** An extra refusal to check once the cheap checks have passed and before the load check (an installation: the module already exists). */
  beforePreflight?: () => Promise<void>;
  /** false = skip the load check in a fresh process (the caller runs it, or the files are not final yet). */
  preflight?: boolean;
};

/**
 * THE checks every candidate version of a module goes through before anything is installed or swapped, in this order: its id, the core it needs, its main file,
 * its size (a link inside it refuses too, see `dirSize`), then the load check in a brand-new process (`preflightOrThrow`). Throws: `refusal(...)`, `CoreTooOld`,
 * `LoadCheckFailed`; `toInstallResult` turns them into the answer of the flow. The order of the cheap checks decides which refusal is said when several apply.
 */
async function validateCandidate(root: string, manifest: ParsedManifest, opts: CandidateChecks = {}): Promise<void> {
  const { expectId, idError = "modules.error.nomanifest", core = "first", preflight = true } = opts;
  if (expectId !== undefined && manifest.id !== expectId) throw refusal(idError);
  if (core === "first") assertCore(requirementOf(manifest));
  if (manifest.main && !fs.existsSync(path.join(root, manifest.main))) throw refusal("modules.error.nomain");
  if (dirSize(root) > MAX_MODULE_BYTES) throw refusal("modules.error.size");
  if (core === "last") assertCore(requirementOf(manifest));
  await opts.beforePreflight?.();
  if (preflight) await preflightOrThrow(root, manifest);
}

/** What a failed flow tells `toInstallResult`: an installation (the candidate, once its manifest is read) or the update of an installed module (what it was, what it was going to). */
type FailureContext =
  | { op: "install"; candidate: { id: string; version: string } | null }
  | { op: "update"; id: string; fromVersion: string; toVersion: string };

/** The refusals an installation says as such; any other failure of it reads "could not be downloaded". */
const INSTALL_REFUSALS = new Set(["modules.error.idmismatch", "modules.error.nomain", "modules.error.size", "modules.error.symlink", "modules.error.exists"]);

/**
 * The answer of an install or update flow that threw. The caller has already undone what it had done (journal, files, row): this only chooses the answer, and
 * notes a blocked update. `update` says any coded refusal as such (and `modules.error.clone` otherwise); `install` only the ones listed above.
 */
async function toInstallResult(error: unknown, ctx: FailureContext): Promise<InstallResult> {
  if (ctx.op === "update" && error instanceof RequirementsMissing) return requirementsRefusal(error.missing);
  if (error instanceof CoreTooOld) return coreRefusal(error);
  if (error instanceof LoadCheckFailed) {
    if (ctx.op === "install") { await noteBlocked(ctx.candidate?.id ?? "?", "", ctx.candidate?.version ?? "?", error, "install"); return loadCheckRefusal(error, false); }
    await noteBlocked(ctx.id, ctx.fromVersion, ctx.toVersion, error, "update");
    return loadCheckRefusal(error, true);
  }
  if (ctx.op === "install") {
    if (isGitAccessError(error)) return { ok: false, error: "modules.error.access" };
    // (0.47.0) A refusal that has its own plain sentence (a link inside the module, a module that is too large) is said as such, not as "could not be downloaded".
    const known = (error as { code?: unknown })?.code;
    if (typeof known === "string" && INSTALL_REFUSALS.has(known)) return { ok: false, error: known };
    console.error("[modules] install failed:", error);
    return { ok: false, error: "modules.error.clone" };
  }
  console.error("[modules] update failed:", (error as Error)?.message);
  return { ok: false, error: (error as { code?: string })?.code ?? "modules.error.clone" };
}

/**
 * Installe un module depuis un dépôt git. « Installé » = « actif » : il n'y a pas d'état intermédiaire, c'est pourquoi l'accord de l'administrateur se donne AVANT
 * (case « je fais confiance » pour un dépôt personnel, fiche du catalogue). Si les données d'une désinstallation précédente avaient été gardées, elles reviennent.
 */
export async function installModule(input: string, opts: {
  expectId?: string;
  /** false : ne pas installer les fournisseurs (restauration, cascade elle-même). */ dependencies?: boolean;
  /** false : ne pas remettre les données gardées (restauration d'une sauvegarde, graine, cascade : elles ont leur propre chemin). */ restoreKept?: boolean;
  /**
   * Créer la PREMIÈRE instance (réglages par défaut) une fois le module installé : « installé » veut dire « une première copie existe ». Par défaut oui, sauf quand `restoreKept` est
   * `false` (ces appelants ont leur propre chemin : cascade, graine, assistant de départ, restauration). `false` explicite : l'appelant crée lui-même la sienne (un réseau avec surnom).
   */
  firstInstance?: boolean;
  /** Clé de la première instance (sinon celle du module, ou la première libre). */ instanceKey?: string;
} = {}): Promise<InstallResult> {
  // (T-095) The baseline of declared assistant rights is written before the first module change if start-up could not write it (mcpRightAck.ts). Never throws.
  await (await import("./mcpRightAck")).recordRightBaselineOnce();
  // (T-095 part 5) And the areas of the entries written before areas were recorded, so that a tool this change moves to another area waits for the owner. Never throws.
  await (await import("./mcpRightAck")).recordAreasOnce();
  // (T-095 part 6) And the content engine's tools with their area and level now, so that a content module this change moves waits for the owner. Never throws.
  await (await import("./mcpRightAck")).recordEngineToolsOnce();
  const parsed = parseRepoUrl(input);
  if (!parsed.ok) return parsed;
  const { url, ref, subdir } = parsed.repo;

  fs.mkdirSync(MODULES_DIR, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(MODULES_DIR, ".incoming-"));
  const checkout = path.join(tmp, "repo");
  let deps: Journal | null = null;
  let candidate: { id: string; version: string } | null = null;
  try {
    opStep("download");
    if (ref && isCommitRef(ref)) {
      // Épinglé sur un commit : `clone --branch` n'accepte qu'une branche ou une étiquette. On récupère ce commit précis
      // (récupération superficielle si le serveur l'autorise, sinon tout l'historique), puis on s'y place.
      await git(["init", "-q", checkout]);
      await git(["remote", "add", "origin", url], checkout);
      await git(["fetch", "-q", "--depth", "1", "--", "origin", ref], checkout).catch(() => git(["fetch", "-q", "origin"], checkout));
      await git(["-c", "advice.detachedHead=false", "checkout", "-q", "--detach", ref], checkout);
    } else {
      await git(["clone", "--depth", "1", "--single-branch", ...(ref ? ["--branch", ref] : []), "--", url, checkout]);
    }
    const commit = await git(["rev-parse", "HEAD"], checkout);
    opStep("verify");

    // Module dans un dossier d'un dépôt qui en regroupe plusieurs : seul ce dossier est lu, copié et installé.
    const root = subdir ? path.join(checkout, subdir) : checkout;
    if (subdir && !isInside(checkout, root)) return { ok: false, error: "modules.error.nosubdir" };
    const manifestPath = path.join(root, "module.json");
    if (!fs.existsSync(manifestPath)) return { ok: false, error: subdir ? "modules.error.nosubdir" : "modules.error.nomanifest" };
    const manifest = parseManifest(JSON.parse(fs.readFileSync(manifestPath, "utf8")));
    if (!manifest.ok) return { ok: false, error: manifest.error };
    const m = manifest.manifest;
    candidate = { id: m.id, version: m.version };
    // Un dépôt reconnu ne peut pas servir un autre module que celui annoncé. Contrôle de chargement AVANT de rien installer (ni module, ni fournisseurs) : un code qui ne se charge pas n'entre pas.
    await validateCandidate(root, m, {
      ...(opts.expectId ? { expectId: opts.expectId } : {}), idError: "modules.error.idmismatch",
      beforePreflight: async () => { if (await prisma.module.findUnique({ where: { id: m.id } })) throw refusal("modules.error.exists"); },
    });

    // Les fournisseurs d'abord : si l'un d'eux ne peut pas être installé, rien n'est laissé (ni lui, ni ce module).
    if (opts.dependencies !== false && m.requires?.length) {
      opStep("deps");
      const r = await satisfyRequirements(m, depOps());
      deps = r.journal;
      if (!r.ok) { await unwind(deps); deps = null; return requirementsRefusal(r.missing); }
    }

    opStep("activate");
    let tree: string | null = null;
    if (subdir) {
      tree = await git(["rev-parse", `HEAD:${subdir}`], checkout);
      copyModuleFiles(root, moduleDir(m.id));
    } else {
      fs.renameSync(checkout, moduleDir(m.id));
    }
    await prisma.module.create({
      data: { id: m.id, source: "git", repoUrl: url, ref: ref ?? null, commit, subdir: subdir ?? null, tree, version: m.version },
    });
    // Et dans le processus du site, depuis une copie neuve : c'est ce que le site exécutera. Échec : rien n'est laissé (ni module, ni fournisseurs).
    const verdict = await verifyModuleLoad({ id: m.id, version: m.version, commit });
    if (!verdict.ok) { await purgeModule(m.id); throw new LoadCheckFailed(verdict.reason); }
    if (deps) await commitJournal(deps);
    opStep("data");
    const kept = opts.restoreKept === false ? null : await restoreModuleInstances(m.id);
    // La première copie : si des données gardées sont revenues elle existe déjà ; sinon on la crée (jamais d'échec de l'installation pour cela : le bouton « Mettre en place » reste).
    let first: { id: string; key: string } | null = null;
    let firstFailed = false;
    if (opts.firstInstance ?? opts.restoreKept !== false) {
      try {
        const made = await ensureDefaultInstance(m.id, opts.instanceKey ? { key: opts.instanceKey } : {});
        if (made?.kind === "created") {
          const row = await prisma.moduleInstance.findUnique({ where: { id: made.instanceId }, select: { id: true, key: true } });
          if (row) first = row;
        } else if (!made) firstFailed = true;
      } catch (error) {
        firstFailed = true;
        console.error(`[modules] first instance of ${m.id} failed:`, (error as Error)?.message);
      }
    }
    const warnings = loadWarnings(moduleDir(m.id), m.id);
    return {
      ok: true, id: m.id, ...(first ? { instance: first } : {}), ...(firstFailed ? { instanceFailed: true as const } : {}), ...(warnings.length ? { warnings } : {}), ...(deps?.provided.length ? { provided: deps.provided } : {}),
      ...(kept?.restored.length ? { restored: kept.restored.map((r) => r.key) } : {}), ...(kept?.migrations.length ? { migrations: kept.migrations } : {}),
    };
  } catch (error) {
    if (deps) await unwind(deps);
    return toInstallResult(error, { op: "install", candidate });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const isStableTag = (ref: string | null | undefined, id: string): ref is string => isReleaseTag(ref, id);   // `vX.Y.Z`, or `<id>/vX.Y.Z` for a repository that tags each module on its own (0.42.0)
export const isCommitRef = (ref: string | null | undefined): boolean => !!ref && /^[0-9a-f]{7,40}$/i.test(ref);

export type ModuleUpdateCheck = {
  available: boolean;
  /** Version vers laquelle on passerait (étiquette, numéro de version ou commit). */
  target?: string;
  /** Pour un module épinglé sur une étiquette : nature du changement (« major » = à lire avant d'installer). */
  level?: UpdateLevel;
  remote?: string;
  /** La version proposée demande ce cœur (ou plus) et le nôtre est trop ancien : la mise à jour sera refusée. */
  needsCore?: string;
};

/* ───────────── Modules logés dans un dossier d'un dépôt qui en regroupe plusieurs ───────────── */

type Fetched = { root: string; commit: string; tree: string; manifest: ParsedManifest | null; cleanup: () => void };

/**
 * One pass over several modules of the SAME repository (checking 70 modules for updates, updating 30 of them) must not download that repository once per module:
 * a shallow copy of the whole repository is ~25 MB, so 70 modules meant ~1.8 GB and over a minute for a single check. Inside `withSharedSources`, the copy of a
 * given (repository, reference) is fetched ONCE and shared by every module of the pass, and the remote commit of a reference is read once (a few bytes).
 * The shared copies are only ever read; they are deleted when the pass ends. Outside a pass nothing changes: each call fetches its own copy.
 */
type SharedSource = { checkout: string; commit: string; cleanup: () => void };
type SharedPass = { heads: Map<string, Promise<string | null>>; sources: Map<string, Promise<SharedSource>> };
const sharedPass = new AsyncLocalStorage<SharedPass>();
const passKey = (url: string, ref: string | null | undefined) => `${url}\0${ref ?? ""}`;

export async function withSharedSources<T>(fn: () => Promise<T>): Promise<T> {
  if (sharedPass.getStore()) return fn();
  const pass: SharedPass = { heads: new Map(), sources: new Map() };
  try {
    return await sharedPass.run(pass, fn);
  } finally {
    for (const source of pass.sources.values()) void source.then((s) => s.cleanup(), () => {});
  }
}

/** A shallow copy of `url` at `ref` in a temporary folder of the modules directory. */
async function fetchSource(url: string, ref: string | null | undefined): Promise<SharedSource> {
  fs.mkdirSync(MODULES_DIR, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(MODULES_DIR, ".incoming-"));
  const cleanup = () => fs.rmSync(tmp, { recursive: true, force: true });
  try {
    const checkout = path.join(tmp, "repo");
    await git(["init", "-q", checkout]);
    await git(["remote", "add", "origin", url], checkout);
    await git(["fetch", "-q", "--depth", "1", "--", "origin", ref || "HEAD"], checkout).catch((e) => {
      if (ref && isCommitRef(ref)) return git(["fetch", "-q", "origin"], checkout);   // certains serveurs refusent de livrer un commit seul
      throw e;
    });
    await git(["-c", "advice.detachedHead=false", "checkout", "-q", "--detach", isCommitRef(ref) ? ref! : "FETCH_HEAD"], checkout);
    return { checkout, commit: await git(["rev-parse", "HEAD"], checkout), cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

/**
 * The commit a reference points to on the remote, read WITHOUT downloading anything (one `ls-remote`), or null when it cannot be told for sure (the caller then
 * fetches). An annotated tag is read through its peeled line, so the answer is comparable with the commit stored at install time.
 */
export async function remoteCommitOf(url: string, ref: string | null | undefined): Promise<string | null> {
  const read = async (): Promise<string | null> => {
    try {
      const out = await git(["ls-remote", "--", url, ref || "HEAD", ...(ref ? [`${ref}^{}`] : [])], undefined, undefined, 30_000);
      const refs = new Map(out.split("\n").map((l) => l.trim().split(/\s+/)).filter((p) => p.length === 2 && /^[0-9a-f]{40}$/.test(p[0]!)).map((p) => [p[1]!, p[0]!]));
      if (!ref) return refs.get("HEAD") ?? null;
      return refs.get(`refs/tags/${ref}^{}`) ?? refs.get(`refs/tags/${ref}`) ?? refs.get(`refs/heads/${ref}`) ?? null;
    } catch { return null; }
  };
  const pass = sharedPass.getStore();
  if (!pass) return read();
  const key = passKey(url, ref);
  let hit = pass.heads.get(key);
  if (!hit) { hit = read(); pass.heads.set(key, hit); }
  return hit;
}

const sameCommit = (a: string, b: string) => a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a));

/**
 * Récupère (superficiellement) un dépôt à une étiquette, une branche ou un commit, et lit le dossier du module. L'empreinte `tree` est celle du CONTENU de ce
 * dossier : elle ne change que si ce module change, pas quand un autre module du même dépôt évolue.
 */
/** The shallow copy of (url, ref): shared inside a pass, private (and to be cleaned) outside one. */
async function sourceOf(url: string, ref: string | null | undefined): Promise<{ source: SharedSource; cleanup: () => void }> {
  const pass = sharedPass.getStore();
  if (!pass) { const source = await fetchSource(url, ref); return { source, cleanup: source.cleanup }; }
  const key = passKey(url, ref);
  let hit = pass.sources.get(key);
  if (!hit) { hit = fetchSource(url, ref); pass.sources.set(key, hit); }
  return { source: await hit, cleanup: () => {} };
}

const readManifestAt = (root: string): ParsedManifest | null => {
  try { const p = parseManifest(JSON.parse(fs.readFileSync(path.join(root, "module.json"), "utf8"))); return p.ok ? p.manifest : null; } catch { return null; }
};

async function fetchSubdirSource(url: string, ref: string | null | undefined, subdir: string): Promise<Fetched> {
  const { source, cleanup } = await sourceOf(url, ref);
  try {
    const root = path.join(source.checkout, subdir);
    if (!isInside(source.checkout, root)) throw Object.assign(new Error("subdir"), { code: "modules.error.nosubdir" });
    const tree = await git(["rev-parse", `HEAD:${subdir}`], source.checkout);
    return { root, commit: source.commit, tree, manifest: readManifestAt(root), cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

export const sameRepo = (a: string | null | undefined, b: string | null | undefined) => {
  const norm = (u: string | null | undefined) => (u ?? "").replace(/\.git$/, "").replace(/\/$/, "").toLowerCase();
  return norm(a) === norm(b);
};

/** Quelle étiquette ou quel commit suivre ? Un module installé DEPUIS LE CATALOGUE suit le commit relu que le catalogue épingle ; un module personnel suit la sienne. */
export async function subdirTarget(row: Module): Promise<{ ref: string | null; fromCatalogue: boolean }> {
  const entry = await findCatalogueEntry(row.id).catch(() => undefined);
  const same = !!entry && sameRepo(entry.repo, row.repoUrl) && (entry.subdir ?? null) === row.subdir;
  return { ref: same ? entry!.ref ?? null : row.ref, fromCatalogue: !!same };
}

/**
 * (0.52.1) The ONE rule that says whether a module that follows a branch (or a folder of a repository) has an update: the version of the remote manifest must be a
 * higher, stable version than the installed one. A change of content with the SAME version number is not an update (it is work in progress, or a release candidate),
 * and a lower version is never one. Only when a side has no version that can be compared (see `versionSignal`) does the content decide, as before; the target shown
 * is then the version when it differs, never a commit. The check, the update itself and the reports all go through here.
 */
export function judgeModuleUpdate(installed: string, remote: string | null | undefined, contentChanged: boolean): { available: boolean; target?: string; level?: UpdateLevel } {
  const signal = versionSignal(installed, remote);
  if (signal === "newer") return { available: true, target: remote!, level: classify(installed, remote!) ?? undefined };
  if (signal === "none" || !contentChanged) return { available: false };
  return { available: true, ...(remote && remote !== installed ? { target: remote } : {}) };
}

async function checkSubdirUpdate(row: Module): Promise<ModuleUpdateCheck> {
  const { ref, fromCatalogue } = await subdirTarget(row);
  if (!fromCatalogue && isCommitRef(row.ref)) return { available: false };   // épinglé sur un commit : c'est le but
  // Same commit as the one installed: same content, nothing to download (the common case of a check where nothing was released).
  if (row.commit) {
    const head = isCommitRef(ref) ? ref! : await remoteCommitOf(row.repoUrl!, ref);
    if (head && sameCommit(head, row.commit)) return { available: false, remote: row.commit };
  }
  const f = await fetchSubdirSource(row.repoUrl!, ref, row.subdir!);
  try {
    const { available, target, level } = judgeModuleUpdate(row.version, f.manifest?.version, f.tree !== row.tree);
    return {
      available, remote: f.commit, target, level,
      needsCore: available ? incompatWithThisCore(f.manifest ? requirementOf(f.manifest) : undefined)?.needs : undefined,
    };
  } finally { f.cleanup(); }
}

async function updateSubdirModule(row: Module, chain: string[], toRef?: string): Promise<InstallResult> {
  const id = row.id;
  // `toRef`: a step of a restored backup (one release of the chain), not the version the catalogue pins.
  const { ref, fromCatalogue } = toRef ? { ref: toRef, fromCatalogue: true } : await subdirTarget(row);
  if (!fromCatalogue && isCommitRef(row.ref)) return { ok: false, error: "modules.error.pinned" };
  const target = moduleDir(id);
  const backup = `${target}.previous-${process.pid}`;
  let fetched: Fetched | null = null;
  let swapped = false;
  let rowChanged = false;
  let pending: Journal | null = null;
  try {
    // 1. Récupérer et valider la nouvelle version (cœur compris), sans rien migrer.
    opStep("download");
    fetched = await fetchSubdirSource(row.repoUrl!, ref, row.subdir!);
    opStep("verify");
    if (fetched.tree === row.tree) return { ok: false, error: "modules.error.uptodate" };
    const manifest = fetched.manifest;
    // Same rule as the check: the same or a lower version number, or a pre-release, is not an update (a step of a restored backup is exempt: it walks releases in order).
    if (!toRef && !judgeModuleUpdate(row.version, manifest?.version, true).available) return { ok: false, error: "modules.error.uptodate" };
    if (!manifest) throw refusal("modules.error.nomanifest");
    // Contrôle de chargement dans un processus tout neuf, AVANT de toucher à quoi que ce soit : un code qui ne se charge pas n'est pas échangé.
    await validateCandidate(fetched.root, manifest, { expectId: id, core: "last" });
    // 2. Échanger les fichiers : l'ancienne version est mise de côté et revient telle quelle au moindre échec (jusqu'aux migrations).
    fs.rmSync(backup, { recursive: true, force: true });
    fs.renameSync(target, backup);
    swapped = true;
    copyModuleFiles(fetched.root, target);
    // Puis dans le processus du site, depuis une copie neuve, AVANT de basculer la ligne en base : la version d'avant sert jusque-là.
    const next = { id, version: manifest.version, commit: fetched.commit };
    await verifyOrThrow(next);
    await prisma.module.update({ where: { id }, data: { commit: fetched.commit, tree: fetched.tree, version: manifest.version, ref: ref ?? row.ref } });
    rowChanged = true;
    forgetModule(id, next);
    // 3. Les `requires` durs de la NOUVELLE version, avant toute migration (même journal d'annulation).
    opStep("deps");
    const settled = await settleBeforeMigrations(manifest, chain);
    if (!settled.ok) throw new RequirementsMissing(settled.missing);
    pending = settled.journal;
    // 5. Migrer. Un échec met l'instance à l'écart (« Réessayer ») : les fournisseurs restent (journal validé), « Réessayer » en a besoin.
    opStep("data");
    const migrations = await migrateModuleInstances(id);
    swapped = false;
    rowChanged = false;
    pending = null;
    opStep("activate");
    const after = await afterMigrations(id, settled);
    await clearBlockedUpdate(id);
    const warnings = loadWarnings(target, id);
    return { ok: true, id, migrations, ...(warnings.length ? { warnings } : {}), ...(after.provided.length ? { provided: after.provided } : {}), ...(after.missing ? { missing: after.missing } : {}) };
  } catch (error) {
    if (pending) await unwind(pending);   // panne exceptionnelle pendant les migrations (elles ne lèvent pas d'ordinaire) : tout est défait
    if (swapped) { fs.rmSync(target, { recursive: true, force: true }); fs.renameSync(backup, target); }
    if (rowChanged) await prisma.module.update({ where: { id }, data: { commit: row.commit, tree: row.tree, version: row.version, ref: row.ref } }).catch(() => {});
    forgetModule(id);
    return toInstallResult(error, { op: "update", id, fromVersion: row.version, toVersion: fetched?.manifest?.version ?? "?" });
  } finally {
    fetched?.cleanup();
    fs.rmSync(backup, { recursive: true, force: true });
  }
}

/** Toutes les versions stables (`vX.Y.Z`) du dépôt, de la plus ancienne à la plus récente. */
export async function remoteTags(repoUrl: string, prefix = ""): Promise<string[]> {
  const out = await git(["ls-remote", "--tags", "--refs", "--", repoUrl]);
  // `prefix` ("" or "<id>/"): only that series, so the tags of another module of the same repository are never ours.
  const tags = out.split("\n").map((l) => l.split("refs/tags/")[1]?.trim()).filter((t): t is string => !!t && (prefix ? t.startsWith(prefix) && PREFIXED_TAG_RE.test(t) : TAG_RE.test(t)));
  return tags.sort(compareVersions);
}

/** Plus haute version stable (`vX.Y.Z`) du dépôt d'un module. */
async function latestRemoteTag(repoUrl: string, prefix = ""): Promise<string | null> {
  return pickLatestTag(await git(["ls-remote", "--tags", "--refs", "--", repoUrl]), prefix);
}

/**
 * Y a-t-il une version plus récente ? Le sens dépend de la façon dont le module a été installé :
 *   - épinglé sur une ÉTIQUETTE (`#v1.2.0`, le cas recommandé) : la plus haute version stable du dépôt ;
 *   - épinglé sur un commit : jamais (c'est le but) ;
 *   - sur une branche (ou la branche par défaut) : le dernier commit de cette branche ;
 *   - ligne `bundled` d'une très ancienne version : pas de source, donc pas de mise à jour proposée (voir la page Entretien).
 */
export async function checkForUpdate(id: string): Promise<ModuleUpdateCheck> {
  return (await checkForUpdateDetailed(id)).check;
}

/** Comme `checkForUpdate`, mais dit si la vérification elle-même a échoué (réseau, dépôt absent) plutôt que de la confondre avec « à jour ». */
export async function checkForUpdateDetailed(id: string): Promise<{ check: ModuleUpdateCheck; failed: boolean }> {
  const row = await prisma.module.findUnique({ where: { id } });
  if (!row || row.source !== "git" || !row.repoUrl) return { check: { available: false }, failed: false };
  const res = await checkGitUpdate(row);
  if (res.check.available && !res.check.needsCore && !row.subdir) {
    // Sans télécharger : l'index du catalogue dit si la version proposée demande un cœur plus récent (sinon le refus viendra à la mise à jour).
    const entry = await findCatalogueEntry(id).catch(() => undefined);
    if (entry && sameRepo(entry.repo, row.repoUrl) && !entry.subdir && entry.needsNewerCore) return { ...res, check: { ...res.check, needsCore: entry.needsNewerCore } };
  }
  return res;
}

async function checkGitUpdate(row: Module): Promise<{ check: ModuleUpdateCheck; failed: boolean }> {
  try {
    if (row.subdir) return { check: await checkSubdirUpdate(row), failed: false };
    if (isCommitRef(row.ref)) return { check: { available: false }, failed: false };
    if (isStableTag(row.ref, row.id)) {
      const latest = await latestRemoteTag(row.repoUrl!, tagPrefix(row.ref, row.id));
      const level = latest ? classify(row.ref, latest) : null;
      return { check: level ? { available: true, target: latest!, remote: latest!, level } : { available: false, remote: latest ?? undefined }, failed: false };
    }
    const out = await git(["ls-remote", "--", row.repoUrl!, row.ref ? `refs/heads/${row.ref}` : "HEAD"]);
    const remote = out.split(/\s+/)[0];
    if (!remote || remote === row.commit) return { check: { available: false, remote: remote || undefined }, failed: false };
    // The head moved: only the version of its manifest can make it an update (a commit alone never does).
    const { source, cleanup } = await sourceOf(row.repoUrl!, row.ref);
    try { return { check: { ...judgeModuleUpdate(row.version, readManifestAt(source.checkout)?.version, true), remote: source.commit }, failed: false }; } finally { cleanup(); }
  } catch {
    return { check: { available: false }, failed: true };
  }
}

/**
 * Met un module à jour SANS toucher à ses données : seuls les fichiers du module changent ; ses instances, réglages et données
 * (stockage, entrées) restent tels quels. Épinglé sur une étiquette, il passe à la plus haute version stable. Si la nouvelle version est
 * invalide (manifeste illisible, autre identifiant, API incompatible, trop volumineuse), l'ancienne est rétablie : le module ne casse jamais.
 *
 * ORDRE (contrat 3) : fichiers de la nouvelle version → ses `requires` durs satisfaits (fournisseurs installés ou mis à jour, dans un journal
 * d'annulation) → migrations des données. Un besoin impossible à satisfaire : tout est défait, le module reste dans son ancienne version, ses
 * données intactes (`modules.error.requires` + `missing`). Une migration qui échoue met l'instance à l'écart avec « Réessayer » ; les fournisseurs restent.
 */
export async function updateModule(id: string): Promise<InstallResult> {
  const result = await updateModuleWithin(id, [id]);
  // (0.59.0) A module installed as a beta that the catalogue now lists as stable: once updated by hand, it is an ordinary module again.
  if (result.ok) await (await import("./betaChannel")).settleBetaMark(id).catch(() => { /* kept: the update line says "out of beta" once more */ });
  return result;
}

/**
 * One step of the chain of a restored old backup: moves a module installed in a folder of a repository to the release `toRef` (tag or commit) and converts its data with
 * the code of THAT release. The caller walks the releases in order (src/core/backup/conversion/moduleChain.ts). Same checks, same rollback as an update.
 */
export async function updateModuleToRef(id: string, toRef: string): Promise<InstallResult> {
  const row = await prisma.module.findUnique({ where: { id } });
  if (!row || row.source !== "git" || !row.repoUrl || !row.subdir) return { ok: false, error: "modules.error.notfound" };
  return updateSubdirModule(row, [id], toRef);
}

/** `chain` : chaîne des modules en cours de mise à jour ou d'installation (un fournisseur mis à jour par la cascade ne peut pas redemander l'un d'eux). */
async function updateModuleWithin(id: string, chain: string[]): Promise<InstallResult> {
  // (T-095) The baseline of declared assistant rights is written before the first module change if start-up could not write it (mcpRightAck.ts). Never throws.
  await (await import("./mcpRightAck")).recordRightBaselineOnce();
  // (T-095 part 5) And the areas of the entries written before areas were recorded, so that a tool this change moves to another area waits for the owner. Never throws.
  await (await import("./mcpRightAck")).recordAreasOnce();
  // (T-095 part 6) And the content engine's tools with their area and level now, so that a content module this change moves waits for the owner. Never throws.
  await (await import("./mcpRightAck")).recordEngineToolsOnce();
  const row = await prisma.module.findUnique({ where: { id } });
  if (row?.source === "bundled") return { ok: false, error: "modules.error.unknownSource" };   // très ancienne version : pas de source (page Entretien)
  if (!row || row.source !== "git" || !row.repoUrl) return { ok: false, error: "modules.error.notfound" };
  if (row.subdir) return updateSubdirModule(row, chain);
  const dir = moduleDir(id);
  let previous: string | null = null;
  /** Dernière version dont les données ont déjà été migrées (versions sautées) : en cas d'échec, on y revient, jamais plus loin en arrière. */
  let reached: { commit: string; version: string; ref: string } | null = null;
  const provided: string[] = [];
  let pending: Journal | null = null;
  let targetVersion = "?";
  try {
    previous = await git(["rev-parse", "HEAD"], dir);
    let newRef = row.ref;
    let fetchRef: string;
    if (isCommitRef(row.ref)) return { ok: false, error: "modules.error.pinned" };
    if (isStableTag(row.ref, row.id)) {
      const latest = await latestRemoteTag(row.repoUrl, tagPrefix(row.ref, row.id));
      if (!latest || !classify(row.ref, latest)) return { ok: false, error: "modules.error.uptodate" };
      newRef = latest;
      fetchRef = `refs/tags/${latest}`;
    } else {
      fetchRef = row.ref ?? "HEAD";
    }
    // 1. Le cœur est-il assez récent pour la version visée ? On le lit AVANT de toucher au dossier du module (ni retour en arrière, ni migration à défaire).
    opStep("download");
    await git(["fetch", "--depth", "1", "--", "origin", fetchRef], dir);
    opStep("verify");
    const incoming = await git(["show", "FETCH_HEAD:module.json"], dir).then((t) => parseManifest(JSON.parse(t))).catch(() => null);   // illisible : le contrôle habituel plus bas s'en charge
    // A branch only moves to a HIGHER stable version (see judgeModuleUpdate); the tag path above already decided by the tag itself.
    if (!isStableTag(row.ref, row.id) && incoming?.ok && !judgeModuleUpdate(row.version, incoming.manifest.version, (await git(["rev-parse", "FETCH_HEAD"], dir)) !== previous).available) return { ok: false, error: "modules.error.uptodate" };
    if (incoming?.ok) {
      assertCore(requirementOf(incoming.manifest));   // (the core first, before the new code is even laid out)
      targetVersion = incoming.manifest.version;
      // Contrôle de chargement dans un processus tout neuf, AVANT de toucher au dossier du module : le nouveau code est posé à part et essayé là.
      const staged = await stageFetchHead(dir);
      try {
        // Les mêmes contrôles simples que plus bas, dans le même ordre, pour que l'erreur dite soit la plus précise (fichier principal absent, trop gros…) et non « ne se charge pas ».
        await validateCandidate(staged.root, incoming.manifest, { expectId: id, core: false });
      } finally { staged.cleanup(); }
    }
    // Versions sautées : chacune à son tour, ses `requires` puis SES migrations, avec SON code, avant de passer à la dernière.
    if (isStableTag(row.ref, row.id) && newRef !== row.ref) {
      const replay = await replaySkippedReleases(id, dir, row.repoUrl, tagPrefix(row.ref, row.id), row.ref, newRef as string, chain, (step) => { reached = step.reached; provided.push(...step.provided); });
      if (replay) return replay;
    }
    // 2. Échanger les fichiers (annulation : `git reset` vers la version d'avant).
    await git(["fetch", "--depth", "1", "--", "origin", fetchRef], dir);
    await git(["reset", "--hard", "FETCH_HEAD"], dir);
    const commit = await git(["rev-parse", "HEAD"], dir);
    const manifest = readGitManifest(id);
    if (!manifest) throw refusal("modules.error.nomanifest");
    await validateCandidate(dir, manifest, { expectId: id, core: false, preflight: false });
    targetVersion = manifest.version;
    // Puis dans le processus du site, depuis une copie neuve, AVANT de basculer la ligne en base : la version d'avant sert jusque-là.
    const next = { id, version: manifest.version, commit };
    await verifyOrThrow(next);
    await prisma.module.update({ where: { id }, data: { commit, version: manifest.version, ref: newRef } });
    forgetModule(id, next);
    // 3. Les `requires` durs de la nouvelle version (journal défait en entier s'il manque quelque chose).
    opStep("deps");
    const settled = await settleBeforeMigrations(manifest, chain);
    if (!settled.ok) throw new RequirementsMissing(settled.missing);
    pending = settled.journal;
    // 5. Les données des instances suivent la nouvelle version du module (voir dataMigrations.ts) ; en cas d'échec, l'instance est remise à l'écart.
    opStep("data");
    const migrations = await migrateModuleInstances(id);
    pending = null;
    opStep("activate");
    const after = await afterMigrations(id, settled);
    provided.push(...after.provided);
    await clearBlockedUpdate(id);
    const warnings = loadWarnings(dir, id);
    return { ok: true, id, migrations, ...(warnings.length ? { warnings } : {}), ...(provided.length ? { provided: [...new Set(provided)] } : {}), ...(after.missing ? { missing: after.missing } : {}) };
  } catch (error) {
    // Retour en arrière : à la version d'avant, ou à la dernière version intermédiaire dont les données ont été migrées (jamais du code plus ancien que les données).
    if (pending) await unwind(pending);   // panne exceptionnelle pendant les migrations (elles ne lèvent pas d'ordinaire) : la cascade est défaite aussi
    const back = reached as { commit: string; version: string; ref: string } | null;
    if (previous || back) {
      await git(["reset", "--hard", back?.commit ?? previous!], dir).catch(() => {});
      await prisma.module.update({ where: { id }, data: back ?? { commit: row.commit, version: row.version, ref: row.ref } }).catch(() => {});
    }
    forgetModule(id);
    return toInstallResult(error, { op: "update", id, fromVersion: row.version, toVersion: targetVersion });
  }
}

/**
 * Mise à jour 1.2 → 1.6 alors que 1.3, 1.4 et 1.5 existent : chaque version intermédiaire change peut-être le modèle de données. On extrait
 * donc chacune à son tour, on satisfait SES `requires` durs, on exécute SES migrations (jusqu'à sa propre `dataVersion`), puis on passe à la suivante ;
 * la dernière version trouve des données déjà au bon format. Les versions sans changement de données n'ont rien à déclarer.
 * Si une migration échoue, la mise à jour s'arrête sur cette version (données remises comme avant l'étape, instance mise à l'écart, « Réessayer »
 * possible) et on renvoie le résultat ; si un besoin manque, l'erreur est levée (l'appelant revient à la dernière version migrée) ; sinon `null`.
 */
async function replaySkippedReleases(id: string, dir: string, repoUrl: string, prefix: string, from: string, to: string, chain: string[],
  onStep: (step: { reached: { commit: string; version: string; ref: string }; provided: string[] }) => void): Promise<InstallResult | null> {
  const between = (await remoteTags(repoUrl, prefix)).filter((t) => compareVersions(t, from) > 0 && compareVersions(t, to) < 0);
  for (const tag of between) {
    await git(["fetch", "--depth", "1", "--", "origin", `refs/tags/${tag}`], dir);
    await git(["reset", "--hard", "FETCH_HEAD"], dir);
    const manifest = readGitManifest(id);
    if (!manifest || manifest.id !== id || (manifest.dataVersion ?? 1) <= 1) continue;   // version illisible ou sans données propres : rien à rejouer
    // Le module « devient » cette version le temps de sa migration (le code est chargé d'après le commit enregistré).
    const commit = await git(["rev-parse", "HEAD"], dir);
    await prisma.module.update({ where: { id }, data: { commit, version: manifest.version, ref: tag } });
    forgetModule(id);
    const settled = await settleBeforeMigrations(manifest, chain);
    if (!settled.ok) throw new RequirementsMissing(settled.missing);
    const migrations = await migrateModuleInstances(id, { skipNewer: true });
    const after = await afterMigrations(id, settled);
    onStep({ reached: { commit, version: manifest.version, ref: tag }, provided: after.provided });
    if (migrations.some((m) => m.status === "failed" || m.status === "newer")) return { ok: true, id, migrations };
  }
  return null;
}

/** Services exigés (durs) qu'offre une cible de `seeds` du module (installée, sinon annoncée par le catalogue). */
async function seededServices(manifest: ParsedManifest): Promise<Set<string>> {
  const out = new Set<string>();
  if (!manifest.seeds?.length) return out;
  const catalogue = await getCatalogue().catch((): CatalogueEntry[] => []);
  for (const seed of manifest.seeds) {
    const offers = (await getModule(seed.module).catch(() => null))?.manifest.offers ?? catalogue.find((e) => e.id === seed.module)?.offers;
    for (const n of hardNeeds(manifest.requires)) if (satisfiesVersion(offerVersionOf(offers, n.service), n.min)) out.add(n.service);
  }
  return out;
}

/**
 * Après les migrations : valide le journal (les fournisseurs restent, « Réessayer » en a besoin), puis, si des besoins couverts par un semis
 * avaient été mis de côté, les vérifie maintenant (la migration n'a peut-être rien semé) : comme avant la 0.2.0, ce qui manque est seulement signalé.
 */
async function afterMigrations(id: string, settled: { journal: Journal; deferred?: true }): Promise<{ provided: string[]; missing?: Missing[] }> {
  await commitJournal(settled.journal);
  const provided = [...settled.journal.provided];
  await reconcileManaged();   // le module installé ou mis à jour peut demander (ou ne plus demander) une adresse courte
  if (!settled.deferred) return { provided };
  const late = await settleDependencies(id);
  return { provided: [...provided, ...(late.provided ?? [])], ...(late.missing?.length ? { missing: late.missing } : {}) };
}

/** Un besoin dur de la nouvelle version ne peut pas être satisfait : la mise à jour est défaite (voir updateModule). */
class RequirementsMissing extends Error {
  readonly missing: Missing[];
  constructor(missing: Missing[]) { super("requirements missing"); this.missing = missing; }
}

/**
 * Étape 3 d'une mise à jour : satisfaire les `requires` DURS de `manifest` (installer ou mettre à jour les fournisseurs du catalogue officiel, leur
 * instance par défaut), AVANT toute migration. Échec : le journal est déjà défait et `missing` dit quoi. Réussite : le journal est à valider
 * (`commitJournal`) une fois les migrations faites.
 */
export async function settleBeforeMigrations(manifest: ParsedManifest, chain: string[] = [manifest.id]): Promise<{ ok: true; journal: Journal; deferred?: true } | { ok: false; missing: Missing[] }> {
  const journal = newJournal(manifest.id);
  try {
    // Un besoin que la migration elle-même couvrira en SEMANT une instance (`seeds`, voir seeding.ts) attend la fin des migrations :
    // lui créer une instance par défaut avant ferait un doublon de l'instance semée.
    const deferred = await seededServices(manifest);
    const now = deferred.size ? { ...manifest, requires: manifest.requires?.filter((r) => !deferred.has(r.service)) } : manifest;
    const r = await satisfyRequirements(now, depOps(), journal, chain.includes(manifest.id) ? chain : [...chain, manifest.id]);
    if (r.ok) return { ok: true, journal, ...(deferred.size ? { deferred: true as const } : {}) };
    await unwind(journal);
    return { ok: false, missing: r.missing };
  } catch (error) {
    await unwind(journal);
    throw error;
  }
}

/* ───────────── Dépendances : gestes prêtés à dependencyInstaller.ts ───────────── */

/** Refus « il manque quelque chose » : `detail` garde la liste des services (lisible tel quel), `missing` le détail pour l'interface. */
export const requirementsRefusal = (missing: Missing[]): InstallResult => ({ ok: false, error: "modules.error.requires", detail: missing.map((x) => x.service).join(", "), missing });

/** `update: false` : ne jamais mettre à jour un fournisseur trop ancien (restauration : l'état sauvegardé est respecté). */
const depOps = (opts: { update?: boolean } = {}): DepOps => ({
  catalogue: () => getCatalogue(),
  installEntry: async (entry) => {
    // Ses données gardées (s'il y en a) reviennent avec son instance par défaut (voir ensureDefaultInstance), pas ici : le journal sait les défaire.
    const r = await installModule(`${entry.repo}${entry.ref || entry.subdir ? `#${entry.ref ?? ""}${entry.subdir ? `:${entry.subdir}` : ""}` : ""}`, { expectId: entry.id, dependencies: false, restoreKept: false });
    return r.ok ? { ok: true } : { ok: false, error: r.error, detail: r.detail };
  },
  purge: purgeModule,
  ...(opts.update === false ? {} : {
    update: async (id: string, chain: string[]) => {
      const r = await updateModuleWithin(id, chain);
      if (!r.ok) return { ok: false as const, error: r.error, detail: r.detail };
      if (r.migrations?.some((m) => m.status === "failed" || m.status === "newer")) return { ok: false as const, error: "modules.error.migration" };
      return { ok: true as const };
    },
  }),
});

/** « Mettre en place ce qui manque » : les fournisseurs des services dont le module a besoin sont installés d'office (avec leur instance) ; au moindre échec tout est défait. */
export async function repairRequirements(id: string): Promise<InstallResult> {
  const row = await prisma.module.findUnique({ where: { id } });
  if (!row) return { ok: false, error: "modules.error.notfound" };
  const mod = await getModule(id);
  if (!mod) return { ok: false, error: "modules.error.load" };
  const r = await satisfyRequirements(mod.manifest, depOps());
  if (!r.ok) { await unwind(r.journal); return requirementsRefusal(r.missing); }
  try {
    await commitJournal(r.journal);
  } catch (error) {
    await unwind(r.journal);
    throw error;
  }
  return { ok: true, id, ...(r.journal.provided.length ? { provided: r.journal.provided } : {}) };
}

/**
 * Vérifie les `requires` d'un module installé et, s'il manque un fournisseur disponible (catalogue), l'installe d'office avec son instance par défaut.
 * Impossible → rien n'est laissé à moitié et `missing` dit quoi. Sert après une mise à jour et après une restauration. Ne lève jamais.
 */
export async function settleDependencies(id: string): Promise<{ provided?: string[]; missing?: Missing[] }> {
  try {
    const row = await prisma.module.findUnique({ where: { id } });
    const mod = row ? await getModule(id) : null;
    if (!mod?.manifest.requires?.length) return {};
    const r = await satisfyRequirements(mod.manifest, depOps({ update: false }));
    if (!r.ok) { await unwind(r.journal); return { missing: r.missing }; }
    await commitJournal(r.journal);
    return r.journal.provided.length ? { provided: r.journal.provided } : {};
  } catch (error) {
    console.error("[modules] dependency check failed:", (error as Error)?.message);
    return {};
  }
}

/**
 * Installe le module cible d'une graine (`ctx.seedInstance`, voir seeding.ts) quand il manque : depuis le catalogue, SANS lui créer d'instance par défaut
 * (c'est l'instance semée qui fournira le service), avec ses propres dépendances.
 * Renvoie le journal de la cascade (à défaire en bloc si la migration échoue ; ses marques « installé automatiquement » s'écrivent à la réussite).
 */
export async function installSeedTarget(id: string, forModule: string, opts: { auto?: boolean } = {}): Promise<{ ok: true; journal: Journal } | { ok: false; error: string; detail?: string }> {
  const r = await installFromCatalogue(id, { dependencies: false, restoreKept: false });
  if (!r.ok) return { ok: false, error: r.error, detail: r.detail };
  const journal = newJournal(forModule);
  journal.undo.push(() => purgeModule(id));
  if (opts.auto !== false) journal.auto.push({ id, module: true, instances: [] });   // `auto: false` : lien souple (sujet), pas une dépendance — voir seeding.ts
  journal.provided.push(id);
  try {
    const mod = await getModule(id);
    if (!mod) throw new Error("modules.error.load");
    const deps = await satisfyRequirements(mod.manifest, depOps(), journal, [forModule, id]);
    if (!deps.ok) throw new Error(`modules.error.requires:${deps.missing.map((x) => x.service).join(",")}`);
    return { ok: true, journal };
  } catch (error) {
    await unwind(journal);
    return { ok: false, error: String((error as Error)?.message ?? error) };
  }
}

/**
 * Désinstalle un module : plus de page, de menu, de tâche, d'outil MCP ni de route publique. Deux issues, au choix de l'administrateur :
 *   - `keepData: true`  : ses instances (réglages, contenus, stockage) sont RANGÉES, inertes, dans le cœur ; réinstaller le même module les retrouve telles quelles ;
 *   - `keepData: false` : tout est effacé, y compris des données rangées auparavant (irréversible).
 * Refusée tant qu'un autre module a besoin d'un service que celui-ci est seul à fournir.
 */
export async function uninstallModule(id: string, opts: { keepData: boolean }): Promise<InstallResult> {
  const row = await prisma.module.findUnique({ where: { id } });
  if (!row) return { ok: false, error: "modules.error.notfound" };
  const dependents = await dependentsOf(id);
  if (dependents.length) return { ok: false, error: "modules.error.requiredBy", detail: dependents.join(", ") };
  let kept = 0;
  if (opts.keepData) kept = (await retireModuleInstances(id, "uninstall")).length;
  else {
    await eraseRetired({ moduleId: id });
    // « Tout effacer » : les fichiers que le module avait revendiqués (ctx.api.files) partent aussi. En gardant les données, ils restent (le registre suit l'instance rangée).
    await eraseOwnedFiles({ moduleId: id }, "system");
  }
  await purgeModule(id);
  await forgetAuto(id);
  return { ok: true, id, ...(opts.keepData ? { kept } : {}) };
}

/** Supprime un module, ses instances et leurs données vivantes SANS contrôle des dépendants (le contrôle est dans `uninstallModule` ; ici, l'annulation d'une cascade). Les données gardées ne sont pas touchées. */
export async function purgeModule(id: string): Promise<void> {
  // Until none is left: an instance created between the read and the erasure would otherwise stay behind (and the module row could not be deleted cleanly).
  for (;;) {
    const ids = (await prisma.moduleInstance.findMany({ where: { moduleId: id }, select: { id: true } })).map((i) => i.id);
    if (!ids.length) break;
    await eraseInstanceRows(ids);
  }
  await prisma.module.delete({ where: { id } });
  try { await (await import("./personalCatalogues")).unmarkPersonal(id); } catch { /* the mark of a module that is gone is harmless */ }
  try { await (await import("./betaChannel")).unmarkBeta(id); } catch { /* idem */ }
  forgetModule(id);
  await clearBlockedUpdate(id);
  await reconcileManaged();   // les adresses courtes de ses instances partent avec elles
  fs.rmSync(moduleDir(id), { recursive: true, force: true });
}

/**
 * Installe un module du catalogue (catalogue) par son identifiant. Le dépôt reconnu doit servir ce module-là.
 * Une entrée de l'index supplémentaire (`origin: "extra"`) exige `confirmExtra: true`, passé SEULEMENT par une action du propriétaire après
 * l'avertissement « Ce module n'est pas vérifié par le catalogue officiel » : jamais par une cascade, une graine, une tâche ou le MCP.
 * (0.59.0) A module in beta (`channel: "beta"`) needs `confirmBeta: true`, passed ONLY by the owner's action on its page after ticking the box: never by a cascade,
 * a seed, a starter set, a suggestion, an assistant or a restore. The check is here, on the server: hiding the module on a page is never the protection.
 */
export async function installFromCatalogue(id: string, opts: { dependencies?: boolean; restoreKept?: boolean; confirmExtra?: boolean; confirmBeta?: boolean; firstInstance?: boolean; instanceKey?: string } = {}): Promise<InstallResult> {
  const entry = await findCatalogueEntry(id);
  if (!entry) return { ok: false, error: "modules.error.notfound" };
  if (!entry.compatible) return { ok: false, error: "modules.error.incompatible" };
  // L'index dit déjà quel cœur il faut : on refuse AVANT de télécharger quoi que ce soit.
  if (entry.needsNewerCore) return { ok: false, error: "modules.error.core", detail: entry.needsNewerCore, needsCore: entry.needsNewerCore };
  if (entry.origin === "extra" && opts.confirmExtra !== true) return { ok: false, error: "modules.error.extraConfirm" };
  if (entry.channel === "beta" && opts.confirmBeta !== true) return { ok: false, error: "modules.error.betaConfirm" };
  const fragment = entry.ref || entry.subdir ? `#${entry.ref ?? ""}${entry.subdir ? `:${entry.subdir}` : ""}` : "";
  const { confirmExtra: _confirmed, confirmBeta: _beta, ...rest } = opts;
  void _confirmed; void _beta;
  const result = await installModule(`${entry.repo}${fragment}`, { expectId: id, ...rest });
  // (0.59.0) The channel is written on the module: "Update all" and an assistant leave it alone, and its leaving the beta is told, never silent.
  if (result.ok && entry.channel === "beta") await (await import("./betaChannel")).markBeta(id, entry.version ?? "").catch(() => { /* the catalogue still says beta (betaIndex) */ });
  // (0.47.0) The origin is written on the module itself: it stays "personal" if the catalogue is removed later, and an assistant can never update it.
  if (result.ok && entry.personal) await (await import("./personalCatalogues")).markPersonal(id, entry.personal).catch(() => { /* the registered repository still marks it (personalIndex) */ });
  return result;
}

/**
 * At startup: puts right what a site that stopped in the middle of a module swap left behind. During an update or a reinstall the old folder is set aside as
 * `<id>.previous-<pid>` and comes back by itself at the first failure; a process that DIES in between (a restart, a crash) cannot do that. So, for every such folder whose
 * process is gone: if the module folder in place is the version the database knows, the swap was complete and the old copy is deleted; otherwise (folder missing,
 * unreadable or another version) the old copy is put back. Temporary download folders (`.incoming-*`, `<id>.incoming-<pid>`) of a process that is gone are deleted.
 * Returns what it did (for the log). Never throws.
 */
export async function recoverInterruptedSwaps(): Promise<{ restored: string[]; removed: string[] }> {
  const done = { restored: [] as string[], removed: [] as string[] };
  let names: string[] = [];
  try { names = fs.readdirSync(MODULES_DIR); } catch { return done; }
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };
  for (const name of names) {
    try {
      const full = path.join(MODULES_DIR, name);
      const tmp = /^\.incoming-/.test(name) || /\.incoming-(\d+)$/.exec(name);
      if (tmp) {
        const pid = Array.isArray(tmp) ? Number(tmp[1]) : 0;
        if (pid && (pid === process.pid || alive(pid))) continue;
        fs.rmSync(full, { recursive: true, force: true }); done.removed.push(name); continue;
      }
      const m = /^(.+)\.previous-(\d+)$/.exec(name);
      if (!m) continue;
      const pid = Number(m[2]);
      if (pid === process.pid || alive(pid)) continue;
      const id = m[1]!;
      const target = path.join(MODULES_DIR, id);
      const row = await prisma.module.findUnique({ where: { id } });
      let inPlace: string | null = null;
      try { inPlace = String(JSON.parse(fs.readFileSync(path.join(target, "module.json"), "utf8")).version); } catch { inPlace = null; }
      if (row && inPlace === row.version) { fs.rmSync(full, { recursive: true, force: true }); done.removed.push(name); continue; }
      fs.rmSync(target, { recursive: true, force: true });
      fs.renameSync(full, target);
      forgetModule(id);
      done.restored.push(id);
    } catch (error) { console.error(`[modules] could not recover ${name}:`, (error as Error)?.message); }
  }
  return done;
}
