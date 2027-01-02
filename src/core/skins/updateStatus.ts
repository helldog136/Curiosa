/**
 * SKIN UPDATE REPORT (T-096 lot 1). Detection only: nothing is ever installed here.
 *
 * Every 6 hours the existing update timer (updates/scheduler.ts) calls `runSkinsCheck`. It re-reads the skins catalogue (fresh), then looks at every installed
 * skin (site AND overlay) and saves one line per skin in a setting (same storage as the modules report). Everything else (dashboard, menu badge) reads the saved
 * report with `peekSkinsReport`, which never touches the network.
 *
 *   - catalogue skins   compared with their catalogue entry (one catalogue read for all of them);
 *   - personal skins    `checkUpdate` (git tags / head), one at a time, at most MAX_REPO_CHECKS per run (the least recently checked first);
 *                       a skin whose access code must be entered again is not asked (marked `stale`);
 *   - skins from a file nothing to compare with: status "file".
 *
 * A failure NEVER overwrites the last good state of a skin: it keeps it and only sets `stale` (and `checkedAt` stays the date of the last good check).
 * A skin never checked successfully is "unchecked".
 */
import { prisma } from "../db";
import { accessState } from "../gitAccess";
import { getCoreVersion } from "../modules/compat";
import { readSkinCatalogue, type SkinCatalogueEntry } from "./catalogue";
import { readRows, type SkinRow } from "./registry";
import { classify, versionSignal, type UpdateLevel } from "./semver";
import { checkUpdate, type UpdateCheck } from "./service";
import { sameRepoUrl } from "./source";

/** Most skins asked one by one (git) in a single run: the others wait for the next run, the oldest check first. */
export const MAX_REPO_CHECKS = 12;

export type SkinUpdateStatus = "up-to-date" | "update" | "needsCore" | "unchecked" | "file";

export type SkinUpdateLine = {
  id: string;
  /** Site skin or overlay skin. */
  kind: "site" | "overlay";
  status: SkinUpdateStatus;
  /** Version (or tag) on offer, for "update" and "needsCore". */
  target?: string;
  level?: UpdateLevel;
  /** Core version needed by the new version, for "needsCore". */
  needsCore?: string;
  /** Date (ms) of the last SUCCESSFUL check, null when there never was one. */
  checkedAt: number | null;
  /** The last attempt failed (or was skipped): `status` is what the last good check said. */
  stale: boolean;
  /** What was installed when this line was written: a line is dropped as soon as the installed skin is no longer that one. */
  at: { version: string; ref: string | null };
};

export type SkinsReport = { checkedAt: number; skins: SkinUpdateLine[] };

const REPORT_KEY = "updates.skinsReport";

function validLine(l: unknown): l is SkinUpdateLine {
  const o = l as SkinUpdateLine | null;
  return !!o && typeof o === "object" && typeof o.id === "string" && (o.kind === "site" || o.kind === "overlay") && typeof o.status === "string"
    && (o.checkedAt === null || typeof o.checkedAt === "number") && !!o.at && typeof o.at.version === "string";
}
function validReport(v: unknown): v is SkinsReport {
  const r = v as SkinsReport | null;
  return !!r && typeof r === "object" && typeof r.checkedAt === "number" && Array.isArray(r.skins) && r.skins.every(validLine);
}

/** The last saved report, however old, or null. Never throws, never touches the network. */
export async function readSavedSkinsReport(): Promise<SkinsReport | null> {
  try {
    const row = await prisma.setting.findUnique({ where: { key_locale: { key: REPORT_KEY, locale: "" } } });
    const v = row ? JSON.parse(row.value) : null;
    return validReport(v) ? v : null;
  } catch { return null; }
}

async function saveSkinsReport(report: SkinsReport): Promise<void> {
  const json = JSON.stringify(report);
  await prisma.setting.upsert({ where: { key_locale: { key: REPORT_KEY, locale: "" } }, create: { key: REPORT_KEY, locale: "", value: json }, update: { value: json } }).catch(() => {});
}

const here = (row: SkinRow) => ({ version: row.version, ref: row.ref });
const sameAt = (l: SkinUpdateLine, row: SkinRow) => l.at.version === row.version && l.at.ref === row.ref;
const kindOf = (row: SkinRow): "site" | "overlay" => (row.kind === "overlay" ? "overlay" : "site");

/** Matches the catalogue rule of `checkUpdate`: official entry, same repository and folder. */
function entryOf(row: SkinRow, entries: readonly SkinCatalogueEntry[]): SkinCatalogueEntry | undefined {
  return entries.find((e) => e.id === row.id && e.origin === "official" && sameRepoUrl(e.repo, row.repo) && (e.subdir ?? null) === row.subdir);
}

/** What a catalogue entry says about an installed skin (same comparison as `listCatalogue` and `checkUpdate`). */
function fromEntry(row: SkinRow, e: SkinCatalogueEntry): Pick<SkinUpdateLine, "status" | "target" | "level" | "needsCore"> {
  const available = (!!e.version && versionSignal(row.version, e.version) === "newer") || (!e.version && !!e.ref && e.ref !== row.ref);
  if (!available) return { status: "up-to-date" };
  const target = e.version ?? e.ref;
  const level = e.version ? classify(row.version, e.version) ?? undefined : undefined;
  return e.needsNewerCore ? { status: "needsCore", target, needsCore: e.needsNewerCore, ...(level ? { level } : {}) } : { status: "update", target, ...(level ? { level } : {}) };
}

function fromCheck(c: UpdateCheck): Pick<SkinUpdateLine, "status" | "target" | "level" | "needsCore"> {
  if (!c.available) return { status: "up-to-date" };
  if (c.needsCore) return { status: "needsCore", ...(c.target ? { target: c.target } : {}), needsCore: c.needsCore, ...(c.level ? { level: c.level } : {}) };
  return { status: "update", ...(c.target ? { target: c.target } : {}), ...(c.level ? { level: c.level } : {}) };
}

export type SkinsCheckOptions = {
  /** (0.72.0) "Check now": the repositories the owner added are read again whatever the age of their last scan (the timer reads a scan older than two minutes again, never one younger). */
  forceSources?: boolean;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Tests: replaces `checkUpdate`. */
  checkOne?: (id: string) => Promise<UpdateCheck>;
  /** Tests: replaces the saved access state of a repository. */
  accessOf?: (url: string) => Promise<{ state: string }>;
};

let running: Promise<SkinsReport> | null = null;

/**
 * One complete check of the installed skins; saves and returns the report. Never throws (a failure keeps the previous lines); never installs anything.
 * Two overlapping calls share the same run.
 */
export function runSkinsCheck(opts: SkinsCheckOptions = {}): Promise<SkinsReport> {
  return (running ??= check(opts).finally(() => { running = null; }));
}

async function check(opts: SkinsCheckOptions): Promise<SkinsReport> {
  const now = opts.now ?? Date.now;
  const at = now();
  const saved = await readSavedSkinsReport();
  const rows = await readRows();
  const before = new Map((saved?.skins ?? []).map((l) => [l.id, l] as const));
  const lines = new Map<string, SkinUpdateLine>();
  if (opts.forceSources) await (await import("../gitSources")).scanSources(getCoreVersion(), { force: true }).catch(() => { /* a source that cannot be read keeps its last result */ });

  /** The line kept from the last good check when it still describes this installed skin, else a skin never checked. */
  const kept = (row: SkinRow): SkinUpdateLine => {
    const old = before.get(row.id);
    return old && sameAt(old, row) ? { ...old, kind: kindOf(row), stale: true } : { id: row.id, kind: kindOf(row), status: "unchecked", checkedAt: null, stale: true, at: here(row) };
  };
  const good = (row: SkinRow, r: Pick<SkinUpdateLine, "status" | "target" | "level" | "needsCore">): SkinUpdateLine => ({ id: row.id, kind: kindOf(row), ...r, checkedAt: at, stale: false, at: here(row) });

  for (const row of rows) if (row.upload) lines.set(row.id, { id: row.id, kind: kindOf(row), status: "file", checkedAt: at, stale: false, at: here(row) });

  const rest = rows.filter((r) => !r.upload);
  let cat: Awaited<ReturnType<typeof readSkinCatalogue>> | null = null;
  try { cat = await readSkinCatalogue({ coreVersion: getCoreVersion(), fresh: true, fetchImpl: opts.fetchImpl, now }); } catch { cat = null; }
  // A copy served from the disk (the repository did not answer) is not a check: the last good lines stay as they are.
  const catalogueOk = !!cat && cat.source === "repository";

  const personal: SkinRow[] = [];
  for (const row of rest) {
    const e = catalogueOk ? entryOf(row, cat!.entries) : undefined;
    if (e) lines.set(row.id, good(row, fromEntry(row, e)));
    else if (!catalogueOk && row.source === "catalogue") lines.set(row.id, kept(row));
    else personal.push(row);
  }

  // One at a time, the least recently checked first, at most MAX_REPO_CHECKS.
  const checkOne = opts.checkOne ?? ((id: string) => checkUpdate(id));
  const accessOf = opts.accessOf ?? ((url: string) => accessState(url));
  const queue = [...personal].sort((a, b) => (before.get(a.id)?.checkedAt ?? 0) - (before.get(b.id)?.checkedAt ?? 0)).slice(0, MAX_REPO_CHECKS);
  const asked = new Set(queue.map((r) => r.id));
  for (const row of queue) {
    try {
      if (row.repo && (await accessOf(row.repo)).state === "reenter") { lines.set(row.id, kept(row)); continue; }
      const c = await checkOne(row.id);
      lines.set(row.id, c.upload ? { id: row.id, kind: kindOf(row), status: "file", checkedAt: at, stale: false, at: here(row) } : c.failed || c.access ? kept(row) : good(row, fromCheck(c)));
    } catch { lines.set(row.id, kept(row)); }
  }
  for (const row of personal) if (!asked.has(row.id)) lines.set(row.id, kept(row));

  const report: SkinsReport = { checkedAt: at, skins: rows.map((r) => lines.get(r.id)!).filter(Boolean).sort((a, b) => (a.id < b.id ? -1 : 1)) };
  await saveSkinsReport(report);
  return report;
}

/**
 * The saved report as it is now, WITHOUT the network: a skin that is no longer installed is left out, and a line written for another version than the installed one
 * (the skin was updated since) is shown "unchecked" instead of offering what is already installed. Null when no check has run yet.
 */
export async function peekSkinsReport(): Promise<SkinsReport | null> {
  const saved = await readSavedSkinsReport();
  if (!saved) return null;
  const rows = await readRows().catch((): SkinRow[] => []);
  const byId = new Map(saved.skins.map((l) => [l.id, l] as const));
  const skins = rows.map((row): SkinUpdateLine => {
    const l = byId.get(row.id);
    if (!l) return { id: row.id, kind: kindOf(row), status: row.upload ? "file" : "unchecked", checkedAt: null, stale: !row.upload, at: here(row) };
    return sameAt(l, row) ? l : { id: row.id, kind: kindOf(row), status: row.upload ? "file" : "unchecked", checkedAt: null, stale: !row.upload, at: here(row) };
  }).sort((a, b) => (a.id < b.id ? -1 : 1));
  return { checkedAt: saved.checkedAt, skins };
}

/**
 * After an update made from the admin: the saved line of that skin says "up to date" for the version now installed (what was just installed is what the check offered),
 * so the page does not write "not checked" next to a skin that was updated a second ago. The date of the last good check does not change. Nothing happens without a report.
 */
export async function noteSkinUpdated(id: string): Promise<void> {
  const saved = await readSavedSkinsReport();
  if (!saved) return;
  const row = (await readRows().catch((): SkinRow[] => [])).find((r) => r.id === id);
  const old = saved.skins.find((l) => l.id === id);
  if (!row || !old) return;
  const next: SkinUpdateLine = { id, kind: kindOf(row), status: "up-to-date", checkedAt: old.checkedAt ?? saved.checkedAt, stale: false, at: here(row) };
  await saveSkinsReport({ ...saved, skins: saved.skins.map((l) => (l.id === id ? next : l)) });
}

/** Raw lines of a report that say "update" (an installed skin is NOT checked here: for the number shown to a person use `skinUpdatesNow` or `updateOffers`). */
export const skinUpdatesCount = (report: SkinsReport | null): number => report?.skins.filter((l) => l.status === "update").length ?? 0;

export type UpdateOffer = { id: string; kind: "site" | "overlay"; name: string; from: string; to: string; level?: UpdateLevel };

/**
 * THE ONE SOURCE of "what can be updated now" (T-096 lot 5): the same set of rows for the state bar, the badge of the menu, the answer of "Check now" and the table.
 * An offer needs a line of the report that says "update" AND an installed skin of that id (site or overlay) that was not added from a file. A line of the report with
 * no skin in `rows` is returned in `unknown`, so the screen can name it instead of counting it silently.
 */
export function updateOffers(report: SkinsReport | null, rows: readonly { id: string; kind: "site" | "overlay"; name: string; version: string; upload?: unknown }[]): { offers: UpdateOffer[]; unknown: string[] } {
  const byId = new Map(rows.map((r) => [r.id, r] as const));
  const offers: UpdateOffer[] = [];
  const unknown: string[] = [];
  for (const l of report?.skins ?? []) {
    if (l.status !== "update") continue;
    const row = byId.get(l.id);
    if (!row) { unknown.push(l.id); continue; }
    if (row.upload) continue;
    offers.push({ id: l.id, kind: row.kind, name: row.name, from: row.version, to: l.target ?? "", ...(l.level ? { level: l.level } : {}) });
  }
  return { offers, unknown };
}

/** How many updates can be applied now: the saved report read through `updateOffers` against the installed skins (site and overlay), the SAME rows as the table. Never touches the network. */
export async function skinUpdatesNow(): Promise<number> {
  const report = await peekSkinsReport().catch(() => null);
  if (!report) return 0;
  const rows = (await readRows().catch(() => [])).map((r) => ({ id: r.id, kind: r.kind ?? ("site" as const), name: r.id, version: r.version, ...(r.upload ? { upload: r.upload } : {}) })); // the saved rows only: no skin folder is read on every page of the panel
  return updateOffers(report, rows).offers.length;
}

/** The count shown to this person: the same right as the page that installs (`core:modules.install`), else 0. Same rows as the table (`skinUpdatesNow`). */
export async function skinUpdatesBadge(canInstall: boolean): Promise<number> {
  return canInstall ? skinUpdatesNow() : 0;
}
