// Frontières d'architecture : le cœur OFFRE des services génériques ; les modules APPORTENT des
// fonctionnalités. Ces tests empêchent que l'un déborde sur l'autre. (`npm test`)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { parseNeutralityRules, findViolations, loadNeutralityText } from "./helpers/neutrality.mjs";
import { catalogueIds } from "./helpers/extras.mjs";

/**
 * Identifiants de modules que le cœur ne doit jamais connaître : TOUS ceux du catalogue (curiosa-extras/catalogue/index.json) quand le dépôt
 * des modules est présent (CURIOSA_EXTRAS_DIR, ou à côté du cœur ; CURIOSA_CATALOGUE_INDEX pour un autre fichier). Sans catalogue (intégration
 * continue du cœur seul), on garde un petit garde-fou de départ et le test le dit, au lieu d'une liste qui vieillit sans que personne la tienne.
 */
const FALLBACK_MODULE_IDS = ["blog", "links", "codes", "pages", "hero", "partnerships", "sponsors", "maze-overlay"];
/** Exceptions EXPLIQUÉES (audit B2) : le relais `ctx.api.rawg` (services/rawgRelay.ts, déprécié depuis la 0.3.0) nomme le module « Jaquettes de jeux » (`game-covers`) vers lequel il relaie les anciens modules ; la reprise finale qui citait aussi `game-suggestions` et `planning` est retirée (plancher 0.6.18). Il disparaît avec le relais. Une entrée = un fichier + les identifiants tolérés. */
// `categories.ts` writes the word "audience" (one of the ten fixed MCP themes) and `store.ts` the word "collection" (what `ctx.api.store` calls a group of records): words of the vocabulary, not references to the modules of the same names, which were added to the catalogue later.
const KNOWN_CITATIONS = { "src/core/services/rawgRelay.ts": ["game-covers"], "src/core/services/mcp/categories.ts": ["audience"], "src/core/services/store.ts": ["collection"] };
function moduleIdsKnownToNobody(t) {
  const fromCatalogue = catalogueIds();
  if (fromCatalogue) return fromCatalogue;
  t.diagnostic("catalogue des modules absent (CURIOSA_EXTRAS_DIR / CURIOSA_CATALOGUE_INDEX) : garde-fou réduit, identifiants du catalogue NON vérifiés");
  return FALLBACK_MODULE_IDS;
}

const read = (p) => fs.readFileSync(p, "utf8");
const walk = (dir) =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(dir, e.name);
        return e.isDirectory() ? walk(p) : [p];
      })
    : [];
/** Spécificateurs d'import / export-from d'un fichier source. */
const importsOf = (file) => [...read(file).matchAll(/(?:import|export)\s[^'"]*?from\s+["']([^"']+)["']|import\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
const code = (dir) => walk(dir).filter((f) => /\.(ts|tsx|mjs|js)$/.test(f));

test("les services du cœur sont génériques : chacun n'importe que ce qu'il a le droit de connaître", () => {
  // service → imports autorisés (hors modules node:*, paquets tiers et fichiers du même service)
  const rules = {
    // The audit writer is allowed in a few services because it stays a primitive: the database and the journal vocabulary, nothing else.
    "src/core/auditRecord.ts": ["@/core/db", "@/core/journal/events"],
    "src/core/services/qr.ts": [],
    "src/core/services/render.ts": [],
    "src/core/services/store.ts": ["@/core/db"],
    // Sealed values of a module instance: the database, the sealing primitive and the audit writer (a core primitive like the database: it knows the database and the
    // journal vocabulary only), nothing else (no module, no settings cache, no session).
    "src/core/services/secrets.ts": ["@/core/db", "@/core/seal", "@/core/auditRecord"],
    "src/core/services/uploads.ts": ["@/core/config", "@/core/audioTypes", "@/core/uploadLimits"],
    "src/core/services/index.ts": [],
    // Le client réseau ne connaît rien du cœur (ni modules, ni réglages, ni base) : il est aussi chargé seul par le kit de test.
    "src/core/services/net.ts": [],
    // Le mécanisme MCP ne connaît ni les modules, ni le contenu, ni les instances (adminLinks.ts : adresses pures, sans dépendance).
    "src/core/services/mcp": ["@/core/db", "@/core/settings", "@/core/modules/types", "../../adminLinks", "@/core/adminLinks", "@/core/auditRecord"],
    // Les sujets connaissent les modules (c'est leur objet) ; le sujet du cœur vient du moteur de contenu.
    "src/core/services/topics.ts": ["@/core/auth/accountTopic", "@/core/content/topics", "@/core/instances", "@/core/settings", "@/core/modules/budget", "@/core/modules/context", "@/core/modules/registry", "@/core/modules/types"],
  };
  for (const [target, allowed] of Object.entries(rules)) {
    const files = fs.statSync(target).isDirectory() ? code(target) : [target];
    for (const file of files) {
      for (const spec of importsOf(file)) {
        if (!spec.startsWith("@/") && !spec.startsWith("../")) continue; // tiers, node:, next/…
        assert.ok(allowed.includes(spec), `${file} importe « ${spec} » : un service du cœur ne doit pas dépendre de cela`);
      }
    }
  }
});

test("aucun service du cœur ne cite un module en particulier", (t) => {
  const ids = moduleIdsKnownToNobody(t);
  for (const file of code("src/core/services")) {
    for (const id of new Set(ids)) {
      if (KNOWN_CITATIONS[file]?.includes(id)) continue;
      assert.ok(!new RegExp(`["'\`]${id}["'\`]`).test(read(file)), `${file} cite le module « ${id} »`);
    }
  }
});

test("le cœur ne contient aucun module et n'en connaît aucun par son identifiant (s'il en dépendait, ce ne serait pas un module)", (t) => {
  for (const dir of ["src/modules-builtin", "modules-community", "modules-examples"]) assert.ok(!fs.existsSync(dir), `${dir} : les modules vivent dans curiosa-extras`);
  const ids = moduleIdsKnownToNobody(t);
  for (const file of [...code("src/core"), ...code("src/app"), ...code("src/components")]) {
    const text = read(file);
    for (const id of ids) {
      // Une valeur de display ("links", "codes") ou un type de bloc n'est pas un identifiant de module : on ne
      // cherche que les comparaisons/accès directs à un module précis.
      assert.ok(!new RegExp(`(manifest\\.id|moduleId|\\.id)\\s*===?\\s*["']${id}["']`).test(text), `${file} compare un identifiant à « ${id} »`);
      assert.ok(!new RegExp(`find\\([^)]*===\\s*["']${id}["']`).test(text), `${file} cherche le module « ${id} »`);
    }
  }
});

test("chaque service du catalogue existe et est documenté dans docs/PLATFORM.md", () => {
  const catalogue = read("src/core/services/index.ts");
  const doc = read("docs/PLATFORM.md");
  for (const m of catalogue.matchAll(/id: "([a-z]+)".*?where: "([^"]+)"/g)) {
    assert.ok(fs.existsSync(`src/core/${m[2]}`), `service ${m[1]} : ${m[2]} introuvable`);
    assert.ok(doc.includes(`\`${m[1]}\``) || doc.includes(m[2]), `service ${m[1]} absent de docs/PLATFORM.md`);
  }
});

test("le service QR produit un SVG et borne l'entrée", async () => {
  const { qrSvg } = await import("../src/core/services/qr.ts");
  const svg = await qrSvg("https://example.com");
  assert.match(svg, /^<svg/);
  assert.ok((await qrSvg("x".repeat(5000))).startsWith("<svg"));
});

test("l'identité visuelle a UNE source : le site, les overlays et les modules lisent la même palette", () => {
  const brand = read("src/core/brand.ts");
  assert.ok(brand.includes("buildPalette"), "brand.ts calcule sa palette avec buildPalette");
  assert.ok(read("src/core/color.ts").includes("buildPalette(background, accent, extra)"), "buildTheme repose sur buildPalette");
  for (const f of ["src/app/overlays/[key]/page.tsx", "src/core/modules/context.ts"]) {
    assert.ok(read(f).includes("buildTheme"), `${f} doit lire le thème via buildTheme (même calcul que le site)`);
  }
  // le site public passe par la composition des skins (basic < skin < retouches), dont la couche « basic » est EXACTEMENT buildPalette (tests/core/skins-compose.test.mjs)
  assert.ok(read("src/app/(site)/layout.tsx").includes("resolveLook"), "le site public lit son apparence via la composition des skins");
  assert.ok(read("src/core/skins/compose.ts").includes("buildPalette(bg, accent, { accent2: R.accent2, surface: R.surface, text: R.text })"), "la composition de basic repose sur buildPalette");
});

test("une case à cocher lue avec getAll() porte une valeur (sinon le navigateur envoie « on »)", () => {
  const files = [...code("src/app"), ...code("src/components")];
  const names = new Set();
  for (const f of files) for (const m of read(f).matchAll(/formData\.getAll\(\s*"([^"]+)"/g)) names.add(m[1]);
  for (const f of files) {
    for (const m of read(f).matchAll(/<Checkbox\b[^>]*?name="([^"]+)"[^>]*?\/?>/g)) {
      if (names.has(m[1])) assert.ok(/\bvalue=/.test(m[0]), `${f} : <Checkbox name="${m[1]}"> est lu avec getAll() mais n'a pas de value`);
    }
  }
});

test("l'admin ne montre pas les identifiants techniques d'instance en mode simple", () => {
  // L'identifiant technique (instance.key / i.key) n'apparaît dans l'interface que derrière « advanced ».
  const listing = read("src/app/admin/(panel)/modules/[id]/ModuleView.tsx");
  assert.ok(/advanced && <span[^>]*><span className="font-mono">\{i\.key\}/.test(listing), "la page d'un module ne doit montrer la clé qu'en mode avancé");
  const detail = read("src/app/admin/(panel)/instances/[id]/InstanceView.tsx");
  assert.ok(/advanced && <>[^]*instances\.technicalId[^]*instance\.key/.test(detail), "la page d'une instance ne doit montrer la clé qu'en mode avancé");
});

test("accueil fluide : la liste d'entrées s'adapte à la place de sa case, pas à la largeur de l'écran", () => {
  const list = read("src/components/site/EntryList.tsx");
  assert.ok(list.includes("auto-fill") && list.includes("minmax("), "colonnes intrinsèques (auto-fill + minmax)");
  assert.ok(!/\b(sm|md|lg|xl):grid-cols-/.test(list), "pas de colonnes réglées sur la largeur de l'écran : dans une case étroite, les cartes seraient écrasées");
});

test("le framework est agnostique de toute donnée métier", (t) => {
  const text = loadNeutralityText(); // règles locales : NEUTRALITY_TERMS ou .neutrality-terms
  if (!text.trim()) return t.diagnostic("neutralité NON vérifiée : ni NEUTRALITY_TERMS ni .neutrality-terms");
  const rules = parseNeutralityRules(text);
  assert.ok(rules.length > 0, "aucune règle valide dans les termes de neutralité");
  const files = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter((f) => f && !/(package-lock\.json|\.(png|jpe?g|ico|woff2?))$/.test(f) && fs.existsSync(f));
  assert.ok(files.length > 100, "les fichiers suivis doivent être listés");
  const violations = findViolations(files.map((f) => [f, fs.readFileSync(f, "utf8")]), rules);
  assert.deepEqual(violations.map((v) => `${v.file} (règle n°${rules.findIndex((r) => r.term === v.term) + 1})`), [], "donnée propre à un site : le framework doit rester neutre");
});

test("installation : chaque variable CURIOSA_* lue par le code est documentée (.env.example ou docs/INSTALL.md)", () => {
  const doc = read(".env.example") + read("docs/INSTALL.md");
  const internal = new Set(["CURIOSA_SERVER_PID", "CURIOSA_TEST_IMPORT_LOCAL"]); // SERVER_PID : passée par le serveur à la tâche de mise à jour ; TEST_IMPORT_LOCAL : crochet des tests de media_import (ignoré en production), pas un réglage
  const used = new Set();
  for (const f of [...code("src"), "scripts/update.mjs", "scripts/update-lib.mjs", "scripts/install-kind.mjs", "scripts/shared-lib.mjs", "scripts/docker-entrypoint.mjs"]) for (const m of read(f).matchAll(/\benv\.(CURIOSA_[A-Z_]+)/g)) used.add(m[1]);
  assert.ok(used.has("CURIOSA_RESTART_COMMAND") && used.has("CURIOSA_SUPERVISED") && used.has("CURIOSA_INSTALL"));
  for (const v of used) if (!internal.has(v)) assert.ok(doc.includes(v), `${v} est lue par le code mais absente de .env.example / docs/INSTALL.md`);
});

test("mises à jour : le code partagé par les deux chemins (Docker et archive) ne dépend d'aucun processus ni d'aucun port, et rien n'est réimplémenté", () => {
  for (const f of ["scripts/install-kind.mjs", "scripts/shared-lib.mjs", "scripts/update-plan.mjs"]) {
    assert.ok(!/update-proc|update-lib|child_process|\/proc\b/.test(read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")), `${f} : code partagé, importable par le site et par le conteneur sans tirer la gestion des processus`);
  }
  const lib = read("scripts/update-lib.mjs");
  assert.ok(/from "\.\/shared-lib\.mjs"/.test(lib), "le chemin « archive » appelle le code partagé");
  for (const dup of [/function planUpdate\b/, /function compareVersions\b/, /function resolveSqlitePath\b/, /fs\.copyFileSync\(dbBackup/, /"prisma", "migrate", "deploy"/]) assert.ok(!dup.test(lib), `update-lib.mjs ne réimplémente pas ${dup} (scripts/shared-lib.mjs)`);
  // Le site (admin, MCP) lit le plan et le type d'installation aux mêmes endroits que les scripts.
  const service = read("src/core/updates/service.ts");
  assert.ok(service.includes("scripts/shared-lib.mjs") && service.includes("scripts/install-kind.mjs"));
});

test("mises à jour : le redémarrage n'est jamais supposé — sans commande ni superviseur, le serveur n'est pas coupé", () => {
  const lib = read("scripts/update-lib.mjs");
  assert.ok(/else if \(supervised\) \{[\s\S]*stopSite\(/.test(lib), "arrêt du site seulement s'il est supervisé");
  assert.ok(!/process\.kill\(serverPid/.test(lib), "plus d'arrêt d'UN seul pid : tout le site est arrêté (scripts/update-proc.mjs)");
  assert.ok(lib.includes('restart: "needed"') || lib.includes('save({ restart: "needed" })'));
});

test("un fichier « use client » n'exporte pas de valeur lue côté serveur : côté serveur ce n'est qu'une référence client, pas la valeur (le build de production échoue : « is not iterable »)", () => {
  const files = [...code("src/app"), ...code("src/components")].filter((f) => /\.tsx?$/.test(f));
  const isClient = (f) => /^\s*["']use client["']/.test(read(f));
  const resolve = (from, spec) => {
    const base = spec.startsWith("@/") ? `src/${spec.slice(2)}` : spec.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(from), spec)) : null;
    return base ? [".tsx", ".ts", "/index.tsx", "/index.ts"].map((e) => base + e).find((c) => fs.existsSync(c)) : null;
  };
  // Valeurs (tableaux, objets, textes, nombres) exportées par un fichier client : un composant ou une fonction est bien une référence utilisable.
  const values = new Map();
  for (const f of files.filter(isClient)) for (const m of read(f).matchAll(/^export const (\w+)(?::[^=\n]+)?\s*=\s*(?=[\[{"'`\d])/gm)) { if (!values.has(f)) values.set(f, new Set()); values.get(f).add(m[1]); }
  const bad = [];
  for (const f of files.filter((x) => !isClient(x))) {
    for (const m of read(f).matchAll(/import\s+(?!type\b)\{([^}]+)\}\s+from\s+["']([^"']+)["']/g)) {
      const target = resolve(f, m[2]);
      const names = target && values.get(target);
      if (!names) continue;
      for (const n of m[1].split(",").map((x) => x.trim().split(/\s+as\s+/)[0])) if (names.has(n)) bad.push(`${f} importe « ${n} » de ${target} (fichier « use client »)`);
    }
  }
  assert.deepEqual(bad, [], "mettez la valeur dans un module sans « use client » (ex. accessLabelKeys.ts) et importez-la des deux côtés");
});

test("pages d'admin : aucune fonction anonyme passée à un formulaire client (React la refuse) — on passe l'action serveur elle-même", () => {
  for (const f of code("src/app/admin")) {
    if (!f.endsWith(".tsx") || /^\s*["']use client["']/.test(read(f))) continue;
    assert.ok(!/<ActionForm[^>]*action=\{(async\s*)?\(/.test(read(f)), `${f} : <ActionForm action={() => …}> n'est pas sérialisable ; exportez une action depuis actions.ts`);
  }
});

test("HTML valide dans les pages : jamais de <form> à l'intérieur d'un <p> (le navigateur ferme le <p> et React échoue à l'hydratation)", () => {
  for (const f of [...code("src/app"), ...code("src/components")].filter((x) => x.endsWith(".tsx"))) {
    const text = read(f);
    for (const m of text.matchAll(/<p\b[^>]*>(?:(?!<\/p>)[\s\S])*?<form\b/g)) assert.fail(`${f} ligne ${text.slice(0, m.index).split("\n").length} : <form> dans un <p>`);
  }
});

test("routes : jamais de « catch-all optionnel » [[...x]] sous un segment qui a aussi sa page (le build de production le refuse ; npm test ne lance pas next build)", () => {
  const bad = [];
  for (const file of walk("src/app").filter((f) => /\[\[\.\.\.[^\]]+\]\]/.test(f))) {
    const dir = file.split("/").slice(0, file.split("/").findIndex((s) => /^\[\[\.\.\./.test(s)));
    // un emplacement parallèle (@slot) se comporte comme le segment qui le contient
    const owner = dir[dir.length - 1].startsWith("@") ? dir.slice(0, -1) : dir;
    if (["page.tsx", "page.ts", "page.js"].some((p) => fs.existsSync([...owner, p].join("/")))) bad.push(file);
  }
  assert.deepEqual(bad, [], "utilisez [...x] (catch-all obligatoire) : l'adresse du segment est déjà couverte par page.tsx ou default.tsx");
});

test("rôles (0.2.0) : aucune comparaison directe du rôle d'une personne hors de access.ts et auth.ts (utiliser can(), isOwner(), hasRole() ou levelOf())", () => {
  // `user.role`, `me.role`, `actor.role`, `target.role`, `by.role`, `u.role`… lus comme propriété (pas dans une chaîne ni une clé de traduction).
  const RE = /(?<![\w."'`-])(user|me|actor|target|by|u|owner|row|member|viewer|account)\??\.role\b(?!s)/;
  // Le rôle porté par la session (JWT) ne décide jamais : seul auth.ts l'écrit.
  const JWT = /session\??\.user\??\.role\b|token\.role\b/;
  const allowed = new Set(["src/core/auth/access.ts", "src/auth.ts"]);
  const offenders = [];
  for (const file of [...code("src/core"), ...code("src/app"), ...code("src/components")]) {
    if (allowed.has(file)) continue;
    read(file).split("\n").forEach((line, i) => { if (RE.test(line) || JWT.test(line)) offenders.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)}`); });
  }
  assert.deepEqual(offenders, [], `\n${offenders.join("\n")}`);
});
