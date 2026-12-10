import { getSetting, setSetting } from "../settings";
import { prisma } from "../db";
import { findCatalogueEntry, getCatalogue, type CatalogueEntry } from "./catalogue";
import { sameRepo } from "./installer";
import { getRecognizedDetailed, resolveIndexRepo } from "./recognized";

/**
 * (core 0.59.0) Modules in beta (docs/adr/0012-modules-in-beta.md).
 *
 * Every catalogue lists its modules in beta in a separate file (`catalogue/beta-index.json`, read by recognized.ts and personalCatalogues.ts): an older core never reads it. Here:
 *   - the CHANNEL is written on the installed module (setting `modules.beta`, by module id) when it is installed as a beta. It stays when the module leaves the beta,
 *     so that change is told to the owner (`graduated`), never done in silence;
 *   - `betaIndex` says which installed modules count as beta: the marked ones, plus any module whose catalogue entry is a beta today (installed from its address, or a
 *     stable module that went back to beta). Any catalogue may list betas: the official one, a personal one, the extra index. FAIL-CLOSED: null when the marks cannot
 *     be read (every caller then treats every module as beta), and, per catalogue, an unmarked module of a catalogue that cannot be read now counts as beta.
 * A module that counts as beta is never part of "Update all", never updated by an assistant, never pulled by a cascade: only a click of a person on that very module.
 */
const MARKS_KEY = "modules.beta";
const ID_RE = /^[a-z][a-z0-9-]{1,39}$/;
type Marks = Record<string, { version: string }>;

const G = globalThis as Record<symbol, unknown>;
const LOCK = Symbol.for("curiosa.betaChannel.lock");
/** Read-modify-write of the marks: one at a time, whatever bundle asks. */
async function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = (G[LOCK] as Promise<void> | undefined) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((resolve) => { release = resolve; });
  G[LOCK] = prev.then(() => mine);
  await prev;
  try { return await fn(); } finally { release(); }
}

async function readMarks(): Promise<Marks> {
  const raw = await getSetting<unknown>(MARKS_KEY);
  const out: Marks = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [id, m] of Object.entries(raw as Record<string, unknown>)) {
      const version = (m as { version?: unknown } | null)?.version;
      if (ID_RE.test(id)) out[id] = { version: typeof version === "string" ? version.slice(0, 40) : "" };
    }
  }
  return out;
}

/** Writes "this module was installed as a beta" on the module (by id). */
export async function markBeta(moduleId: string, version = ""): Promise<void> {
  await withLock(async () => { const marks = await readMarks(); marks[moduleId] = { version: version.slice(0, 40) }; await setSetting(MARKS_KEY, marks); });
}

export async function unmarkBeta(moduleId: string): Promise<void> {
  await withLock(async () => { const marks = await readMarks(); if (!(moduleId in marks)) return; delete marks[moduleId]; await setSetting(MARKS_KEY, marks); });
}

/** The marks of all modules: null when they cannot be read. */
export async function betaMarks(): Promise<Marks | null> {
  try { return await readMarks(); } catch { return null; }
}

/** "beta": still in beta. "graduated": installed as a beta, and the catalogue now lists it as stable (to tell the owner, once, until the module is updated by hand). */
export type BetaState = "beta" | "graduated";
export type BetaIndex = { stateOf(id: string): BetaState | null; has(id: string): boolean };

/**
 * Which installed modules count as beta, and which left the beta. FAIL-CLOSED, PER CATALOGUE: a catalogue that could not be read at this reading (the official one with no
 * kept copy, a personal one, the extra index) has an unknown channel, so every unmarked module that comes from it counts as beta; the other catalogues are not affected.
 * Where a module comes from: the official repository address, the address or the mark of a personal catalogue; a module that matches no catalogue (installed from an
 * address) counts as unknown only while the extra index (MODULES_INDEX_URL) cannot be read, since it may have come from there. Null when the marks cannot be read.
 */
export async function betaIndex(opts: { catalogue?: CatalogueEntry[] } = {}): Promise<BetaIndex | null> {
  try {
    const marks = await readMarks();
    const market = opts.catalogue ?? (await getCatalogue({ withBeta: true }));
    const channel = new Map(market.map((e) => [e.id, e.channel] as const));
    const unknown = opts.catalogue ? new Set<string>() : await unknownChannel();
    if (!unknown) return null;
    const stateOf = (id: string): BetaState | null => {
      const now = channel.get(id);
      if (now === "beta") return "beta";
      if (id in marks) return now === "stable" ? "graduated" : "beta";
      return unknown.has(id) ? "beta" : null;
    };
    return { stateOf, has: (id) => stateOf(id) !== null };
  } catch { return null; }
}

/** The installed modules whose catalogue could not be read now (see betaIndex). Null when that cannot be told. */
async function unknownChannel(): Promise<Set<string> | null> {
  const read = await getRecognizedDetailed();
  const unread = read.unread ?? {};
  // The official catalogue cannot be reached (no kept copy), or its beta file could not be read (anything but "absent").
  const officialDown = read.source === "none" || !!unread.officialBeta;
  if (!officialDown && !unread.extra && !unread.personal?.length && !unread.personalAll) return new Set();
  const P = await import("./personalCatalogues");
  const [rows, list, pmarks] = [await prisma.module.findMany({ select: { id: true, repoUrl: true } }), await P.listCatalogues(), await P.personalMarks()];
  if (!pmarks) return null;
  const official = resolveIndexRepo();
  const down = new Set(unread.personalAll ? list.map((c) => c.id) : unread.personal ?? []);
  const out = new Set<string>();
  for (const r of rows) {
    const fromOfficial = !!official && sameRepo(r.repoUrl, official);
    const cat = pmarks[r.id]?.catalogue ?? list.find((c) => sameRepo(r.repoUrl, c.url))?.id;
    if (fromOfficial ? officialDown : cat ? down.has(cat) : !!unread.extra) out.add(r.id);
  }
  return out;
}

/** Of these ids, the ones "Update all" (and an assistant) may touch: never a module that counts as beta, and none at all if that cannot be told (fail-closed). */
export async function withoutBeta(ids: string[]): Promise<string[]> {
  const index = await betaIndex();
  if (!index) return [];
  return ids.filter((id) => !index.has(id));
}

/** After a manual update: a module whose catalogue entry is stable now loses its beta mark (the owner saw the change on the update line). */
export async function settleBetaMark(moduleId: string): Promise<void> {
  const entry = await findCatalogueEntry(moduleId).catch(() => undefined);
  if (entry?.channel === "stable") await unmarkBeta(moduleId).catch(() => { /* kept: the line says "out of beta" once more */ });
}
