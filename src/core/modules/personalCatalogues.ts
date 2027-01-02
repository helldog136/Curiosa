/**
 * MODULES OF THE OWNER'S SOURCES (core 0.70.0; "personal catalogues" since 0.47.0): a repository the owner added ONCE (public or PRIVATE, the list `git.sources` of
 * `gitSources.ts`) is also a module catalogue, with the layout of the official one (curiosa-extras): `catalogue/index.json` listing modules that live in that same
 * repository, each pinned on a release tag. Its modules are merged into the catalogue of THIS site, next to the official ones, flagged with where they come from.
 *
 * The owner's decision (ADR 0014): adding the repository IS the act of trust, given once, with a sentence that says the code runs on the server and that the owner is
 * responsible for it (`addSource`, the activity log holds a line). After that an entry of a source is treated EXACTLY like an official one in every circuit: installed,
 * updated, "Update all", cascades of dependencies and AI assistants (the same approvals). No module is ever updated by itself: the periodic check only looks. No
 * special right, no special circuit. What stays (mechanics, not a different treatment): installation pinned on a tag or a commit, the fiche of permissions before an
 * installation, the same checks (manifest schema, minimal core, size, symbolic links refused, load check in a fresh process, services, data migrations, rollback).
 *
 * Rules that never bend:
 *   - ADDING or REMOVING a source is the owner's gesture alone: no tool of an assistant (MCP) does it, whatever its power;
 *   - the official catalogue wins an id, whenever that id appeared, and so does the source added first; an entry with no pinned reference is refused;
 *   - the ORIGIN is written on the installed module itself (setting `modules.personal`, by module id): the pill "My repository". It is information, never a lower level of trust;
 *   - the access code of a private repository is the one of private skins (gitAccess.ts: sealed, one per repository, handed to git through the environment of the child
 *     only), and is NEVER shown: not to a page, not to the log, not to an assistant; the address of a private repository is not shown to an assistant either;
 *   - the core NEVER checks a licence for these modules and makes no request about it. The only network traffic here is git towards the registered address;
 *   - removing a source never uninstalls anything.
 */
import crypto from "node:crypto";
import { prisma } from "../db";
import { accessState, accessTarget, failureOf, isGitAccessError, type AccessState } from "../gitAccess";
import { removeAccessCode, saveAccessCode } from "../gitAccessAdmin";
import { getSetting, setSetting } from "../settings";
import { audit } from "../permissions";
import { readRows as readSkinRows } from "../skins/registry";
import { incompatWithThisCore } from "./compat";
import { git, gitWithCode, parseRepoUrl, sameRepo } from "./installer";
import { fetchCatalogueFromRepo, sanitizeBetaEntries, sanitizeEntries, clearRecognizedCache, type RecognizedItem } from "./recognized";
import { listSources } from "./sources";
import { addSource, MAX_SOURCES, readSources, removeSource, renameSource, scanAddress, scanSources, sourceKey } from "../gitSources";
import { getCoreVersion } from "./compat";

export type PersonalCatalogue = { id: string; /** The friendly name shown on the pill and in the filters. */ name: string; /** Address of the repository (https). */ url: string; /** A branch or a tag to read the index from (the default branch otherwise). */ ref?: string };

const MARKS_KEY = "modules.personal";
export const MAX_CATALOGUES = MAX_SOURCES;
/** Personal entries never displace official ones: each source has its own cap. */
export const MAX_PERSONAL_ITEMS = 150;
const NAME_MAX = 40;
/** A read that takes longer than this is a failure: one slow private repository must never hold the whole catalogue back. */
const READ_MS = 8_000;
/** The official catalogue waits at most this long for the personal ones. */
export const PERSONAL_BUDGET_MS = 6_000;

const G = globalThis as Record<symbol, unknown>;

/* ───────────── One writer at a time ───────────── */

const LOCK = Symbol.for("curiosa.personalCatalogues.lock");
/** Read-modify-write of the settings of this file: one at a time, on the same chain whatever bundle asks (pages and actions may be separate bundles). */
async function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = (G[LOCK] as Promise<void> | undefined) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((resolve) => { release = resolve; });
  G[LOCK] = prev.then(() => mine);
  await prev;
  try { return await fn(); } finally { release(); }
}

/** At most 3 repository reads at the same time (each is a download): the others wait their turn. */
const GATE = Symbol.for("curiosa.personalCatalogues.gate");
async function gated<T>(fn: () => Promise<T>): Promise<T> {
  const g = (G[GATE] ??= { busy: 0, queue: [] as (() => void)[] }) as { busy: number; queue: (() => void)[] };
  if (g.busy >= 3) await new Promise<void>((resolve) => g.queue.push(resolve)); else g.busy++;
  try { return await fn(); } finally { const next = g.queue.shift(); if (next) next(); else g.busy--; }
}

/* ───────────── The list the owner keeps ───────────── */

const cleanName = (v: unknown): string => String(v ?? "").replace(/[\u0000-\u001f\u007f<>]+/g, " ").replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
const addressOfCatalogue = (c: Pick<PersonalCatalogue, "url" | "ref">): string => (c.ref ? `${c.url}#${c.ref}` : c.url);

/** One spelling per repository: no `.git`, no final slash. */
const plainUrl = (url: string): string => url.replace(/\/+$/, "").replace(/\.git$/, "");

/** `owner/name` of the address, or the address without its scheme: what the table shows under the friendly name. */
export const catalogueLabel = (url: string): string => accessTarget(url)?.repo ?? url.replace(/^[a-z]+:\/\//i, "").replace(/\.git$/, "");

/** The id of a catalogue: a hash of the normalised host, owner and repository (two different repositories can never share one, whatever their names look like). */
export function idOf(url: string): string {
  const t = accessTarget(url);
  const norm = t ? `${t.host}/${t.repo}` : plainUrl(url).replace(/^[a-z]+:\/\//i, "").toLowerCase();
  return `c-${crypto.createHash("sha256").update(norm).digest("hex").slice(0, 12)}`;
}

export async function listCatalogues(): Promise<PersonalCatalogue[]> {
  const raw = await readSources();
  const seen = new Set<string>();
  const out: PersonalCatalogue[] = [];
  for (const c of raw) {
    const p = parseRepoUrl(c.ref ? `${c.url}#${c.ref}` : c.url);
    if (!p.ok || p.repo.subdir) continue;
    const url = plainUrl(p.repo.url);
    const id = idOf(url);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: cleanName(c.name) || catalogueLabel(url).split("/").pop()!, url, ...(p.repo.ref ? { ref: p.repo.ref } : {}) });
  }
  return out.slice(0, MAX_CATALOGUES);
}

/* ───────────── The origin written on each installed module ───────────── */

type Mark = { catalogue: string; name: string };
type Marks = Record<string, Mark>;

async function readMarks(): Promise<Marks> {
  const raw = await getSetting<unknown>(MARKS_KEY);
  const out: Marks = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [id, m] of Object.entries(raw as Record<string, unknown>)) {
      const mm = m as Partial<Mark> | null;
      if (/^[a-z][a-z0-9-]{1,39}$/.test(id) && mm && typeof mm.catalogue === "string") out[id] = { catalogue: mm.catalogue.slice(0, 40), name: cleanName(mm.name) };
    }
  }
  return out;
}

/** Writes "this module comes from a personal catalogue" on the module (by id). Stays when the catalogue is removed. */
export async function markPersonal(moduleId: string, from: { id: string; name: string }): Promise<void> {
  await withLock(async () => { const marks = await readMarks(); marks[moduleId] = { catalogue: from.id, name: cleanName(from.name) }; await setSetting(MARKS_KEY, marks); });
}

export async function unmarkPersonal(moduleId: string): Promise<void> {
  await withLock(async () => { const marks = await readMarks(); if (!(moduleId in marks)) return; delete marks[moduleId]; await setSetting(MARKS_KEY, marks); });
}

/** The marks of all modules (for the backup): null when they cannot be read. */
export async function personalMarks(): Promise<Marks | null> {
  try { return await readMarks(); } catch { return null; }
}

/** Does this repository address belong to a personal catalogue? */
export const fromPersonal = (repoUrl: string | null | undefined, catalogues: readonly Pick<PersonalCatalogue, "url">[]): boolean => !!repoUrl && catalogues.some((c) => sameRepo(repoUrl, c.url));

export type PersonalIndex = { has(row: { id: string; repoUrl?: string | null }): boolean };

/**
 * Which installed modules come from a repository of the owner (a source): the ones marked at install, plus any whose repository is a registered source (modules installed
 * before the mark existed). INFORMATION ONLY (the pill "My repository", the backup, the statistics): it never lowers the trust given to a module (ADR 0014).
 * null when the marks or the list cannot be read: the caller then shows no pill.
 */
export async function personalIndex(): Promise<PersonalIndex | null> {
  try {
    const [marks, list] = [await readMarks(), await listCatalogues()];
    return { has: (row) => row.id in marks || fromPersonal(row.repoUrl, list) };
  } catch { return null; }
}

/**
 * (0.71.0) Says once, in the activity log, that the tag a module of the owner's repository was installed from now points to another commit (one line per new commit, never
 * the address). The list is `modules.tagMoved`; it is only there to not repeat the line at every check.
 */
export async function noteTagMoved(moduleId: string, ref: string, commit: string): Promise<boolean> {
  return withLock(async () => {
    const raw = await getSetting<unknown>("modules.tagMoved");
    const seen = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, { ref?: string; commit?: string }>) : {};
    if (seen[moduleId]?.commit === commit.slice(0, 12) && seen[moduleId]?.ref === ref) return false;
    await setSetting("modules.tagMoved", { ...seen, [moduleId]: { ref, commit: commit.slice(0, 12) } });
    await audit("system", "module.tag.changed", `${moduleId} ${ref}`).catch(() => {});
    return true;
  });
}

/* ───────────── What a read found ───────────── */

/** Why an entry of an index is not offered. `elsewhere`: it points to another repository. `clash`: the official catalogue has this id. `duplicate`: a catalogue registered before offers it. `unpinned`: no tag or commit to install from. */
export type RefusalReason = "elsewhere" | "clash" | "duplicate" | "unpinned";
export type Refusal = { id: string; reason: RefusalReason; /** The name of the catalogue that already offers it (`duplicate`). */ by?: string };
export type Offer = { id: string; name: string; version?: string; icon?: string; /** Set when this site runs an older core than the one the index asks for: the extension is listed but cannot be installed here. */ needsCore?: string };
export type ReadReport = { offered: RecognizedItem[]; refused: Refusal[] };
/** `index`: no readable `catalogue/index.json`. `access`: the repository refuses the reading (no code, wrong or expired code, or no such repository). */
/** `noindex`: the repository has no `catalogue/index.json` at all (a repository of skins, for example): it offers no module, and that is not a failure. */
export type ReadFailure = "access" | "unreachable" | "tooOld" | "index" | "noindex" | "unknown";

type Known = { official: ReadonlySet<string>; taken: ReadonlyMap<string, { id: string; name: string }> };

function failureOfRead(error: unknown): ReadFailure {
  if (isGitAccessError(error)) return "access";
  if (error instanceof SyntaxError || (error as Error)?.message === "too-large") return "index";
  const kind = failureOf(error).kind;
  if (kind === "unreachable" || kind === "tooOld") return kind;
  if (kind === "notFound" || kind === "rejected" || kind === "redirect") return "access";
  const text = String((error as { stderr?: unknown })?.stderr ?? "");
  return /index\.json|does not exist|exists on disk|not a valid object|invalid object name/i.test(text) ? "noindex" : "unknown";
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("timeout"), { failure: { kind: "unreachable" } })), ms); })]); } finally { clearTimeout(timer); }
}

/** (0.59.0) `beta`: the entries of the `catalogue/beta-index.json` of THAT repository (same format as for the official catalogue), each marked `channel: "beta"`. */
type RawRead = { ok: true; entries: RecognizedItem[]; beta: RecognizedItem[]; /** The beta file exists but could not be read: channel of this catalogue unknown. */ betaUnread?: true } | { ok: false; failure: ReadFailure };

/**
 * Downloads `catalogue/index.json` of the repository (shallow, nothing written in the installation) through git, so a saved access code is used by git alone; `code` is a
 * code the owner has just pasted and is used from memory only. The entries are revalidated by the same function as the official index (`sanitizeEntries`).
 */
async function readRaw(c: Pick<PersonalCatalogue, "url" | "ref">, code?: string): Promise<RawRead> {
  const run = (args: string[], cwd?: string) => (code ? gitWithCode(args, cwd, READ_MS, { url: c.url, code }) : git(args, cwd, undefined, READ_MS));
  try {
    const got = await gated(() => withTimeout(fetchCatalogueFromRepo(c.url, c.ref ?? "HEAD", run), READ_MS + 2_000));
    const entries = sanitizeEntries(got.index);
    return { ok: true, entries, beta: sanitizeBetaEntries(got.beta, entries), ...(got.betaUnread ? { betaUnread: true as const } : {}) };
  } catch (error) {
    const failure = failureOfRead(error);
    if (failure === "noindex" && !code) {
      // (0.72.0) A repository with no index but folders `modules/<id>/module.json`: offered, pinned on the COMMIT the scan of the source read (never a branch that moves).
      const found = await modulesOfScan(c).catch((): RecognizedItem[] => []);
      if (found.length) return { ok: true, entries: found, beta: [] };
    }
    return { ok: false, failure };
  }
}

/** The modules a source offers without an index, from its scan (the same download as its skins): entries pinned on the scanned commit, revalidated like an index. */
async function modulesOfScan(c: Pick<PersonalCatalogue, "url" | "ref">): Promise<RecognizedItem[]> {
  const key = sourceKey(c.url);
  if (!(await readSources()).some((s) => sourceKey(s.url) === key)) return [];   // only a repository the owner added is scanned
  const rec = (await scanSources(getCoreVersion(), { only: key }))[key];
  if (!rec || rec.indexed || !rec.commit || !rec.modules?.length) return [];
  return sanitizeEntries(rec.modules.filter((m) => m.subdir).map((m) => ({ id: m.id, name: m.name, description: m.description ?? "", repo: c.url, subdir: m.subdir, ref: rec.commit, ...(m.version ? { version: m.version } : {}), ...(m.apiVersion ? { apiVersion: m.apiVersion } : {}) })));
}

/** What a catalogue offers once the refusals are applied (the same rules for a check and for the merge into the site catalogue). */
function sift(c: Pick<PersonalCatalogue, "id" | "url">, entries: RecognizedItem[], known: Known): ReadReport {
  const offered: RecognizedItem[] = [];
  const refused: Refusal[] = [];
  const claimed = new Set<string>();
  for (const e of entries) {
    const other = known.taken.get(e.id);
    if (!sameRepo(e.repo, c.url)) refused.push({ id: e.id, reason: "elsewhere" });
    else if (known.official.has(e.id)) refused.push({ id: e.id, reason: "clash" });
    else if (other && other.id !== c.id) refused.push({ id: e.id, reason: "duplicate", by: other.name });
    else if (!e.ref) refused.push({ id: e.id, reason: "unpinned" });
    else if (!claimed.has(e.id)) { claimed.add(e.id); offered.push(e); }
  }
  return { offered, refused };
}

/* ───────────── State of each catalogue (what the table says) ───────────── */

/** "configured": the last read worked. "degraded": it did not (the reason is in `failure`). "access": the repository refuses the reading, or a saved code cannot be read (restored backup). "unknown": not read since the start. */
export type CatalogueStatus = { state: "configured" | "degraded" | "access" | "unknown"; at: number | null; failure?: ReadFailure; offered: number; refused: Refusal[] };
const STATE_KEY = Symbol.for("curiosa.personalCatalogues.state");
const states = (): Map<string, CatalogueStatus> => (G[STATE_KEY] ??= new Map<string, CatalogueStatus>()) as Map<string, CatalogueStatus>;
export const statusOf = (id: string): CatalogueStatus => states().get(id) ?? { state: "unknown", at: null, offered: 0, refused: [] };

/* ───────────── The merge into the site catalogue ───────────── */

export type PersonalReads = Promise<{ c: PersonalCatalogue; read: RawRead }[]>;

/** Starts reading every registered catalogue now, in parallel (the reader of the official index starts its own at the same time). Never rejects. */
export function startPersonalReads(): PersonalReads {
  return listCatalogues().catch((): PersonalCatalogue[] => []).then((list) => Promise.all(list.map(async (c) => ({ c, read: await readRaw(c) }))));
}

/**
 * The entries of the personal catalogues, flagged with their catalogue, once the official ids are known. Official ids always win. Never throws.
 * `failed` tells the caller that a catalogue could not be read, so the site catalogue is read again soon instead of in 15 minutes.
 */
export async function mergePersonal(reads: Awaited<PersonalReads>, official: ReadonlySet<string>): Promise<{ items: RecognizedItem[]; beta: RecognizedItem[]; failed: boolean }> {
  const taken = new Map<string, { id: string; name: string }>();
  const items: RecognizedItem[] = [];
  const beta: RecognizedItem[] = [];
  let failed = false;
  // The first registered catalogue wins an id: the pass is in registration order, and the later one is told which one has it.
  for (const { c, read } of reads) {
    // A repository with no index at all (a repository of skins) offers no module: that is not a failure, so it is neither "degraded" nor read again every few seconds.
    if (!read.ok && read.failure === "noindex") { states().set(c.id, { state: "configured", at: Date.now(), offered: 0, refused: [] }); continue; }
    if (!read.ok) { failed = true; states().set(c.id, { state: read.failure === "access" ? "access" : "degraded", at: Date.now(), failure: read.failure, offered: 0, refused: [] }); continue; }
    // (0.59.0) The stable entries and the betas of a catalogue go through the same refusals; a beta keeps its `channel` (sanitizeBetaEntries).
    const { offered, refused } = sift(c, [...read.entries, ...read.beta], { official, taken });
    const mine: RecognizedItem[] = [];
    for (const e of offered) {
      const other = taken.get(e.id);
      if (other) refused.push({ id: e.id, reason: "duplicate", by: other.name });
      else { taken.set(e.id, { id: c.id, name: c.name }); mine.push({ ...e, catalogueOrigin: "official", catalogueSource: { id: c.id, name: c.name } }); }
    }
    states().set(c.id, { state: "configured", at: Date.now(), offered: mine.length, refused });
    for (const e of mine) (e.channel === "beta" ? beta : items).push(e);
  }
  const kept = [...items, ...beta].slice(0, MAX_PERSONAL_ITEMS);
  return { items: kept.filter((e) => e.channel !== "beta"), beta: kept.filter((e) => e.channel === "beta"), failed };
}

/* ───────────── Check, add, remove ───────────── */

export type Checked = { ok: true; address: string; ref?: string; id: string; name: string; offers: Offer[]; installable: number; refused: Refusal[]; access: AccessState; alreadyAdded: boolean }
  | { ok: false; error: string; failure?: ReadFailure; needsCode?: boolean };

const offerOf = (e: RecognizedItem): Offer => ({ id: e.id, name: e.name, ...(e.version ? { version: e.version } : {}), ...(e.icon ? { icon: e.icon } : {}), ...(incompatWithThisCore(e.requires)?.needs ? { needsCore: incompatWithThisCore(e.requires)!.needs } : {}) });

/**
 * Looks at an address WITHOUT registering it and WITHOUT saving anything: how many modules it offers, which are refused and why. A code pasted by the owner (`code`) is used from
 * memory for this reading only; a saved code is used by git alone.
 */
export async function checkCatalogue(input: string, code?: string): Promise<Checked> {
  const parsed = parseRepoUrl(String(input).slice(0, 400));
  if (!parsed.ok) return { ok: false, error: parsed.error };
  if (parsed.repo.subdir) return { ok: false, error: "personal.error.subdir" };
  const url = plainUrl(parsed.repo.url);
  const list = await listCatalogues();
  const id = idOf(url);
  const taken = new Map<string, { id: string; name: string }>();
  const { getRecognizedDetailed } = await import("./recognized");
  const read0 = await getRecognizedDetailed().catch(() => ({ items: [] as RecognizedItem[], beta: [] as RecognizedItem[] }));
  const all = read0.items;
  const betas = read0.beta ?? [];
  for (const e of [...all, ...betas]) if (e.catalogueSource && e.catalogueSource.id !== id) taken.set(e.id, e.catalogueSource);
  // (0.59.0) An id of a module in beta of the official catalogue is an official id too: a personal catalogue cannot take it.
  const official = new Set([...all, ...betas].filter((e) => !e.catalogueSource).map((e) => e.id));
  const read = await readRaw({ url, ref: parsed.repo.ref }, code?.trim() || undefined);
  const access = await accessState(url);
  if (!read.ok) return { ok: false, error: read.failure === "access" ? "personal.error.access" : read.failure === "index" || read.failure === "noindex" ? "personal.error.index" : read.failure === "unreachable" ? "access.error.unreachable" : read.failure === "tooOld" ? "access.error.tooOld" : "personal.error.read", failure: read.failure, needsCode: read.failure === "access" && !!accessTarget(url) };
  const report = sift({ id, url }, [...read.entries, ...read.beta], { official, taken });
  const offers = report.offered.map(offerOf);
  return { ok: true, address: addressOfCatalogue({ url, ref: parsed.repo.ref }), ...(parsed.repo.ref ? { ref: parsed.repo.ref } : {}), id, name: catalogueLabel(url).split("/").pop()!, offers, installable: offers.filter((o) => !o.needsCore).length, refused: report.refused, access, alreadyAdded: list.some((c) => c.id === id) };
}

/**
 * (0.72.0) The check of the ONE form "Add a repository": what the address holds, skins and modules, in one reading. `modules` counts the modules of its index that can be
 * offered here (or its folders `modules/<id>/module.json`), `offers` lists them. Nothing is registered, and a code pasted is used from memory only.
 */
export type CheckedSource = Extract<Checked, { ok: true }> & { skins: number; modules: number };
export async function checkSource(input: string, code?: string): Promise<CheckedSource | Extract<Checked, { ok: false }>> {
  const parsed = parseRepoUrl(String(input).slice(0, 400));
  if (!parsed.ok) return { ok: false, error: parsed.error };
  if (parsed.repo.subdir) return { ok: false, error: "personal.error.subdir" };
  const url = plainUrl(parsed.repo.url);
  const byIndex = await checkCatalogue(input, code);
  if (!byIndex.ok && byIndex.failure !== "noindex" && byIndex.failure !== "index") return byIndex;   // refused, unreachable, unknown: said as it is
  const found = await scanAddress(url, parsed.repo.ref, code?.trim() || undefined).catch(() => null);
  const skins = found?.skins.length ?? 0;
  if (byIndex.ok) return { ...byIndex, skins, modules: byIndex.installable };
  if (byIndex.failure === "index" && !found?.modules.length && !skins) return byIndex;   // an index that cannot be read stays the reason, when nothing else was found
  const folders = found && !found.indexed ? found.modules.length : 0;
  if (!skins && !folders) return { ok: false, error: found ? "personal.error.empty" : byIndex.error };
  const id = idOf(url);
  const list = await listCatalogues();
  return {
    ok: true, address: addressOfCatalogue({ url, ref: parsed.repo.ref }), ...(parsed.repo.ref ? { ref: parsed.repo.ref } : {}), id, name: catalogueLabel(url).split("/").pop()!,
    offers: (found?.modules ?? []).filter(() => !found?.indexed).map((m) => ({ id: m.id, name: m.name, ...(m.version ? { version: m.version } : {}) })), installable: folders, refused: [], access: await accessState(url),
    alreadyAdded: list.some((c) => c.id === id), skins, modules: folders,
  };
}

export type AddResult = { ok: true; catalogue: PersonalCatalogue; offered: number; skins?: number; modules?: number } | { ok: false; error: string };

/**
 * Registers a catalogue. It must be readable and offer at least one module of its own. The code the owner pasted (`code`) is checked from memory first and SAVED ONLY NOW,
 * when the catalogue is valid; if the registration then fails, a code saved by this call and used by nothing else is removed again. The read-modify-write of the list is
 * one at a time, and the limit is checked inside it.
 */
export async function addCatalogue(input: string, name: string, actor: string, code?: string, understood = false): Promise<AddResult> {
  // The gesture of trust is checked HERE, on the server (ADR 0014): without it nothing is read, saved or added, whoever asks.
  if (understood !== true) return { ok: false, error: "personal.error.trust" };
  const checked = await checkSource(input, code);
  if (!checked.ok) return { ok: false, error: checked.error };
  if (checked.alreadyAdded) return { ok: false, error: "personal.error.exists" };
  if (checked.offers.length === 0 && checked.skins === 0 && checked.modules === 0) return { ok: false, error: "personal.error.empty" };
  const parsed = parseRepoUrl(input);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const url = plainUrl(parsed.repo.url);
  const catalogue: PersonalCatalogue = { id: checked.id, name: cleanName(name) || checked.name, url, ...(parsed.repo.ref ? { ref: parsed.repo.ref } : {}) };
  let savedHere = false;
  if (code?.trim()) {
    const saved = await saveAccessCode(url, code, actor);
    if (!saved.ok) return { ok: false, error: `access.error.${saved.error}` };
    savedHere = true;
  }
  // The gesture of trust is the one of the form that called this function (the sentence and the button of the owner): the source list is written by `addSource`.
  const added = await addSource({ url, name: catalogue.name, ...(parsed.repo.ref ? { ref: parsed.repo.ref } : {}) }, { trusted: understood === true, actor, coreVersion: getCoreVersion() });
  const result: AddResult = added.ok ? { ok: true, catalogue, offered: checked.offers.length, skins: checked.skins, modules: checked.modules } : { ok: false, error: added.error === "full" ? "personal.error.max" : added.error === "duplicate" ? "personal.error.exists" : "skins.error.url" };
  if (!result.ok) {
    if (savedHere && !(await repoStillUsed(url, catalogue.id))) await removeAccessCode(url, actor).catch(() => {});
    return result;
  }
  clearRecognizedCache();
  states().set(catalogue.id, { state: "configured", at: Date.now(), offered: checked.offers.length, refused: checked.refused });
  return result;
}

export async function renameCatalogue(id: string, name: string): Promise<boolean> {
  const next = cleanName(name);
  if (!next) return false;
  const target = (await listCatalogues()).find((c) => c.id === id);
  if (!target) return false;
  const done = await renameSource(target.url, next);
  if (done) clearRecognizedCache();
  return done;
}

/** The skins installed from this repository (they keep running when it is removed, like its modules). */
export async function installedSkinsFrom(c: Pick<PersonalCatalogue, "url">): Promise<string[]> {
  return (await readSkinRows().catch(() => [])).filter((r) => r.repo && sameRepo(r.repo, c.url)).map((r) => r.id).sort();
}

/** The installed modules that come from this repository (they keep running when the catalogue is removed). */
export async function installedFrom(c: Pick<PersonalCatalogue, "url">): Promise<string[]> {
  return (await prisma.module.findMany({ where: { source: "git" }, select: { id: true, repoUrl: true } })).filter((m) => sameRepo(m.repoUrl, c.url)).map((m) => m.id).sort();
}

/** Is this repository still used by a module, a skin, a list of module repositories or another catalogue? Then its access code stays. */
async function repoStillUsed(url: string, exceptCatalogue: string): Promise<boolean> {
  const target = accessTarget(url);
  if (!target) return true;
  const same = (other: string | null | undefined) => accessTarget(other)?.repo === target.repo && accessTarget(other)?.host === target.host;
  if ((await prisma.module.findMany({ where: { source: "git" }, select: { repoUrl: true } })).some((r) => same(r.repoUrl))) return true;
  if ((await listCatalogues()).some((c) => c.id !== exceptCatalogue && same(c.url))) return true;
  if ((await listSources().catch(() => [])).some((s) => same(s.url))) return true;
  return (await readSkinRows().catch(() => [])).some((r) => same(r.repo));
}

/**
 * Takes the catalogue off the list. NOTHING is uninstalled: modules already installed from it keep running, with their data, and STAY personal ("source removed": the
 * mark is written on each of them first, so an assistant still cannot update them). The access code of its repository goes too when nothing else on the site uses that
 * repository (the installed modules count: their updates need it).
 */
export async function removeCatalogue(id: string, actor: string): Promise<{ ok: boolean; keptModules: string[]; accessRemoved: boolean }> {
  const c = (await listCatalogues()).find((x) => x.id === id);
  if (!c) return { ok: false, keptModules: [], accessRemoved: false };
  const kept = await installedFrom(c);
  for (const moduleId of kept) await markPersonal(moduleId, c);
  const removed = await removeSource(c.url, { actor });
  if (!removed) return { ok: false, keptModules: [], accessRemoved: false };
  states().delete(id);
  clearRecognizedCache();
  let accessRemoved = false;
  if (!(await repoStillUsed(c.url, id)) && (await accessState(c.url)).state !== "none") accessRemoved = (await removeAccessCode(c.url, actor)).ok;
  return { ok: true, keptModules: kept, accessRemoved };
}

/** Reads every catalogue again now (the "Refresh" button): the memory of the index is dropped, the next read goes to git. */
export function refreshCatalogues(): void { clearRecognizedCache(); }
