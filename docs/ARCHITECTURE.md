# Architecture

## Principe : un cœur agnostique, tout le reste en données

Le dépôt ne contient **aucun** texte, lien, couleur ou identité d'un site particulier.
Tout ce qui est visible vit en base (SQLite via Prisma) et se règle dans l'admin.
Les rares valeurs d'infrastructure (URL publique, chemin de la base) sont des variables
d'environnement (`.env.example`). Conséquence : sauvegarder `data/` et la base suffit à
sauvegarder un site entier.

## Modules, instances, sections

Le cœur ne connaît **que** des modules. Il fournit : l'authentification, les langues, les
réglages, le stockage des entrées et leur éditeur, les redirections, le rendu de blocs et
l'exécution des modules. Rien de plus.

- Un **module** est un type (code + manifeste) : `blog`, `links`, `codes`, `pages`, `collection`
  (vierge), `hero`, `contact-form`, `live-status`… installés depuis le catalogue ou un dépôt git (le cœur n'en contient aucun).
- Une **instance** (`ModuleInstance`) est un exemplaire configuré. Le manifeste dit si le module
  est `single` (une seule instance : RSS, statut live) ou `multiple` (autant qu'on veut : blogs,
  listes de liens, formulaires). Chaque instance a un identifiant technique stable (dérivé de son surnom), un surnom d'admin (superflu s'il n'y en a qu'une, voir `src/core/instanceLabel.ts`), des noms publics par langue, un chemin
  public (`basePath`, null = pas de page), sa place dans le menu, ses réglages
  (`instance.<id>.<clé>`) et son stockage privé.
- Un module s'exécute **une fois par instance** : `ctx.setting()` renvoie les réglages de
  l'instance courante, `ctx.instance` l'identifie. Deux instances du module « bannière » =
  deux bannières aux textes différents.
- Les modules **à contenu** (`content` dans le manifeste) n'ont pas besoin de code : ils
  déclarent affichage, comportement au clic et champs, et le cœur fournit l'éditeur
  multilingue, les pages publiques (liste + entrée), le sitemap, les liens `/go/…` et la
  section d'accueil « dernières entrées ». Un blog, une liste de réseaux sociaux et une liste de
  codes promo ne diffèrent que par ces réglages.
- Une **section** est un morceau qu'une instance offre à la page d'accueil (déclaré dans le
  manifeste, rendu par `sections.<id>(ctx, options)`). L'accueil est la liste ordonnée des
  sections placées dans l'admin ; le bandeau d'accueil lui-même est la section du module `hero`.

Pourquoi « tout est une entrée » pour le contenu : un code promo est un article avec un code et
un lien, un réseau social est un article avec un lien et une icône. Un seul éditeur, une seule
logique de langues, un seul sitemap — et un module qui sait lire des entrées marche pour toutes.

## Une seule admin

`/admin` est l'unique interface. Sa barre latérale regroupe par **type de module** une entrée par
instance configurée (nommée par la personne qui gère le site) ; chaque instance est une sous-page de cet admin
(`/admin/entries?c=<clé>` pour ses entrées, `/admin/instances/<id>` pour ses réglages). Les
sections « Site » (accueil, navigation, réglages, redirections) et « Modules » (liste, catalogue,
installation depuis git) complètent l'ensemble. Aucun module n'a son propre back-office.

**Adresses de l'admin.** Toute adresse d'une page d'administration est écrite dans `src/core/adminLinks.ts` (constantes et fonctions : `entriesHref`, `instanceHref`, `moduleHref`…), jamais en littéral ailleurs ; `tests/core/admin-links.test.mjs` le vérifie. Quand une page se déplace, son ancienne adresse reste et redirige vers la nouvelle place (paramètres conservés).

## Admin simple et avancée

Chaque personne choisit sa version de l'admin (`User.advanced`, bascule dans la barre latérale ; défaut :
simple). La version **simple** s'adresse à quelqu'un qui ne connaît rien au web : thèmes de couleurs prêts à
l'emploi plutôt que des sélecteurs, barre d'outils de mise en forme (gras, lien, liste…) plutôt que du Markdown
à connaître, pas d'adresses, de slugs, d'étiquettes, de champs personnalisés, de sources techniques ni
d'installation depuis git, un tableau de bord « pour bien démarrer ». La version **avancée** montre tout.
Règle d'implémentation : un formulaire n'envoie le marqueur `__adv` que s'il a affiché les champs techniques,
et son action serveur ne modifie les champs techniques que si le marqueur est présent — éditer en mode simple
ne remet donc jamais à zéro ce que le mode avancé a réglé. Les modules marquent leurs réglages techniques
`"advanced": true`.

## Communication entre modules : les sujets

Un module *consommateur* (type `overlay`, par exemple) déclare dans son manifeste les sujets qu'il
digère et leur format ; les modules *fournisseurs* exposent des éléments à ce format
(`provides` + `exports`). Le cœur (`src/core/services/topics.ts`) valide, filtre par étiquette,
applique les abonnements choisis dans l'admin et ajoute la provenance. Les modules ne se
connaissent pas entre eux. `core.entry` (les entrées publiées de toute instance à contenu) est
fourni d'office : un blog nourrit un overlay sans code. Voir [MODULES.md](MODULES.md#échanger-des-informations-entre-modules--les-sujets).

## Le cœur offre, les modules apportent

Voir [PLATFORM.md](PLATFORM.md) : les *services* génériques (QR, MCP, stockage, sujets, envois — `src/core/services/`) sont
strictement séparés des *fonctionnalités* (modules), et reliés dans une racine de composition (`src/core/platform.ts`).

## API MCP

`/api/mcp` (Model Context Protocol, JSON-RPC sur HTTP) n'a aucun outil codé en dur : le service `src/core/services/mcp/`
serveur les outils que lui fournissent des *fournisseurs* (`src/core/platform.ts`) — les actions déclarées par tous les modules
actifs, plus des actions éditoriales du moteur de contenu pour les instances à contenu. Authentification par jetons hachés (`ApiToken` : plafond lecture / écriture + accès action par action, relus à chaque requête), authentification par en-tête `Authorization: Bearer` ou, jeton par jeton et sur option (`mcp.urlTokens`), par adresse secrète `/api/mcp/<jeton>`, interrupteur général (`mcp.enabled`), retrait possible par instance, validation des arguments contre un
sous-ensemble de JSON Schema, limitation de débit, audit des écritures. Invariants : une action destructrice n'est jamais accordée par défaut ; le moteur de contenu ne laisse un
assistant créer ou modifier que des brouillons. Côté admin, une seule entrée « Assistants IA » (`/admin/assistants`, la liste de tous les assistants, puis une adresse par onglet : `/requests`, `/history`, `/settings` ; les anciennes adresses `?tab=…` redirigent ; `/admin/assistants/<id>` pour un accès) réunit les accès et la maintenance par IA ; ses adresses et la correspondance avec les anciennes pages (`/admin/mcp`, `/admin/maintenance-ia`, qui redirigent) sont dans `core/services/mcp/assistantsLinks.ts`. `/api/mcp` et les jetons existants sont inchangés.

## Modèle de données (`prisma/schema.prisma`)

- **ModuleInstance** (+ `InstanceTranslation`) : `moduleId`, `key`, `basePath`, `enabled`, menu,
  et les réglages de présentation des modules à contenu (`display`, `clickAction`, `features`,
  `fieldSchema`, repli de langue, liens `/go`).
- **Entry** : partie commune à toutes les langues. **EntryTranslation** : `locale`, `slug`,
  `title`, `summary`, `body` — un slug est unique *par instance et par langue*.
- **Module** : modules installés (builtin ou git) et leur état. **ModuleRecord** : stockage privé
  d'une instance.
- **Redirect** : `path` → `targetUrl`, ou → lien d'une entrée (`entryId`).
- **Setting** : clé/valeur JSON, avec une valeur par langue pour les réglages traduisibles.
- **User**, **AuditLog**.

## Settings cache (`src/core/settings.ts`, `src/core/db.ts`)

`getSetting` reads from a process-level cache of the raw `Setting` rows (JSON text only, parsed per read, so a caller that mutates a value never changes the next request).
The cache is valid for the current **settings generation**: the database client is extended (`db.ts`) so that every write to `Setting`, also inside an interactive transaction,
bumps the generation, and the next read reloads the table. A 15 s age limit covers a writer in another process (a maintenance script); a test or a tool that changes the
database behind the client calls `resetSettingsCache()`. Never cache admin or per-visitor data this way: settings are site-wide.

## Résolution d'une URL (`src/app/(site)/[...path]/page.tsx`)

1. `/go/<instance>/<entrée>` — redirection courte (si l'instance l'autorise).
2. L'instance montée sur `/<basePath>` : la `page()` du module si elle en définit une, sinon
   liste (`/<basePath>`) ou entrée (`/<basePath>/<slug>`) rendues par le cœur.
3. Une redirection externe enregistrée pour ce chemin.
4. L'instance montée à la racine (`basePath` vide, ex. le module `pages`) : `/<slug>`.
5. Sinon 404.

Les chemins réservés (`admin`, `api`, `m`, `go`, `uploads`…) et les codes de langue ne peuvent
être ni un chemin d'instance ni une redirection (validé à la création).

## Langues

Trois notions indépendantes :

| | Où se règle | Détail |
|---|---|---|
| Langue **du site** (par défaut) | Réglages | Pas de préfixe d'URL. |
| Langues **proposées aux personnes qui visitent** | Réglages | Préfixe `/en`, `/nl`… posé par `src/proxy.ts` qui réécrit vers la route sans préfixe et transmet la langue par en-tête (jamais cru s'il vient du client). Une langue non activée donne un 404. |
| Langue de l'**admin** | Réglage du site + compte de chaque personne | Texte de l'interface depuis `src/locales/<code>.json`, repli sur l'anglais. |

**Comment la langue d'une page `/en/…` est décidée** (tout est dans `src/proxy.ts`, `src/core/i18n/request.ts` et la mise en page du site) :

1. le proxy voit `/en/privacy`, réécrit vers `/privacy`, pose l'en-tête `x-curiosa-locale: en` et un en-tête de **preuve** secret (`x-curiosa-lp`, tiré au hasard par processus) ;
2. Next relance le proxy sur l'adresse réécrite (`/privacy`) : ce second passage **conserve** la langue si (et seulement si) la preuve est la bonne. Avant la 0.2.6, il l'effaçait : toutes les pages `/en/…` sortaient dans la langue par défaut (`<html lang="fr">` sur un site français), même avec l'anglais activé ;
3. la mise en page du site ne sert la langue de l'URL que si elle est **activée** (réglage `i18n.enabled`) ; sinon, 404. La langue de l'administration (`i18n.adminDefault`) n'y change rien.

**Activer l'anglais sur un site de test** : *Réglages › Langues* (« Proposer le site dans d'autres langues »). Sur une base jetable sans interface : réglages `i18n.default` = `"fr"` et `i18n.enabled` = `["fr","en"]` (JSON, langue vide). Sans `i18n.enabled`, seule la langue par défaut existe et `/en/…` répond 404 (jamais du français sous une adresse anglaise). Le test `tests/core/locale-routing.test.mjs` verrouille les trois points.

Contenu : chaque entrée n'exige qu'**une** traduction. Dans l'éditeur, les autres langues
s'ajoutent via un bouton. Une personne qui visite dans une langue sans version voit la langue par
défaut (désactivable par instance) avec un bandeau. Changer de langue conserve la page :
comme les slugs diffèrent selon la langue, un slug « étranger » redirige vers la bonne
traduction (`findEntryBySlug`). Les liens `hreflang` sont générés pour les entrées traduites.

## Sécurité

- Redirections : seules les URLs saisies (ou le lien d'une entrée) sont atteignables ;
  schémas limités à `http(s)`/`mailto`.
- Markdown rendu **sans HTML brut** ; liens sortants `noopener`. Each fenced code block gets a "Copy" button (`src/components/site/CodeBlock.tsx`, client component, labels `site.code.*` given by the site and admin layouts through `CodeCopyProvider`; copy helper with fallback: `src/core/copyText.ts`).
- Envois d'images : détection par signature, SVG refusé, 5 Mo max, nom aléatoire.
- Admin : session JWT (Auth.js), droits revérifiés en base à chaque page/action, limitation
  des tentatives de connexion, première installation protégeable par `SETUP_TOKEN`.
- Modules : voir ci-dessous.

## Exécution des modules

Détails dans [MODULES.md](MODULES.md). Un module est un dépôt git avec un `module.json`
(manifeste + formulaire de réglages) et un `index.mjs` (ES module sans dépendance ni build). Il
contribue des **blocs déclaratifs** à des **emplacements** (slots) et des **sections**, expose des
routes `/m/<clé d'instance>/…`, filtre le corps des entrées, définit sa propre page publique, ajoute
un panneau d'admin. Le cœur s'occupe du rendu, du thème et des langues.

Les modules sont **du code de confiance** : ils tournent dans le processus du serveur. Les
garde-fous sont organisationnels et explicites : installation réservée à la personne propriétaire,
hébergeurs autorisés (`MODULES_ALLOWED_HOSTS`), clone sans hooks ni protocoles exotiques,
module installé **actif** (installé = actif, pas d'état intermédiaire), manifeste validé, taille et liens symboliques contrôlés,
version épinglable (`#tag`), mises à jour manuelles. Un module qui plante est isolé (log
+ ignoré), il ne casse pas le site.
