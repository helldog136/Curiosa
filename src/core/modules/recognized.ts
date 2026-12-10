import { isSafeGitRef } from "../gitRef";
import { GIT_NO_LFS_ARGS, gitChildEnv } from "../gitEnv";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { DATA_DIR } from "../config";
import { isSubdir, parseRepoUrl } from "./installer";
import { sanitizeRequires, type CoreRequirement } from "./compat";
import { sanitizeServiceList } from "./serviceVersions";
import { PLATFORM_PATTERN, parsePlatformInfo, type PlatformInfo } from "./platform";
import { parseSocialSpec, type SocialSpec } from "../socialSpec";
import { sanitizePreviews, type PreviewDecl } from "./previews";
import { rawBase, rawGet } from "./rawRead";
import { LANG_CODE_RE } from "../i18n/audit.mjs";
import { sanitizeProfiles, type SetupProfile } from "./profiles";
import { parseTopic, sanitizeVocabulary, type Vocabulary } from "./places";

/** Name and description of a catalogue entry in one language. */
export type EntryTexts = { name?: string; description?: string };

export type RecognizedItem = {
  id: string;
  /** Plain name. By convention of the index it is the ENGLISH text (older indexes: a text of unknown language, treated as such). The other languages are in `i18n`. */
  name: string;
  description: string;
  /** (index after 1.42.1) Name and description per language: `{ "en": { "name", "description" }, "fr": { ... } }`. Additive: an older core ignores the key and shows the plain (English) text. */
  i18n?: Record<string, EntryTexts>;
  repo: string;
  /** Étiquette ou commit à installer (sinon la branche par défaut) — épinglez-en un relu. */
  ref?: string;
  /** Dossier du module dans `repo`, pour un dépôt qui regroupe plusieurs modules. */
  subdir?: string;
  version?: string;
  author?: string;
  icon?: string;
  /** Version de l'API des modules que le module vise ; différente de celle du framework → affiché comme incompatible. */
  apiVersion?: number;
  /** Plateforme concernée (« twitch », « discord »…), annoncée par l'index quand il la donne : sert à chercher et à regrouper, jamais à décider. */
  platform?: string;
  /** (core 0.54.0) Ce que le module dit de sa plateforme (`{ label, icon }`), recopié par l'index ; un bloc abîmé est ignoré. */
  platformInfo?: PlatformInfo;
  /** Sujets fournis par le module (annoncés par l'index, relus à l'installation). */
  provides?: string[];
  /** (cœur 0.6.1) Réseau social : comment reconnaître l'adresse de son profil, annoncé par l'index pour la reconnaître AVANT l'installation. Bloc abîmé ignoré. */
  social?: SocialSpec;
  /** Cœur minimal annoncé par l'index (`"requires": { "core": "0.1.10" }`) : permet de savoir SANS télécharger si le module convient. Absent = aucune exigence. Un cœur plus ancien ignore ce champ. */
  requires?: CoreRequirement;
  /** Services que le module offre, annoncés par l'index (`"offers": ["contact.store"]`, ou `{ service, version }`) : permet de le choisir comme fournisseur SANS le télécharger. Facultatif, relu à l'installation. */
  offers?: { service: string; version?: number; each?: true }[];
  /** Services dont le module a besoin (`"requires": ["contact.store"]`, ou `{ service, min }` ; une liste, à ne pas confondre avec `requires: { core }`). Forme interne gardée dans la copie locale : `needs`. */
  needs?: { service: string; min?: number; optional?: true }[];
  /** Visuels annoncés par l'index (copie de `previews` du manifeste, 6 au plus) : permet d'annoncer « 3 visuels » SANS télécharger le module. Les images, elles, sont lues par le cœur dans le dépôt du module. Facultatif. */
  previews?: PreviewDecl[];
  /** (core 0.34.0) The place pages the module adds settings or lists to (`live.alerts`…), written by the index when it knows them: the catalogue offers them as facets without downloading the module. Facultatif. */
  places?: string[];
  /** « official » : listé par le dépôt du catalogue (ou sa dernière copie reçue) ; « extra » : ajouté par MODULES_INDEX_URL, jamais installé d'office (voir dependencyPlan.ts). */
  catalogueOrigin?: "official" | "extra";
  /** (core 0.47.0) Set on an entry that comes from a PERSONAL catalogue (a repository the owner registered, possibly private): which one. Always together with `catalogueOrigin: "extra"`. */
  catalogueSource?: { id: string; name: string };
  /** (core 0.59.0) Set by the core, never read from an index: the entry comes from `catalogue/beta-index.json` of the official catalogue (a module in beta). */
  channel?: "beta";
};

/** D'où vient la liste affichée : le dépôt du catalogue (à jour), ou la dernière copie reçue de lui ; « none » = catalogue injoignable et jamais reçu (liste vide, jamais une copie locale). */
export type RecognizedSource = "repository" | "cache" | "none";
export type RecognizedResult = { items: RecognizedItem[]; source: RecognizedSource; fetchedAt: number | null; origin: string | null; /** Identifiants que le dépôt du catalogue suggère (`catalogue/suggested.json`). */ suggested: string[]; /** Profils de départ de l'assistant (`catalogue/profiles.json`, facultatif). */ profiles: SetupProfile[]; /** (core 0.31.0) Places vocabulary (`catalogue/places.json`, optional), sanitized. */ places?: Vocabulary; /** (core 0.59.0) Modules in beta of EVERY catalogue (`catalogue/beta-index.json` of the official repository and of each personal one, `beta-index.json` next to MODULES_INDEX_URL; all optional), each with `channel: "beta"`. Kept apart from `items` so no caller sees one by accident. */ beta?: RecognizedItem[]; /** (core 0.59.0) The catalogues that could not be read at this reading: their channel is unknown (fail-closed per catalogue, see betaChannel.ts). `personalAll`: none of the personal ones was read. `officialBeta`: the official index was read but its beta file was not (anything but "absent"). */ unread?: { extra?: true; personal?: string[]; personalAll?: true; officialBeta?: true } };

const run = promisify(execFile);
const ID_RE = /^[a-z][a-z0-9-]{1,39}$/;
const INDEX_PATH = "catalogue/index.json";
const SUGGESTED_PATH = "catalogue/suggested.json";
const PROFILES_PATH = "catalogue/profiles.json";
/** (core 0.31.0) The places vocabulary: names, order and intros of the known places (docs/PLACES.md). Optional. */
const PLACES_PATH = "catalogue/places.json";
const MAX_PLACES_BYTES = 256 * 1024;
/** (core 0.8.0) Overlay skins are listed in their own optional file, so an older core never sees them. */
const OVERLAY_SKINS_PATH = "catalogue/overlay-skins.json";
/**
 * (core 0.59.0) Modules in beta are listed in their own optional file, with the same envelope as the index (`{ version, modules }`): an older core never reads it, so it never
 * shows a beta as a normal module. Same repository, same reference, same checks as the index. A missing or damaged file is an empty list.
 */
export const BETA_INDEX_PATH = "catalogue/beta-index.json";
/**
 * Is this error of `git show FETCH_HEAD:<path>` the file being absent (a normal answer: the catalogue has no beta)? Any other failure (a git error, a damaged object) means
 * the beta file could not be read: the channel of that catalogue is then unknown (fail-closed, see betaChannel.ts).
 */
export const isMissingPathError = (error: unknown): boolean => /does not exist in|exists on disk, but not in|path .* does not exist/i.test(`${(error as { message?: string })?.message ?? ""} ${(error as { stderr?: string })?.stderr ?? ""}`);
/** Reads a beta file already fetched: absent (null) = no beta; too large or not JSON = unreadable. */
function parseBetaFile(raw: string | null): { beta: unknown; betaUnread?: true } {
  if (raw === null) return { beta: [] };
  if (raw.length > MAX_INDEX_BYTES) return { beta: [], betaUnread: true };
  try { return { beta: JSON.parse(raw) }; } catch { return { beta: [], betaUnread: true }; }
}
const TTL = 15 * 60_000;
const MAX_INDEX_BYTES = 1024 * 1024;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);

/** `i18n` of an index entry: valid language codes only, texts trimmed and bounded, 30 languages at most; empty or damaged parts are dropped (never replaced by another language). */
export function sanitizeEntryTexts(value: unknown): Record<string, EntryTexts> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, EntryTexts> = {};
  for (const [lang, raw] of Object.entries(value as Record<string, unknown>).slice(0, 30)) {
    if (!LANG_CODE_RE.test(lang) || !raw || typeof raw !== "object") continue;
    const name = str((raw as EntryTexts).name, 120)?.trim();
    const description = str((raw as EntryTexts).description, 500)?.trim();
    if (name || description) out[lang] = { ...(name ? { name } : {}), ...(description ? { description } : {}) };
  }
  return Object.keys(out).length ? out : undefined;
}

/** The name or description of an entry as a localized value: a record when the index gives languages, else the plain text. */
export function entryText(item: Pick<RecognizedItem, "name" | "description" | "i18n">, field: "name" | "description"): string | Record<string, string> {
  const plain = item[field];
  if (!item.i18n) return plain;
  const record: Record<string, string> = {};
  for (const [lang, texts] of Object.entries(item.i18n)) if (texts[field]) record[lang] = texts[field]!;
  if (!record.en && plain) record.en = plain; // the plain text of the index is English
  return Object.keys(record).length ? record : plain;
}

/** (core 0.34.0) Topics of an index entry: page ids (`live.alerts`), at most 12, no duplicate; anything else is dropped. */
export function sanitizeTopics(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = [...new Set(value.map((v) => parseTopic(v)).filter((x): x is string => x !== null))].slice(0, 12);
  return out.length ? out : undefined;
}

/** Valide une liste d'entrées (tableau, ou `{ modules: [...] }`) : identifiant, dépôt https sur un hôte autorisé, doublons écartés. */
export function sanitizeEntries(json: unknown): RecognizedItem[] {
  const list = Array.isArray(json) ? json : Array.isArray((json as { modules?: unknown })?.modules) ? (json as { modules: unknown[] }).modules : [];
  const seen = new Set<string>();
  const items: RecognizedItem[] = [];
  for (const i of list) {
    if (!i || typeof i !== "object" || typeof i.id !== "string" || typeof i.repo !== "string" || !ID_RE.test(i.id) || seen.has(i.id)) continue;
    const repo = parseRepoUrl(i.repo);
    if (!repo.ok || repo.repo.url.startsWith("file:")) continue;
    seen.add(i.id);
    items.push({
      id: i.id, name: str(i.name, 120) || i.id, description: str(i.description, 500) ?? "", i18n: sanitizeEntryTexts(i.i18n), repo: repo.repo.url,
      ref: isSafeGitRef(i.ref) ? i.ref : undefined,
      subdir: isSubdir(i.subdir) ? i.subdir : undefined,
      version: str(i.version, 40), author: str(i.author, 120), icon: str(i.icon, 8),
      apiVersion: Number.isInteger(i.apiVersion) ? i.apiVersion : undefined,
      platform: typeof i.platform === "string" && PLATFORM_PATTERN.test(i.platform) ? i.platform : undefined,
      platformInfo: parsePlatformInfo(i.platformInfo),
      provides: Array.isArray(i.provides) ? i.provides.filter((x: unknown): x is string => typeof x === "string" && /^[a-z][a-z0-9.-]{0,40}$/.test(x)).slice(0, 20) : undefined,
      social: parseSocialSpec(i.social),
      requires: sanitizeRequires(i.requires),
      offers: sanitizeServiceList(i.offers, "version"),
      needs: sanitizeServiceList(Array.isArray(i.requires) ? i.requires : i.needs, "min"),
      previews: sanitizePreviews(i.previews),
      places: sanitizeTopics(i.places),
    });
    if (items.length >= 300) break;
  }
  return items;
}

/** `git@hote:chemin/depot.git` → `https://hote/chemin/depot` (un dépôt cloné en SSH reste interrogeable en https). */
export function toHttpsRemote(url: string): string {
  const m = /^(?:ssh:\/\/)?git@([^:/]+)[:/](.+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? `https://${m[1]}/${m[2]}` : url.trim();
}

export type IndexGit = (args: string[], cwd?: string) => Promise<string>;
const gitConfig = () => ["-c", "protocol.ext.allow=never", "-c", `protocol.file.allow=${process.env.CURIOSA_ALLOW_LOCAL_MODULES === "1" ? "always" : "never"}`, "-c", "core.hooksPath=/dev/null", ...GIT_NO_LFS_ARGS];
const defaultGit: IndexGit = async (args, cwd) => (await run("git", [...gitConfig(), ...args], { cwd, timeout: 25_000, maxBuffer: MAX_INDEX_BYTES + 4096, env: gitChildEnv() })).stdout;

/** Adresse du dépôt de modules que le catalogue connaît par défaut (le seul) ; d'autres se configurent (CURIOSA_CATALOGUE_REPO, MODULES_INDEX_URL, « Mes dépôts de modules »). */
export const DEFAULT_CATALOGUE_REPO = "https://github.com/helldog136/curiosa-extras";

/** Dépôt qui publie l'index : CURIOSA_CATALOGUE_REPO, sinon le dépôt par défaut (DEFAULT_CATALOGUE_REPO). */
export function resolveIndexRepo(): string | null {
  const url = process.env.CURIOSA_CATALOGUE_REPO?.trim() || DEFAULT_CATALOGUE_REPO;
  const parsed = parseRepoUrl(toHttpsRemote(url));
  return parsed.ok ? parsed.repo.url : null;
}

/** Lit `catalogue/index.json` et `catalogue/suggested.json` (facultatif) dans le dépôt, sans rien écrire dans l'installation : un dépôt temporaire, une récupération superficielle. */
export async function fetchCatalogueFromRepo(url: string, ref = "HEAD", git: IndexGit = defaultGit, withOverlaySkins = false): Promise<{ index: unknown; suggested: unknown; profiles?: unknown; overlaySkins?: unknown; places?: unknown; beta?: unknown; /** The beta file exists but could not be read: channel unknown. */ betaUnread?: true }> {
  if (!isSafeGitRef(ref)) throw new Error("bad-ref");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "curiosa-index-"));
  try {
    await git(["init", "-q", "--bare", tmp]);
    await git(["fetch", "-q", "--depth", "1", "--no-tags", "--", url, ref], tmp);
    const text = await git(["show", `FETCH_HEAD:${INDEX_PATH}`], tmp);
    if (text.length > MAX_INDEX_BYTES) throw new Error("too-large");
    let suggested: unknown = [];
    try { suggested = JSON.parse(await git(["show", `FETCH_HEAD:${SUGGESTED_PATH}`], tmp)); } catch { /* pas de liste : rien n'est suggéré */ }
    let profiles: unknown = [];
    try { profiles = JSON.parse(await git(["show", `FETCH_HEAD:${PROFILES_PATH}`], tmp)); } catch { /* pas de fichier : aucun profil de départ */ }
    let places: unknown = null;
    try { const raw = await git(["show", `FETCH_HEAD:${PLACES_PATH}`], tmp); if (raw.length <= MAX_PLACES_BYTES) places = JSON.parse(raw); } catch { /* no vocabulary: inline definitions and derived titles */ }
    let overlaySkins: unknown = [];
    if (withOverlaySkins) try { overlaySkins = JSON.parse(await git(["show", `FETCH_HEAD:${OVERLAY_SKINS_PATH}`], tmp)); } catch { /* no overlay skins listed */ }
    // (0.59.0) No beta file = no beta; any other failure = channel unknown for this catalogue.
    let betaRead: ReturnType<typeof parseBetaFile>;
    try { betaRead = parseBetaFile(await git(["show", `FETCH_HEAD:${BETA_INDEX_PATH}`], tmp)); } catch (e) { betaRead = isMissingPathError(e) ? { beta: [] } : { beta: [], betaUnread: true }; }
    return { index: JSON.parse(text), suggested, profiles, overlaySkins, places, ...betaRead };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Les deux fichiers du catalogue lus DIRECTEMENT (deux requêtes sur raw.githubusercontent.com, voir rawRead.ts) au lieu d'un dépôt récupéré : bien plus rapide.
 * null = pas applicable (dépôt hors GitHub) ou impossible (panne, limite de débit, fichier absent) : la récupération par git prend alors le relais.
 */
async function fetchCatalogueOverHttps(url: string, ref: string): Promise<{ index: unknown; suggested: unknown; profiles?: unknown; places?: unknown; beta?: unknown; betaUnread?: true } | null> {
  const base = rawBase(url, ref === "HEAD" ? undefined : ref);
  if (!base) return null;
  try {
    const [i, s, pr, pl, b] = await Promise.all([rawGet(`${base}/${INDEX_PATH}`, MAX_INDEX_BYTES), rawGet(`${base}/${SUGGESTED_PATH}`, 64 * 1024).catch(() => null), rawGet(`${base}/${PROFILES_PATH}`, 64 * 1024).catch(() => null), rawGet(`${base}/${PLACES_PATH}`, MAX_PLACES_BYTES).catch(() => null), rawGet(`${base}/${BETA_INDEX_PATH}`, MAX_INDEX_BYTES).catch(() => "unreadable" as const)]);
    if (!i) return null;
    let suggested: unknown = [];
    try { if (s) suggested = JSON.parse(s.toString("utf8")); } catch { /* pas de liste : rien n'est suggéré */ }
    let profiles: unknown = [];
    try { if (pr) profiles = JSON.parse(pr.toString("utf8")); } catch { /* pas de fichier : aucun profil de départ */ }
    let places: unknown = null;
    try { if (pl) places = JSON.parse(pl.toString("utf8")); } catch { /* no vocabulary */ }
    // 404 (null) = no beta; any other failure (5xx, network, rate limit, too large, not JSON) = channel unknown for this catalogue.
    const betaRead = b === "unreadable" ? { beta: [], betaUnread: true as const } : parseBetaFile(b ? b.toString("utf8") : null);
    return { index: JSON.parse(i.toString("utf8")), suggested, profiles, places, ...betaRead };
  } catch { return null; }
}

/**
 * (core 0.59.0) The modules in beta of a catalogue (any of them): the same validation as the index (`sanitizeEntries`), then every entry is marked `channel: "beta"` by the core
 * itself (a `channel` key written in a file is never read). An id that the stable index also lists is dropped: the stable entry wins.
 */
export function sanitizeBetaEntries(json: unknown, stable: readonly Pick<RecognizedItem, "id">[]): RecognizedItem[] {
  const taken = new Set(stable.map((i) => i.id));
  return sanitizeEntries(json).filter((i) => !taken.has(i.id)).map((i) => ({ ...i, channel: "beta" as const }));
}

/** Identifiants valides d'une liste de suggestions (tout le reste est écarté). */
export const sanitizeSuggested = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string" && ID_RE.test(id)) : []);

const cacheFile = () => path.join(DATA_DIR, "cache", "recognized-index.json");
function readPersisted(): { items: RecognizedItem[]; suggested: string[]; profiles: SetupProfile[]; fetchedAt: number; origin: string | null; places?: Vocabulary; beta: RecognizedItem[] } | null {
  try {
    const raw = JSON.parse(fs.readFileSync(cacheFile(), "utf8"));
    const items = sanitizeEntries(raw);
    return { items, suggested: sanitizeSuggested(raw.suggested), profiles: sanitizeProfiles(raw.profiles), fetchedAt: Number(raw.fetchedAt) || 0, origin: typeof raw.origin === "string" ? raw.origin : null, ...(raw.places ? { places: sanitizeVocabulary(raw.places) } : {}), beta: sanitizeBetaEntries(raw.beta, items) };
  } catch { return null; }
}

/**
 * La dernière copie reçue de l'index, SANS réseau (balayage de conversion au démarrage, legacySweep.ts). Seulement si elle vient du dépôt du catalogue
 * configuré aujourd'hui (une copie d'un autre dépôt ne dit rien de celui-ci) ; sinon liste vide. Ne lève jamais.
 */
export function readRecognizedCacheOffline(): RecognizedItem[] {
  const kept = readPersisted();
  if (!kept || !kept.origin || kept.origin !== resolveIndexRepo()) return [];
  return kept.items.filter((c) => c.catalogueOrigin !== "extra");
}

/** Un catalogue injoignable n'est retenu que quelques secondes : « réessayez » doit pouvoir réussir sans attendre un quart d'heure. */
const FAILED_TTL = 20_000;
type Memo = { at: number; key: string; result: RecognizedResult; /** A personal catalogue could not be read: this copy is kept only a few seconds. */ short?: boolean };
type RecognizedState = { memo: Memo | null; inflight: { key: string; promise: Promise<RecognizedResult> } | null; peeked: { at: number; value: Vocabulary | null } | null; generation: number };
/** On globalThis (like the other shared states): pages and actions may be separate bundles, and each must see the same memory and the same generation. */
const STATE = Symbol.for("curiosa.recognized.state");
const st = (): RecognizedState => ((globalThis as Record<symbol, unknown>)[STATE] ??= { memo: null, inflight: null, peeked: null, generation: 0 }) as RecognizedState;
/** Drops the memory of the index. A read that started before this call can no longer write its result into the memory (the generation changed). */
export function clearRecognizedCache(): void { const s = st(); s.memo = null; s.inflight = null; s.peeked = null; s.generation++; }

/**
 * (core 0.31.0) The places vocabulary of the catalogue WITHOUT waiting for the network (the sidebar of every page reads it): the last index read in memory, else the
 * last copy kept on disk (only if it comes from the catalogue configured today), else null. Never throws.
 */
export function peekPlacesVocabulary(): Vocabulary | null {
  const s = st();
  if (s.memo?.result.places) return s.memo.result.places;
  if (s.peeked && Date.now() - s.peeked.at < 60_000) return s.peeked.value;
  const kept = readPersisted();
  const value = kept?.places && kept.origin && kept.origin === resolveIndexRepo() ? kept.places : null;
  s.peeked = { at: Date.now(), value };
  return value;
}

export type RecognizedOptions = {
  fetchImpl?: typeof fetch; git?: IndexGit; now?: () => number;
  /** Une copie périmée d'un catalogue déjà reçu vaut mieux qu'attendre le réseau (fiche d'une extension : le clic ne doit jamais attendre l'index) : elle est servie, et relue en coulisse. */
  staleOk?: boolean;
};
/** Relecture en cours : plusieurs demandes en même temps (la page, la fenêtre, le survol) ne lisent l'index qu'une fois. */

/**
 * Index des modules RECONNUS, lu UNIQUEMENT sur le réseau : le cœur ne contient ni module ni copie de l'index. Deux sources, la plus fraîche d'abord :
 *   1. le fichier `catalogue/index.json` du dépôt du catalogue (par défaut curiosa-extras), lu À L'EXÉCUTION, avec `catalogue/suggested.json` ;
 *   2. à défaut, la dernière copie reçue (gardée dans data/cache) : une panne réseau passagère ne vide pas le Catalogue.
 * Sans réseau et sans copie reçue : liste VIDE (source « none »), jamais une copie locale.
 * En plus, un index JSON https supplémentaire (MODULES_INDEX_URL) dont les entrées ne peuvent qu'AJOUTER des modules.
 * Celui qui publie un index se porte garant des dépôts qu'il liste ; chaque entrée est revalidée ici. Rien n'est installé automatiquement.
 */
export async function getRecognizedDetailed(opts: RecognizedOptions = {}): Promise<RecognizedResult> {
  const { now = Date.now } = opts;
  const extraUrl = process.env.MODULES_INDEX_URL;
  const key = `${process.env.CURIOSA_CATALOGUE_REPO ?? ""}|${process.env.CURIOSA_CATALOGUE_REF ?? ""}|${extraUrl ?? ""}`;
  const s = st();
  const memo = s.memo;
  if (memo && memo.key === key && now() - memo.at < (memo.result.source === "none" || memo.short ? FAILED_TTL : TTL)) return memo.result;
  // Premier appel depuis le démarrage : la dernière copie reçue (sur disque) est servie tout de suite pour une fiche, et l'index est relu en coulisse.
  const persisted = opts.staleOk && !extraUrl && !(memo && memo.key === key) ? readRecognizedCacheOffline() : [];
  const reading = s.inflight && s.inflight.key === key ? s.inflight.promise : (() => {
    const promise = readRecognized(opts, key).finally(() => { if (s.inflight?.promise === promise) s.inflight = null; });
    s.inflight = { key, promise };
    return promise;
  })();
  // Copie périmée mais bonne : servie tout de suite, la relecture continue en coulisse (déclenchée par cette demande, aucun minuteur).
  if (opts.staleOk && memo && memo.key === key && memo.result.source !== "none") { void reading.catch(() => {}); return memo.result; }
  if (persisted.length) {
    const kept = readPersisted()!;
    void reading.catch(() => {});
    return { items: persisted.map((i) => ({ ...i, catalogueOrigin: "official" as const })), source: "cache", fetchedAt: kept.fetchedAt, origin: kept.origin, suggested: kept.suggested, profiles: kept.profiles, beta: kept.beta.map((i) => ({ ...i, catalogueOrigin: "official" as const })) };
  }
  return reading;
}

async function readRecognized(opts: RecognizedOptions, key: string): Promise<RecognizedResult> {
  const { fetchImpl = fetch, git = defaultGit, now = Date.now } = opts;
  const extraUrl = process.env.MODULES_INDEX_URL;
  const generation = st().generation;
  // (core 0.47.0) The personal catalogues are read at the same time as the official one, never after it.
  const personalReads = import("./personalCatalogues").then((m) => m.startPersonalReads()).catch(() => null);
  let base: RecognizedResult = { items: [], source: "none", fetchedAt: null, origin: null, suggested: [], profiles: [], beta: [] };
  const repo = resolveIndexRepo();
  if (repo) {
    try {
      const ref = process.env.CURIOSA_CATALOGUE_REF || "HEAD";
      // Lecture directe d'abord (sauf si l'appelant impose son propre git, comme les tests), récupération par git en dernier recours.
      const got = (!opts.git ? await fetchCatalogueOverHttps(repo, ref) : null) ?? await fetchCatalogueFromRepo(repo, ref, git);
      const items = sanitizeEntries(got.index);
      const suggested = sanitizeSuggested(got.suggested);
      const profiles = sanitizeProfiles(got.profiles);
      const places = got.places ? sanitizeVocabulary(got.places) : undefined;
      const beta = sanitizeBetaEntries(got.beta, items);
      base = { items, source: "repository", fetchedAt: now(), origin: repo, suggested, profiles, ...(places ? { places } : {}), beta, ...(got.betaUnread ? { unread: { officialBeta: true as const } } : {}) };
      try {
        fs.mkdirSync(path.dirname(cacheFile()), { recursive: true });
        // The betas are kept under their own key: an older core reading this copy (`modules`) never sees them.
        // A beta file that could not be read never empties the betas of the kept copy.
        const keptBeta = got.betaUnread ? (readPersisted()?.beta ?? []) : beta;
        fs.writeFileSync(cacheFile(), JSON.stringify({ version: 1, fetchedAt: base.fetchedAt, origin: repo, modules: items, suggested, profiles, ...(base.places ? { places: base.places } : {}), ...(keptBeta.length ? { beta: keptBeta } : {}) }));
      } catch { /* la copie locale est un plus */ }
    } catch { /* injoignable : on retombe sur la dernière copie reçue */ }
  }
  if (base.source === "none") {
    const kept = readPersisted();
    if (kept && kept.items.length + (kept.fetchedAt ? 1 : 0) > 0) base = { items: kept.items, source: "cache", fetchedAt: kept.fetchedAt, origin: kept.origin, suggested: kept.suggested, profiles: kept.profiles, ...(kept.places ? { places: kept.places } : {}), beta: kept.beta };
  }

  // Le dépôt du catalogue (ou sa dernière copie reçue, qui ne contient que lui) : « official ». L'index supplémentaire : « extra ».
  const items: RecognizedItem[] = base.items.map((i) => ({ ...i, catalogueOrigin: "official" as const }));
  // (core 0.59.0) The betas of the official catalogue first; no other catalogue may take one of their ids.
  const beta: RecognizedItem[] = (base.beta ?? []).map((i) => ({ ...i, catalogueOrigin: "official" as const }));
  const betaIds = new Set(beta.map((i) => i.id));
  const unread: NonNullable<RecognizedResult["unread"]> = { ...(base.unread?.officialBeta ? { officialBeta: true as const } : {}) };
  if (extraUrl?.startsWith("https://")) {
    try {
      const res = await fetchImpl(extraUrl, { signal: AbortSignal.timeout(5000), cache: "no-store" });
      if (!res.ok) throw new Error("extra index");
      const extraItems = sanitizeEntries(await res.json());
      for (const e of extraItems) if (!items.some((i) => i.id === e.id) && !betaIds.has(e.id)) items.push({ ...e, catalogueOrigin: "extra" });
      // (core 0.59.0) The same rule for this index: an optional `beta-index.json` next to it (same folder, same envelope).
      // 404 = no beta there; any other answer (5xx, timeout, network, not JSON) = channel of this index unknown (its unattributed modules count as beta).
      try {
        const b = await fetchImpl(new URL("beta-index.json", extraUrl).href, { signal: AbortSignal.timeout(5000), cache: "no-store" });
        if (b.ok) { for (const e of sanitizeBetaEntries(await b.json(), [...items, ...extraItems])) if (!betaIds.has(e.id)) { beta.push({ ...e, catalogueOrigin: "extra" }); betaIds.add(e.id); } }
        else if (b.status !== 404) unread.extra = true;
      } catch { unread.extra = true; }
    } catch { unread.extra = true; /* index supplémentaire injoignable : on garde le reste */ }
  }
  // (core 0.47.0) Personal catalogues: official ids always win, never written to the persisted copy above, never more than MAX_PERSONAL_ITEMS, and never a reason to keep
  // the official catalogue waiting: after PERSONAL_BUDGET_MS they are left out and the copy is kept only a few seconds. With no official index at all (`none`), a personal
  // item is not offered: its id cannot be checked against the official ones.
  const official = items.slice(0, 300);
  let short = false;
  let personal: RecognizedItem[] = [];
  if (base.source === "none") { short = true; unread.personalAll = true; }
  else {
    try {
      const mod = await import("./personalCatalogues");
      const reads = await Promise.race([personalReads, new Promise<null>((resolve) => setTimeout(() => resolve(null), mod.PERSONAL_BUDGET_MS).unref?.())]);
      if (reads) {
        const merged = await mod.mergePersonal(reads, new Set([...official.map((i) => i.id), ...betaIds]));
        personal = merged.items;
        beta.push(...merged.beta);
        short = merged.failed;
        // A catalogue that could not be read, or whose beta file could not be read (anything but "absent"): its channel is unknown.
        const failedIds = reads.filter((r) => !r.read.ok || r.read.betaUnread).map((r) => r.c.id);
        if (failedIds.length) unread.personal = failedIds;
      } else { short = true; unread.personalAll = true; }
    } catch { short = true; unread.personalAll = true; /* a failing personal catalogue never empties the official one */ }
  }
  const result = { ...base, items: [...official, ...personal], beta, ...(Object.keys(unread).length ? { unread } : {}) };
  const s = st();
  if (s.generation === generation) s.memo = { at: now(), key, result, ...(short ? { short: true } : {}) };
  return result;
}

export async function getRecognized(fetchImpl: typeof fetch = fetch): Promise<RecognizedItem[]> {
  return (await getRecognizedDetailed({ fetchImpl })).items;
}
