import { getSetting, setSetting } from "../settings";
import { prisma } from "../db";
import { catalogueUnreachable, findCatalogueEntry, getCatalogue, type CatalogueEntry } from "./catalogue";
import { sameRepo } from "./installer";
import { resolveIndexRepo } from "./recognized";

/**
 * (core 0.59.0) Modules in beta (docs/adr/0012-modules-in-beta.md).
 *
 * The official catalogue lists its modules in beta in a separate file (`catalogue/beta-index.json`, read by recognized.ts): an older core never reads it. Here:
 *   - the CHANNEL is written on the installed module (setting `modules.beta`, by module id) when it is installed as a beta. It stays when the module leaves the beta,
 *     so that change is told to the owner (`graduated`), never done in silence;
 *   - `betaIndex` says which installed modules count as beta: the marked ones, plus any module whose catalogue entry is a beta today (installed from its address, or a
 *     stable module that went back to beta). FAIL-CLOSED: null when the marks cannot be read, and every caller then treats every module as beta. When the catalogue
 *     cannot be reached (no answer and no kept copy), the channel of an unmarked module that comes from the official catalogue repository (installed from its
 *     address, or restored) is unknown: it counts as beta. A module of any other repository can never be an official beta.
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

/** Which installed modules count as beta, and which left the beta. FAIL-CLOSED: null when the marks or the catalogue cannot be read. */
export async function betaIndex(opts: { catalogue?: CatalogueEntry[] } = {}): Promise<BetaIndex | null> {
  try {
    const marks = await readMarks();
    // Unreachable catalogue: an unmarked module of the official repository might be a beta. Unknown channel = beta (callers refuse).
    if (!opts.catalogue && (await catalogueUnreachable())) {
      const official = resolveIndexRepo();
      const rows = await prisma.module.findMany({ select: { id: true, repoUrl: true } });
      const unknown = new Set(rows.filter((r) => !!official && sameRepo(r.repoUrl, official)).map((r) => r.id));
      const stateOf = (id: string): BetaState | null => (id in marks || unknown.has(id) ? "beta" : null);
      return { stateOf, has: (id) => stateOf(id) !== null };
    }
    const market = opts.catalogue ?? (await getCatalogue({ withBeta: true }));
    const channel = new Map(market.map((e) => [e.id, e.channel] as const));
    const stateOf = (id: string): BetaState | null => {
      const now = channel.get(id);
      if (now === "beta") return "beta";
      if (id in marks) return now === "stable" ? "graduated" : "beta";
      return null;
    };
    return { stateOf, has: (id) => stateOf(id) !== null };
  } catch { return null; }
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
