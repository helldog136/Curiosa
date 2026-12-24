import { makeNetClient } from "./fakeNet.mjs";
import { createHash } from "node:crypto";
import { loadCore, loadComposeKit, loadSearchKit, loadSharesKit, loadSocialKit } from "./core.mjs";
// (core 0.19.0) `ctx.overlay`: the REAL composition kit of the core (pure functions, no database), never a stand-in, so a module test sees what the site does.
// (core 0.25.0) option `uploadsDir`: the folder `ctx.overlay.preview` reads files from (the drawing with sharp is the real one).
const composeKit = await loadComposeKit();
const searchKit = await loadSearchKit();
const normalizeShares = await loadSharesKit();
const socialKit = await loadSocialKit();

/**
 * FAUX CONTEXTE DE MODULE — API publique du kit de test (testsupport/). Voir docs/TESTSUPPORT.md.
 *
 * Contexte de module factice, pour tester le code d'un module sans base de données ni serveur.
 *
 *   const ctx = fakeCtx({ settings: { days: 7 }, entries: [...], topics: { "sponsor.card": [...] }, locale: "fr" });
 *   await def.sections.upcoming(ctx, { count: 3 });
 *
 * - `ctx.setting(k)` lit `settings` (valeur absente → undefined, comme le vrai contexte sans défaut)
 * - `ctx.params` (cœur 0.2.14) : option `params` (par ex. `{ slug: "abc" }` pour tester une route « go/:slug »), `{}` par défaut
 * - `ctx.theme` : le thème du site (option `theme`)
 * - `ctx.timezone` (cœur 0.6.4) : le fuseau du site, un nom IANA valide. Option `timezone` (défaut « UTC », pour des tests qui ne dépendent pas de la machine). Un nom inconnu, vide ou
 *   illisible donne le fuseau de la machine puis « UTC », comme le vrai cœur. `timezone: null` simule un cœur plus ancien : `ctx.timezone` n'existe pas (testez `typeof ctx.timezone === "string"`).
 * - `ctx.t(k, vars)` lit `messages` (clé → texte, variables {x} remplacées) ; clé inconnue → la clé
 * - `ctx.api.store` : stockage en mémoire, isolé par appel de fakeCtx (mêmes méthodes que le vrai)
 * - `ctx.api.topics.collect(topic)` renvoie `topics[topic]` ; `ctx.api.entries.list()` renvoie `entries`
 *   `topics[topic]` peut aussi être une FONCTION `(opts) => éléments` (opts = ce que le module a passé : `limit`, `from`, `to`), pour tester un module qui demande une plage de dates ;
 *   `ctx.calls.topics` garde chaque appel `[topic, opts]`. Comme le vrai cœur, une plage invalide (`from` > `to`, date illisible) LÈVE une erreur — seulement si `from` ou `to` est passé.
 * - `migration: true` : ctx d'une migration de données. Ajoute `ctx.seedInstance(cible, demande)` (enregistre dans `ctx.calls.seeds` ; résultat réglable par `seedResult`, objet ou fonction `(cible, demande) => résultat`,
 *   défaut `{ created: true, instanceKey: <surnom en minuscules> }`) et `ctx.clearSetting(clé)` (enregistre dans `ctx.calls.cleared` ; `ctx.setting(clé)` renvoie alors undefined). Sans cette option, ni l'un ni l'autre n'existe.
 * - `legacy: { clé: valeur }` (cœur 0.2.0) : réglages hérités déclarés dans `legacySettings`. Ajoute `ctx.legacy` : `keys()`, `get(clé)` (valeur, ou null si vide/absente),
 *   `clear(clé)` (enregistre dans `ctx.calls.legacyCleared` ; `get` renvoie alors null). Une clé absente de l'objet est NON DÉCLARÉE : `get`/`clear` lèvent, comme le vrai cœur.
 *   Sans cette option, `ctx.legacy` n'existe pas (cœur plus ancien).
 * - `ctx.api.qr(text)` renvoie un SVG factice contenant le texte ; `ctx.api.brand()` / `site()` valeurs réglables
 * - `ctx.api.mail` : `configured` (option `mailConfigured`, défaut true) et `send` qui enregistre dans `ctx.calls.mail` (résultat réglable via `mailResult`)
 * - `ctx.api.rawg` (DÉPRÉCIÉ depuis le cœur 0.3.0 : préférez le service `game.cover` via `ctx.api.services.call`, simulé par l'option `services`) : `configured` (option `rawgConfigured`, défaut true) et `cover(title)` qui enregistre dans `ctx.calls.rawg` (résultat réglable via `rawgCover`, objet ou fonction `(titre) => résultat` ;
 *   le vrai cœur peut y ajouter `name`, `id` et `ambiguous`, tous facultatifs). `candidates(title)` (cœur 0.2.10) enregistre dans `ctx.calls.rawgCandidates` ; résultat réglable via `rawgCandidates`
 *   (défaut `{ status: "none", candidates: [] }` ; un candidat est `{ id, name, year, platforms, url }`, 6 au plus dans le vrai cœur)
 * - `ctx.api.visitor.fingerprint(request, scope?)` (cœur 0.2.6) : même règle que le cœur (DERNIÈRE entrée de `X-Forwarded-For`, sinon `X-Real-IP`, sinon « local »), empreinte de 22 caractères avec un sel fixe de test (jamais l'adresse) ; propre à `scope` et au module
 * - `ctx.api.adminTheme({ scheme? })` (cœur après 0.6.6) : `{ css, scheme, wordmark }` d'exemple ; les appels sont dans `ctx.calls.adminTheme`.
 * - `ctx.api.shares.normalize(ids, raw)` (core 0.57.0): the split of a `shares` field, whole numbers, total 100 (the core's own code).
 * - `ctx.api.social.profile(value)` (core after 0.65.0): reads a pasted profile address with the `social` block of your manifest, with the core's own code (the one that gives a network module without code its
 *   `social.link` button). Option `social` = that block (the `social` key of your module.json); without it, or with a block the core would refuse, it answers `null` like the real core.
 * - `ctx.api.links.measured(url, opts?)` (cœur après 0.5.0) : renvoie l'adresse telle quelle (il n'y a pas de lien court hors d'un vrai site).
 * - `ctx.api.privacy.declarations()` (permission « privacy », cœur 0.2.6) : renvoie `privacyDeclarations` (option ; défaut `{ modules: [], truncated: false }`) ; sans la permission déclarée : `{ modules: [], truncated: false }`
 * - `ctx.api.files` (permission « files », cœur 0.2.13) : `claim(url)`, `remove(url)`, `owns(url)`, `usage()` avec les MÊMES règles et les mêmes codes de refus que le cœur.
 *   `uploads` = les fichiers que le cœur « vient de recevoir » : `[url | { url, bytes?, by?, ageMs?, owner? }]` (`bytes` 1000 par défaut, `by` = identifiant de la personne qui l'a envoyé, `ageMs` son âge,
 *   `owner` = une AUTRE instance qui l'a déjà revendiqué). `person` = la personne dont l'action d'administration s'exécute (défaut `{ id: "u1", email: "admin@example.test" }` ; `null` = pas d'action
 *   d'administration : une page, une route, une tâche → `claim` répond `no-person`) ; `by` vaut « u1 » par défaut. `filesQuota` = `{ bytes, files }` (défaut 4 Go / 20 000). Sans la permission
 *   « files » (option `permissions`) : `claim`/`remove` répondent `no-permission` et `ctx.calls.denied` le note. `ctx.calls.files` garde chaque appel `{ op, url, result }` ;
 *   `ctx.dumpFiles()` donne les fichiers encore là `[{ url, bytes, owner }]` (`owner` : « me », une autre instance, ou null), de quoi vérifier qu'un fichier a bien disparu.
 * - `ctx.api.secrets` (core 0.48.0, permission « secrets »): `set`, `get`, `has`, `state`, `remove`, `names` with the SAME names, bounds (48-character names, 1 to 4096 characters, 20 names) and answers as the core, in memory and unsealed.
 *   `secrets: { name: value }` pre-fills them; `secretsUnreadable: [name]` makes a name answer "unreadable" (a backup restored on another server). Without the permission (option `permissions`) every call is a refusal and `ctx.calls.denied` notes it.
 *   `ctx.calls.secrets` keeps `{ op, name }` for each write, never a value. (The core's rate limits are not simulated.)
 * - `ctx.api.files.upload` (core 0.18.0, assistant uploads): `begin`, `chunk`, `finish`, `cancel`. Off (`not-allowed`, like an action that does not declare `uploads: true`)
 *   unless `assistantUploads: { tokenName?, tokenId?, nowMs?: () => number, open?: n }`. The bytes go through the SAME check as the core (`checkAssistantFile`: kind from
 *   the bytes, container probe, sizes, duration), with the same piece size, order, sha256, 30-minute expiry, replay (`already`) and per-access limit (3 open). The PUT
 *   address is not served: `ctx.putUpload(upload, bytes, offset?)` plays it. A finished file becomes one of `dumpFiles()` with `owner: "me"` and `by: "assistant:<id>"`.
 * - `ctx.api.log.write({ action, target?, level?, data? })` (cœur après 0.5.1) : le journal central. Les MÊMES règles que le cœur (bornes, liste blanche des champs, 200 caractères, secrets écartés) s'appliquent à partir de `logEvents`
 *   (option : la liste `logEvents` de votre module.json). Une action non déclarée, ou un module sans `logEvents`, donne une ligne générique sans `data`. Une clé invalide renvoie `false` (jamais d'exception). L'acteur n'est jamais fourni
 *   par le module : `actor` (option) vaut « module » (défaut), « person », « assistant » ou « system ». `ctx.calls.log` garde chaque ligne ÉCRITE `{ action, target, level, data, actor }` ; `ctx.dumpLog()` la même liste.
 * - `ctx.api.services` : `services` = { nom: { méthode: (args) => valeur } } ; absent → `unavailable`
 * - `caller` (core 0.48.0): `ctx.caller` of a service method under test (`{ kind: "module", id, instance, instanceId }` or `{ kind: "core" }`), frozen and without a prototype like the real one; absent without the option.
 *   The fake services you give in `services` receive `(args, caller)`, the caller being this fake module, like the real third argument.
 * - `ctx.api.services.callAll(nom, méthode, args)` : `serviceInstances` = { nom: [{ instance, name?, methods: { méthode: (args) => valeur } }] } → une entrée par instance (un fournisseur qui lève
 *   donne `{ ok: false, error: "failed" }`) ; sans `serviceInstances[nom]`, UNE entrée tirée de `services[nom]` (comme un service non-each) ; service inconnu → []
 * - `ctx.api.net` : le VRAI client réseau du cœur (pauses 429, quota, disjoncteur, file bornée, délais…), avec un état neuf par fakeCtx et branché sur
 *   `globalThis.fetch` : combinez-le avec `withFakeFetch` / `fakeFetch` et `netReplies` (testsupport/fakeNet.mjs). Chaque demande est notée dans `ctx.calls.net`
 *   (`{ url, method }`) et chaque ligne de journal dans `ctx.calls.netLog`. Options : `netLimits` (bornes raccourcies ; par défaut l'attente avant la reprise
 *   est réduite à quelques ms), `netBudgetMs` (temps restant d'une page publique simulé ; défaut null = hors page), `net` (remplace tout `ctx.api.net`).
 * - `ctx.api.services.providers(nom)` : une entrée par élément de `serviceInstances[nom]` (`id` = « id-<instance> », la première est `master`) ; sinon UNE entrée tirée de
 *   `services[nom]` ; service inconnu → []. `call(nom, méthode, args, { provider: id })` appelle cette instance-là (inconnue → `{ ok: false, reason: "unavailable" }`).
 * - `ctx.resolveChoice(clé)` (réglage « choice », cœur 0.2.0) : `choices` = { clé: résolution } (par ex. `{ status: "chosen", id: "id-x", label: "X" }`, ou une fonction
 *   `() => résolution`) ; clé absente → `{ status: "none" }`. Chaque appel est noté dans `ctx.calls.choices`.
 * - `ctx.dumpStore()` : tout le contenu du stockage `[{ id, collection, data }]`, pour les assertions
 * - `ctx.calls` enregistre les appels utiles aux assertions (`calls.writes` : chaque écriture du stockage `{ op, collection }`)
 * - `ctx.visit` : `{ lastVisit }` (option `lastVisit`, défaut : le 1er janvier 1970 = visiteur inconnu)
 * - `rows` : { collection: [données…] } pré-remplit le stockage (pour tester l'affichage de données existantes)
 * - `permissions` : liste des permissions DÉCLARÉES par le manifeste. Si elle est donnée, le contexte REFUSE ce qui n'est pas déclaré, comme le ferait un
 *   cœur strict : `ctx.api.store` sans « storage », `ctx.api.mail` sans « mail », `ctx.api.topics` sans « topics » lèvent une erreur (et `ctx.calls.denied` l'enregistre) ;
 *   `ctx.api.rawg` sans « rawg » répond comme s'il n'y avait pas de clé (comportement du vrai cœur). Absente : tout est permis.
 */
export function fakeCtx(opts = {}) {
  const {
    moduleId = "fake", key = "fake", name = "Fake", basePath = "fake", locale = "en", defaultLocale = "en", locales = ["en"],
    settings = {}, messages = {}, topics = {}, entries = [], instances = [],
    brand = { name: "Site", tagline: "", about: "", logo: null, contactEmail: "", colors: [], font: { key: "sans", name: "Sans-serif", stack: "sans-serif" }, defaultLocale, locales },
    migration = false, seedResult, legacy, rows: seedRows = {}, permissions, lastVisit = new Date(0), site = { name: "Site", tagline: "", logo: null }, theme = { accent: "#e8a23b", accentFg: "#111111", bg: "#121214", surface: "#1b1b1d", fg: "#f4f4f5", muted: "#a1a1a3", line: "#2e2e30", fontKey: "sans", font: "sans-serif" }, services = {}, serviceInstances = {}, mailConfigured = true, mailResult = { ok: true }, privacyDeclarations = { modules: [], truncated: false }, rawgConfigured = true, rawgCover = { status: "found", url: "https://media.example.test/cover.jpg" }, rawgCandidates = { status: "none", candidates: [] }, siteUrl = "https://example.test",
    net: netOverride, netLimits, netBudgetMs = null, choices = {},
    uploads = [], person = { id: "u1", email: "admin@example.test" }, filesQuota = {}, assistantUploads = null,
    logEvents = [], actor: logActor = "module",
    timezone = "UTC", requires = [], installedModules = {}, caller: serviceCaller, secrets: secretSeed = {}, secretsUnreadable = [],
  } = opts;
  // (core 0.48.0) Who the real core hands to a service method: this module, as `{ kind: "module", id, instance, instanceId }`, built like the core does (frozen, no prototype).
  const callerOfThisModule = Object.freeze(Object.assign(Object.create(null), { kind: "module", id: moduleId, instance: key, instanceId: `id-${key}` }));
  // Fuseau du site : mêmes règles que le cœur (core/siteTime.ts) : un nom IANA que la plateforme connaît, sinon celui de la machine, sinon « UTC ».
  const validZone = (tz) => { if (typeof tz !== "string" || tz.length < 1 || tz.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(tz)) return false; try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; } };
  const siteZone = validZone(timezone) ? timezone : (() => { try { const tz = Intl.DateTimeFormat().resolvedOptions().timeZone; return validZone(tz) ? tz : "UTC"; } catch { return "UTC"; } })();
  const rows = new Map();
  let seq = 0;
  // (cœur 0.15.0) `ctx.api.instances.pending/setUp` : mêmes règles que le cœur (setUp.ts), en mémoire. `requires` = les services déclarés par le module ([{ service, min?, optional? }] ou noms) ;
  // `installedModules` = { id: { name, offers: [{ service, version? }], instances: n } } : les modules installés du site simulé. Par défaut rien n'est déclaré ni installé : tout est refusé.
  const needsList = requires.map((r) => (typeof r === "string" ? { service: r, min: 1 } : { service: r.service, min: r.min ?? 1 }));
  const setUpNeeds = (m) => needsList.filter((n) => (m.offers ?? []).some((o) => o.service === n.service && (o.version ?? 1) >= n.min));
  const setUpOffers = () => (allowed && !allowed.has("instances.setup") ? [] : Object.entries(installedModules).filter(([id, m]) => id !== moduleId && !m.instances && setUpNeeds(m).length).map(([id, m]) => ({ module: id, name: m.name ?? id, services: setUpNeeds(m).map((n) => n.service) })));
  const calls = { setUps: [], topics: [], qr: [], entries: [], mail: [], png: [], services: [], rawg: [], rawgCandidates: [], files: [], secrets: [], seeds: [], cleared: [], legacyCleared: [], writes: [], denied: [], net: [], netLog: [], choices: [], log: [], adminTheme: [], overlayPlacement: [] };
  let netClient;
  const client = () => (netClient ??= makeNetClient({ limits: { retryMinMs: 1, retryMaxMs: 5, ...netLimits }, log: (line) => calls.netLog.push(line) }));
  const net = netOverride ?? {
    async request(req) {
      calls.net.push({ url: req?.url, method: req?.method ?? "GET" });
      return (await client()).request(req, { module: moduleId, budgetMs: netBudgetMs });
    },
    async health() { return (await client()).health(); },
    budgetMs: () => netBudgetMs,
  };
  const cleared = new Set();
  const view = (r) => ({ id: r.id, createdAt: r.createdAt, data: structuredClone(r.data), ...(r.key ? { key: r.key } : {}) });   // `key` seulement quand une clé a été donnée (les tests d'avant comparent les lignes telles quelles)
  const keyOf = (o) => (typeof o?.key === "string" && o.key ? o.key.slice(0, 200) : null);
  const store = {
    async add(collection, data, o) { calls.writes.push({ op: "add", collection }); const id = `r${++seq}`; rows.set(id, { id, collection, createdAt: new Date(Date.now() + seq), data: structuredClone(data), key: keyOf(o) }); return id; },
    async get(id) { const r = rows.get(id); return r ? view(r) : null; },
    // `key` absente = inchangée ; `key: null` l'efface (comme le vrai stockage).
    async update(id, data, o) { if (!rows.has(id)) return false; calls.writes.push({ op: "update", collection: rows.get(id).collection }); const r = rows.get(id); r.data = structuredClone(data); if (o && "key" in o && o.key !== undefined) r.key = keyOf(o); return true; },
    async list(collection, o) { return [...rows.values()].filter((r) => r.collection === collection).sort((a, b) => b.createdAt - a.createdAt).slice(0, o?.limit ?? 100).map(view); },
    // Lecture par pages (curseur factice = position) : de quoi essayer un générateur de téléchargement qui lit « par pages » (adminDownloads). `key` : seulement les lignes qui portent cette clé.
    async page(collection, o) {
      const asc = o?.order === "asc";
      const all = [...rows.values()].filter((r) => r.collection === collection && (o?.key === undefined || r.key === o.key)).sort((a, b) => (asc ? 1 : -1) * (a.createdAt - b.createdAt));
      const start = Math.max(0, Number(o?.cursor ?? 0) || 0);
      const limit = Math.min(Math.max(1, o?.limit ?? 100), 1000);
      return { items: all.slice(start, start + limit).map(view), next: start + limit < all.length ? String(start + limit) : null };
    },
    // Index par clé (cœur 0.2.x) : la plus ancienne ligne qui porte la clé, ou la liste paginée de celles qui la portent.
    async getByKey(collection, key) { return [...rows.values()].filter((r) => r.collection === collection && r.key === key).sort((a, b) => a.createdAt - b.createdAt).map(view)[0] ?? null; },
    async listByKey(collection, key, o) { return store.page(collection, { ...o, key }); },
    async addMany(collection, list) { const ids = []; for (const r of list) ids.push(await store.add(collection, r.data, { key: r.key })); return ids; },
    // Conditional writes (same contract as the core; single-threaded, so trivially atomic). Documents made by addIfAbsent carry a version.
    async addIfAbsent(collection, id, value) {
      const rowId = `cas:${collection.length}:${collection}:${id}`;
      if (rows.has(rowId)) return false;
      calls.writes.push({ op: "addIfAbsent", collection });
      rows.set(rowId, { id: rowId, collection, createdAt: new Date(Date.now() + ++seq), data: structuredClone(value), key: null, version: 1 });
      return true;
    },
    async getWithVersion(collection, id) { const r = rows.get(`cas:${collection.length}:${collection}:${id}`); return r ? { id, createdAt: r.createdAt, value: structuredClone(r.data), version: r.version } : null; },
    async updateIf(collection, id, expectedVersion, value) {
      const r = rows.get(`cas:${collection.length}:${collection}:${id}`);
      if (!r) return { ok: false, reason: "not-found" };
      if (r.version !== expectedVersion) return { ok: false, reason: "conflict", version: r.version };
      calls.writes.push({ op: "updateIf", collection });
      r.data = structuredClone(value); r.version += 1;
      return { ok: true, version: r.version };
    },
    async generation() { return 0; },
    async remove(id) { calls.writes.push({ op: "remove", collection: rows.get(id)?.collection }); rows.delete(id); },
    async count(collection) { return [...rows.values()].filter((r) => r.collection === collection).length; },
  };
  for (const [collection, list] of Object.entries(seedRows)) for (const data of list) { const id = `r${++seq}`; rows.set(id, { id, collection, createdAt: new Date(Date.now() + seq), data: structuredClone(data), key: null }); }
  const allowed = permissions ? new Set(permissions) : null;
  // ── Secrets (ctx.api.secrets, core 0.48.0): same names, bounds and answers as services/secrets.ts, in memory (no sealing here: nothing is written anywhere). ──
  // `secrets: { name: value }` pre-fills; `secretsUnreadable: [name]` makes those names answer like a value sealed by another server ("unreadable").
  const secretStore = new Map(Object.entries(secretSeed).map(([k, v]) => [k, String(v)]));
  const unreadable = new Set(secretsUnreadable);
  for (const k of unreadable) if (!secretStore.has(k)) secretStore.set(k, "");
  const SECRET_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,47}$/;
  const secretsAllowed = () => { if (allowed && !allowed.has("secrets")) { calls.denied.push("secrets"); return false; } return true; };
  const secretsApi = {
    set: async (name, value) => {
      if (!secretsAllowed()) return { ok: false, reason: "no-permission" };
      if (typeof name !== "string" || !SECRET_NAME.test(name)) return { ok: false, reason: "invalid-name" };
      if (typeof value !== "string" || value.length < 1 || value.length > 4096) return { ok: false, reason: "invalid-value" };
      if (!secretStore.has(name) && secretStore.size >= 20) return { ok: false, reason: "too-many" };
      secretStore.set(name, value); unreadable.delete(name); calls.secrets.push({ op: "set", name });
      return { ok: true };
    },
    get: async (name) => (secretsAllowed() && typeof name === "string" && secretStore.has(name) && !unreadable.has(name) ? secretStore.get(name) : null),
    has: async (name) => secretsAllowed() && typeof name === "string" && secretStore.has(name) && !unreadable.has(name),
    state: async (name) => (!secretsAllowed() || typeof name !== "string" || !secretStore.has(name) ? "absent" : unreadable.has(name) ? "unreadable" : "set"),
    remove: async (name) => { if (!secretsAllowed() || typeof name !== "string") return false; const had = secretStore.delete(name); unreadable.delete(name); if (had) calls.secrets.push({ op: "remove", name }); return had; },
    names: async () => (secretsAllowed() ? [...secretStore.keys()].sort().slice(0, 20) : []),
  };
  const need = (permission, value) => {
    if (!allowed || allowed.has(permission)) return value;
    calls.denied.push(permission);
    throw new Error(`permission « ${permission} » non déclarée dans module.json (permissions)`);
  };
  // Un membre protégé par une permission : lisible (ou refusé), et remplaçable par un test (`ctx.api.store = autreStockage`) comme un champ ordinaire.
  const guarded = (permission, make) => { let replaced; let made; return { enumerable: true, configurable: true, get: () => (replaced !== undefined ? replaced : need(permission, (made ??= make()))), set: (v) => { replaced = v; } }; };
  // ── Fichiers (ctx.api.files, cœur 0.2.13) : mêmes règles que services/files.ts, en mémoire. ──
  const UPLOAD_NAME = /^[0-9a-f-]{36}\.(png|jpg|webp|gif|mp4|webm|ogg|mp3|wav|m4a|aac|svg)$/;
  const CLAIM_WINDOW_MS = 30 * 60_000;
  const limitBytes = filesQuota.bytes ?? 4 * 1024 * 1024 * 1024, limitFiles = filesQuota.files ?? 20_000;
  const fileRows = new Map();
  for (const u of uploads) {
    const o = typeof u === "string" ? { url: u } : u;
    const name = /^(?:\/uploads\/)?([^/\\?#%]+)/.exec(String(o.url))?.[1] ?? String(o.url);
    fileRows.set(name, { bytes: o.bytes ?? 1000, by: o.by ?? "u1", ageMs: o.ageMs ?? 0, owner: o.owner ?? null });
  }
  const fileName = (ref) => {
    if (typeof ref !== "string" || ref.length > 400) return null;
    const name = /^(?:\/uploads\/)?([^/\\?#%]+)(?:[?#][^\\]*)?$/.exec(ref)?.[1];
    return name && UPLOAD_NAME.test(name) ? name : null;
  };
  const mine = (r) => r.owner === "me";
  const filesApi = {
    claim: async (url) => {
      const done = (result) => { calls.files.push({ op: "claim", url, result }); return result; };
      if (allowed && !allowed.has("files")) { calls.denied.push("files"); return done({ ok: false, reason: "no-permission" }); }
      if (!person) return done({ ok: false, reason: "no-person" });
      const name = fileName(url);
      if (!name) return done({ ok: false, reason: "invalid" });
      const r = fileRows.get(name);
      if (!r) return done({ ok: false, reason: "unknown" });
      if (mine(r)) return done({ ok: true, url: `/uploads/${name}`, bytes: r.bytes, already: true });
      if (r.owner !== null) return done({ ok: false, reason: "taken" });
      if (r.by !== person.id) return done({ ok: false, reason: "not-uploader" });
      if (r.ageMs > CLAIM_WINDOW_MS) return done({ ok: false, reason: "expired" });
      const own = [...fileRows.values()].filter(mine);
      if (own.length + 1 > limitFiles || own.reduce((t, x) => t + x.bytes, 0) + r.bytes > limitBytes) return done({ ok: false, reason: "quota" });
      r.owner = "me";
      return done({ ok: true, url: `/uploads/${name}`, bytes: r.bytes, already: false });
    },
    remove: async (url) => {
      const done = (result) => { calls.files.push({ op: "remove", url, result }); return result; };
      if (allowed && !allowed.has("files")) { calls.denied.push("files"); return done({ ok: false, reason: "no-permission" }); }
      const name = fileName(url);
      if (!name) return done({ ok: false, reason: "invalid" });
      const r = fileRows.get(name);
      if (!r) return done({ ok: true, removed: false });
      if (!mine(r)) return done({ ok: false, reason: "not-yours" });
      fileRows.delete(name);
      return done({ ok: true, removed: true });
    },
    owns: async (url) => { const n = fileName(url); return (!allowed || allowed.has("files")) && !!n && !!fileRows.get(n) && mine(fileRows.get(n)); },
    usage: async () => {
      if (allowed && !allowed.has("files")) return { files: 0, bytes: 0, limitFiles: 0, limitBytes: 0 };
      const own = [...fileRows.values()].filter(mine);
      return { files: own.length, bytes: own.reduce((t, x) => t + x.bytes, 0), limitFiles, limitBytes };
    },
  };

  // ── Assistant uploads (ctx.api.files.upload, core 0.18.0): same rules as services/assistantUploads.ts, in memory, same check of the bytes. ──
  const staged = new Map();
  const upNow = () => (assistantUploads?.nowMs ? assistantUploads.nowMs() : Date.now());
  const upNo = (reason, message) => ({ ok: false, reason, message });
  const upCheck = async () => import("@/core/services/assistantUploadCheck");
  const upMine = (id) => { const st = staged.get(String(id ?? "")); if (!st) return upNo("unknown", "Unknown upload."); if (upNow() - st.at > 30 * 60_000) { staged.delete(st.id); return upNo("expired", "This upload expired (30 minutes). Start a new one."); } return st; };
  const upWrite = (st, offset, data) => {
    if (st.result) return upNo("invalid", "This upload is already finished.");
    if (offset < 0 || offset > st.buf.length) return upNo("invalid", `Send the file in order: ${st.buf.length} bytes received.`);
    if (offset + data.length > st.bytes) return upNo("size", "This piece goes past the announced size.");
    st.buf = Buffer.concat([st.buf.subarray(0, offset), data, st.buf.subarray(offset + data.length)]);
    return { ok: true, received: st.buf.length, total: st.bytes, complete: st.buf.length === st.bytes };
  };
  const uploadApi = {
    begin: async (input = {}) => {
      if (!assistantUploads || (allowed && !allowed.has("files"))) return upNo("not-allowed", "Uploading is not possible here.");
      const C = await upCheck();
      const accept = (Array.isArray(input.accept) && input.accept.length ? input.accept : C.ASSISTANT_KINDS).filter((k) => C.ASSISTANT_KINDS.includes(k));
      if (!accept.length) return upNo("invalid", "accept must list image, video and/or audio.");
      const max = Math.max(...accept.map((k) => C.ASSISTANT_MAX_BYTES[k]));
      if (!Number.isInteger(input.bytes) || input.bytes < 1) return upNo("invalid", "Give the exact size of the file in bytes.");
      if (input.bytes > max) return upNo("size", "The file is too large.");
      if (!/^[0-9a-f]{64}$/i.test(String(input.sha256 ?? "").trim())) return upNo("invalid", "Give the sha256 of the file as 64 hexadecimal characters.");
      if ([...staged.values()].filter((x) => !x.result && upNow() - x.at <= 30 * 60_000).length >= (assistantUploads.open ?? 3)) return upNo("busy", "This access already has 3 uploads in progress.");
      const id = createHash("sha256").update(`${Math.random()}${upNow()}`).digest("hex").slice(0, 32);
      staged.set(id, { id, at: upNow(), bytes: input.bytes, sha256: String(input.sha256).trim().toLowerCase(), accept, label: String(input.label ?? "").replace(/[^\p{L}\p{N} ._'-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60), buf: Buffer.alloc(0), result: null });
      return { ok: true, upload: id, putUrl: `${siteUrl}/api/assistant-upload/${id}.${"x".repeat(43)}`, partBytes: C.HTTP_PART_BYTES, chunkBytes: C.CHUNK_BYTES, chunks: Math.ceil(input.bytes / C.CHUNK_BYTES), expiresAt: new Date(upNow() + 30 * 60_000).toISOString(), maxBytes: max };
    },
    chunk: async (input = {}) => {
      if (!assistantUploads) return upNo("not-allowed", "Uploading is not possible here.");
      const C = await upCheck();
      const st = upMine(input.upload); if (st.ok === false) return st;
      const raw = typeof input.data === "string" ? input.data.replace(/\s+/g, "") : "";
      if (!Number.isInteger(input.index) || input.index < 0) return upNo("invalid", "index must be the number of the piece, starting at 0.");
      if (!raw || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw) || raw.length % 4 === 1) return upNo("invalid", "data must be plain base64.");
      const data = Buffer.from(raw, "base64");
      if (data.length > C.CHUNK_BYTES) return upNo("size", "A piece is too large.");
      if (data.length !== C.CHUNK_BYTES && input.index !== Math.ceil(st.bytes / C.CHUNK_BYTES) - 1) return upNo("invalid", "Every piece except the last one must be exactly the piece size.");
      return upWrite(st, input.index * C.CHUNK_BYTES, data);
    },
    finish: async (input = {}) => {
      if (!assistantUploads) return upNo("not-allowed", "Uploading is not possible here.");
      const C = await upCheck();
      const st = upMine(input.upload); if (st.ok === false) return st;
      if (st.result) return { ...st.result, already: true };
      if (st.buf.length !== st.bytes) return upNo("incomplete", `Only ${st.buf.length} of ${st.bytes} bytes were received.`);
      if (createHash("sha256").update(st.buf).digest("hex") !== st.sha256) { st.buf = Buffer.alloc(0); return upNo("hash", "The sha256 of the received bytes does not match."); }
      const checked = await C.checkAssistantFile(st.buf, st.accept);
      if (!checked.ok) { staged.delete(st.id); return upNo(checked.reason, checked.message); }
      const own = [...fileRows.values()].filter(mine);
      if (own.length + 1 > limitFiles || own.reduce((t, x) => t + x.bytes, 0) + st.buf.length > limitBytes) return upNo("quota", "This module has no room left for files.");
      const name = `${createHash("sha256").update(st.id).digest("hex").slice(0, 8)}-0000-4000-8000-${st.id.slice(0, 12)}.${checked.ext}`;
      fileRows.set(name, { bytes: st.buf.length, by: `assistant:${assistantUploads.tokenId ?? "t1"}`, ageMs: 0, owner: "me" });
      st.result = { ok: true, url: `/uploads/${name}`, kind: checked.kind, type: checked.ext, bytes: st.buf.length, label: st.label, width: checked.width, height: checked.height, durationSeconds: checked.durationSeconds, codec: checked.codec, alpha: checked.alpha };
      calls.files.push({ op: "upload", url: st.result.url, result: st.result });
      return { ...st.result, already: false };
    },
    cancel: async (input = {}) => {
      if (!assistantUploads) return upNo("not-allowed", "Uploading is not possible here.");
      const st = upMine(input.upload); if (st.ok === false) return st;
      if (!st.result) staged.delete(st.id);
      return { ok: true };
    },
  };
  filesApi.upload = uploadApi;

  // ── Journal central (ctx.api.log, cœur après 0.5.1) : mêmes règles que core/journal/write.ts, en mémoire. ──
  const logApi = {
    write: async (entry) => {
      try {
        const { journal: j } = await loadCore();
        const action = typeof entry?.action === "string" ? entry.action.trim() : "";
        if (!j.ACTION_RE_FOR_MODULE.test(action) || j.RESERVED_ACTION_RE.test(action)) return false;
        const decl = logEvents.find((e) => e.key === action);
        const level = j.isLevel(entry.level) ? entry.level : decl?.level ?? "info";
        const data = decl ? j.shapeData(decl, entry.data) : {};
        const line = { action, target: j.cleanText(entry.target) ?? "", level, data, actor: logActor };
        calls.log.push(line);
        return true;
      } catch { return false; }
    },
  };
  const migrationApi = !migration ? {} : {
    seedInstance: async (target, request) => {
      calls.seeds.push([target, request]);
      if (typeof seedResult === "function") return seedResult(target, request);
      return seedResult ?? { created: true, instanceKey: String(request?.nickname ?? target).toLowerCase().replace(/[^a-z0-9]+/g, "-") };
    },
    clearSetting: async (k) => { calls.cleared.push(k); cleared.add(k); },
  };
  const legacyValues = legacy && typeof legacy === "object" ? { ...legacy } : null;
  const legacyCheck = (k) => { if (!legacyValues || !Object.hasOwn(legacyValues, k)) throw Object.assign(new Error(`"${k}" is not declared in legacySettings`), { code: "undeclared" }); };
  const legacyApi = !legacyValues ? {} : {
    legacy: {
      keys: () => Object.keys(legacyValues),
      get: async (k) => { legacyCheck(k); const v = legacyValues[k]; return v === undefined || v === null || (typeof v === "string" && v.trim() === "") ? null : v; },
      clear: async (k) => { legacyCheck(k); calls.legacyCleared.push(k); legacyValues[k] = null; },
    },
  };
  return {
    ...migrationApi,
    ...legacyApi,
    viewer: null,   // (core 0.66.0) `{ id, name }` in an administration context, null elsewhere: a test that needs a person overrides it, e.g. `Object.assign(ctx, { viewer: { id: "u-camille", name: "Camille" } })`
    can: () => false,   // `ctx.can` exists in every context since core 0.2.0, false outside an administration context: a test that needs a right overrides it
    moduleId,
    instance: { id: `id-${key}`, key, basePath, name },
    locale, defaultLocale, locales,
    // (core 0.48.0) `caller`: the option puts `ctx.caller` on the context of a service method under test, e.g. `fakeCtx({ caller: { kind: "module", id: "other", instance: "x", instanceId: "id-x" } })`; absent otherwise, like the real core.
    ...(serviceCaller === undefined ? {} : { caller: Object.freeze(Object.assign(Object.create(null), serviceCaller)) }),
    ...(timezone === null ? {} : { timezone: siteZone }),   // cœur 0.6.4 ; `timezone: null` = un cœur plus ancien, sans cette clé
    params: Object.freeze({ ...(opts.params ?? {}) }),   // cœur 0.2.14 : `{ slug }` dans une route « …/:slug », `{}` ailleurs
    setting: (k) => (cleared.has(k) ? undefined : settings[k]),
    async resolveChoice(k) {
      calls.choices.push(k);
      const r = choices[k];
      return structuredClone(typeof r === "function" ? await r() : r ?? { status: "none" });
    },
    theme,
    // `overlay: null` = an older core, without `ctx.overlay`
    // (core 0.25.0) `uploadsDir`: where `ctx.overlay.preview` reads the files (the real files of your test, in a temporary folder); the drawing is the real one
    ...(opts.overlay === null || !composeKit ? {} : { overlay: opts.uploadsDir && composeKit.preview ? Object.freeze({ ...composeKit, preview: (c, o) => composeKit.preview(c, { ...(o ?? {}), uploadsDir: opts.uploadsDir }) }) : composeKit }),
    // (core 0.38.0) `search: null` = an older core, without `ctx.search`
    ...(opts.search === null || !searchKit ? {} : { search: searchKit }),
    visit: { lastVisit },
    t: (k, vars) => { let s = messages[k] ?? k; for (const [n, v] of Object.entries(vars ?? {})) s = s.replaceAll(`{${n}}`, String(v)); return s; },
    calls,
    /** Tout ce que le module a rangé dans son stockage : [{ id, collection, data }] (sans passer par la permission « storage »). */
    dumpStore: () => [...rows.values()].map((r) => ({ id: r.id, collection: r.collection, data: structuredClone(r.data) })),
    /** (core 0.18.0) Plays the one-time PUT address of an assistant upload: `bytes` (a Buffer) written at `offset` (default 0). Returns what the route answers. */
    putUpload: (upload, bytes, offset = 0) => { const st = upMine(upload); return st.ok === false ? st : upWrite(st, offset, Buffer.from(bytes)); },
    /** Les fichiers encore présents (ctx.api.files) : [{ url, bytes, owner }], owner = « me » (revendiqué par ce module), une autre instance, ou null. */
    /** Les lignes écrites au journal central (ctx.api.log) : `[{ action, target, level, data, actor }]`. */
    dumpLog: () => structuredClone(calls.log),
    dumpFiles: () => [...fileRows].map(([name, r]) => ({ url: `/uploads/${name}`, bytes: r.bytes, owner: r.owner })),
    api: Object.defineProperties({
      siteUrl,
      // (core after 0.65.0) `ctx.api.social.profile(value)`: the core's own function, with the `social` block you give (absent on an older core).
      ...(socialKit ? { social: { profile: (value) => socialKit.socialProfile(socialKit.parseSocialSpec(opts.social), value) } } : {}),
      // (core 0.57.0) The rule of the `shares` field: the same code as the core (absent on an older core, like the real `ctx.api.shares`).
      ...(normalizeShares ? { shares: { normalize: (ids, raw) => normalizeShares(ids, raw) } } : {}),
      seo: { jsonLd: (data) => (data && typeof data["@type"] === "string" ? { tag: "script", jsonLd: { "@context": "https://schema.org", ...data } } : null) },
      qr: async (text) => { calls.qr.push(text); return `<svg data-qr="${String(text).replace(/"/g, "&quot;")}"></svg>`; },
      png: async (spec) => { calls.png.push(spec); return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { headers: { "content-type": "image/png" } }); },
      services: {
        available: async (name) => name in services,
        providers: async (name) => {
          const list = serviceInstances[name] ?? (services[name] ? [{ instance: `${name}-provider`, name, methods: services[name] }] : []);
          return list.slice(0, 50).map((p, i) => ({ id: `id-${p.instance}`, key: p.instance, name: p.name ?? p.instance, module: p.module ?? "provider", version: p.version ?? 1, each: !!serviceInstances[name], master: i === 0 }));
        },
        call: async (name, method, args, opts) => {
          calls.services.push([name, method, args]);
          if (opts?.provider !== undefined) {
            const list = serviceInstances[name] ?? (services[name] ? [{ instance: `${name}-provider`, methods: services[name] }] : []);
            const target = list.find((p) => `id-${p.instance}` === opts.provider);
            if (!target) return { ok: false, reason: "unavailable" };
            const pick = target.methods?.[method];
            if (typeof pick !== "function") return { ok: false, reason: "no_method" };
            try { return { ok: true, value: await pick(args, callerOfThisModule) }; } catch { return { ok: false, reason: "failed" }; }
          }
          const fn = services[name]?.[method];
          if (!services[name]) return { ok: false, reason: "unavailable" };
          if (typeof fn !== "function") return { ok: false, reason: "no_method" };
          try { return { ok: true, value: await fn(args, callerOfThisModule) }; } catch { return { ok: false, reason: "failed" }; }
        },
        callAll: async (name, method, args) => {
          calls.services.push([name, method, args]);
          const list = serviceInstances[name] ?? (services[name] ? [{ instance: key, name, methods: services[name] }] : []);
          return Promise.all(list.map(async (p) => {
            const fn = p.methods?.[method];
            if (typeof fn !== "function") return { instance: p.instance, name: p.name, ok: false, error: "no_method" };
            try { return { instance: p.instance, name: p.name, ok: true, value: await fn(args, callerOfThisModule) }; } catch { return { instance: p.instance, name: p.name, ok: false, error: "failed" }; }
          }));
        },
      },
      // ctx.api.rateLimit (core after 0.61.0): same tiers as the core (5 failures in a row: 1 h, then 3, 5, 8, 13, 21, 34, 55, 89 h), in memory; the clock is real.
      rateLimit: (() => {
        const HOURS = [1, 3, 5, 8, 13, 21, 34, 55, 89], rows = new Map();
        const id = (scope, key) => {
          if (typeof scope !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(scope)) throw new TypeError("rateLimit: scope must be 1 to 40 letters, digits, '.', '_' or '-'");
          if (key !== undefined && (typeof key !== "string" || key.length > 500)) throw new TypeError("rateLimit: key must be a string of at most 500 characters");
          return `${scope}\n${key || "*"}`;
        };
        const state = (r) => (r?.until > Date.now() ? { allowed: false, retryAfterSec: Math.ceil((r.until - Date.now()) / 1000) } : { allowed: true, retryAfterSec: 0 });
        return {
          check: async (scope, key) => state(rows.get(id(scope, key))),
          fail: async (scope, key) => {
            const k = id(scope, key), now = Date.now(), r = rows.get(k) ?? { failures: 0, strikes: 0, last: 0, until: 0 };
            if (r.last && now - r.last > 7 * 24 * 3_600_000) { r.failures = 0; r.strikes = 0; } else if (r.last && now - r.last > 3_600_000) r.failures = 0;
            r.failures += 1; r.last = now; let blocked = false;
            if (r.failures >= 5) { r.strikes += 1; r.failures = 0; r.until = now + HOURS[Math.min(r.strikes, HOURS.length) - 1] * 3_600_000; blocked = true; }
            rows.set(k, r);
            return { ...state(r), blocked };
          },
          succeed: async (scope, key) => { rows.delete(id(scope, key)); },
        };
      })(),
      visitor: {
        fingerprint: (request, scope) => {
          const h = request?.headers ?? request;
          const get = (n) => (typeof h?.get === "function" ? h.get(n) : null);
          const chain = String(get("x-forwarded-for") ?? "").split(",").map((v) => v.trim()).filter(Boolean);
          const ip = chain.length ? chain[chain.length - 1] : String(get("x-real-ip") ?? "").trim() || "local";
          return createHash("sha256").update(`fake-salt\n${moduleId}\n${String(scope ?? "").slice(0, 64)}\n${ip}`).digest("base64url").slice(0, 22);
        },
      },
      // `ctx.api.links.measured(url)` : hors site réel il n'y a pas de lien court, l'adresse revient telle quelle (comme sur un site où « Compter les clics » est désactivé).
      links: { measured: async (url) => String(url ?? "") },
      // (core 0.26.0) Where this instance's overlay elements are placed. Option `overlayPlacement`: [{ name, active, elements: ["alerts"] }] (none by default);
      // `overlayPlacement: null` = an older core, without `ctx.api.overlays`.
      ...(opts.overlayPlacement === null ? {} : { overlays: { placement: async (element) => {
        const pages = (opts.overlayPlacement ?? []).filter((p) => !element || (p.elements ?? []).includes(element)).map((p) => ({ name: String(p.name), active: p.active !== false }));
        calls.overlayPlacement.push(element ?? null);
        return { placed: pages.length > 0, onActivePage: pages.some((p) => p.active), pages };
      } } }),
      files: filesApi,
      secrets: secretsApi,
      log: logApi,
      privacy: { declarations: async () => ((!allowed || allowed.has("privacy")) ? structuredClone(privacyDeclarations) : { modules: [], truncated: false }) },
      rawg: { configured: async () => (!allowed || allowed.has("rawg")) && rawgConfigured, cover: async (title) => { calls.rawg.push(title); if (allowed && !allowed.has("rawg")) return { status: "no-key", url: null }; return typeof rawgCover === "function" ? rawgCover(title) : rawgCover; }, candidates: async (title) => { calls.rawgCandidates.push(title); if (allowed && !allowed.has("rawg")) return { status: "no-key", candidates: [] }; return typeof rawgCandidates === "function" ? rawgCandidates(title) : rawgCandidates; } },
      net,
      site: async () => site,
      brand: async () => brand,
      // `ctx.api.adminTheme({ scheme })` (cœur après 0.6.6) : même forme que le cœur, avec de petites valeurs d'exemple (clair/sombre) ; ne pas s'appuyer sur les couleurs exactes.
      adminTheme: (o) => {
        const scheme = ["light", "dark"].includes(o?.scheme) ? o.scheme : "auto";
        const pick = { light: ":root{--cur-bg:#faf7f2;--cur-fg:#2b2622;--cur-accent:#6c5ce7;color-scheme:light}", dark: ":root{--cur-bg:#15141a;--cur-fg:#ecebf2;--cur-accent:#9b8cff;color-scheme:dark}" };
        calls.adminTheme.push(o ?? {});
        return { css: scheme === "auto" ? `${pick.light}@media (prefers-color-scheme: dark){${pick.dark}}` : pick[scheme], scheme, wordmark: { html: '<a class="cur-wordmark" data-curiosa-wordmark="" href="https://github.com/helldog136/Curiosa" rel="noopener">Curiosa</a>', css: ".cur-wordmark{font-style:italic;font-weight:600}" } };
      },
      instances: {
        list: async () => instances,
        pending: async () => setUpOffers(),
        setUp: async (id) => {
          calls.setUps.push(id);
          if (allowed && !allowed.has("instances.setup")) { calls.denied.push("instances.setup"); return { ok: false, reason: "no-permission" }; }
          if (!person) return { ok: false, reason: "no-person" };
          if (person.role !== undefined && person.role !== "admin" && person.role !== "owner") return { ok: false, reason: "denied" };
          const target = typeof id === "string" ? installedModules[id] : undefined;
          if (!target) return { ok: false, reason: "not-installed" };
          if (!setUpNeeds(target).length || id === moduleId) return { ok: false, reason: "undeclared" };
          if (target.instances > 0) return { ok: true, state: "present" };
          target.instances = 1; target.setUpBy = key;
          return { ok: true, state: "created" };
        },
      },
      entries: { list: async (o) => { calls.entries.push(o); return entries; } },
    }, {
      // Ces trois capacités demandent une permission : sans elle, le simple fait d'y toucher échoue (voir l'option `permissions`).
      store: guarded("storage", () => store),
      mail: guarded("mail", () => ({ configured: async () => mailConfigured, send: async (m) => { calls.mail.push(m); return typeof mailResult === "function" ? mailResult(m) : mailResult; } })),
      topics: guarded("topics", () => ({
        // Une seule page (`next: null`), comme un sujet fourni par un module ; le curseur factice « n » reprend à partir du n-ième élément.
        collectPage: async (topic, o) => {
          calls.topics.push([topic, o]);
          const source = topics[topic] ?? [];
          const all = typeof source === "function" ? await source(o) : source;
          const from = Number(o?.cursor ?? 0) || 0, size = o?.limit ?? 50;
          return { items: all.slice(from, from + size), next: from + size < all.length ? String(from + size) : null };
        },
        collect: async (topic, o) => {
        calls.topics.push([topic, o]);
        if (o?.from !== undefined || o?.to !== undefined) {
          const ms = (v) => (v === undefined || v === null ? undefined : v instanceof Date ? v.getTime() : /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(String(v)) ? Date.parse(String(v)) : NaN);
          const [a, b] = [ms(o.from), ms(o.to)];
          if (Number.isNaN(a) || Number.isNaN(b) || (a !== undefined && b !== undefined && a > b)) throw new Error("topics.collect: invalid window");
        }
        const source = topics[topic] ?? [];
        const all = typeof source === "function" ? await source(o) : source;
        return o?.limit ? all.slice(0, o.limit) : all;
      } })),
    }),
  };
}
