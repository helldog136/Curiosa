import fs from "node:fs";
import path from "node:path";
import { FONTS_DIR, UPLOADS_DIR } from "@/core/config";
import { uploadFileName } from "@/core/fonts/registry";
import { listUploads } from "@/core/fonts/uploads";
import { prisma } from "@/core/db";
import { getCatalogue, moduleOrigin } from "@/core/modules/catalogue";
import { personalIndex } from "@/core/modules/personalCatalogues";
import { buildContext } from "@/core/modules/context";
import { getActiveInstances, listModuleRows, loadModule } from "@/core/modules/registry";
import { localized } from "@/core/modules/types";
import { UPLOAD_NAME_RE } from "@/core/services/uploads";
import { getSiteConfig } from "@/core/settings";
import { FULL_POWERS_KEY } from "@/core/services/mcp/fullPowers";
import { ACK_KEY, BASELINE_KEY } from "@/core/services/mcp/rightAck";
import { readVersion } from "@/core/updates/service";
import { encryptBackupAsync } from "./crypto";
import { runAsync, sha256Steps, tick, type Steps } from "./steps";
import { backupFilename, DATA_FILES, FORMAT, FORMAT_VERSION, fileOf, jsonFile, type BackupManifest, type BackupModule } from "./format";
import { readmeText } from "./readme";
import { currentSchemaVersion } from "./schema";
import { createTarGzAsync, isSafeArchivePath, type TarFile } from "./tar";
import { opStep } from "../operations/tracker";
import { AUTO_SETTING_KEYS } from "./auto/config";
import { backupSkins } from "@/core/skins/restore";
import { toBackupRows } from "@/core/overlays/backup";

/** Réglages qui n'ont aucun sens après une restauration (état de la dernière vérification de version). */
const VOLATILE_SETTINGS = new Set(["updates.latest", "updates.checkedAt", "updates.error", "rawg.toCheck", "security.lastRestoreAt", FULL_POWERS_KEY, ACK_KEY, BASELINE_KEY, ...AUTO_SETTING_KEYS]); // journaux et caches : ils se reconstituent tout seuls
const MAX_MODULE_FILE = 5 * 1024 * 1024;
const MAX_MODULE_FILES = 50;
const safeSegment = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 80) || "x";

const q = (v: unknown) => JSON.stringify(String(v ?? "")); // chaîne JSON = chaîne YAML valide

/** Une entrée, en Markdown avec un en-tête (« front matter ») : lisible dans n'importe quel éditeur. */
export function entryMarkdown(e: { status: string; publishedAt: Date | null; expiresAt: Date | null; cover: string | null; url: string | null; code: string | null; tags: string; featured: boolean; fields: string; sourceLocale: string }, t: { locale: string; slug: string; title: string; summary: string; body: string }): string {
  const parse = (raw: string, fallback: unknown) => { try { return JSON.parse(raw); } catch { return fallback; } };
  const head = [
    `title: ${q(t.title)}`, `language: ${q(t.locale)}`, `slug: ${q(t.slug)}`, `status: ${q(e.status)}`,
    `published: ${e.publishedAt ? q(e.publishedAt.toISOString()) : "null"}`, e.expiresAt ? `expires: ${q(e.expiresAt.toISOString())}` : null,
    e.url ? `link: ${q(e.url)}` : null, e.code ? `code: ${q(e.code)}` : null, e.cover ? `image: ${q(e.cover)}` : null,
    `tags: ${JSON.stringify(parse(e.tags, []))}`, e.featured ? "featured: true" : null,
    Object.keys(parse(e.fields, {}) as object).length ? `fields: ${JSON.stringify(parse(e.fields, {}))}` : null,
    t.summary ? `summary: ${q(t.summary)}` : null,
  ].filter(Boolean);
  return `---\n${head.join("\n")}\n---\n\n${t.body}\n`;
}

export type BackupResult = { buffer: Buffer; filename: string; manifest: BackupManifest; plain: Buffer };

/**
 * Crée la sauvegarde complète : le cœur (utilisateurs, réglages, instances, entrées, redirections, images) ET les données de
 * tous les modules installés (leur stockage, leurs réglages, leurs fichiers lisibles). Chiffrée par le mot de passe donné.
 */
export async function createBackup(password: string, opts: { now?: Date; iterations?: number } = {}): Promise<BackupResult> {
  opStep("collect");
  const now = opts.now ?? new Date();
  const config = await getSiteConfig();
  const [users, settings, moduleRows, instances, instanceTranslations, entries, entryTranslations, redirects, retired, roles, userRoles, uploadFiles, overlayPages] = await Promise.all([
    prisma.user.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.setting.findMany({ orderBy: [{ key: "asc" }, { locale: "asc" }] }),
    listModuleRows(),
    prisma.moduleInstance.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.instanceTranslation.findMany({ orderBy: [{ instanceId: "asc" }, { locale: "asc" }] }),
    prisma.entry.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.entryTranslation.findMany({ orderBy: [{ entryId: "asc" }, { locale: "asc" }] }),
    prisma.redirect.findMany({ orderBy: { path: "asc" } }),
    prisma.retiredInstance.findMany({ orderBy: [{ retiredAt: "asc" }, { id: "asc" }] }),
    prisma.role.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
    prisma.userRole.findMany({ orderBy: [{ userId: "asc" }, { roleId: "asc" }] }),
    // Seulement les fichiers revendiqués par un module (propriétaire connu) : les envois « en attente » expirent seuls.
    prisma.uploadFile.findMany({ where: { ownerInstance: { not: null } }, orderBy: { name: "asc" } }),
    // Pages d'overlay (20 au plus) : l'adresse secrète est dans le fichier chiffré, pour que les adresses collées dans OBS survivent à une restauration.
    prisma.overlayPage.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 20 }),
  ]);

  const keyOf = new Map(instances.map((i) => [i.id, i.key]));
  const records = await readRecords(keyOf);
  const market = await getCatalogue().catch(() => []);
  const modules: BackupModule[] = [];
  // A module from a personal catalogue is written as "custom" (even once its catalogue is removed); if that cannot be told, all of them are: a restore then asks first.
  const personal = await personalIndex();
  for (const row of moduleRows) {
    const loaded = await loadModule(row);
    modules.push({
      id: row.id, source: row.source as BackupModule["source"], version: row.version, repoUrl: row.repoUrl, ref: row.ref, subdir: row.subdir, commit: row.commit,
      origin: !personal || personal.has(row) ? "custom" : moduleOrigin(row, market), name: loaded ? localized(loaded.manifest.name, "en", "en") : row.id,
    });
  }

  const skins = await backupSkins();

  const files: TarFile[] = [
    jsonFile(DATA_FILES.users, users),
    jsonFile(DATA_FILES.settings, settings.filter((s) => !VOLATILE_SETTINGS.has(s.key)).map((s) => ({ ...s, value: safeParse(s.value) }))),
    jsonFile(DATA_FILES.modules, modules),
    jsonFile(DATA_FILES.instances, instances),
    jsonFile(DATA_FILES.instanceTranslations, instanceTranslations),
    jsonFile(DATA_FILES.entries, entries),
    jsonFile(DATA_FILES.entryTranslations, entryTranslations),
    jsonFile(DATA_FILES.redirects, redirects),
    fileOf(DATA_FILES.records, records.raw),
    // Données gardées de modules ou d'instances retirés : la sauvegarde reste complète (le bloc est écrit en JSON lisible, pas en texte échappé).
    jsonFile(DATA_FILES.retired, retired.map((r) => ({ ...r, payload: safeParse(r.payload) }))),
    // Rôles (droits en liste JSON lisible) et affectations.
    jsonFile(DATA_FILES.roles, roles.map((r) => ({ ...r, rights: safeParse(r.rights) }))),
    jsonFile(DATA_FILES.userRoles, userRoles),
    // Qui possède quel fichier envoyé (modules à permission « files ») : la restauration remet le propriétaire avec le fichier.
    jsonFile(DATA_FILES.uploadFiles, uploadFiles),
    jsonFile(DATA_FILES.overlayPages, toBackupRows(overlayPages)),
  ];

  // ── Copie lisible ───────────────────────────────────────────────────────────
  opStep("readable");
  const viewByKey = new Map((await getActiveInstances()).map((a) => [a.instance.key, a]));
  const entryById = new Map(entries.map((e) => [e.id, e]));
  let n = 0;
  for (const t of entryTranslations) {
    if (++n % 200 === 0) await tick(); // la boucle d'événements respire (des milliers d'entrées)
    const e = entryById.get(t.entryId);
    const key = keyOf.get(t.instanceId);
    if (!e || !key) continue;
    files.push(fileOf(`readable/${safeSegment(key)}/${safeSegment(t.slug)}.${safeSegment(t.locale)}.md`, entryMarkdown(e, t)));
  }
  for (const [id, content] of records.readable) {
    const [key, collection] = id.split("\u0000");
    files.push(fileOf(`readable/modules/${safeSegment(key!)}/records-${safeSegment(collection!)}.json`, content));
  }
  for (const [key, { instance, mod }] of viewByKey) {
    const hook = mod.def.backup?.readable;
    if (!hook) continue;
    try {
      const extra = await hook(await buildContext(mod, instance, config.defaultLocale));
      for (const f of extra.slice(0, MAX_MODULE_FILES)) {
        const p = `readable/modules/${safeSegment(key)}/${f.path}`;
        if (!isSafeArchivePath(p) || typeof f.content !== "string" || Buffer.byteLength(f.content) > MAX_MODULE_FILE || files.some((x) => x.path === p)) continue;
        files.push(fileOf(p, f.content));
      }
    } catch (error) {
      console.error(`[backup] ${key} readable export failed:`, error);
    }
  }
  const secretKeys = (key: string) => /(^|\.)(pass|password|secret|token|key)/i.test(key);
  files.push(fileOf("readable/site.txt", [
    `${config.name}`, "=".repeat(Math.max(3, config.name.length)), `Langue par défaut / default language : ${config.defaultLocale}`, `Langues / languages : ${config.locales.join(", ")}`, "",
    "Modules / instances :", ...instances.map((i) => `- ${i.nickname ?? i.moduleId} (module ${i.moduleId}, id ${i.key})`), "",
    `Entrées / entries : ${entries.length}`, `Comptes / users : ${users.length}`, `Redirections : ${redirects.length}`,
    `Données gardées de modules retirés / kept data of removed modules : ${retired.length}${retired.length ? ` (${retired.map((r) => `${r.moduleId}/${r.key}`).join(", ")})` : ""}`, "",
    "Réglages / settings (valeurs secrètes masquées / secret values hidden) :",
    ...settings.filter((s) => !VOLATILE_SETTINGS.has(s.key) && !s.key.startsWith("instance.")).map((s) => `- ${s.key}${s.locale ? `[${s.locale}]` : ""} = ${secretKeys(s.key) ? "••••" : s.value.slice(0, 300)}`), "",
  ].join("\n")));

  // ── Images et fichiers envoyés ──────────────────────────────────────────────
  opStep("files");
  let uploadCount = 0;
  try {
    for (const name of await fs.promises.readdir(UPLOADS_DIR)) {
      if (!UPLOAD_NAME_RE.test(name)) continue;
      files.push(fileOf(`uploads/${name}`, await fs.promises.readFile(path.join(UPLOADS_DIR, name))));
      uploadCount++;
    }
  } catch { /* pas encore d'envois */ }

  // Polices envoyées (docs/POLICES.md) : leurs fichiers (la liste est dans les réglages). Seulement celles de la liste, seulement si le fichier existe.
  let fontCount = 0;
  try {
    for (const f of await listUploads()) {
      try {
        files.push(fileOf(`fonts/${uploadFileName(f.id)}`, await fs.promises.readFile(path.join(FONTS_DIR, uploadFileName(f.id)))));
        fontCount++;
      } catch { /* fichier absent : la restauration retirera l'entrée de la liste */ }
    }
  } catch { /* pas de polices */ }

  opStep("seal");
  const manifest: BackupManifest = {
    format: FORMAT, formatVersion: FORMAT_VERSION, createdAt: now.toISOString(), frameworkVersion: readVersion(), schemaVersion: await currentSchemaVersion(),
    site: { name: config.name, defaultLocale: config.defaultLocale, locales: config.locales },
    counts: { users: users.length, instances: instances.length, entries: entries.length, translations: entryTranslations.length, records: records.count, retired: retired.length, redirects: redirects.length, overlayPages: overlayPages.length, modules: modules.length, uploads: uploadCount, ...(fontCount ? { fonts: fontCount } : {}), ...(skins.length ? { skins: skins.length } : {}) },
    modules,
    ...(skins.length ? { skins } : {}),
    files: await runAsync(fingerprints(files)),
  };
  const archive: TarFile[] = [
    fileOf("README.txt", readmeText({ siteName: config.name, createdAt: manifest.createdAt, frameworkVersion: manifest.frameworkVersion })),
    jsonFile("backup.json", manifest),
    ...files,
  ];
  const plain = await createTarGzAsync(archive, Math.floor(now.getTime() / 1000));
  return { buffer: await encryptBackupAsync(plain, password, opts.iterations), filename: backupFilename(config.name, now), manifest, plain };
}

/** Empreinte de chaque fichier, par petits morceaux (cède la main à la boucle d'événements). */
function* fingerprints(files: TarFile[]): Steps<BackupManifest["files"]> {
  const out: BackupManifest["files"] = [];
  for (const f of files) out.push({ path: f.path, sha256: yield* sha256Steps(f.content), bytes: f.content.length });
  return out;
}

/** Même mise en forme que `JSON.stringify(liste, null, 2)`, à partir d'éléments déjà sérialisés (retrait de 2 espaces). */
function jsonArray(items: string[]): string {
  return items.length ? `[\n${items.join(",\n")}\n]\n` : "[]\n";
}
const indent = (json: string) => "  " + json.replace(/\n/g, "\n  ");

const RECORD_PAGE = 1000;

/**
 * Les enregistrements des modules, lus PAR PAGES (clé de tri (createdAt, id)) : on ne garde en mémoire que le texte final de chaque ligne, jamais la liste
 * complète des lignes de la base en plus. Chaque ligne n'est lue (JSON.parse) qu'une fois ; chaque collection reçoit ses lignes par `push` (pas de recopie).
 */
async function readRecords(keyOf: Map<string, string>): Promise<{ raw: string; readable: Map<string, string>; count: number }> {
  const rawParts: string[] = [];
  const parts = new Map<string, string[]>();
  let count = 0;
  let after: { createdAt: Date; id: string } | null = null;
  for (;;) {
    const page: Awaited<ReturnType<typeof prisma.moduleRecord.findMany>> = await prisma.moduleRecord.findMany({
      where: after ? { OR: [{ createdAt: { gt: after.createdAt } }, { createdAt: after.createdAt, id: { gt: after.id } }] } : undefined,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: RECORD_PAGE,
    });
    for (const r of page) {
      const data = safeParse(r.data);
      rawParts.push(indent(JSON.stringify({ ...r, data }, null, 2)));
      const id = `${keyOf.get(r.instanceId) ?? "unknown"}\u0000${r.collection}`;
      let list = parts.get(id);
      if (!list) parts.set(id, (list = []));
      list.push(indent(JSON.stringify({ id: r.id, createdAt: r.createdAt, ...(typeof data === "object" ? (data as object) : { value: data }) }, null, 2)));
    }
    count += page.length;
    await tick();
    if (page.length < RECORD_PAGE) break;
    const last = page[page.length - 1]!;
    after = { createdAt: last.createdAt, id: last.id };
  }
  // Une seule chaîne par fichier, tout de suite : les milliers de petits morceaux ne restent pas en mémoire pendant le reste de la sauvegarde.
  const readable = new Map<string, string>();
  for (const [id, list] of parts) { readable.set(id, jsonArray(list)); list.length = 0; }
  const raw = jsonArray(rawParts);
  rawParts.length = 0;
  return { raw, readable, count };
}

function safeParse(raw: string): unknown {
  try { return JSON.parse(raw); } catch { return raw; }
}
