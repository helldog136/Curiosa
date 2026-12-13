import crypto from "node:crypto";
import { prisma } from "@/core/db";

export type StoreRecord = { id: string; createdAt: Date; data: Record<string, unknown>; key: string | null };
export type StorePage = { items: StoreRecord[]; next: string | null };

export type Store = {
  add(collection: string, data: Record<string, unknown>, opts?: { key?: string | null }): Promise<string>;
  get(id: string): Promise<StoreRecord | null>;
  /** `key` absent = inchangée ; `key: null` l'efface. */
  update(id: string, data: Record<string, unknown>, opts?: { key?: string | null }): Promise<boolean>;
  list(collection: string, opts?: { limit?: number }): Promise<StoreRecord[]>;
  page(collection: string, opts?: { limit?: number; cursor?: string | null; order?: "desc" | "asc"; key?: string }): Promise<StorePage>;
  getByKey(collection: string, key: string): Promise<StoreRecord | null>;
  listByKey(collection: string, key: string, opts?: { limit?: number; cursor?: string | null }): Promise<StorePage>;
  addMany(collection: string, rows: { data: Record<string, unknown>; key?: string | null }[]): Promise<string[]>;
  generation(): Promise<number>;
  remove(id: string): Promise<void>;
  count(collection: string): Promise<number>;
  /**
   * Atomic insert-if-absent of the document named `id` in `collection`: `true` for the single caller that created it, `false` for every other
   * (it never overwrites). The new document starts at version 1. `value` is a plain object.
   */
  addIfAbsent(collection: string, id: string, value: Record<string, unknown>): Promise<boolean>;
  /** The document created by `addIfAbsent`, with its current version; `null` if absent. `id` is the name the module gave (collection-relative), never the internal row id. */
  getWithVersion(collection: string, id: string): Promise<VersionedRecord | null>;
  /**
   * Atomic compare-and-set: replaces the document only if its version is still `expectedVersion`. On success `{ ok: true, version }` (the new
   * version). Otherwise `{ ok: false, reason: "conflict", version }` (someone wrote first: reread, recompute, retry) or `{ ok: false, reason: "not-found" }`.
   */
  updateIf(collection: string, id: string, expectedVersion: number, value: Record<string, unknown>): Promise<UpdateIfResult>;
};

export type VersionedRecord = { id: string; createdAt: Date; value: Record<string, unknown>; version: number };
export type UpdateIfResult = { ok: true; version: number } | { ok: false; reason: "conflict"; version: number } | { ok: false; reason: "not-found" };

/** Plafonds durs (documentés dans docs/PLATFORM.md). */
export const STORE_LIST_DEFAULT = 100;
export const STORE_LIST_MAX = 10_000;
export const STORE_PAGE_DEFAULT = 100;
export const STORE_PAGE_MAX = 1_000;
export const STORE_KEY_MAX = 200;
export const STORE_ADD_MANY_MAX = 5_000;
const ADD_MANY_CHUNK = 500;

/** Réglage (par instance) qui porte le compteur de génération. */
export const generationKey = (instanceId: string) => `instance.${instanceId}.__storeGeneration`;

/**
 * Lit les compteurs de génération (lecture directe en base, sans le cache des réglages) de ces instances ; absent = 0.
 */
export async function readGenerations(instanceIds?: string[]): Promise<Map<string, number>> {
  const rows = await prisma.setting.findMany({
    where: instanceIds ? { key: { in: instanceIds.map(generationKey) }, locale: "" } : { key: { startsWith: "instance.", endsWith: ".__storeGeneration" }, locale: "" },
    select: { key: true, value: true },
  });
  const out = new Map<string, number>();
  for (const r of rows) {
    const id = /^instance\.(.+)\.__storeGeneration$/.exec(r.key)?.[1];
    let n = 0;
    try { n = Number(JSON.parse(r.value)); } catch { /* valeur illisible : 0 */ }
    if (id) out.set(id, Number.isSafeInteger(n) && n > 0 ? n : 0);
  }
  return out;
}

/**
 * Fait passer le compteur de génération de ces instances à `max(avant, actuel) + 1` : il ne recule jamais, même si une restauration
 * a remis une valeur plus ancienne. `before` = valeurs lues avant l'opération (qui a pu les effacer ou les remplacer).
 */
export async function bumpGenerations(instanceIds: string[], before: Map<string, number> = new Map()): Promise<void> {
  if (!instanceIds.length) return;
  const now = await readGenerations(instanceIds);
  for (const id of instanceIds) {
    const next = Math.max(before.get(id) ?? 0, now.get(id) ?? 0) + 1;
    const value = JSON.stringify(next);
    await prisma.setting.upsert({ where: { key_locale: { key: generationKey(id), locale: "" } }, create: { key: generationKey(id), locale: "", value }, update: { value } });
  }
}

/* ── curseur ─────────────────────────────────────────────────────────────── */

/** Curseur = base64url de « <createdAt ISO>|<id> » : stable même si des lignes sont ajoutées ou retirées entre deux pages. */
export const encodeCursor = (r: { createdAt: Date; id: string }) => Buffer.from(`${r.createdAt.toISOString()}|${r.id}`, "utf8").toString("base64url");

export function decodeCursor(cursor: string | null | undefined): { createdAt: Date; id: string } | null {
  if (typeof cursor !== "string" || !cursor || cursor.length > 400) return null;
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    const i = raw.indexOf("|");
    if (i < 1) return null;
    const createdAt = new Date(raw.slice(0, i));
    const id = raw.slice(i + 1);
    return Number.isNaN(createdAt.getTime()) || !id ? null : { createdAt, id };
  } catch { return null; }
}

const clampLimit = (limit: unknown, def: number, max: number) => {
  const n = typeof limit === "number" && Number.isFinite(limit) ? Math.floor(limit) : def;
  return Math.min(Math.max(n, 1), max);
};

function cleanKey(key: unknown): string | null {
  if (key === undefined || key === null || key === "") return null;
  if (typeof key !== "string" || key.length > STORE_KEY_MAX) throw new Error(`store: key must be a string of at most ${STORE_KEY_MAX} characters`);
  return key;
}

/** Identifiants croissants au sein d'un appel (l'ordre des ids = l'ordre des lignes), uniques entre appels. */
function idMaker() {
  const stamp = Date.now().toString(36);
  const salt = crypto.randomBytes(6).toString("hex");
  let n = 0;
  return () => `c${stamp}${(n++).toString(36).padStart(5, "0")}${salt}`;
}

const warned = new Set<string>();

/**
 * Per-document version of the conditional writes, kept INSIDE the stored JSON (no column, no migration: the backup formats and every existing row stay
 * as they are). Only documents made by `addIfAbsent` carry it; `parse` hides it from every read.
 */
const VERSION_FIELD = "__casVersion";
const CAS_PREFIX = "cas:";

function cleanName(what: string, v: unknown): string {
  if (typeof v !== "string" || !v || v.length > STORE_KEY_MAX) throw new Error(`store: ${what} must be a non-empty string of at most ${STORE_KEY_MAX} characters`);
  return v;
}

function versionedJson(value: unknown, version: number): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("store: the value must be a plain object");
  if (VERSION_FIELD in (value as object)) throw new Error(`store: the field name ${VERSION_FIELD} is reserved`);
  return JSON.stringify({ ...(value as object), [VERSION_FIELD]: version });
}

const KEY_INDEX = "ModuleRecord_instanceId_collection_key_idx";

/**
 * Lecture par clé. SQLite sans statistiques (jamais d'ANALYZE ici) préfère l'index (instanceId, collection, createdAt) pour éviter un tri, et PARCOURT alors toute
 * la collection pour une clé donnée (mesuré : 20 ms par appel à 50 000 lignes, contre moins de 1 ms par l'index de clé). On impose donc l'index de clé (INDEXED BY) ;
 * si l'index manquait, on retombe sur la requête Prisma ordinaire (correcte, plus lente).
 */
async function readByKey(instanceId: string, collection: string, key: string, order: "asc" | "desc", cursor: { createdAt: Date; id: string } | null, take: number) {
  const op = order === "desc" ? "<" : ">";
  const dir = order === "desc" ? "DESC" : "ASC";
  type Raw = { id: string; createdAt: bigint | number | Date; data: string; key: string | null };
  try {
    const args: unknown[] = [instanceId, collection, key];
    let cond = "";
    if (cursor) { const ms = cursor.createdAt.getTime(); cond = ` AND (createdAt ${op} ? OR (createdAt = ? AND id ${op} ?))`; args.push(ms, ms, cursor.id); }
    args.push(take);
    const rows = await prisma.$queryRawUnsafe<Raw[]>(`SELECT id, createdAt, data, key FROM "ModuleRecord" INDEXED BY "${KEY_INDEX}" WHERE instanceId = ? AND collection = ? AND key = ?${cond} ORDER BY createdAt ${dir}, id ${dir} LIMIT ?`, ...args);
    return rows.map((r) => ({ id: r.id, data: r.data, key: r.key, createdAt: r.createdAt instanceof Date ? r.createdAt : new Date(Number(r.createdAt)) }));
  } catch {
    const where: Record<string, unknown> = { instanceId, collection, key };
    if (cursor) where.OR = [{ createdAt: { [order === "desc" ? "lt" : "gt"]: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { [order === "desc" ? "lt" : "gt"]: cursor.id } }];
    return prisma.moduleRecord.findMany({ where: where as never, orderBy: [{ createdAt: order }, { id: order }], take });
  }
}

/**
 * SERVICE « stockage privé » — offert aux modules par le cœur (`ctx.api.store`).
 * Chaque instance de module a son propre espace (collections libres de documents JSON) : une
 * instance ne peut ni lire ni écrire celui d'une autre. Aucune connaissance du contenu stocké.
 */
export function createStore(instanceId: string): Store {
  type Row = { id: string; createdAt: Date; data: string; key: string | null };
  const parse = (r: Row): StoreRecord => {
    const data = JSON.parse(r.data);
    if (data && typeof data === "object" && VERSION_FIELD in data) delete data[VERSION_FIELD];
    return { id: r.id, createdAt: r.createdAt, data, key: r.key ?? null };
  };
  /** Row id of a conditional document: derived from a hash of the instance (the instance id itself is never written into it), the collection (length-prefixed: no ambiguity) and the name. */
  const instanceTag = crypto.createHash("sha256").update(instanceId).digest("hex").slice(0, 16);
  const casId = (collection: string, id: string) => `${CAS_PREFIX}${instanceTag}:${collection.length}:${collection}:${id}`;
  const versionOf = (data: string): number => { try { const n = Number(JSON.parse(data)?.[VERSION_FIELD]); return Number.isSafeInteger(n) && n > 0 ? n : 0; } catch { return 0; } };

  async function page(collection: string, opts: { limit?: number; cursor?: string | null; order?: "desc" | "asc"; key?: string } = {}): Promise<StorePage> {
    const limit = clampLimit(opts.limit, STORE_PAGE_DEFAULT, STORE_PAGE_MAX);
    const order = opts.order === "asc" ? "asc" : "desc";
    const c = opts.cursor ? decodeCursor(opts.cursor) : null;
    if (opts.cursor && !c) return { items: [], next: null };
    let rows: Row[];
    if (opts.key !== undefined) rows = await readByKey(instanceId, collection, opts.key, order, c, limit + 1);
    else {
      const where: Record<string, unknown> = { instanceId, collection };
      if (c) { const op = order === "desc" ? "lt" : "gt"; where.OR = [{ createdAt: { [op]: c.createdAt } }, { createdAt: c.createdAt, id: { [op]: c.id } }]; }
      rows = await prisma.moduleRecord.findMany({ where: where as never, orderBy: [{ createdAt: order }, { id: order }], take: limit + 1 });
    }
    const more = rows.length > limit;
    const kept = more ? rows.slice(0, limit) : rows;
    return { items: kept.map(parse), next: more && kept.length ? encodeCursor(kept[kept.length - 1]!) : null };
  }

  return {
    async add(collection, data, opts) {
      return (await prisma.moduleRecord.create({ data: { instanceId, collection, data: JSON.stringify(data), key: cleanKey(opts?.key) } })).id;
    },
    async get(id) {
      const r = await prisma.moduleRecord.findFirst({ where: { id, instanceId } });
      return r ? parse(r) : null;
    },
    async update(id, data, opts) {
      const patch: { data: string; key?: string | null } = { data: JSON.stringify(data) };
      if (opts && "key" in opts && opts.key !== undefined) patch.key = cleanKey(opts.key);
      if (id.startsWith(CAS_PREFIX)) {
        // A conditional document written through the plain update keeps counting: its version still moves, so a stale updateIf cannot slip through.
        if (!data || typeof data !== "object" || Array.isArray(data) || VERSION_FIELD in data) return false;
        const n = await prisma.$executeRawUnsafe(`UPDATE "ModuleRecord" SET data = json_set(?, '$.${VERSION_FIELD}', COALESCE(json_extract(data, '$.${VERSION_FIELD}'), 0) + 1) WHERE id = ? AND instanceId = ?`, patch.data, id, instanceId);
        if (n > 0 && "key" in patch) await prisma.moduleRecord.updateMany({ where: { id, instanceId }, data: { key: patch.key } });
        return n > 0;
      }
      return (await prisma.moduleRecord.updateMany({ where: { id, instanceId }, data: patch })).count > 0;
    },
    async list(collection, opts) {
      let limit = clampLimit(opts?.limit, STORE_LIST_DEFAULT, Number.MAX_SAFE_INTEGER);
      if (limit > STORE_LIST_MAX) {
        if (!warned.has(instanceId)) { warned.add(instanceId); console.warn(`[store] list(${collection}) asked for ${limit} rows: capped at ${STORE_LIST_MAX}. Use store.page() to read more.`); }
        limit = STORE_LIST_MAX;
      }
      const rows = await prisma.moduleRecord.findMany({ where: { instanceId, collection }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit });
      return rows.map(parse);
    },
    page,
    async getByKey(collection, key) {
      const r = (await readByKey(instanceId, collection, key, "asc", null, 1))[0];
      return r ? parse(r) : null;
    },
    listByKey(collection, key, opts) {
      return page(collection, { ...opts, key });
    },
    async addMany(collection, rows) {
      if (!Array.isArray(rows)) throw new Error("store: addMany expects an array");
      if (rows.length > STORE_ADD_MANY_MAX) throw new Error(`store: addMany accepts at most ${STORE_ADD_MANY_MAX} rows per call`);
      if (!rows.length) return [];
      // Tout est préparé (et validé) AVANT d'écrire : une ligne illisible ne laisse rien derrière elle.
      const next = idMaker();
      const createdAt = new Date();
      const prepared = rows.map((r) => ({ id: next(), instanceId, collection, data: JSON.stringify(r.data), key: cleanKey(r.key), createdAt }));
      const ops = [];
      for (let i = 0; i < prepared.length; i += ADD_MANY_CHUNK) ops.push(prisma.moduleRecord.createMany({ data: prepared.slice(i, i + ADD_MANY_CHUNK) }));
      await prisma.$transaction(ops);
      return prepared.map((r) => r.id);
    },
    async addIfAbsent(collection, id, value) {
      const rowId = casId(cleanName("collection", collection), cleanName("id", id));
      const json = versionedJson(value, 1);
      // One statement: the primary key decides the single winner, whatever the number of processes.
      const n = await prisma.$executeRawUnsafe(`INSERT INTO "ModuleRecord" (id, instanceId, collection, data, createdAt, key) VALUES (?, ?, ?, ?, ?, NULL) ON CONFLICT(id) DO NOTHING`, rowId, instanceId, collection, json, Date.now());
      return n > 0;
    },
    async getWithVersion(collection, id) {
      const logical = cleanName("id", id);
      const r = await prisma.moduleRecord.findFirst({ where: { id: casId(cleanName("collection", collection), logical), instanceId } });
      if (!r) return null;
      return { id: logical, createdAt: r.createdAt, value: parse(r).data, version: versionOf(r.data) };
    },
    async updateIf(collection, id, expectedVersion, value) {
      const rowId = casId(cleanName("collection", collection), cleanName("id", id));
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw new Error("store: expectedVersion must be a positive integer");
      const json = versionedJson(value, expectedVersion + 1);
      // One statement: the version test and the write cannot be separated by another writer.
      const n = await prisma.$executeRawUnsafe(`UPDATE "ModuleRecord" SET data = ? WHERE id = ? AND instanceId = ? AND json_extract(data, '$.${VERSION_FIELD}') = ?`, json, rowId, instanceId, expectedVersion);
      if (n > 0) return { ok: true, version: expectedVersion + 1 };
      const cur = await prisma.moduleRecord.findFirst({ where: { id: rowId, instanceId }, select: { data: true } });
      return cur ? { ok: false, reason: "conflict", version: versionOf(cur.data) } : { ok: false, reason: "not-found" };
    },
    async generation() {
      return (await readGenerations([instanceId])).get(instanceId) ?? 0;
    },
    async remove(id) {
      await prisma.moduleRecord.deleteMany({ where: { id, instanceId } });
    },
    count(collection) {
      return prisma.moduleRecord.count({ where: { instanceId, collection } });
    },
  };
}
