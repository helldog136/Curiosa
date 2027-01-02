/**
 * PRIVATE AND PERSONAL SOURCES (core 0.70.0): a source is a git repository the owner added ONCE, with one gesture of trust (`addSource`). It exposes everything Curiosa
 * can find in it: site skins and overlay skins (`skin.json` at the root, in `skins/<name>/` or in `<name>/`), and later modules. No choice is asked at the addition:
 * the scan reads the whole repository and what it finds is offered in the catalogues next to the official entries, with the origin "My repository".
 *
 *   - ONE list (`git.sources`: name, address, optional reference; 10 at most). The sealed access code stays apart, one per repository (gitAccess.ts), exactly as before:
 *     a repository whose code is already saved, a private skin already installed from a repository and a personal catalogue of modules all become a source the first time
 *     this list is read (`migrate`): nothing to type again, nothing is lost, the old settings stay where they are;
 *   - a scan is ONE shallow download (`shallowCheckout`, same safeguards as an installation: allowed hosts, https, no redirect, sealed code through the environment of the
 *     child only) that reads the manifests; the result (`git.sources.scan`: date, core version, entries, the reason of a failure) holds no secret. It runs at the addition,
 *     at the first read, when asked (`fresh`), when the core changes and with the periodic check of the updates; a failure keeps the last result and says why;
 *   - an entry is pinned on the COMMIT the scan read: what the person saw is what is installed, and an update is the same entry with a newer commit and a higher version.
 * Trust: the owner is responsible for what a repository they added contains (the sentence and the explicit gesture of the form, one line in the activity log). What a source
 * holds is then offered, installed and updated like the official catalogue; the checks (schema, size, links, permissions sheet, rollback) are the same. The official entry
 * wins an identifier it has, and the first source added wins an identifier two sources offer.
 * This file holds no secret and never prints a code.
 */
import fs from "node:fs";
import path from "node:path";
import { SKINS_DIR } from "./config";
import { accessTarget, isGitAccessError, listAccess } from "./gitAccess";
import { git, gitWithCode, shallowCheckout } from "./gitSource";
import { getSetting, setSetting } from "./settings";
import { audit } from "./permissions";
import { SKIN_ID_RE } from "./skins/allowlist";
import { parseSkinRepoUrl, sameRepoUrl } from "./skins/source";
import { readRows } from "./skins/registry";

export type Source = { name: string; url: string; ref?: string };
export type ScannedSkin = { id: string; kind: "site" | "overlay"; subdir?: string; name?: unknown; description?: unknown; version?: string; skinContract?: number; minCore?: string; author?: string; modes?: unknown; tags?: unknown; twinOf?: string };
/** A module found in a repository: from its `catalogue/index.json`, or (when it has none) from the folders `modules/<id>/module.json`, pinned on the commit the scan read. */
export type ScannedModule = { id: string; name: string; description?: string; version?: string; apiVersion?: number; subdir?: string };
export type ScanRecord = { at: number; core: string; commit?: string; skins: ScannedSkin[]; /** (0.72.0) What the repository offers as modules. */ modules?: ScannedModule[]; /** The repository has a `catalogue/index.json` (its modules are read from it, at the tags it pins). */ indexed?: boolean; error?: string };

export const MAX_SOURCES = 10;
const KEY = "git.sources";
const SCAN_KEY = "git.sources.scan";
const MIGRATED_KEY = "git.sources.migrated";
const CATALOGUES_KEY = "modules.catalogues";
/** A scan older than this is redone by the next read that may use the network. */
export const SCAN_TTL_MS = 6 * 3600_000;
/** A read that asks for a fresh answer (the window "Add a skin", the check of the updates) reuses a scan made in the last two minutes: opening it again and again never downloads again. */
const FRESH_MS = 120_000;
/** One repository may take this long to read: one slow private repository never holds the catalogue back. */
const SCAN_MS = 20_000;
const MAX_SKINS_PER_SOURCE = 60;
const NAME_MAX = 40;

const G = globalThis as Record<symbol, unknown>;
const LOCK = Symbol.for("curiosa.gitSources.lock");
/** Read-modify-write of this file's settings: one at a time, whatever bundle asks. */
async function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = (G[LOCK] as Promise<void> | undefined) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((resolve) => { release = resolve; });
  G[LOCK] = prev.then(() => mine);
  await prev;
  try { return await fn(); } finally { release(); }
}

const cleanName = (v: unknown): string => String(v ?? "").replace(/[\u0000-\u001f\u007f<>]+/g, " ").replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
const plainUrl = (url: string): string => url.replace(/\/+$/, "").replace(/\.git$/, "");
/** One spelling per repository: `owner/repo` in lower case on github.com, else the address without scheme, `.git` and final slash. */
export const sourceKey = (url: string): string => accessTarget(url)?.repo ?? plainUrl(url).replace(/^[a-z]+:\/\//i, "").toLowerCase();
export const sourceLabel = (url: string): string => accessTarget(url)?.repo ?? plainUrl(url).replace(/^[a-z]+:\/\//i, "");

function readList(raw: unknown): Source[] {
  if (!Array.isArray(raw)) return [];
  const out: Source[] = [];
  for (const i of raw) {
    if (!i || typeof i !== "object" || typeof (i as Source).url !== "string") continue;
    const p = parseSkinRepoUrl((i as Source).url);
    if (!p.ok || p.repo.ref || p.repo.subdir) continue;
    const ref = typeof (i as Source).ref === "string" && /^[A-Za-z0-9][\w./-]{0,80}$/.test((i as Source).ref!) && !(i as Source).ref!.includes("..") ? (i as Source).ref : undefined;
    if (out.some((s) => sourceKey(s.url) === sourceKey(p.repo.url))) continue;
    out.push({ name: cleanName((i as Source).name) || sourceLabel(p.repo.url), url: p.repo.url, ...(ref ? { ref } : {}) });
    if (out.length >= MAX_SOURCES) break;
  }
  return out;
}

/* ───────────── Migration: what is already configured becomes a source, once ───────────── */

/** The repositories that were already configured, in the order of trust: personal catalogues of modules, repositories of the personal skins, repositories with a saved access code. */
export async function legacyRepositories(): Promise<Source[]> {
  const found: Source[] = [];
  const add = (url: string, name?: string, ref?: string) => {
    const p = parseSkinRepoUrl(url);
    if (!p.ok || p.repo.subdir) return;
    const key = sourceKey(p.repo.url);
    if (found.some((s) => sourceKey(s.url) === key)) return;
    found.push({ name: cleanName(name) || sourceLabel(p.repo.url), url: p.repo.url, ...(ref ? { ref } : {}) });
  };
  try { for (const c of (await getSetting<unknown>(CATALOGUES_KEY)) as { name?: string; url?: string; ref?: string }[] ?? []) if (typeof c?.url === "string") add(c.url, c.name, c.ref); } catch { /* a catalogue list that cannot be read adds nothing */ }
  try { for (const r of await readRows()) if (r.source === "personal" && r.repo && !r.upload) add(r.repo); } catch { /* idem */ }
  try { for (const a of await listAccess()) add(`https://github.com/${a.repo}`); } catch { /* idem */ }
  return found.slice(0, MAX_SOURCES);
}

const MIGRATION_LOCK = Symbol.for("curiosa.gitSources.migration");
const migrated = async (): Promise<boolean> => { const v = await getSetting<unknown>(MIGRATED_KEY); return v === true || v === "1"; };

/**
 * The list the owner keeps. The first read after an update fills it from what was already configured (idempotent, under a lock of its own: a caller that already holds the
 * write lock never waits for it); nothing old is removed.
 */
export async function readSources(): Promise<Source[]> {
  if (!(await migrated())) {
    const prev = (G[MIGRATION_LOCK] as Promise<void> | undefined) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((resolve) => { release = resolve; });
    G[MIGRATION_LOCK] = prev.then(() => mine);
    await prev;
    try {
      if (!(await migrated())) {
        const merged = readList(await getSetting<unknown>(KEY));
        const carried: Source[] = [];
        for (const s of await legacyRepositories()) if (merged.length < MAX_SOURCES && !merged.some((m) => sourceKey(m.url) === sourceKey(s.url))) { merged.push(s); carried.push(s); }
        // The trust the owner gave when configuring the repository is kept: the journal says so, one line per repository, never the code. Written BEFORE the list and the flag
        // (a stop in between then repeats a line instead of losing it), and a journal that cannot be written never stops the migration.
        for (const s of carried) await audit("system", "source.carried", sourceLabel(s.url)).catch(() => { /* the journal is a record, not a condition */ });
        await setSetting(KEY, merged);
        await setSetting(MIGRATED_KEY, true);
      }
    } finally { release(); }
  }
  return readList(await getSetting<unknown>(KEY));
}

/* ───────────── The scan ───────────── */

const read = (file: string, max = 64 * 1024): unknown => { try { const st = fs.lstatSync(file); if (!st.isFile() || st.size > max) return null; return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };

/** A real folder of the checkout: never a symbolic link (a link to a folder of the host would make the scan read what is outside the repository). */
const realDir = (p: string): boolean => { try { const st = fs.lstatSync(p); return st.isDirectory() && !st.isSymbolicLink(); } catch { return false; } };

/** Every skin folder of a checkout: the root, `skins/<name>/`, then `<name>/` (symbolic links, files and folders alike, and hidden folders are never followed). */
export function findSkins(root: string): ScannedSkin[] {
  const out: ScannedSkin[] = [];
  const seen = new Set<string>();
  const probe = (dir: string, subdir?: string) => {
    const j = read(path.join(dir, "skin.json")) as Record<string, unknown> | null;
    if (!j || typeof j.id !== "string" || !SKIN_ID_RE.test(j.id) || seen.has(j.id)) return;
    seen.add(j.id);
    out.push({
      id: j.id, kind: j.kind === "overlay" ? "overlay" : "site", ...(subdir ? { subdir } : {}), name: j.name, description: j.description,
      version: typeof j.version === "string" ? j.version : undefined, skinContract: Number.isInteger(j.skinContract) ? (j.skinContract as number) : undefined,
      minCore: typeof j.minCore === "string" ? j.minCore : undefined, author: typeof j.author === "string" ? j.author : typeof (j.author as { name?: unknown } | undefined)?.name === "string" ? (j.author as { name: string }).name : undefined, modes: j.modes, tags: j.tags,
      twinOf: typeof j.twinOf === "string" ? j.twinOf : undefined,
    });
  };
  probe(root);
  for (const base of ["skins", ""]) {
    if (base && !realDir(path.join(root, base))) continue;   // `skins` itself a link: not followed
    let names: string[] = [];
    try { names = fs.readdirSync(path.join(root, base), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.isSymbolicLink() && !e.name.startsWith(".") && e.name !== "node_modules").map((e) => e.name).sort(); } catch { continue; }
    for (const n of names) { probe(path.join(root, base, n), base ? `${base}/${n}` : n); if (out.length >= MAX_SKINS_PER_SOURCE) return out; }
  }
  return out;
}

const MODULE_ID_RE = /^[a-z][a-z0-9-]{1,39}$/;
const MAX_MODULES_PER_SOURCE = 150;
const text = (v: unknown, max: number): string | undefined => { const t = typeof v === "string" ? v : v && typeof v === "object" ? String((v as Record<string, unknown>).en ?? (v as Record<string, unknown>).fr ?? "") : ""; const c = t.replace(/[\u0000-\u001f\u007f<>]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max); return c || undefined; };

/**
 * The modules of a checkout. With a `catalogue/index.json` the list is the one of the index (the entries that name this repository are counted, whatever their tags);
 * without one, every folder `modules/<id>/module.json` whose folder name is the module id (symbolic links and hidden folders never followed). Never throws.
 */
export function findModules(root: string, repoUrl?: string): { indexed: boolean; modules: ScannedModule[] } {
  const index = realDir(path.join(root, "catalogue")) ? read(path.join(root, "catalogue/index.json"), 2 * 1024 * 1024) as { modules?: unknown } | unknown[] | null : null;
  const list = Array.isArray(index) ? index : Array.isArray((index as { modules?: unknown } | null)?.modules) ? ((index as { modules: unknown[] }).modules) : null;
  if (list) {
    const seen = new Set<string>();
    const modules: ScannedModule[] = [];
    for (const e of list as Record<string, unknown>[]) {
      if (!e || typeof e.id !== "string" || !MODULE_ID_RE.test(e.id) || seen.has(e.id)) continue;
      // Counted like the page offers them: an entry that names THIS repository and pins a reference (the others are refused at the reading: elsewhere, unpinned).
      if (repoUrl && (typeof e.repo !== "string" || !sameRepoUrl(e.repo, repoUrl) || typeof e.ref !== "string" || !e.ref)) continue;
      seen.add(e.id);
      modules.push({ id: e.id, name: text(e.name, 120) ?? e.id, ...(text(e.description, 300) ? { description: text(e.description, 300) } : {}), ...(typeof e.version === "string" ? { version: e.version.slice(0, 40) } : {}) });
      if (modules.length >= MAX_MODULES_PER_SOURCE) break;
    }
    return { indexed: true, modules };
  }
  const modules: ScannedModule[] = [];
  let names: string[] = [];
  if (!realDir(path.join(root, "modules"))) return { indexed: false, modules };   // `modules` itself a link: not followed
  try { names = fs.readdirSync(path.join(root, "modules"), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.isSymbolicLink() && !e.name.startsWith(".")).map((e) => e.name).sort(); } catch { return { indexed: false, modules }; }
  for (const n of names) {
    const j = read(path.join(root, "modules", n, "module.json")) as Record<string, unknown> | null;
    if (!j || j.id !== n || !MODULE_ID_RE.test(n)) continue;
    modules.push({ id: n, name: text(j.name, 120) ?? n, ...(text(j.description, 300) ? { description: text(j.description, 300) } : {}), ...(typeof j.version === "string" ? { version: j.version.slice(0, 40) } : {}), ...(Number.isInteger(j.apiVersion) ? { apiVersion: j.apiVersion as number } : {}), subdir: `modules/${n}` });
    if (modules.length >= MAX_MODULES_PER_SOURCE) break;
  }
  return { indexed: false, modules };
}

/** One shallow read of the repository. Throws what the git helper throws (an access refusal included): the caller turns it into a result. */
async function scanOne(src: Source): Promise<{ commit: string; skins: ScannedSkin[]; modules: ScannedModule[]; indexed: boolean }> {
  fs.mkdirSync(SKINS_DIR, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(SKINS_DIR, ".scan-"));
  try {
    const checkout = path.join(tmp, "repo");
    await Promise.race([shallowCheckout(src.url, src.ref ?? null, checkout), new Promise<never>((_, rej) => setTimeout(() => rej(Object.assign(new Error("slow"), { code: "sources.slow" })), SCAN_MS).unref())]);
    const commit = (await git(["rev-parse", "HEAD"], checkout)).trim();
    return { commit, skins: findSkins(checkout), ...findModules(checkout, src.url) };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/**
 * What an address holds, read once WITHOUT adding it (the check of the form): the same download and the same reading as a scan. `code` is an access code the owner has
 * just pasted: it is handed to git from memory for this reading only and saved nowhere. Throws what the git helper throws.
 */
export async function scanAddress(url: string, ref: string | null | undefined, code?: string): Promise<{ commit: string; skins: ScannedSkin[]; modules: ScannedModule[]; indexed: boolean }> {
  if (!code) { const got = await scanOne({ name: "", url, ...(ref ? { ref } : {}) }); return got; }
  fs.mkdirSync(SKINS_DIR, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(SKINS_DIR, ".scan-"));
  try {
    const checkout = path.join(tmp, "repo");
    const run = (args: string[], cwd?: string) => gitWithCode(args, cwd, SCAN_MS, { url, code });
    await Promise.race([(async () => {
      await git(["init", "-q", checkout]);
      await git(["remote", "add", "origin", url], checkout);
      await run(["fetch", "-q", "--depth", "1", "--", "origin", ref || "HEAD"], checkout);
      await git(["-c", "advice.detachedHead=false", "checkout", "-q", "--detach", "FETCH_HEAD"], checkout);
    })(), new Promise<never>((_, rej) => setTimeout(() => rej(Object.assign(new Error("slow"), { code: "sources.slow" })), SCAN_MS).unref())]);
    const commit = (await git(["rev-parse", "HEAD"], checkout)).trim();
    return { commit, skins: findSkins(checkout), ...findModules(checkout, url) };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

const failureOf = (e: unknown): string => {
  const code = (e as { code?: string } | null)?.code ?? "";
  if (isGitAccessError(e) || code === "skins.error.access") return "access";
  if (code === "sources.slow") return "slow";
  return "unreachable";
};

/** What the last scans found, with no network (the page "Private repositories"): one record per `sourceKey`. */
export const savedScans = (): Promise<Record<string, ScanRecord>> => readScans();

type ScanMap = Record<string, ScanRecord>;
const readScans = async (): Promise<ScanMap> => { const raw = await getSetting<unknown>(SCAN_KEY); return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as ScanMap) : {}; };

/**
 * Scans the sources that need it and returns the record of each (by `sourceKey`). `fresh`: every source whose scan is older than two minutes; `force`: every source, now. Otherwise only a source with no record yet, a record from
 * another core version, or one older than `SCAN_TTL_MS`: the others are answered from the saved record with no network. Never throws.
 */
export async function scanSources(coreVersion: string, opts: { fresh?: boolean; force?: boolean; only?: string } = {}): Promise<Record<string, ScanRecord>> {
  const sources = (await readSources()).filter((s) => !opts.only || sourceKey(s.url) === opts.only);
  const saved = await readScans();
  const now = Date.now();
  const todo = sources.filter((s) => { const r = saved[sourceKey(s.url)]; return opts.force || !r || r.core !== coreVersion || now - r.at > (opts.fresh ? FRESH_MS : SCAN_TTL_MS); });
  if (todo.length) {
    const results = await Promise.all(todo.map(async (s): Promise<[string, ScanRecord]> => {
      const key = sourceKey(s.url);
      try { const got = await scanOne(s); return [key, { at: Date.now(), core: coreVersion, commit: got.commit, skins: got.skins, modules: got.modules, indexed: got.indexed }]; }
      catch (e) { const old = saved[key]; return [key, { at: Date.now(), core: coreVersion, ...(old?.commit ? { commit: old.commit } : {}), skins: old?.skins ?? [], ...(old?.modules ? { modules: old.modules, indexed: old.indexed } : {}), error: failureOf(e) }]; }
    }));
    await withLock(async () => {
      const current = await readScans();
      const keep = new Set((await readSources()).map((s) => sourceKey(s.url)));
      const next: ScanMap = {};
      for (const [k, v] of Object.entries(current)) if (keep.has(k)) next[k] = v;
      for (const [k, v] of results) if (keep.has(k)) next[k] = v;
      await setSetting(SCAN_KEY, next);
    });
    Object.assign(saved, Object.fromEntries(results));
  }
  return Object.fromEntries(sources.map((s) => [sourceKey(s.url), saved[sourceKey(s.url)]!]).filter(([, v]) => !!v));
}

/** What the scans hold, as index items ready for `sanitizeSkinEntries` (repository, folder, the COMMIT read as the reference). */
export async function sourceSkinItems(coreVersion: string, opts: { fresh?: boolean } = {}): Promise<{ site: unknown[]; overlay: unknown[]; sources: number; skins: number; failed: number }> {
  const sources = await readSources();
  const scans = await scanSources(coreVersion, opts);
  const site: unknown[] = [], overlay: unknown[] = [];
  let skins = 0, failed = 0;
  for (const s of sources) {
    const r = scans[sourceKey(s.url)];
    if (!r) continue;
    if (r.error) failed++;
    for (const k of r.skins) {
      const item = { id: k.id, name: k.name, description: k.description, repo: s.url, ...(k.subdir ? { subdir: k.subdir } : {}), ...(r.commit ? { ref: r.commit } : {}), version: k.version, skinContract: k.skinContract, author: k.author, modes: k.modes, tags: k.tags, twinOf: k.twinOf, ...(k.minCore ? { requires: { core: k.minCore } } : {}) };
      (k.kind === "overlay" ? overlay : site).push(item);
      skins++;
    }
  }
  return { site, overlay, sources: sources.length, skins, failed };
}

/* ───────────── Adding, removing ───────────── */

export type AddSourceResult = { ok: true; source: Source; skins: number; error?: string } | { ok: false; error: "url" | "trust" | "full" | "duplicate" };

/**
 * Adds a source. The gesture of trust is REQUIRED here (`trusted: true`, given only by the form of the owner that shows the sentence): without it nothing is added, whoever
 * asks. An address with a user name, a password, a query or a folder is refused (`parseSkinRepoUrl`). The scan runs at once; the result says how many skins were found.
 */
export async function addSource(input: { url: string; name?: string; ref?: string }, opts: { trusted: boolean; actor: string; coreVersion: string }): Promise<AddSourceResult> {
  if (opts.trusted !== true) return { ok: false, error: "trust" };
  const p = parseSkinRepoUrl(String(input.url ?? "").trim());
  if (!p.ok || p.repo.subdir || p.repo.url.startsWith("file:")) return { ok: false, error: "url" };
  const ref = input.ref ?? p.repo.ref;
  const src: Source = { name: cleanName(input.name) || sourceLabel(p.repo.url), url: p.repo.url, ...(ref && /^[A-Za-z0-9][\w./-]{0,80}$/.test(ref) && !ref.includes("..") ? { ref } : {}) };
  const added = await withLock(async (): Promise<"full" | "duplicate" | "ok"> => {
    const list = await readSources();
    if (list.some((s) => sourceKey(s.url) === sourceKey(src.url))) return "duplicate";
    if (list.length >= MAX_SOURCES) return "full";
    await setSetting(KEY, [...list, src]);
    return "ok";
  });
  if (added !== "ok") return { ok: false, error: added };
  // The journal line says who and which repository, never the code.
  await audit(opts.actor, "source.add", sourceLabel(src.url));
  const scans = await scanSources(opts.coreVersion, { force: true, only: sourceKey(src.url) });
  const rec = scans[sourceKey(src.url)];
  return { ok: true, source: src, skins: rec?.skins.length ?? 0, ...(rec?.error ? { error: rec.error } : {}) };
}

/** Changes the friendly name of a source (nothing else). */
export async function renameSource(url: string, name: string): Promise<boolean> {
  const key = sourceKey(url);
  const next = cleanName(name);
  if (!next) return false;
  return withLock(async () => {
    const list = await readSources();
    if (!list.some((s) => sourceKey(s.url) === key)) return false;
    await setSetting(KEY, list.map((s) => (sourceKey(s.url) === key ? { ...s, name: next } : s)));
    return true;
  });
}

/** Removes a source from the list. Nothing installed is removed and the access code stays (it is removed by its own button). */
export async function removeSource(url: string, opts: { actor: string }): Promise<boolean> {
  const key = sourceKey(url);
  const gone = await withLock(async () => {
    const list = await readSources();
    const next = list.filter((s) => sourceKey(s.url) !== key);
    if (next.length === list.length) return false;
    await setSetting(KEY, next);
    return true;
  });
  if (gone) await audit(opts.actor, "source.remove", sourceLabel(url));
  return gone;
}

export const isSourceRepo = async (url: string): Promise<boolean> => (await readSources()).some((s) => sameRepoUrl(s.url, url));

/** Why the last scan of this repository failed ("access", "slow", "unreachable"), or null when it read it (or when it is not a source). No network. */
export async function lastScanError(url: string): Promise<string | null> {
  const key = sourceKey(url);
  if (!(await readSources()).some((s) => sourceKey(s.url) === key)) return null;
  return (await readScans())[key]?.error ?? null;
}

/** "Check now" / "Rescan": reads this repository again whatever the age of its last scan (nothing happens when it is not a source). Never throws. */
export async function rescanSource(url: string, coreVersion: string): Promise<void> {
  const key = sourceKey(url);
  try { if ((await readSources()).some((s) => sourceKey(s.url) === key)) await scanSources(coreVersion, { force: true, only: key }); } catch { /* the last result stays */ }
}
