# Référence des modules

> **Première fois ?** Lisez d'abord le tutoriel pas à pas : [CREATE-A-MODULE.md](CREATE-A-MODULE.md).
> Pour savoir si votre module respecte tout cela, lancez `npm run module:check -- <dossier>` : le kit de test du cœur ([TESTSUPPORT.md](TESTSUPPORT.md)) vérifie les exigences une par une, en langage simple.
> Cette page en est la **référence exhaustive** : chaque champ du manifeste, chaque clé du code, chaque bloc, chaque
> service. L'exemple complet et fonctionnel, qui utilise toutes les capacités, est
> `examples/guestbook` (`curiosa-extras/examples/guestbook`) (un livre d'or modéré) ; le plus petit module utile est
> `examples/announcement-banner` (`curiosa-extras/examples/announcement-banner`). Un test
> (`tests/docs-coverage.test.mjs`) vérifie que cette page cite chaque capacité présente dans le code.

Sommaire : [anatomie](#anatomie-dun-module) · [manifeste `module.json`](#le-manifeste-modulejson) · [code `index.mjs`](#le-code-indexmjs) ·
[contexte `ctx`](#le-contexte-ctx) · [blocs](#blocs) · [sujets](#échanger-des-informations-entre-modules-les-sujets) ·
[admin](#panneau-dadmin-riche-formulaires-et-boutons-pilotés-par-le-module) · [MCP](#api-mcp-exposer-des-actions-aux-assistants) ·
[thème](#thème-du-site-et-apparence-dun-module) · [e-mail](#envoyer-un-e-mail) · [jaquettes RAWG](#jaquettes-de-jeux-rawg) · [fichiers envoyés](#fichiers-envoyés-garder-et-supprimer-ctxapifiles) · [RSS](#alimenter-le-flux-rss) ·
[overlay](#overlay-type-overlay) · [sauvegarde](#sauvegarde-lisible-sans-le-framework) · [installer et publier](#installer-publier-catalogue) ·
[sécurité](#sécurité-à-lire-avant-dinstaller)

## Anatomie d'un module

Un module = un dépôt git avec, **à la racine** :

```
module.json      manifeste (obligatoire)
index.mjs        code (si le module fait plus que déclarer des réglages et du contenu)
locales/fr.json  textes du module par langue (facultatif) : { "clé": "texte avec {variable}" }
```

Pas de `npm install`, pas de build : le fichier est chargé tel quel par Node (ES module). Si vous avez
besoin de dépendances, livrez un fichier unique déjà empaqueté. Un module n'importe **rien** du cœur : tout passe par
l'objet `ctx` (voir plus bas). Les modules du catalogue (dépôt `curiosa-extras`) sont bâtis exactement de la même façon.

Limites à connaître : le dépôt ne doit pas dépasser 10 Mo (le dossier `.git` ne compte pas), aucun lien symbolique n'y est
toléré, `main` doit pointer un fichier `.mjs` ou `.js` **à l'intérieur** du module. Un module dont le manifeste ou le code ne se
charge pas est ignoré (journalisé) sans jamais empêcher le site de fonctionner. Le cœur ne contient aucun module : un module ne peut donc pas être « pris pour » un module du cœur.

### Module et instances

Le module est le **type** ; l'admin en crée des **instances** (la première à l'installation, les suivantes par Modules → « Ajouter une
instance »). Votre code tourne **une fois par instance** : `ctx.setting()` renvoie les réglages de
l'instance courante et `ctx.instance.key` l'identifie. N'écrivez jamais comme s'il n'y avait qu'un
exemplaire : un site peut en avoir plusieurs (deux blogs, deux formulaires de contact…). Si votre
module n'a de sens qu'une fois, déclarez `"instances": "single"`. Le stockage (`ctx.api.store`) est propre à chaque instance.

#### La première instance (cœur 0.16.0)

**Installé veut dire « une première copie existe ».** Toute installation (page « Ajouter », fiche d'une extension, dépôt personnel, assistant IA `maintenance_module_install` seul ou en lot, cascade de dépendances) crée d'elle-même l'instance : clé = identifiant du module (ou la première libre), réglages par défaut, noms par défaut dans chaque langue, puis votre `hooks.onInstanceCreate`. Rien n'est à régler avant (R8) : un module qui ne marche pas sans configuration est quand même créé et montre **son propre état « à régler »** (liste de ce qui manque dans l'admin), jamais rien. Le cœur n'ouvre aucune connexion et n'abonne rien : c'est à votre crochet et à vos réglages de le faire, une fois les réglages donnés.

- **Pas de clé de manifeste pour y échapper.** Une instance neuve doit donc être inoffensive : pas d'appel réseau, d'abonnement ni de robot dans `onInstanceCreate` tant que les réglages ne sont pas remplis.
- **Ce qui ne crée pas de première instance :** les appelants qui ont leur propre chemin (`restoreKept: false` : restauration d'une sauvegarde, cible d'une graine `seedInstance` qui reçoit l'instance semée, assistant de départ, cascade qui crée l'instance du fournisseur elle-même) et `firstInstance: false` (un réseau social ajouté avec son surnom). Des données gardées d'une désinstallation précédente reviennent à la place d'une instance neuve. Une instance retirée plus tard à la main n'est jamais recréée (mise à jour, redémarrage) : seuls « Mettre en place » (page des extensions) et `ctx.api.instances.setUp` la recréent, à la demande.
- **Modules déjà installés sans copie (avant 0.16.0).** Au premier démarrage de 0.16.0, **une seule fois** (réglage `core.firstInstances.v1`), le cœur crée la première instance des modules sans instance qui montrent quelque chose au direct (un élément d'overlay) ou offrent un service qu'un autre module installé déclare, **à condition** qu'ils n'aient ni page publique, ni tâche planifiée, ni `onInstanceCreate`, ni donnée gardée, ni ligne « instance retirée » au journal, et que leurs besoins durs soient déjà fournis. Chaque création est notée au journal (`instance.create`, acteur « system »). Les autres restent tels quels avec leur bouton « Mettre en place ». Le détail est dans `src/core/modules/firstInstances.ts`.

#### Trois noms, trois publics

| Nom | Pour qui | Détail |
|---|---|---|
| **Surnom** | l'administrateur | Distingue deux instances du même module dans l'admin (« Actus », « Chaîne 2 »). **Superflu — donc jamais demandé ni affiché — tant qu'il n'y a qu'une instance** : le libellé est alors le nom du module. Demandé à la création de la 2e instance (et pour la 1re, si elle n'en a pas). Unique parmi les instances du même module. |
| **Nom public** | les personnes qui visitent | Traduit par langue, affiché sur le site (menu, titre de page). Démarre à la valeur du surnom. |
| **Identifiant technique** | le code, les URL, les agents | Dérivé du surnom à la création (« Chaîne 2 » → `chaine-2`) : lisible dans `/overlays/<id>`, `/m/<id>/…`, les outils MCP (`chaine-2__list_entries`). Ne change jamais quand on renomme le surnom, pour que les liens continuent de marcher. **Visible en mode avancé seulement.** |

Votre module reçoit `ctx.instance.key` (l'identifiant) et `ctx.instance.name` (le nom public) ; il n'a pas à connaître le surnom.

### Type d'un module

Chaque module a un **type** (`"type"` dans `module.json`) qui décide où il apparaît dans l'admin
et comment ses instances sont exposées :

| Type | Pour | Particularité |
|---|---|---|
| `content` | blog, liens, codes promo, pages… | déduit de `content` ; éditeur d'entrées fourni par le cœur |
| `social` | un réseau social (Twitch, YouTube, Instagram…) | fournit son bouton au cœur (sujet `social.link`) ; une instance par compte |
| `overlay` | sources navigateur OBS | chaque instance est servie sur `/overlays/<clé>` (page nue, fond transparent) via `overlay()` |
| `widget` | morceaux de pages (bandeau, formulaire…) | défaut quand il n'y a pas de `content` |
| `integration` | services externes (Twitch, Discord…) | — |
| `utility` | outils divers (RSS…) | — |

The admin is **one interface**. The sidebar lists only the **pinned** modules (see "Menu placement" below), one link per module, filed under **Content**, **Community** and **Tools** (see "Section of a pinned instance"). The fixed entries of **Site** and **Administration** belong to the core; **Live**, **Calendar** and **Overlays** are groups inside **Tools**, and **Accounts and connections** (in **Site**) replaces the former Networks group and Connections section.
Everything else lives in **Modules** (the *Administration* section, address `/admin/extensions`): a page with four tabs, *Installed* (modules and their instances, by family, with search), *Add* (the catalogue, with detail windows), *Updates* (modules behind; owner only) and *My catalogues* (advanced). The addresses are `/admin/extensions`, `/admin/extensions/add`, `/admin/extensions/updates` and `/admin/extensions/personal`; the old ones (`/admin/modules`, `/admin/catalogue`, `/admin/integrations`, `/admin/overlays`) redirect, parameters kept. The page of a module (`/admin/modules/<id>`) and of an instance (`/admin/instances/<id>`) do not change: they are sub-pages of this admin, with their settings (generated from `settings`), their subscriptions (see "topics") and the module's `adminPanel`.

**The word is "module".** What the manifest calls a module is called "module" in every text a person reads, in both languages (rule R34, [ADR 0011](adr/0011-admin-redesign-vocabulary-menu-and-access.md)); the address `/admin/extensions`, translation keys and manifest keys keep their names.

**What a module may declare for the menu.** Only `place` / `places[]`, `family`, `menuGroup`, `adminMenuOrder`, `menuIcon`, `rights` and `dashboard.{tasks, quickActions, cards}` (with an optional `right` on each contribution). The sidebar never reads the module's emoji or a free-form `adminMenu` for a new module (a legacy `adminMenu` is mapped to a placement by `defaultPlacement`); the emoji stays on cards. Everyone sees only what they can open: the menu, the dashboard and the search ask `canOpen(user, href)` (`src/core/adminAccess.ts`, see [ADMIN-NAVIGATION.md](ADMIN-NAVIGATION.md)). A task, a shortcut or a card of a module that leads to a **core page** must declare the `right` that page needs (the kit advises `dashboard.coreLinkRight` otherwise), and the module must also grant the `<module>:open` access to the roles that should see its pages: a link to a page the person cannot open is hidden. The keys are additive; an older core ignores them.

**Les rubriques du menu (cœur 0.7.0).** *Contenu*, *Communauté*, *Outils* et *Connexions* reçoivent les instances épinglées (un seul lien par module) ; *Site* est réservée au cœur et dit, dans l'ordre : **Accueil et menu** (page d'accueil, menu du site, lien et bouton d'en-tête, boutons de réseaux : des onglets), **Apparence** (tout ce qui change l'allure : skin, couleurs, polices, fond, halo, disposition de l'en-tête), **Réglages** (nom, logo, langues, confidentialité, recherche, visibilité dans les IA, e-mail, adresse web), **Liens courts** ; *Administration* ; *Compte*. Un module n'ajoute rien à *Site* : ni `menu`, ni `adminPages`, ni `suggestInMenu` ne changent. Deux entrées du menu ne portent jamais le même nom ni le même premier mot (tests `menu-hub` et `sidebar-groups`) ; un module qui veut régler l'allure ou l'identité du site le dit dans son texte d'aide avec un lien vers ces pages, sans en créer une autre.

#### Rangement dans le menu : épinglée ou seulement dans Extensions

Une instance est **épinglée au menu** (placement `menu`) ou **seulement dans Extensions** (placements `integrations` et `overlays`, noms conservés pour ne pas perdre les choix déjà faits). Le cœur décide du choix par défaut, **sans rien demander au module**, à partir de son manifeste seul, dans cet ordre :

1. type `overlay` **ou** permission `overlay` **sans `page` ni `sections`** → **seulement dans Extensions** (placement `overlays`). Un module qui a une page (`"page": true`) ou des sections d'accueil ET la permission `overlay` (cœur 0.2.6) n'est pas un simple overlay : il passe aux règles suivantes (il garde son adresse OBS dans Extensions, et peut toujours être rangé dans Overlays par choix). Les sites déjà en service ne bougent pas : au premier démarrage du cœur 0.2.6, chaque instance concernée qui n'avait pas de choix reçoit, une fois, le rangement « overlays » qu'elle avait ; seules les instances créées ensuite suivent la nouvelle règle ;
2. type `social` ou `integration` → **seulement dans Extensions** (`integrations`) ;
3. module à `content` → **épinglée**, sauf une simple liste de liens qui s'ouvrent ailleurs (`content.display: "links"` avec `clickAction: "external"`) → **seulement dans Extensions** ;
4. les autres (`widget`, `utility`, type inconnu ou absent) : s'ils ont des données à gérer, c'est-à-dire des actions `mcp`, un service `offers` ou un service `requires` → **épinglée** ; sinon → **seulement dans Extensions**.

Sur les modules du dépôt `curiosa-extras` (dossier `modules/`) : *épinglés* = `blog`, `codes`, `collection`, `contact-form`, `contacts`, `game-suggestions`, `pages`, `partnerships`, `planning`, `sponsors` ;
*seulement dans Extensions* = `discord-announcer`, `hero`, `links`, `live-status`, `press-kit`, `twitch-channel`, `youtube-channel` et les overlays `alerts-overlay`, `maze-overlay`, `sponsor-ticker`, `ticker-overlay`.
Un module sans type ni contenu (module tiers) suit la règle 4 ; pour qu'il soit épinglé par défaut, déclarez des actions `mcp` ou un `type` qui le dit.

**Épingler.** La personne qui gère le site peut changer ce choix instance par instance (« Épingler au menu » / « Retirer du menu », sur la page de réglages de l'instance et sur sa carte dans Extensions > Installées). Le rangement « overlays » n'est proposé que pour un overlay (type ou permission `overlay`) : posé sur autre chose, il est ignoré.
Ce choix est un réglage **du cœur**, mémorisé avec l'instance (`instance.<id>.__placement`) : le module ne le voit pas et n'a rien à déclarer. Il l'emporte toujours sur la règle ; revenir au choix par défaut l'efface.

**Rubrique d'une instance épinglée (cœur 0.7.0).** Elle se déduit du manifeste seul (`defaultSection` dans `menuPlacement.ts`), dans cet ordre :
1. la clé facultative `menuGroup` (voir ci-dessous) ;
2. la clé `family` (plus ancienne) : `content` et `community` tels quels, `connections` → *Connexions*, `overlays` → *Outils* ;
3. le type : `social` et `integration` → **Connexions** ; un simple overlay (type ou permission `overlay` sans `page` ni `sections`) → **Outils** ; un module à `content` ou de type `content` → **Contenu** ;
4. tout le reste → **Communauté**.

*Connexions* est un groupe **replié par défaut** (déplié quand la page ouverte s'y trouve ; le dernier choix est mémorisé dans le cookie `curiosa_nav_groups`, lu côté serveur : pas de clignotement) ; les trois autres rubriques sont des listes simples, et une rubrique vide n'est pas affichée. La pastille d'une instance reste sur son lien ; le total d'un groupe plié s'affiche sur son titre. Une instance non épinglée ne vit que dans Extensions, quelle que soit sa rubrique.

**`menuGroup` : dire soi-même où le module se range (cœur 0.7.0, aucun `minCore` à déclarer).** Facultatif : `"menuGroup": "content" | "community" | "tools" | "connections"`. Le type seul ne sait pas distinguer un outil personnel d'une page pour le public (les types `utility` et `widget` mélangent des outils, des pages pour l'audience et des connecteurs) : le module le dit. La clé **prime** sur `family` et sur la déduction par le type, pour la rubrique du menu **et** pour la famille de la liste *Installées* d'Extensions (mêmes mots). Elle **ne change rien d'autre** : ni l'épinglage par défaut (un connecteur reste « seulement dans Extensions » tant qu'on ne l'épingle pas), ni les overlays. Clé séparée, et non une valeur de plus pour `family`, pour qu'un cœur plus ancien l'ignore (il tolère les clés inconnues) au lieu de refuser le manifeste : sur un cœur plus ancien, le module se range comme avant. Toute autre valeur est refusée à l'installation par un cœur 0.7.0 ou plus récent. Sans la clé, la règle ci-dessus s'applique.

**Choisir soi-même : `family` (cœur 0.2.14, `"minCore": "0.2.14"`).** Quand la déduction ne convient pas (un outil de contenu sans `content` dans son manifeste, rangé « Communauté » faute de mieux), le module le dit : `"family": "content" | "community" | "connections" | "overlays"`. La clé **prime** sur la règle ci-dessus, pour le rangement (menu ou seulement dans Extensions), la rubrique du menu (`content` ou `community` ; avec `connections` ou `overlays`, la règle habituelle choisit la rubrique) et la famille d'Extensions. `content` et `community` : épinglée au menu ; `connections` : seulement dans Extensions ; `overlays` : permis **seulement** à un module qui peut servir une source navigateur (type ou permission `overlay`), sinon la clé est ignorée. Toute autre valeur est refusée à l'installation (validation du manifeste). **Sans la clé, la règle est strictement celle d'avant** (vérifié sur tout le catalogue) ; le choix de la personne (« Épingler au menu » / « Retirer du menu ») l'emporte toujours. Attention : un module qui **ajoute** `family` dans une mise à jour change le rangement par défaut de ses instances qui n'ont jamais été épinglées ou retirées à la main ; c'est le but, mais ne le faites pas à la légère.

**Pastille d'Extensions.** L'entrée Extensions cumule les modules en retard (propriétaire), les instances à régler (état *À configurer* ou *Erreur*) et les pastilles des instances qui ne sont pas épinglées : rien ne se cache parce qu'une extension n'est pas dans le menu.

##### Menu path: `adminMenu` (core 0.13.0, no `minCore` to declare)

A module says where its entry sits in the admin sidebar as a **path of groups**, separated by dots. All three keys are optional and additive; an older core ignores them (it tolerates unknown keys) and keeps the module in its usual section.

| Key | Role |
|---|---|
| `adminMenu` | `"Networks.Twitch"`: 1 to 3 segments. The last segment is the group; the entry sits inside it. A group exists as soon as it holds an entry, so nothing is hard-coded to networks (`"Shop.Orders"` works). |
| `menuIcon` | Line icon of the entry in the admin sidebar, one of the core set (`MENU_ICONS` in `src/core/adminSidebar.ts`: `doc`, `users`, `tv`, `calendar`, `cart`…). Absent: the icon of its section. Icons are decorative (the label always stays). An older core ignores the key. |
| `adminMenuOrder` | Integer 0 to 999, default 100. Inside a group, lower first; at equal value the connectors (type `integration`) come first, then alphabetical. |
| `adminMenuLabels` | `{ "shop": { "en": "Shop", "fr": "Boutique" } }`: titles for groups the core does not know, by canonical id (6 at most). |

**Segments are words or ids, in any case, with or without accents.** `Réseaux.Twitch`, `Reseaux.Twitch` and `networks.twitch` are the same group: each segment is resolved to a canonical id. The core knows a short table of groups (`core/modules/menuPath.ts`, `KNOWN_GROUPS`) with their English and French title and an icon: `content`, `community`, `tools`, `connections`, `live`, `calendar`, `obs` (Overlays, formerly « OBS »: the group of the ready-made overlays and of the custom overlay pages, 0.49.0), `networks` (Networks / Réseaux), `twitch`, `youtube`, `discord`, `instagram`, `tiktok`, `x` (also `twitter`), `bluesky`, `kick`, `facebook`, `mastodon`, `reddit`, `patreon`, `spotify`, `steam`, `github`. An unknown segment shows its own text, title-cased, with a generic folder icon (or the title from `adminMenuLabels`). Well-known groups come in the table order; unknown ones come after them, alphabetical.

**Where the groups go.** A root that is one of the four existing sections (`content`, `community`, `tools`, `connections`) adds its groups inside that section, after the section's own entries. Any other root (`networks`, `shop`…) is a new collapsible group placed just before Connections. A path is refused at install when it is empty, deeper than 3, has an empty or too long segment (40 characters), or starts with `site`, `admin`, `administration`, `account` or `compte` (these belong to the core).

**A module with a path is pinned to the menu by default** (it says where it wants to be); the person can still unpin it, and the choice wins. A module without `adminMenu` keeps its place, byte for byte. Groups are collapsed by default, the group holding the current page opens by itself, and the open or closed state is remembered like the other groups (cookie `curiosa_nav_groups`, read by the server so the menu does not jump).

##### Places: `place`, `places`, `placeSections` (core 0.31.0)

A module can say **where its settings and lists go** instead of having a page of its own: a **place** `group.page[.tab]` (`"live.alerts.look"`). The core builds the sidebar entry, the page and its tabs, and gathers what several modules add to the same place. Full contract, limits, merge rules and threat model: [PLACES.md](PLACES.md).

| Key | Role |
|---|---|
| `place` | `"community.games"`: the "use" panel and the "settings" tab of the module go there (section `main`). An older core ignores it. |
| `tabs[].place` | `"community.games.covers"`: everything of that tab (section = the tab id). **A core older than 0.31.0 refuses this key** (tabs are strict): declare `"minCore": "0.31.0"` or use `places[].fromTab`. |
| `places` | Full form, one entry per section: `id`, `place`, `order` (100 to 999), `level` (`basic` / `advanced`), `title`, `summary`, `seeAlso` (place ids), `settings` (keys), `fromTab` (a tab of the module page whose panel blocks show here), `blocks: true` (code below), `advancedOnly`, `define` (titles of a place the vocabulary does not know). An older core ignores it. |
| `placeSections` (code) | `{ <sectionId>: { render(ctx, { advanced, query }) } }` returns the blocks of a section declared with `blocks: true`; its forms run the module's `adminActions`. |

**Since core 0.34.0:** sections placed on core pages (`site.general.privacy`, `site.appearance.colors`, `obs.pages.addresses`…) show on those pages; the settings search finds every section and setting; `?…` links, `redirect: "?…"` answers and field ids are per module on a shared page (your code does not change: you still read `query.edit`); more than 3 sections of one module on one page only warns (the vocabulary can justify it); the catalogue index may carry `"places": ["live.alerts"]` so the module shows as a facet ("Adds settings to"); `adminBadge` shows on every place page that hosts your sections. Details: [PLACES.md](PLACES.md).

**Since core 0.47.0:** the owner can register a git repository (public or private) as a **personal catalogue**; its modules are merged into the catalogue with a "My repository" pill. **Since core 0.70.0** the repository is a *source* (added once, with a sentence of trust) and its modules are treated like official ones in every path, assistants included; the official catalogue does not vouch for them. See [PERSONAL-CATALOGUES.md](PERSONAL-CATALOGUES.md) and [ADR 0014](adr/0014-a-repository-the-owner-adds-is-trusted-once.md).

A module that places everything it shows leaves the sidebar on a core 0.31.0 or later (its page stays in Extensions, with "Where its settings are" at the top); on an older core it keeps its `adminMenu` entry: ship both during the transition. Settings of `sources` and `general` are never placed. `rare` and `advanced` settings fold into one « Réglages avancés » per section.

**Familles (Extensions > Installées).** Chaque module est rangé dans une famille, déduite elle aussi du manifeste seul (`extensionFamily`) : **Outils pour OBS** (type ou permission `overlay`) ; **Outils** (seulement par `menuGroup`) ; **Réseaux et connexions** (type `social` ou `integration`, `platform` déclarée,
ou simple liste de liens vers l'extérieur) ; **Contenu** (module à `content`) ; **Communauté** (le reste). Les modules en erreur ou à configurer passent en tête de leur famille. Pour un overlay, la carte affiche **l'adresse à coller dans OBS**
(`<SITE_URL>/overlays/<clé>`, avec un bouton « Copier » ; la route publique est inchangée).

**Plateformes.** Le champ facultatif `platform` du manifeste (voir ci-dessous) range le module dans *Réseaux et connexions* et ajoute une pastille de plateforme sur sa carte. Purement visuel : aucune dépendance entre modules, chaque instance reste épinglable seule.

**États d'une instance.** *Actif* (il n'y a pas d'état « éteint » : une instance qui existe tourne) ; *À configurer* (un réglage à remplir est encore vide : texte, secret ou adresse sans valeur par défaut, hors groupes facultatifs et textes traduisibles) ; *Erreur* (la migration des données du module a échoué ou une de ses tâches `tasks` a échoué à son dernier passage).

## Le manifeste `module.json`

Validé à l'installation et au chargement (zod, `src/core/modules/manifest.ts`). Une erreur donne un message du type
`module.json: settings.2.key — Invalid string`.

```jsonc
{
  "apiVersion": 2,                       // contrat avec le cœur : doit être celui du cœur, sinon le module est refusé
  "id": "announcement-banner",           // a-z, 0-9, tirets ; 2 à 40 caractères, commence par une lettre ; unique
  "name": { "en": "…", "fr": "…" },      // texte ou { langue: texte }
  "version": "1.0.0",                    // semver : x.y.z (suffixe -beta.1 permis)
  "description": { "en": "…" },
  "author": "…", "license": "MIT", "homepage": "https://…",
  "icon": "📣",                          // un emoji (8 caractères au plus)
  "main": "index.mjs",                   // absent = module sans code
  "type": "widget",                      // content | social | overlay | widget | integration | utility
  "platform": "twitch",                  // facultatif : plateforme concernée (regroupement à l'écran)
  "instances": "multiple",               // ou "single"
  "page": true, "basePath": "guestbook", // l'instance a une page publique, sur ce chemin proposé
  "permissions": ["slots", "sections", "routes", "storage", "filters", "pages", "topics", "overlay", "mcp", "admin", "mail", "rawg", "privacy", "visitor.geolocation", "files", "instances.setup"],
  "settings": [ /* … */ ], "sections": [ /* … */ ], "consumes": [ /* … */ ], "provides": [ /* … */ ], "mcp": [ /* … */ ],
  "content": { /* … */ }, "onboarding": { /* … */ }, "defaultEnabled": true
}
```

| Champ | Rôle |
|---|---|
| `apiVersion` | Version de l'API des modules (aujourd'hui `2`). Un module d'une autre version est refusé à l'installation ; dans l'index du catalogue, il est listé mais marqué incompatible. |
| `platform` | **Plateforme** concernée, facultative : `^[a-z][a-z0-9-]{0,30}$` (`twitch`, `discord`, `youtube`, `instagram`, `tiktok`, `x`…). Regroupe à l'écran les instances d'une même plateforme (voir « Plateformes »). Libellé affiché : table du cœur pour les plateformes connues (`twitch` → Twitch, `youtube` → YouTube, `tiktok` → TikTok, `x` → X, `kofi` → Ko-fi, `github` → GitHub… voir `src/core/modules/platform.ts`), sinon l'identifiant avec une majuscule initiale. Une autre forme est refusée (`module.json: platform — …`). Absent = aucune plateforme. Un cœur plus ancien ignore la clé. |
| `platformInfo` | (core 0.54.0) What the module says about its own **platform**: `{ "label": "Acme Live", "icon": "🎮" }`, both optional (label 40 characters at most, no markup; emoji 8 at most). The label names the platform on the module card and its menu group; the emoji is the icon of that menu group. It wins over the core's built-in table, which only stays as the fallback for modules that declare nothing. Only meaningful with `platform`; a malformed block is ignored; an older core ignores the key. The catalogue index copies it, like `platform`. |
| `minCore` | **Version minimale du cœur** (`"0.1.10"` : trois nombres, rien d'autre ; une autre forme est refusée). Absent = aucune exigence. Voir [Version minimale du cœur](#version-minimale-du-cœur-mincore). |
| `id` | Identifiant du module, stable à jamais (les instances et les sauvegardes s'y réfèrent). |
| `name`, `description` | `{ "en": "...", "fr": "..." }` (500 characters at most per text). A plain string has no language and is refused by the test kit (`i18n.complete`). Missing language: the main language of the site, then English, never another language. See [Languages](#languages-i18n-core-after-066). |
| `version` | `x.y.z`. Sert à détecter les mises à jour (comparée à la version du catalogue). |
| `author`, `license`, `homepage` | Informatifs (`homepage` : URL valide). |
| `pageSetting` | (cœur 0.2.12, `"minCore": "0.2.12"`) Facultatif : clé d'un réglage **booléen** du module (case à cocher) qui allume ou éteint la page publique de l'instance. Tant qu'il est faux (ou jamais enregistré et sans `default: true`), la page n'existe pour personne : 404 sur l'adresse et sur son `page-script`, et rien dans le plan du site, `llms.txt`, le menu ni l'éditeur de menu. Refusé si la clé n'est pas celle d'un réglage booléen du module, ou si le module n'a pas de page. Sans le champ : rien ne change. L'administration de l'instance dit si la page est allumée. Règle unique : `hasPublicPage` (`src/core/modules/publicPage.ts`). |
| `sitemapFromPage` | (cœur 0.2.14, `"minCore": "0.2.14"`) Facultatif : `true` si `page()` liste, dans `PageResult.sitemap`, des chemins de sa page à ajouter au plan du site et à `llms.txt` (ou se déclare `robots: "noindex"` pour toute l'instance). **Seul** un module qui le demande est lu pour cela : le cœur appelle alors `page(ctx, { segments: [], for: "sitemap" })` (pour la langue par défaut), au plus une fois par minute et par instance. Sans la clé, `page()` n'est jamais appelée pour le plan du site : rien ne change. Refusé sans page publique. |
| `family` | (cœur 0.2.14, `"minCore": "0.2.14"`) Facultatif : `"content"`, `"community"`, `"connections"` ou `"overlays"` : le rangement dans l'administration, qui **prime** sur la déduction du cœur (voir « Rangement dans le menu »). Sans la clé : la règle habituelle, inchangée. |
| `menuGroup` | (cœur 0.7.0, aucun `minCore` à déclarer : un cœur plus ancien ignore la clé) Facultatif : `"content"`, `"community"`, `"tools"` ou `"connections"` : la rubrique du menu d'administration et la famille dans Extensions. Prime sur `family` et sur la déduction par le type ; ne change pas l'épinglage par défaut. Voir « Rubrique d'une instance épinglée ». |
| `adminMenu`, `adminMenuOrder`, `adminMenuLabels` | (core 0.13.0, no `minCore` to declare) Optional menu path of the entry (`"Networks.Twitch"`), its order in the group and titles for unknown groups. See "Menu path: `adminMenu`". |
| `skin` | (cœur 0.4.0, `"minCore": "0.4.0"`) Facultatif : les **pièces d'apparence** que les skins peuvent restyler et les jetons de style propres au module (`--sk-m-<module>-…`), avec leur valeur d'aujourd'hui par défaut. Apparence seulement : jamais de contenu, de texte ni de masquage. Un cœur plus ancien ignore la clé. Sans la clé : rien ne change. Voir [Rendre un module stylable par les skins](#rendre-un-module-stylable-par-les-skins-skin-cœur-040). |
| `overlayElements` | (cœur 0.5.0, `"minCore": "0.5.0"`) Facultatif : les **éléments** que le module propose aux **pages d'overlay** (section « Overlays » de l'administration) : `id`, `label` et `description` FR/EN, `fit` (`scale` par défaut, `ratio`, `fluid`), `size` ou `referenceHeight`, `ratios`, `minSize`, `followsStyle`, `options` (choix, oui/non, nombre, texte court ; 20 au plus), `demo`, `tvScale` (cœur 0.11.0 : l'élément reçoit `ov-tv` pour dimensionner son texte à l'échelle TV). Depuis le cœur 0.17.0, chaque élément qui suit le style reçoit aussi le **kit d'apparence** du cœur (lisibilité, texte, fond, opacité, contour, coins), réglé élément par élément dans l'éditeur, sans rien changer au module : voir « Appearance kit of each element » dans OVERLAY-ELEMENTS.md. Sans la clé : aucun élément, rien ne change. Voir [Proposer des éléments pour les pages d'overlay](OVERLAY-ELEMENTS.md). |
| `overlayContexts` | (core 0.8.0, `"minCore": "0.8.0"`) Optional: named **context values** the module can provide to overlay pages (the current game, a scene, a mood…): `id`, `label`, `switchLabel`, `example` (FR/EN). The core maps a value to an overlay skin with rules; it never names a module. Needs `overlayContexts.<id>.current` (and optionally `.values`) in `index.mjs`. See [OVERLAY-SKINS.md](OVERLAY-SKINS.md). |
| `previews` | (cœur 0.6.1, aucun `minCore` à déclarer : un cœur plus ancien ignore la clé et montre la fiche comme avant) Facultatif : **6 visuels au plus** qui montrent dans la fiche de l'extension ce que le module ajoute. Chaque visuel : `file` (`previews/<nom>.webp` ou `.png`), `caption` (légende, vouvoiement, 140 caractères au plus), `alt` (texte alternatif, 250 au plus), tous deux en `fr` **et** `en`, et `type` (`public`, `admin` ou `overlay`). Voir « Visuels de la fiche (`previews`) ». |
| `imageHosts` | (cœur 0.6.5, aucun `minCore` à déclarer : un cœur plus ancien ignore la clé et la vignette, et montre le texte de la cellule) Facultatif : **5 noms d'hôte au plus** dont le module peut afficher des **vignettes** dans les tableaux de son administration (cellule `{ text, image }`, voir « Tableau enrichi »). Un nom d'hôte exact en minuscules (`media.example.org`) : pas de joker, de port, d'adresse numérique ni de nom interne. Sans cette clé, seules les pages du site (`/uploads/…`) sont permises. |
| `privacy` | Facultatif : ce que le module collecte comme données personnelles, pourquoi et comment les faire effacer (texte simple, traduisible comme `description`). **Un module qui collecte des données des personnes qui visitent doit le déclarer** : le cœur reprend ce texte tel quel, sous le nom de l'instance, dans la page « Politique de confidentialité » du site (`/privacy`, lien permanent du pied de page). Un module qui ne collecte rien n'a rien à écrire. |
| `icon` | Emoji affiché dans l'admin. |
| `main` | Fichier ES module du code, relatif à la racine. Absent : module « sans code » (réglages, contenu). |
| `type` | Catégorie (voir ci-dessus). Défaut : `content` si `content` est déclaré, sinon `widget`. |
| `instances` | `"multiple"` (défaut) ou `"single"`. |
| `page` | L'instance a une page publique. Défaut : oui si `content` (sauf type `overlay`). Le code la fournit avec `page()`. |
| `suggestInMenu` | (cœur 0.6.1) « Je suggère que la page de l'instance soit dans le menu du site. » **Une suggestion, jamais un ordre** : le cœur n'ajoute plus aucune page au menu tout seul (voir « Menu du site » dans [PLATFORM.md](PLATFORM.md)) ; une page suggérée apparaît en premier, avec la mention « Suggérée par l'extension », dans la liste « Pages qui ne sont pas dans le menu ». Défaut : la valeur de `content.showInNav`, sinon non. Sans effet pour un overlay (pas de page publique). Un cœur ancien ignore la clé. |
| `basePath` | Chemin public proposé à la création d'une instance à page (défaut : la clé de l'instance). Lettres minuscules, chiffres, tirets. |
| `settings` | Réglages **par instance** ; l'admin génère le formulaire (voir ci-dessous). 60 au plus. |
| `optionalGroups` | Groupes de réglages **facultatifs** derrière un bouton « Ajouter… » (voir « Groupes facultatifs »). 6 au plus. |
| `tabs` | (cœur 0.2.2) **Onglets** de la page d'admin d'une instance : en ajouter, en renommer, en retirer (voir « Onglets de la page d'admin (`tabs`) »). Facultatif : sans rien déclarer, le module a les quatre onglets du cœur. 8 entrées au plus. |
| `sections` | Morceaux plaçables sur la page d'accueil (voir ci-dessous). 20 au plus. |
| `offers` / `requires` | **Dépendances** : services que le module offre aux autres / dont il a besoin (voir « dépendances entre modules »). 10 au plus chacun. `requires[].optional: true` (cœur 0.2.0) : besoin **facultatif**, le module fonctionne sans. |
| `consumes` / `provides` | Sujets que le module digère / expose (voir « sujets »). 10 au plus chacun. |
| `entryPanels` | **Sections ajoutées à l'éditeur d'entrée d'un autre module** (voir « Ajouter une section à l'éditeur d'un autre module »). 5 au plus : `{ "id", "for": { "topic" } ou { "module" }, "title", "help"? }`. |
| `entrySwitches` | (cœur 0.66.0) **Colonnes à interrupteur ajoutées à la liste des entrées d'un autre module** (voir « Ajouter un interrupteur à la liste des entrées d'un autre module »). 5 au plus : `{ "id", "for": { "topic" } ou { "module" }, "label", "help"?, "right" }` ; `right` est un droit de CE module (`rights`, `open` ou `history`). Un cœur plus ancien ignore la clé. |
| `mcp` | Actions proposées à l'API MCP (voir « API MCP »). 60 au plus. |
| `content` | Module à contenu : le cœur fournit l'éditeur d'entrées et les pages (voir ci-dessous). |
| `onboarding` | Comment le module participe à la première installation (voir ci-dessous). |
| `seeds` | **Graines** : modules dans lesquels une migration de données de ce module pourra créer UNE instance (`{ "module": "<id>", "reason": { "fr": "…", "en": "…" } }`, 3 au plus). Exige que le module cible soit relié à celui-ci : il offre un service que ce module `requires`, ou il fournit un sujet que ce module `consumes` (lien souple, sans dépendance). Voir « `migrations` › Semer une instance ». |
| `dataVersion` | Version de la **structure de vos données** (entier ≥ 1, défaut 1). À augmenter quand elle change, avec la migration correspondante (`migrations`). |
| `dataFloor` | (cœur 0.2.0) Plus petite version des données que **cette** version sait encore convertir (entier, ≤ `dataVersion`, défaut 1). Une instance plus ancienne est mise de côté (« passez d'abord par une version intermédiaire ») au lieu d'être déclarée à jour. Voir « Réglages hérités et plancher ». |
| `legacySettings` | (cœur 0.2.0) Réglages qu'une version précédente affichait et que le module reprend lui-même : `[{ "key": "clientSecret", "secret": true }]`, 20 au plus, jamais aussi dans `settings`. **Jamais affichés**, lus par `ctx.legacy`. Voir « Réglages hérités et plancher ». |
| `legacyCollections` | (cœur 0.2.0) Collections du stockage qu'une version précédente remplissait (10 au plus) : comptées par la page *Entretien*, jamais lues par le cœur, et supprimées seulement si le module les déclare inertes (`inertLegacyCollections`) et que la personne propriétaire le demande, en mode avancé. Le cœur ne sait pas si le module les vide après sa reprise ou les garde (copie de sécurité inerte, état de la reprise) : elles sont toujours présentées comme « gardées par prudence », jamais comme une tâche pour la personne propriétaire. |
| `inertLegacyCollections` | (cœur 0.6.5, aucun `minCore` à déclarer : un cœur plus ancien ignore la clé et garde la copie comme avant) Facultatif : parmi `legacyCollections`, celles que le module **promet inertes** (10 au plus, chacune aussi dans `legacyCollections`) : une copie de sécurité qu'il ne lit plus, n'écrit plus et ne relira jamais (Partenariats : `legacyContacts` ; PAS `meta`, l'état de la reprise, que le module lit). Seules ces copies peuvent être supprimées, voir « Supprimer une copie inerte ». Clé séparée plutôt que `legacyCollections: [{ name, inert }]` : un cœur plus ancien attend une liste de textes et refuserait le manifeste. |
| `defaultEnabled` | Sans effet pour un module installé depuis le catalogue ou un dépôt : sans effet non plus sur l'état : un module installé est toujours actif (l'assistant de première installation n'installe que ceux que l'on coche). |
| `permissions` | Les capacités utilisées (voir ci-dessous). |
| `rights` | (cœur 0.2.0) **Droits** du module, proposés dans les rôles de la page Équipe (voir « Droits (`rights`) »). 20 au plus. |

### Version minimale du cœur (`minCore`)

Un module qui s'appuie sur une fonction récente du cœur (par exemple la permission `rawg`, cœur 0.1.10 ou plus) le déclare : `"minCore": "0.1.10"`. Sans ce champ, aucune exigence (tous les modules existants).
(Le nom `requires` est pris : il désigne les *services* dont le module dépend, voir plus bas.)

- **Comparaison** : sur `majeure.mineure.correctif`, en comparant des **nombres** (0.1.10 est plus récent que 0.1.9) et en **ignorant l'étiquette de pré-version du cœur** : un cœur `0.1.10-rc.1` satisfait `"0.1.10"` (on teste les release candidates). La version du cœur est celle de `package.json`, la même que sur la page Mises à jour.
- **Installation** (Catalogue, dépôt personnel, assistant, restauration) et **mise à jour** (une par une ou « Tout mettre à jour ») : un cœur trop ancien **refuse** avec « Ce module demande Curiosa 0.1.10 ou plus. Mettez d'abord le site à jour (Admin → Mises à jour). ». Rien n'est téléchargé quand l'index du catalogue annonce déjà l'exigence (ci-dessous) ; une mise à jour refusée laisse le module exactement comme il était.
- **« Tout mettre à jour »** : le module incompatible est **sauté** et listé à part dans le bilan (`incompatible`), sans compter comme un échec ni arrêter les autres.
- **Restauration d'une sauvegarde** : un module du catalogue qui demande un cœur plus récent n'est pas réinstallé ; l'aperçu (`needsCore`) et le bilan le signalent comme module à réinstaller après la mise à jour du site. Ses données sont gardées.
- **Jamais rétroactif** : un module déjà installé et chargé n'est jamais désactivé ni cassé à cause de ce champ (la vérification ne porte que sur l'entrée ou la montée de version). Les modules déjà installés restent chargés tels quels.
- **Catalogue** : l'entrée de l'index peut porter `"requires": { "core": "0.1.10" }` (même numéro) pour que le cœur sache **sans télécharger** si le module convient ; le script du dépôt de modules la recopie depuis `minCore`. Un champ mal formé est ignoré.
- **Anciens cœurs (0.1.9 et avant)** : `minCore` et `requires.core` d'une entrée d'index sont des clés inconnues, **ignorées sans erreur** (schémas non stricts) ; le module reste lisible, mais l'ancien cœur n'applique évidemment pas l'exigence.
- **Cœur 0.6.0** (kit d'administration) : les types de réglage `period`, `datetime`, `duration`, les clés `min`, `max`, `step`, `unit`, `example`, `rare`, `display` d'un réglage, les champs `switch`, `segmented`, `period`, `datetime`, `duration` et les clés `example`, `folded`, `min`, `max`, `step`, `unit` d'un champ d'`adminForm`, et le tableau enrichi demandent `"minCore": "0.6.0"`. Le kit de test (exigence `compat.minCore`) le contrôle.
- **Cœur 0.6.4** : la clé `openEnded` d'un réglage `period` ou d'un champ `period` d'`adminForm` (période ouverte : début seul ou fin seule) et `ctx.timezone` (fuseau du site) sont **additifs** : un cœur plus ancien les ignore. Un module qui en dépend déclare `minCore` à la version du cœur qui les apporte (voir le CHANGELOG), ou teste leur présence (`typeof ctx.timezone === "string"`) ; le kit de test (`compat.minCore`) exige `minCore` 0.6.4 pour `openEnded`, et (`compat.minCoreAdvice`, conseil) pour une lecture de `ctx.timezone` sans repli ; avec `openEnded`, un cœur ancien refuse en revanche toute valeur ouverte et ne propose que deux dates.
- Côté code : `isCompatible(requires, coreVersion)` et `describeIncompat(requires, coreVersion)` (`src/core/modules/compat.ts`), fonctions pures.

### Permissions

Déclaratives : elles disent à l'administrateur ce que le module fait. **Le cœur ne bloque pas** un module qui utilise une
capacité qu'il n'a pas déclarée — et la version actuelle de l'admin ne les affiche pas encore : déclarez-les quand même,
fidèlement (le test de l'exemple vérifie qu'elles correspondent au code), elles sont le contrat de confiance du module.

| Permission | Quand la déclarer |
|---|---|
| `slots` | le code définit `slots` (blocs dans le site) |
| `sections` | le code définit `sections` (morceaux d'accueil) |
| `pages` | le code définit `page` (page publique) |
| `routes` | le code définit `routes` (`/m/<clé>/<route>`) |
| `storage` | le module lit ou écrit `ctx.api.store` |
| `filters` | le code définit `filters` (transformation du corps des entrées) |
| `topics` | le module fournit (`exports`) ou consomme (`ctx.api.topics.collect`) des sujets |
| `overlay` | le code définit `overlay` (source navigateur OBS) |
| `mcp` | le module déclare des actions `mcp` |
| `admin` | le code définit `adminPanel` / `adminActions` / `entryPanels` / `entrySwitches` |
| `mail` | le module appelle `ctx.api.mail.send` |
| `rawg` | **dépréciée depuis la 0.3.0** (toujours acceptée) : le module appelle `ctx.api.rawg.cover`, simple relais vers le service `game.cover` ; préférez ce service (voir « Jaquettes de jeux (RAWG) ») |
| `privacy` | (cœur 0.2.6) le module appelle `ctx.api.privacy.declarations()` (lire ce que les autres modules déclarent récolter) |
| `instances.setup` | (cœur 0.15.0, déclarez `"minCore": "0.15.0"` : un cœur plus ancien refuse le manifeste) le module peut mettre en place d'un clic (action d'administration, administrateur seulement) un module **déjà installé** dont il a besoin, via `ctx.api.instances.pending` et `setUp`. Texte montré à l'administrateur : « Mettre en place les extensions dont elle a besoin, seulement après un clic de votre part ». |
| `files` | (cœur 0.2.13, déclarez `"minCore": "0.2.13"`) le module appelle `ctx.api.files` : il garde (revendique) les fichiers que la personne envoie par l'administration et peut les supprimer. Voir « Fichiers envoyés : garder et supprimer ». Texte montré à l'administrateur : « Garder et supprimer les fichiers que vous envoyez via ce module ». |
| `secrets` | (core 0.48.0, declare `"minCore": "0.48.0"`: an older core refuses the manifest) the module calls `ctx.api.secrets`: it keeps a value (a bot token, a password) **sealed**, readable only by its own instance. See "Sealed secrets". |
| `visitor.geolocation` | (cœur 0.2.12, déclarez `"minCore": "0.2.12"`) le code de la page appelle `navigator.geolocation` (« Près de moi »). **Seule permission qui change vraiment ce que le navigateur autorise** : voir ci-dessous |

#### Permission `visitor.geolocation` (cœur 0.2.12)

Le site envoie `Permissions-Policy: camera=(), microphone=(), geolocation=()` : la position de la personne qui visite est **fermée**. Elle n'est permise (`geolocation=(self)`, les pages du site seulement, jamais un tiers ni un joker) que si **au moins un module installé déclare `"visitor.geolocation"`** dans `permissions`. Installer, mettre à jour, réinstaller ou désinstaller un module recalcule l'en-tête ; le cœur le garde en mémoire (30 s au plus de retard) et le **ferme au moindre doute**. Sans la déclaration, le navigateur refuse l'appel même après un clic : un module qui s'en sert doit donc la déclarer, et rien d'autre. L'administrateur lit « Demander la position de la personne qui visite, seulement après un clic de sa part » avant d'installer. Le droit ne vaut que pour les pages publiques du site (pas l'administration, ni les routes `/m/…`). Le module ne l'appelle qu'**après un clic**, ne garde rien et n'envoie rien. Un module qui ne déclare rien ne change rien : l'en-tête reste fermé. La déclaration est reconnue à partir de la 0.2.12 ; un cœur plus ancien refuse le module (permission inconnue), d'où `minCore`.

### Droits (`rights`)

Cœur **0.2.0** (déclarez `"minCore": "0.2.0"` si votre code en dépend). La personne propriétaire crée des rôles (« Modérateur »…) et coche, module par module,
ce que chacun permet ; un module dit ici quels droits il propose :

```json
"rights": [
  { "id": "email.view", "label": { "fr": "voir les e-mails et téléphones", "en": "see e-mails and phone numbers" },
    "help": { "fr": "…", "en": "…" }, "sensitive": true, "default": { "admin": true, "editor": false } }
]
```

- `id` : identifiant **local** (1 à 3 segments en minuscules : `email.view`, `targets.edit`). Le cœur le préfixe toujours par l'identifiant du module
  (`<module>:email.view`) : un module ne peut **jamais** déclarer ni tester le droit d'un autre. Un `:` dans `id` est refusé.
- `open` est **implicite** (ne le déclarez pas) : `<module>:open` ouvre la page d'administration du module. Le rôle Administration l'a ; le rôle Rédaction non (comme avant).
- `label` (obligatoire), `help` : en mots simples, ils s'affichent à côté de la case à cocher. `sensitive` : marqué « sensible ».
- `default` : ce que reçoivent les rôles prédéfinis. Administration : oui, sauf `"admin": false`. Rédaction : non, sauf `"editor": true`.
- Lire un droit : `ctx.can("email.view")` (voir « Le contexte `ctx` »), ou protéger une action : `adminActions: { save: { right: "phone.edit", run } }`
  (le cœur vérifie `<module>:open` ET `<module>:phone.edit` **avant** d'appeler `run`).
- Un cœur plus ancien ignore cette clé et n'a pas `ctx.can` : un module qui s'en sert exige `minCore` ≥ 0.2.0 et appelle `ctx.can` sans garde.
- Savoir QUI regarde (pour dire qu'une chose appartient à une personne) : `ctx.viewer` (`{ id, name }`, cœur 0.66.0) ; jamais son e-mail.

### Réglages (`settings`)

Chaque réglage est un objet (`SettingField`) :

| Clé | Rôle |
|---|---|
| `key` | Identifiant (lettre puis lettres, chiffres, `_` ; 41 caractères au plus). C'est ce que lit `ctx.setting("clé")`. |
| `label` | Libellé affiché dans l'admin (texte ou `{ langue: texte }`). |
| `type` | L'un des types ci-dessous. |
| `help` | Aide du champ. Une aide courte (60 caractères au plus, une ligne) reste sous le champ ; une aide plus longue s'affiche dans une bulle « ? » à côté du libellé : gardez les aides utiles et courtes. |
| `default` | Valeur par défaut (texte, nombre ou booléen). `ctx.setting` la renvoie tant que rien n'est réglé, et l'admin **pré-remplit** le champ avec elle. Pour `text` / `textarea` : `"site:name"` (nom du site) ou `"site:tagline"` (accroche), dans la langue du champ (voir ci-dessous). |
| `options` | Pour `select` et `multichoice` : `[{ "value": "info", "label": { "en": "…" } }]` (50 au plus ; pour `multichoice`, 2 au moins, valeurs faites de lettres, chiffres, `.`, `-`, `_`, 60 caractères au plus, sans doublon). |
| `defaultValues`, `minChoices`, `maxChoices` | Pour `multichoice` (cœur 0.2.14) : les cases cochées au départ (parmi `options`), le nombre minimal et maximal de cases cochées (défaut : 0 et toutes les options). Refusés pour un autre type. |
| `translatable` | `true` : une valeur par langue du site (sinon une seule valeur globale). `ctx.setting` renvoie celle de la langue courante. |
| `advanced` | `true` : réglage technique, masqué dans la version simplifiée de l'admin ; **sa valeur par défaut s'applique** — donnez-en toujours une. |
| `optional` | `true` : réglage facultatif. Vide, il ne met pas l'extension « À configurer » ; sans cela, un texte, une adresse, un lien ou un secret vide et sans valeur par défaut est signalé à l'administrateur comme « à remplir » (avec son libellé). |
| `group` | `"appearance"` : réglage d'apparence, regroupé sous « Apparence de ce module ». |
| `source` | Pour `choice` (obligatoire) : d'où viennent les options. Voir « Réglage `choice` » ci-dessous. |
| `allowCreate` | Pour `choice` de source `service` avec `create` : propose « Créer « X » » (jamais pour un rôle, un connecteur, un module, une instance ou un compte). |
| `fromText` | Pour `choice` qui remplace un réglage texte de même clé : une valeur texte égale à l'étiquette d'UNE option est remplacée par son identifiant. |
| `refersTo` | Ce que désigne le réglage : `category`, `contact`, `organisation`, `channel`, `connector`, `instance`, `module`, `calendar`, `game`, `page`, `user`, `role`, `theme`, ou `external` (un profil hors du site). Un cœur ancien ignore la clé ; le kit de test s'en sert (règles `settings.refersToChoice`, `settings.textNamesExisting`). |
| `tab` | (cœur 0.2.2) Onglet de la page d'admin où s'affiche le réglage : `settings` (défaut, onglet « Réglages »), `sources`, `general` ou l'`id` d'un onglet déclaré dans `tabs`. Tous les réglages d'un groupe facultatif sont dans le même onglet. Un cœur ancien ignore la clé ; déclarez `"minCore": "0.2.2"`. |
| `min`, `max`, `step` | (cœur 0.6.0) Pour `number` : bornes et pas ; pour `duration` : bornes en **secondes** (entiers, pas de `step`). Le champ n'accepte que cela (le navigateur, puis le serveur) et le message d'erreur dit les bornes avec un exemple. Refusés pour un autre type ; `min` ne dépasse pas `max`. Sans aucune borne, un `number` se comporte exactement comme avant. |
| `unit` | (cœur 0.6.0) Pour `number` : l'unité écrite à droite du champ (« secondes », « % », « caractères »), texte ou `{ langue: texte }`. Une `duration` choisit elle-même son unité. |
| `example` | (cœur 0.6.0) Un exemple concret sous un champ libre : écrivez la valeur seule (« insta, ig »), le cœur écrit « Par exemple : … ». Le kit de test le compte comme l'exemple exigé par la règle R11. |
| `rare` | (cœur 0.6.0) `true` : réglage rare, rangé avec les autres sous un panneau replié **« Plus d'options »** qui résume ce qui y est déjà réglé et s'ouvre d'office quand une valeur y est. À la différence de `advanced`, il reste visible en version simplifiée ; il ne compte pas dans les 7 réglages simples par onglet (règle R5). Pas avec `advanced`. |
| `openEnded` | (cœur 0.6.4) Pour `period` : accepte une période **ouverte**, avec un début seul (« À partir du 1er décembre 2026 ») ou une fin seule (« Jusqu'au 24 décembre 2026 »). **Désactivé par défaut** : sans cette clé, le module ne reçoit jamais de valeur ouverte. Voir « Période ouverte » ci-dessous. |
| `display` | (cœur 0.6.0) Pour `select` de 2 à 4 options : `"segmented"` les montre en **boutons côte à côte** au lieu d'une liste (règle R19). Au-delà, la liste reste la règle. |

Types : `text`, `textarea`, `url` (adresse http ou https), `link` (une page du site comme `/contact`, une adresse `https://…` ou `mailto:…` ; contrôlé dans le navigateur et par le serveur), `number`, `boolean`, `select`, `color`, `image` (envoi de fichier ou URL), `video` (envoi d'une vidéo MP4 ou WebM de 50 Mo au plus, réservée aux fichiers du site : `/uploads/…`), `audio` (cœur 0.10.0, `"minCore": "0.10.0"` : envoi d'un son MP3, OGG, WAV, M4A ou AAC de 10 Mo au plus, réservé aux fichiers du site ; la valeur est toujours `/uploads/<identifiant>.<mp3|ogg|wav|m4a|aac>`, vérifiée par le cœur à l'enregistrement ; le formulaire montre une écoute native), `secret`
(jamais réaffiché une fois enregistré ; ne l'écrivez jamais dans un journal), `choice` (« choix parmi », cœur 0.2.0 : voir ci-dessous), `multichoice` (« plusieurs choix », cœur 0.2.14 : voir « Réglage `multichoice` »), `period`, `datetime` et `duration` (cœur 0.6.0 : voir « Contrôles `period`, `datetime`, `duration` »).

#### Contrôles `period`, `datetime`, `duration` et nombre borné (cœur 0.6.0)

Une notion = **un seul champ** (règles R6, R20, R21) : une période, une durée ou une date ne se demandent jamais en plusieurs champs (jour, mois, année…). Le cœur les fournit une fois, pour tous les modules, avec un contrôle compact sur une ligne. Il faut `"minCore": "0.6.0"` : un cœur plus ancien refuse ces types.

| Type | Contrôle | Valeur enregistrée (ce que lit `ctx.setting`) |
|---|---|---|
| `period` | « Du [date] au [date] » et une case « Chaque année » (décochée sur une période nouvelle), puis la phrase qui dit ce qui a été compris (« Du 1er novembre au 30 novembre, chaque année ») | `"11-01/11-30"` (chaque année : `MM-JJ/MM-JJ`, la fin peut passer au-delà du 31 décembre, le 29 février est permis) ou `"2026-11-01/2026-11-30"` (une seule fois : `AAAA-MM-JJ/AAAA-MM-JJ`, la fin après le début) ; avec `openEnded: true` aussi `"2026-12-01/"` ou `"/2026-12-24"` ; vide : rien d'enregistré |
| `datetime` | une date et une heure natives sur une ligne, avec la phrase d'aperçu | `"2026-11-30T18:30"` (heure du site, sans fuseau) |
| `duration` | un nombre et une unité (secondes, minutes, heures, jours), l'unité la plus grande qui tombe juste est choisie au départ | un **nombre entier de secondes** (`5400` pour 1 h 30), dans `min`–`max` |
| `number` avec `min` / `max` / `step` / `unit` | un champ numérique qui n'accepte que cela, l'unité à droite, la valeur par défaut grisée dans le champ, l'indication « Entre 5 et 3600 secondes · Vide : 30 s » | un nombre |

**Raccourcis du contrôle `period` (aucun réglage à faire, aucune valeur nouvelle).** « Tout le mois de [mois] » remplit le 1er et le dernier jour du mois (février : 28, ou 29 si l'année est bissextile et choisie ; en « chaque année », la fin de février est le **29**, ce qui couvre tout février, car `periodContains` compare mois et jour) et revient à « Choisir un mois » dès qu'un jour est modifié à la main. « Une période toute prête » (liste avec recherche, groupée) propose des saisons et des fêtes **à date fixe** (valeur « chaque année ») et des fêtes **mobiles** (Pâques, Carnaval, Ramadan, Aïd, Nouvel An chinois, fêtes juives) : celles-ci écrivent les dates de la **prochaine** occurrence avec l'année, « Chaque année » décoché, car leurs dates changent ; le module doit donc les faire redéfinir chaque année. Les valeurs enregistrées restent `MM-JJ/MM-JJ` et `AAAA-MM-JJ/AAAA-MM-JJ`.

**« Une seule fois » est le départ d'une période nouvelle (cœur 0.6.4).** Quand le champ est vide, la case « Chaque année » est **décochée** : une annonce ponctuelle (« Soldes du 1er au 15 décembre ») ne revient pas toute seule l'année suivante. Cela ne touche que la saisie d'une période nouvelle : une valeur déjà enregistrée, un `default` du manifeste, une saison ou une fête à date fixe gardent exactement leur sens (« chaque année » reste coché quand la valeur est `MM-JJ/MM-JJ`). Aucune migration, aucune valeur enregistrée ne change. Effacer la période remet le champ à l'état d'une période nouvelle.

**Période ouverte (`openEnded: true`, cœur 0.6.4).** Sans cette clé, il faut toujours deux dates. Avec elle, une seule date suffit : les étiquettes deviennent « À partir du » et « jusqu'au », une indication dit « Une seule date suffit », et la phrase d'aperçu reste unique (« À partir du 1er décembre 2026 », « Jusqu'au 24 décembre 2026 »). Le contrôle reste **un seul champ** (deux sélecteurs de date, pas de champ en plus) et la case « Chaque année » se range quand il n'y a qu'un bout : une période ouverte est toujours « une seule fois ». Valeurs enregistrées : `"2026-12-01/"` (début seul, sans fin) et `"/2026-12-24"` (fin seule, sans début), en plus de celles ci-dessus. Pour un réglage qui n'a pas `openEnded`, le serveur refuse ces deux formes, comme avant ; pour un champ d'`adminForm` sans `openEnded`, le contrôle n'en produit jamais (le module revérifie de toute façon). **Un module qui lit la valeur en « début/fin obligatoires » n'en reçoit donc jamais une ouverte sans l'avoir demandé.** Un champ vide reste « aucune période ». Un module qui active `openEnded` doit lire les deux formes :

```js
// "2026-12-01/" → from "2026-12-01", to ""   ·   "/2026-12-24" → from "", to "2026-12-24"   ·   "11-01/11-30" → chaque année
const [from = "", to = ""] = String(ctx.setting("period") ?? "").split("/");
const today = new Intl.DateTimeFormat("en-CA", { timeZone: ctx.timezone ?? "UTC" }).format(new Date());   // « 2026-12-24 », le jour du site
const yearly = from.length === 5;   // « MM-JJ » : on compare le mois et le jour, l'année ne compte pas
const day = yearly ? today.slice(5) : today;
const inside = yearly && from > to ? day >= from || day <= to : (from === "" || day >= from) && (to === "" || day <= to);   // début > fin : la période enjambe le 31 décembre
```

```json
{ "key": "season", "type": "period", "default": "11-01/11-30", "label": { "en": "Season", "fr": "Période" } },
{ "key": "wait", "type": "duration", "min": 5, "max": 3600, "default": 60, "label": { "en": "Wait", "fr": "Attente" } },
{ "key": "size", "type": "number", "min": 1, "max": 100, "unit": { "en": "characters", "fr": "caractères" }, "default": 20, "example": "20", "label": { "en": "Length", "fr": "Longueur" } },
{ "key": "mode", "type": "select", "display": "segmented", "options": [{ "value": "all", "label": { "en": "Everyone" } }, { "value": "subs", "label": { "en": "Subscribers" } }], "label": { "en": "Who" } }
```

Le serveur vérifie la valeur comme le navigateur (même règle pour l'administration, l'assistant IA et `ctx.seedInstance`) ; l'erreur s'affiche **sous le champ** avec les bornes et un exemple (« Écrivez un nombre entre 5 et 3600, par exemple 60 »). `default` d'une `period`, d'un `datetime` ou d'une `duration` doit avoir la forme ci-dessus (le manifeste est refusé sinon) ; ces trois types ne sont jamais `translatable`. Pour savoir si « aujourd'hui » tombe dans une `period`, comparez `MM-JJ` (chaque année, en gérant le cas où le début dépasse la fin : la période enjambe le 31 décembre) ou la date entière (une seule fois), dans l'heure du site.

#### Réglage `choice` (« choix parmi », cœur 0.2.0)

Un réglage qui **désigne un élément qui existe déjà** (une chaîne, une catégorie, un agenda…) n'est jamais du texte libre : c'est un `choice`. La personne cherche et choisit dans une liste ; le module reçoit un **identifiant stable** (jamais un nom, jamais une clé renommable).

```json
{ "key": "channel", "type": "choice", "label": { "fr": "Chaîne", "en": "Channel" },
  "source": { "kind": "providers", "service": "demo.channel" }, "fromText": true, "optional": true }
{ "key": "category", "type": "choice", "label": { "fr": "Catégorie", "en": "Category" }, "refersTo": "category",
  "source": { "kind": "service", "service": "demo.book", "list": "categories", "get": "getCategories", "create": "createCategory" }, "allowCreate": true }
```

- **Sources** (le `service` doit figurer dans `requires`) :
  - `providers` : les instances actives qui offrent ce service (`ctx.api.services.providers`), version ≥ `min`. Valeur stockée : l'**id d'instance**.
  - `service` : le module **propriétaire** de la donnée offre trois méthodes, appelées au nom de votre instance :
    `list({ q?, cursor?, limit? })` → `{ items: [{ id, label, aliases?, hint? }], next }` (`q` ≤ 100 caractères, `limit` ≤ 50, défaut 20 ; un `next` de plus de 500 caractères est ignoré) ;
    `get({ ids })` (≤ 50) → `{ items: [{ id, label }], moved?: { ancien: nouveau }, missing: [...] }` ;
    `create({ label })` (facultative, ≤ 100 caractères) → `{ ok: true, id, label }` ou `{ ok: false, error: "duplicate" | "invalid" | "denied", id? }`. `create` est appelée **dans le contexte de la personne connectée** : vérifiez votre droit avec `ctx.can(…)` et refusez (`denied`) sinon ; un `duplicate` qui donne l'`id` de l'existant le fait sélectionner.
- **Pas de défaut, pas de traduction** (refusés par le manifeste), pas dans les options d'une section.
- **Lire la valeur** : `ctx.setting("clé")` renvoie la valeur brute ; `await ctx.resolveChoice("clé")` la résout (3 s au plus, ne lève jamais) :
  `chosen` (choisi ; une fusion `moved` est suivie), `only` (rien de choisi et **une seule** option : utilisez son `id` ; il n'est **jamais écrit**, pour qu'une deuxième option fasse réapparaître le sélecteur), `none` (aucune option), `ambiguous` (plusieurs, rien de choisi), `missing` (l'élément a disparu ; s'il ne reste qu'une option, `id` et `label` la donnent et vous pouvez l'utiliser), `unverified` (le fournisseur n'a pas répondu : ne décidez rien).
  Pour une source `providers` : `ctx.api.services.call(service, méthode, args, { provider: r.id })`.
- **Dans l'admin** : 0 option → le champ est masqué et une bannière dit quoi faire (source `providers` : bloc `suggestInstall` ; source `service` : « créez-en d'abord un dans … », et « Créer » si `allowCreate`) ; 1 option → champ masqué (« Utilise : … » en mode avancé) ; 2 ou plus → recherche paginée au clavier. Un élément disparu met l'instance « à configurer », sauf s'il ne reste qu'une option.
- **Enregistrement** : le navigateur n'envoie qu'un identifiant ; le cœur le revérifie auprès du fournisseur (3 s par champ, 5 s en tout). Au délai dépassé, **rien n'est enregistré** (« Impossible de vérifier ce choix, réessayez »). Même règle pour un `choice` semé par `ctx.seedInstance`.
- **`fromText`** : passer un réglage `text` en `choice` garde la même clé. Si la valeur enregistrée n'est pas un identifiant connu et égale **exactement** (sans casse, espaces réduits) l'étiquette ou un alias d'**une seule** option, le cœur la remplace par l'identifiant (à l'ouverture de l'admin de l'instance et au balayage de démarrage ; audit `setting.fromText`). Sinon l'admin affiche « Valeur à confirmer ». Pour une source `providers`, la clé technique de l'instance sert d'alias.
- **Kit de test** : `fakeCtx({ choices: { clé: { status: "chosen", id, label } } })` ; règles `settings.refersToChoice` et `settings.textNamesExisting` (conseils en 0.2.0).
- Exige `"minCore": "0.2.0"` : un cœur plus ancien refuse le manifeste.

- **Valeurs** : `ctx.setting` renvoie ce que l'admin a saisi, **sans garantie de type** (un nombre peut arriver en texte, une
  adresse peut être n'importe quoi) : convertissez, bornez et validez avant d'utiliser. Un réglage inconnu du manifeste vaut `undefined`.
- **Couleur qui suit le thème** : `{ "key": "accent", "type": "color", "default": "theme:accent" }`. Jetons : `accent`, `accentFg`,
  `bg`, `surface`, `fg`, `muted`, `line`, `success`, `successFg`, `warning`, `warningFg`, `danger`, `dangerFg`, `accent2`, `accent2Fg` (pas `gradient`, qui n'est pas une couleur unie). Seul un réglage `color` peut avoir un défaut `theme:…`, et le jeton doit exister (sinon le
  manifeste est refusé). Tant que l'administrateur n'a pas choisi sa couleur (case « Suivre le thème du site »), `ctx.setting`
  renvoie la valeur du thème courant.
- **Texte qui suit le site** : `{ "key": "title", "type": "text", "translatable": true, "default": "site:name" }`. Le champ s'affiche
  pré-rempli avec le nom du site (`site:name`) ou son accroche (`site:tagline`) dans la langue du champ, et `ctx.setting` renvoie cette
  valeur tant que rien d'autre n'est saisi. Si la valeur saisie est identique à celle du site, **rien n'est enregistré** : le champ continue de
  suivre le site quand celui-ci change. Réservé aux réglages `text` et `textarea` (sinon le manifeste est refusé).
- **Réglage traduisible.** Avec une seule langue sur le site, l'admin montre un champ simple ; avec plusieurs, une ligne par langue
  sous le libellé du réglage.
- **Simple et avancé.** L'admin existe en deux versions (bascule dans la barre latérale). Gardez dans la version simple l'essentiel :
  ce qu'une personne sans connaissances web comprend (un nom, une couleur, une image, un nombre). Les réglages avancés déjà
  enregistrés ne sont jamais effacés quand quelqu'un édite en version simple.

### Réglage `multichoice` (« plusieurs choix », cœur 0.2.14)

Une liste de valeurs choisies par **cases à cocher** parmi des options que le module déclare (les sujets d'une lettre d'information, les jours d'ouverture, les réseaux à afficher…). `"minCore": "0.2.14"` : un cœur plus ancien refuse le manifeste.

```json
{ "key": "topics", "type": "multichoice", "label": { "en": "Topics to show", "fr": "Sujets à afficher" },
  "options": [{ "value": "news", "label": { "en": "News", "fr": "Actualités" } }, { "value": "events", "label": { "en": "Events", "fr": "Événements" } }],
  "defaultValues": ["news"], "minChoices": 1, "maxChoices": 2 }
```

- **Ce que lit le module** : `ctx.setting("topics")` est **toujours une liste** de valeurs (jamais `undefined`), dans l'ordre des `options`, ramenée aux options **actuelles** du module (une option retirée par une mise à jour disparaît de la liste sans erreur). Jamais enregistré : `defaultValues` (sinon `[]`). Tout décocher (si `minChoices` le permet) est une vraie valeur : la liste vide, pas un retour au départ.
- **Ce que voit la personne** : un groupe de vraies cases à cocher, une par ligne, chaque ligne est une cible tactile d'au moins 44 px, lisible au clavier et au lecteur d'écran (légende, aide, bornes annoncées). Le module ne fournit **aucun JavaScript** à l'administration. Une erreur (une case qui n'existe plus, trop ou pas assez de cases) s'affiche **sous le groupe**, rien n'est enregistré.
- **Validation** (une seule règle, `checkMultiInput`, pour l'administration, l'assistant IA et les graines de migration) : chaque valeur est une option actuelle, les doublons sont fusionnés, `minChoices` ≤ nombre ≤ `maxChoices`. Le cœur écrit la liste dans l'ordre des options : deux enregistrements identiques donnent la même valeur.
- **Assistant IA** : `maintenance_module_settings` montre les options, les bornes et le départ ; `maintenance_module_configure` accepte une liste (`{"topics": ["news", "events"]}`) ou `null` pour revenir au départ.
- **Sauvegarde** : la liste est un réglage comme les autres (restaurée telle quelle).
- **Limites** : jamais traduisible, jamais dans les options d'une section d'accueil, pas de `default` (utilisez `defaultValues`). Le kit de test (exigence `compat.minCore`) demande `minCore` 0.2.14.

### Groupes facultatifs (`optionalGroups`)

Des réglages qu'on ne veut pas toujours (un bouton, une vidéo de fond) restent cachés derrière un seul bouton « ＋ … » :

```jsonc
"optionalGroups": [
  { "id": "button", "label": { "fr": "Bouton" }, "addLabel": { "fr": "Ajouter un bouton" }, "removeLabel": { "fr": "Retirer le bouton" },
    "fields": ["buttonLabel", "buttonUrl"], "required": ["buttonLabel", "buttonUrl"] }
]
```

| Clé | Rôle |
|---|---|
| `id` | Identifiant du groupe (minuscules, chiffres, tirets). |
| `label` | Titre de la carte du groupe, une fois ouverte. |
| `addLabel` | Texte du bouton qui ouvre le groupe (« Ajouter un bouton »). |
| `removeLabel` | Texte du bouton qui le retire (défaut : « Retirer »). |
| `fields` | Clés de `settings` du groupe. Un réglage n'est que dans un seul groupe ; le groupe s'affiche à la place de son premier réglage. |
| `required` | Sous-ensemble de `fields` à remplir dès que le groupe est ouvert (pas une case à cocher). |

Tant qu'aucun champ du groupe n'a de valeur, l'admin ne montre que le bouton. Ouvert, le groupe est une carte avec ses champs et
« Retirer » ; on ne peut pas enregistrer tant que les champs `required` ne sont pas remplis (navigateur **et** serveur). « Retirer »
supprime toutes les valeurs du groupe à l'enregistrement : `ctx.setting` renvoie alors les défauts. Le manifeste est refusé si un champ
est inconnu, si `required` n'est pas inclus dans `fields`, si un champ est dans deux groupes ou s'il y a plus de 6 groupes.

### Onglets de la page d'admin (`tabs`) — cœur 0.2.2

La page d'une instance (`/admin/instances/<id>`, et la même fenêtre ouverte depuis Extensions) est rangée en **onglets**, pour **tous** les modules,
sans rien déclarer. Le cœur classe tout seul :

| Onglet (`id`) | Ce qu'il contient |
|---|---|
| **Utiliser** (`use`) | Le panneau propre du module (`adminPanel`) et, pour un overlay, l'adresse à coller dans OBS. C'est ce qu'on ouvre souvent : il s'affiche **en premier**. |
| **Réglages** (`settings`) | Les réglages `settings` (options, apparence ; les réglages `advanced` n'apparaissent qu'en mode avancé, **repliés** sous « Options avancées »). Sans panneau, c'est l'onglet ouvert à l'arrivée. |
| **Sources** (`sources`) | « D'où viennent les informations » : les sujets consommés (`consumes`), en mode avancé. |
| **Général** (`general`) | Nom, description, menu, accès des assistants IA (MCP), langues, tâches ; puis, tout en bas, la **zone de danger** : un encadré rouge avec le seul bouton « Retirer le module <nom> ». Il ouvre une fenêtre qui nomme le module, dit ce qui sera perdu (décompte des éléments et fichiers) et demande une case cochée (données gardées) ou le nom écrit (tout effacer). |

**Deux groupes dans la rangée (cœur 0.12.0).** Les onglets du **contenu** (Utiliser, renommé ou non, et les onglets que le module ajoute) viennent en premier. Les onglets du **module lui-même** (Réglages, Sources, Général, Historique) sont à part, à droite : séparateur, fond teinté et pastille « Module » (lue aussi avant chaque onglet par un lecteur d'écran). Ainsi « Général », qui porte le retrait du module, ne ressemble jamais à l'onglet d'un élément en cours de modification. Les onglets ajoutés se placent donc **avant** Réglages ; sans onglet ajouté, l'ordre est celui d'avant. Un module n'a rien à déclarer ; la pastille n'apparaît que s'il y a les deux groupes.

Règles du cœur, identiques partout :

- **Un onglet vide n'est pas affiché** (pas d'« Utiliser » sans panneau, pas de « Sources » sans `consumes`). Un panneau qui renvoie `[]` compte comme vide :
  l'onglet disparaît tant que le panneau n'a rien à montrer. Avec un seul onglet, la rangée n'est pas affichée.
- **Onglet ouvert à l'arrivée** : celui de l'adresse (`?tab=<id>`, lien partageable, le bouton Retour revient à l'onglet d'avant) ; sinon l'onglet du premier
  réglage **à remplir** (le module ne fonctionne pas sans) ; sinon le premier onglet affiché. Rien n'est retenu dans un cookie.
- **Un seul bouton « Enregistrer »**, collant en bas, pour tous les onglets ; un point sur l'onglet modifié ; rien n'est perdu en changeant d'onglet ;
  avertissement avant de quitter la page avec des modifications non enregistrées.
- **Erreur dans un onglet caché** : la page bascule sur cet onglet (point rouge), le message s'affiche **sous le champ** et le champ prend le focus. Renvoyez
  donc vos erreurs par champ (`errors: { champ: "message" }`, voir « Panneau d'admin riche ») plutôt qu'un `error` général.
- **Droits inchangés** : une personne qui peut seulement ouvrir le module (`<module>:open`, rôle personnalisé) ne voit que l'onglet « Utiliser » ; les autres
  onglets restent réservés au rôle Administration, et le retrait du module (dernière instance) à la personne propriétaire.
- **Mobile** : la rangée d'onglets défile horizontalement et reste collée en haut de l'écran ; l'onglet actif est toujours visible. Au clavier : flèches
  gauche/droite, Début, Fin (motif WAI-ARIA « tabs »).

Le manifeste peut **ajuster** ce classement (tout est facultatif, additif ; un cœur plus ancien ignore ces clés : déclarez `"minCore": "0.2.2"`) :

```jsonc
"tabs": [
  { "id": "use", "label": { "fr": "Fabriquer la vidéo", "en": "Make the video" } },   // renommer un onglet par défaut
  { "id": "look", "label": { "fr": "Apparence", "en": "Look" } },                       // AJOUTER un onglet (après Réglages)
  { "id": "sources", "hidden": true }                                                    // RETIRER un onglet par défaut
],
"settings": [
  { "key": "color", "type": "color", "tab": "look", "label": { "fr": "Couleur", "en": "Colour" } },
  { "key": "tags", "type": "text", "tab": "sources", "label": { "fr": "Étiquettes", "en": "Tags" } }
]
```

| Clé d'une entrée | Rôle |
|---|---|
| `id` | `use`, `settings`, `sources` ou `general` pour agir sur un onglet du cœur ; sinon l'identifiant d'un onglet **ajouté** (minuscules, chiffres, tirets, 2 à 24 caractères ; il apparaît dans l'adresse `?tab=`). |
| `label` | Nom affiché (`{ "fr": "…", "en": "…" }`, 40 caractères au plus ; court : le kit conseille 20). Obligatoire pour un onglet ajouté ; pour `use`, `settings`, `sources` : renomme l'onglet (le premier prend volontiers le vrai nom de ce qu'on y fait : « Fabriquer la vidéo », « Ma liste »). `general` ne se renomme pas. |
| `hidden` | `true` : **retire** un onglet du cœur. Rien n'est perdu : son contenu rejoint un autre onglet — `use` (le panneau) et `sources` vont dans **Réglages** (en haut / en bas), `settings` va dans **Général**. `general` ne se retire jamais. Exemple : un connecteur dont le panneau n'est qu'un état de connexion le range ainsi à côté de sa clé. |

Un onglet **ajouté** contient les réglages qui le visent (`"tab": "<id>"`) et/ou des blocs du panneau (voir ci-dessous) ; il est refusé s'il n'a ni réglage ni `"panel": true`. 4 onglets ajoutés au plus (le kit
**conseille** 3 au plus : règle `tabs.reasonable`, avec des noms courts en français et en anglais). L'action d'enregistrement du cœur n'écrit que les réglages
de l'onglet envoyé : un réglage d'un autre onglet garde sa valeur.

#### Placer un bloc du panneau dans un onglet (cœur 0.2.5)

Par défaut tous les blocs de `adminPanel` vont dans **Utiliser**. Un bloc peut viser un autre onglet avec la clé facultative `tab` (type `PanelBlock`) :

```js
adminPanel: (ctx) => [
  { type: "table", columns: ["Jour", "Heure"], rows: [...] },                                   // sans tab : Utiliser, comme avant
  { type: "markdown", text: "Choisissez l'apparence dans la liste ci-dessous.", tab: "look" },  // dans l'onglet « look », au-dessus de ses réglages
]
```

- `tab` : `settings`, `sources`, `general` ou l'id d'un onglet **ajouté**. `use`, absent ou id inconnu : Utiliser (un bloc n'est jamais perdu). Si l'onglet visé est retiré (`hidden`), le bloc suit le contenu de cet onglet.
- **Ordre** : dans un onglet, les blocs viennent **au-dessus** de ses réglages (l'explication ou l'aperçu se lit avant l'option qu'il illustre), dans l'ordre où le panneau les renvoie. Dans Utiliser : l'adresse OBS d'un overlay, puis les blocs.
- Un onglet ajouté qui ne reçoit que des blocs déclare `"panel": true` (sans cela il est refusé faute de réglage) ; comme tout onglet, il n'est pas affiché tant qu'aucun bloc ne l'atteint.
- **Droits** : une personne qui peut seulement ouvrir le module (pas administrateur) ne voit que Utiliser : tous les blocs y restent, quel que soit leur `tab`.
- **Compatibilité** : un cœur plus ancien ignore `tab` (le bloc reste dans Utiliser) et refuse `"panel"` : déclarez `"minCore": "0.2.5"` ; la règle `compat.minCore` du kit l'exige.
- Gardez la cohérence : un texte du bloc qui renvoie à un réglage dit « dans l'onglet X », jamais « ci-dessus » ou « plus bas » (l'ordre des onglets n'est pas celui d'une page).

### Sections d'accueil (`sections`)

```jsonc
"sections": [
  { "id": "next", "label": { "en": "Next stream" }, "size": "small" },
  { "id": "days", "label": { "en": "The next days" }, "size": "medium",
    "options": [{ "key": "count", "type": "number", "default": 3, "label": { "en": "How many days" } }] }
]
```

| Clé | Rôle |
|---|---|
| `id` | Identifiant (minuscules, chiffres, tirets ; 31 caractères au plus) : la clé de `sections.<id>` dans le code. |
| `label` | Nom montré à l'administrateur qui place la section. |
| `options` | Réglages du **placement** (mêmes champs qu'un réglage ; 10 au plus). Reçus dans `options` par la fonction de rendu. |
| `size` | Taille naturelle **recommandée** : `small`, `medium`, `large` ou `full` (absent = `full`). L'administrateur peut la changer. |

La page d'accueil appartient au cœur : elle n'a pas de contenu propre, c'est un **flux** de morceaux proposés par les modules
actifs. Dans *Accueil*, l'administrateur ajoute, ordonne et choisit la **taille naturelle** de chacun : `small` (petit encart :
un code, le prochain stream), `medium` (une carte), `large` (un morceau qui aime la place) ou `full` (toute la largeur).
Il n'y a ni colonnes ni lignes à régler : les morceaux s'écoulent dans l'ordre, **à la ligne quand la place manque, comme du texte**.
Plusieurs petits morceaux se rangent côte à côte et s'étirent pour remplir la ligne ; sur un téléphone tout s'empile ; la hauteur est
toujours celle du contenu. Un morceau sans rien à montrer (la fonction renvoie `null` ou `[]`) disparaît et les autres s'écoulent à sa place.
L'administrateur peut aussi **isoler** un morceau : retour à la ligne avant, centré seul sur sa ligne (à sa taille naturelle), retour à la ligne après.

Le rendu d'une section doit rester lisible quelle que soit la place qu'on lui laisse : titre court, peu de texte, pas de largeur fixe.
Chaque placement est `(instance, section)` + options + taille : plusieurs instances = plusieurs sections indépendantes.
Le cœur fournit déjà trois sections aux modules à contenu : `latest` (les dernières entrées, option `count`), `entry` (le contenu complet d'UNE entrée publiée, option `entry` = son identifiant ; rien si elle n'existe plus ou n'est pas publiée) et, pour ceux dont les
entrées portent un code (codes promo…), `random` (un code au hasard, `small`).

### Sujets (`consumes`, `provides`)

```jsonc
"provides": [{ "topic": "feed.item", "label": { "en": "Messages in the RSS feed" } }]
"consumes": [{ "topic": "overlay.item", "label": { "en": "Items" }, "tags": true,
               "schema": [{ "key": "title", "type": "string", "required": true }] }]
```

| Clé | Rôle |
|---|---|
| `topic` | Identifiant du sujet : minuscules, `domaine.objet` (jusqu'à 4 niveaux séparés par des points). |
| `label` | Nom montré à l'administrateur (`consumes` : obligatoire ; `provides` : facultatif). |
| `schema` | `consumes` seulement : le format que le consommateur sait digérer, une liste de `{ key, type, required? }`. Types : `string`, `url`, `number`, `boolean`, `string[]`, `datetime` (chaîne ISO 8601 : voir « sujets »). Absent pour les sujets du cœur (`core.entry`). |
| `tags` | `consumes` seulement : l'administrateur peut restreindre les sources par étiquette. |

### Rendre un module stylable par les skins (`skin`, cœur 0.4.0)

Un **skin** change l'apparence du site (couleurs, arrondis, ombres, mise en page) sans jamais toucher au contenu (`docs/SKINS.md` §0). Le cœur et le skin « basic » ne connaissent que des pièces communes (carte, bouton, liste…) : c'est **le module** qui dit quelles sont **ses** pièces stylables et quelles valeurs elles ont aujourd'hui. Un module sans clé `skin` fonctionne exactement comme avant ; ses couleurs lues par `var(--v-…)` suivent déjà le skin, mais ses arrondis, ombres et espaces restent les siens.

**1. Déclarer** (`module.json`, avec `"minCore": "0.4.0"`) :

```json
"skin": {
  "since": 1,
  "parts": [
    {
      "id": "thanks-wall.card",
      "kind": "card",
      "name": { "fr": "Carte d'une personne", "en": "Person card" },
      "description": { "fr": "La carte d'une personne dans la grille.", "en": "The card of one person in the grid." },
      "tokens": [
        { "name": "--sk-m-thanks-wall-card-radius", "type": "length", "default": "var(--sk-radius-panel)" },
        { "name": "--sk-m-thanks-wall-card-bg",     "type": "color",  "default": "var(--v-surface)" },
        { "name": "--sk-m-thanks-wall-card-shadow", "type": "shadow", "default": "var(--sk-shadow-card)" }
      ]
    }
  ],
  "demo": "skin-demo.html"
}
```

| Règle | Détail |
|---|---|
| Pièce | `<id du module>.<pièce>` (lettres minuscules, chiffres, tirets), 12 au plus, nom et description **en français et en anglais**. |
| Jeton | `--sk-m-<id du module>-<pièce>-<propriété>`, 24 au plus ; types `color`, `length`, `shadow`, `number`, `font`, `duration`, `text-transform`. |
| Valeur par défaut | **la valeur que le module a aujourd'hui** (`1.25rem`, `0 1px 2px …`) ou une référence à un jeton commun **qui vaut la même chose sous basic** (`var(--sk-radius-panel)` = `1rem`). Jamais d'URL, jamais le jeton d'un autre module. Les valeurs sont contrôlées comme celles d'un skin ; une valeur refusée est ignorée (le module garde son CSS). |
| `on` | un texte de couleur déclare le jeton de **fond** sur lequel il est posé : Curiosa contrôle sa lisibilité avec n'importe quel skin. |
| `demo` | un petit fichier HTML (≤ 20 Ko, sans script, sans style, sans adresse externe) qui montre les pièces, pour le banc d'essai. |
| Interdit | un jeton ne dit jamais quoi afficher ni quoi cacher : le kit refuse un jeton de module lu dans `display`, `visibility`, `opacity`, `content`, `position`, `transform`, `font-size`, `width`, `height`, `overflow`… (pour une taille de texte, lisez un jeton **commun** : le cœur le borne). |

**2. Réécrire le CSS** : on garde son `<style>` en ligne ; chaque valeur à changer devient `var(jeton-du-module, var(jeton-commun, valeur-actuelle))`, et chaque élément de la pièce reçoit `data-skin-part` (en plus de sa classe) :

```css
/* avant  */ .tw-card{background:var(--v-surface,#1c1c1f);border:1px solid var(--v-line,#333);border-radius:1rem}
/* après  */ .tw-card{background:var(--sk-m-thanks-wall-card-bg,var(--v-surface,#1c1c1f));
                      border:var(--sk-border-width,1px) var(--sk-border-style,solid) var(--sk-m-thanks-wall-card-border,var(--v-line,#333));
                      border-radius:var(--sk-m-thanks-wall-card-radius,var(--sk-radius-panel,1rem))}
```

```html
<li class="tw-card" data-skin-part="thanks-wall.card">…</li>
```

Le dernier maillon est **toujours la valeur d'avant** : sur un cœur sans skins, ou sous basic, le rendu est identique pixel pour pixel. Ajouter un attribut n'est pas changer le contenu. Le module ne lit jamais le skin actif et n'a aucune variante de contenu selon le skin.

**3. Les pièges, vus à la conversion du module pilote** (`thanks-wall`, curiosa-extras 1.1.0) :

1. **Un jeton commun au milieu de la chaîne n'est permis que s'il vaut LA MÊME chose sous basic.** `--sk-radius-chip` vaut `9999px` sous basic : écrire `var(--sk-radius-chip,999px)` changerait la valeur (même rendu pour un bouton rond, mais pas la même valeur : le test de non-régression le refuse). Sinon : valeur littérale seule, `var(--sk-m-…, 999px)`.
2. **La valeur par défaut d'un jeton est toujours émise par le cœur** : elle masque donc toute règle qui ne passe pas par ce jeton. Une règle conditionnelle (`[data-accent2] .tw-eyebrow{background:var(--v-accent2)}`) ne se convertit **pas** en jeton de couleur : sinon le défaut (`var(--v-accent)`) l'emporterait et le second accent disparaîtrait. On ne tokenise pas ces couleurs (un skin les atteint par la pièce : `[data-skin-part="thanks-wall.badge"]`) ; on tokenise ce qui ne change pas selon un attribut (arrondi, bordure, ombre).
3. **Un défaut qui lit `var(--v-…)` est résolu à la racine** (`:root`) : si le module redéfinit `--v-…` plus bas dans la page, l'identité n'est plus garantie. Le harnais d'images le dirait ; sinon laissez ce jeton hors de la déclaration.
4. **Les marges intérieures et les tailles de texte** restent celles du module (échelle propre) sauf besoin précis ; ce que les skins changent : couleurs de surface et de filet, rayons, bordures, ombres, écarts de grille, durées.
5. **Une pièce = une seule valeur de `data-skin-part`** (pas de liste) ; on ne pose **jamais** le nom d'une pièce commune du cœur (`card`) sur un élément de module.

**4. Version** (`docs/SKINS.md` §8.6) : clé `skin` ajoutée **sans changer l'apparence par défaut** = version **mineure** (`1.0.1` → `1.1.0`) avec `"minCore": "0.4.0"` ; apparence par défaut modifiée = **majeure**. Un cœur plus ancien refuse la mise à jour (« mettez d'abord le site à jour »).

**5. Vérifier** :

- `npm run module:check -- <dossier du module>` : les exigences `skin.*` (voir `docs/TESTSUPPORT.md`) : valeurs des jetons, pièces posées et déclarées, **chaîne de repli complète**, aucun masquage, aperçu sans script.
- Un test de non-régression dans le dépôt du module (modèle : `tests/thanks-wall-skin.test.mjs` de curiosa-extras) : la feuille, une fois chaque `var(--sk-…, repli)` remplacé par son dernier repli, est **exactement** l'ancienne ; chaque défaut déclaré, résolu avec les valeurs de basic, vaut la valeur d'avant ; les `data-skin-part` du HTML sont ceux déclarés.
- Les images : harnais du cœur (`scripts/visual/README.md`), **0 pixel** contre une référence prise avec l'ancienne version du module (`--only <page du module>`).
- Estimation d'une conversion : `node scripts/skin-module-census.mjs <dépôt de modules>` (valeurs en dur par catégorie, taille S/M/L, jours indicatifs ; `docs/ideas/skins-effort.md`).

### Journal du cœur (`logEvents`, cœur 0.6.0)
Types d'événements que le module écrit avec `ctx.api.log.write({ action, target?, level?, data? })` : `key` (`command.run`, 48 caractères au plus ; `module`, `mcp`, `instance` réservés), `label` (`fr` ET `en`, 120 caractères, `{champ}` déclarés), `level` (`info`, `warn`, `error`), `frequent` (7 jours et 200 lignes au plus), `fields` (5 au plus : `key`, `type` `text`, `number` ou `boolean` ; 200 caractères par valeur). Champ nommé comme un secret ou un texte du public : refusé. L'acteur est déduit par le cœur (jamais fourni). Un module sans déclaration écrit des lignes génériques sans données. 90 jours et 500 lignes par module ; onglet « Historique » automatique, droit implicite `<module>:history`. Un cœur ancien ignore la clé et n'a pas `ctx.api.log`. Voir `docs/CREATE-A-MODULE.md` (12 ter) et `docs/MIGRER-SON-JOURNAL.md`.

### Tableau de bord (`dashboard`, cœur après 0.6.1)

Ce que le module propose au tableau de bord de l'administration : trois listes **facultatives** déclarées dans `module.json`, jamais de HTML ni de script.

```json
"dashboard": {
  "tasks": [{ "id": "pending", "label": { "fr": "{n} avis à valider", "en": "{n} reviews to approve" }, "href": "?tab=pending", "right": "moderate" }],
  "quickActions": [{ "id": "write", "label": { "fr": "Écrire un avis", "en": "Write a review" }, "href": "/admin/entries/new?c={key}" }],
  "cards": [{ "id": "latest", "type": "list", "title": { "fr": "Derniers avis", "en": "Latest reviews" }, "href": "?tab=all", "empty": { "fr": "Aucun avis pour le moment.", "en": "No reviews yet." } }]
}
```

- **`tasks`** (6 au plus) : « ce qui attend une action ». Le libellé (`fr` ET `en`, 80 caractères) porte `{n}` ; le nombre vient de `dashboard.tasks.<id>(ctx)` dans le code (0 = rien n'est montré). Le tableau de bord les place sous « À faire », avec « Ouvrir → ».
- **`quickActions`** (3 au plus) : des boutons « Créer… » (libellé `fr` ET `en`, `href`, `icon` facultatif). Aucun code : le cœur ne les appelle pas.
- **`cards`** (2 au plus) : des cartes d'information de **deux types fermés**. `counter` : `dashboard.cards.<id>(ctx)` répond `{ value, detail? }` (`value` : un nombre ou 24 caractères au plus). `list` : il répond `{ rows: [{ title, detail?, href? }] }` (5 lignes au plus) ; `empty` est le message d'une liste vide (sans lui, une liste vide n'est pas montrée).
- **`href`** : toujours dans l'administration. `?onglet=…` mène à la page de l'instance (`/admin/instances/<id>?onglet=…`), `/admin/…` à une page du cœur ; seuls `{id}` et `{key}` (l'instance) peuvent s'y trouver. Un lien vers un autre site, `//`, `..` ou un schéma (`javascript:`) rend le manifeste invalide.
- **`right`** : identifiant LOCAL d'un droit déclaré dans `rights` (ou `open`, `history`) ; le cœur le préfixe. Absent : `<module>:open`. Sans le droit, l'élément n'est pas montré **et son code n'est pas appelé**.
- **Le code** (`ModuleDefinition.dashboard`) : `{ tasks: { <id>: (ctx) => nombre }, cards: { <id>: (ctx) => … } }`. Appelé **à l'affichage seulement** (jamais en tâche de fond), avec le contexte de l'instance (qui ne dépend pas de la personne), **1,5 seconde au plus par appel**, une réponse gardée **20 secondes**. Une erreur, un délai dépassé ou une réponse hors format masque seulement ce module ; un module en échec n'est pas réinterrogé avant 30 secondes. 5 instances par module et 40 appels par affichage au plus.
- **Ce que le cœur montre** : 12 tâches, 6 actions et 4 cartes au plus pour tout le site ; il décide de l'ordre et de la place. Le texte d'un module est du texte : échappé, nettoyé (sans caractères de contrôle), jamais interprété ; une valeur qui ressemble à un secret est écartée.
- **Rétrocompatibilité.** Un cœur ancien ignore la clé : le module marche comme avant et le tableau de bord n'affiche rien de lui. Aucun `minCore` n'est exigé.
- **Kit de test.** L'exigence `dashboard.valid` vérifie les déclarations, la correspondance avec le code, les droits, les liens et la forme des réponses (en moins de 1,5 seconde). Voir `docs/CREATE-A-MODULE.md` (« Tableau de bord »).

### Visuels de la fiche (`previews`, cœur 0.6.1)

La fiche d'une extension (dans le catalogue comme sur la page de l'extension installée) montre d'abord ce que fait le module : sa description, puis ses **visuels**, puis ce qu'il ajoute ; les détails techniques viennent en dessous, repliés. Les visuels sont les captures que vous déclarez dans `previews` :

```json
"previews": [
  { "file": "previews/commandes.webp", "type": "public",
    "caption": { "fr": "Votre page de commandes, telle que la voit votre public.", "en": "Your commands page, as your audience sees it." },
    "alt": { "fr": "Liste de trois commandes avec leur description.", "en": "List of three commands with their description." } }
]
```

- **Format.** 6 visuels au plus, déclarés dans l'ordre d'affichage (le premier est le plus grand à partir de trois). Fichiers `previews/<nom>.webp` ou `.png` à la racine du module (noms en minuscules, chiffres, `.`, `_`, `-`, 64 caractères au plus ; pas de sous-dossier).
- **Images.** 150 Ko au plus chacune, de **vrais** WebP ou PNG (le type est lu dans les octets, pas dans le nom), de 240 à 2400 pixels de côté et 4 millions de pixels au plus. Une image qui ne convient pas est écartée en silence : la fiche s'affiche sans elle. Le kit `npm run module:check` (exigence `manifest.previews`) la signale avant la publication. Conseil : 1200 × 750 en WebP.
- **Textes.** `caption` et `alt` sont obligatoires en **français et en anglais** (d'autres langues sont permises en plus). La légende est une phrase au vouvoiement qui dit ce que montre l'image ; le texte alternatif décrit l'image pour qui ne la voit pas.
- **Type.** `public` (une page du site), `admin` (un écran d'administration) ou `overlay` (un élément d'une page d'overlay) : la fiche l'écrit sous l'image.
- **Sans `previews`**, la fiche s'affiche comme avant, sans bloc vide. Un `previews` mal formé rend le manifeste invalide (comme toute autre clé).
- **Vie privée.** Le navigateur ne charge jamais ces images depuis un site tiers : le cœur les lit côté serveur (dépôt du catalogue, dépôt personnel ou dossier du module installé), les vérifie, puis les sert depuis `/api/admin/extension-previews` (réservé à l'administration, mise en cache privée, 6 images et 150 Ko chacune au plus, 12 Mo de mémoire pour tous les visuels lus). **Aucune capture ne doit montrer de vraies données personnelles** (noms, adresses e-mail, pseudos, adresses IP, jetons) : utilisez des exemples inventés, comme `example.org` ou « Démo ».
- **Lecture et copie de la fiche (cœur, après 0.6.1).** Pour afficher la fiche d'une extension, le cœur ne clone plus le dépôt. Ordre de lecture : (1) la **copie sur disque**, même ancienne, affichée tout de suite ; (2) la **lecture directe**, un fichier par requête sur `raw.githubusercontent.com` pour un dépôt GitHub (`module.json`, `README.md` ou `readme.md`, puis les visuels déclarés : 8 requêtes au plus par fiche, 4 en même temps, 2 essais, délai de 8 s, aucune redirection suivie) ; (3) **en dernier recours seulement** (GitHub injoignable ou qui refuse, dépôt hors GitHub), un clonage **temporaire** (`--depth 1 --filter=blob:none --no-checkout`, limité au dossier du module, un seul à la fois, effacé dès que les fichiers sont lus). L'index du catalogue se lit de la même façon. Les noms de README autres que `README.md` et `readme.md` ne sont reconnus que par le clonage de secours.
- **Où vit la copie, et comment la vider.** `DATA_DIR/cache/catalogue/<module>/<étiquette+version>/<fichier>` : seulement les fichiers lus pour les fiches ouvertes (`module.json`, `README.md`, les visuels déclarés de CE module), jamais le code d'un module ni un dépôt entier (aucun `.git`). La clé d'une fiche est `<dépôt>/<module>@<étiquette>+<version du catalogue>` : l'étiquette est **immuable**, une entrée reste donc valable tant que le catalogue annonce la même version, sans expiration ni revalidation. Quand le catalogue annonce une nouvelle version, la fiche est relue et la plus ancienne des versions gardées est effacée (**2 versions** au plus par module). Sans étiquette de version (branche, dépôt personnel) la copie est fraîche **10 minutes** ; au-delà elle est servie tout de suite puis relue en coulisse (jamais par clonage). Bornes appliquées à chaque écriture, sans minuteur : **50 Mo**, **200 fiches**. Écriture atomique ; à la relecture, chaque valeur est validée comme à l'origine (manifeste relu par `parseManifest`, images revérifiées : 150 Ko, vrai type PNG/WebP, dimensions) et rien n'est jamais exécuté. Une erreur (réseau, limite de débit de GitHub) n'est **jamais** gardée. Pour tout vider : le bouton **Actualiser** de la page Ajouter (extensions), ou supprimer le dossier `cache/catalogue/` de `DATA_DIR`.
- **Limite de débit.** Après un refus 429, ou 403 avec `X-RateLimit-Remaining: 0`, plus aucune requête directe n'est envoyée pendant le délai demandé par GitHub (`Retry-After`, 10 minutes au plus) ; la copie ou le clonage de secours prend le relais, sinon la fiche dit que le site d'hébergement limite les lectures et propose « Réessayer ».
- **Installer ne change pas.** L'installation télécharge le dépôt à l'étiquette choisie (`git clone --depth 1 --single-branch --branch <étiquette>`), puis ne retient que le dossier du module ; le dossier temporaire est effacé. Rien de ce téléchargement n'entre dans la copie des fiches.
- **Catalogue.** L'entrée de `catalogue/index.json` peut porter la même liste `previews` (le script qui génère l'index la recopie du `module.json`, comme `minCore` devient `requires.core`) : le cœur sait alors annoncer des visuels sans télécharger le module. Les images, elles, ne sont jamais dans l'index. Une entrée mal formée est ignorée visuel par visuel.

### Supprimer une copie inerte (`inertLegacyCollections`, cœur 0.6.5)

La page *Entretien* range les collections de `legacyCollections` en « Gardé par prudence » : le cœur ne sait pas, d'ordinaire, si le module les lit encore. Si votre module **promet** qu'une copie est inerte (`"inertLegacyCollections": ["legacyContacts"]`), la page propose, **en mode avancé seulement**, un bouton séparé « Supprimer cette copie », jamais le bouton par défaut. Sa confirmation dit ce qui sera perdu (« Cette copie de 5 éléments ne sera plus dans le site. Elle reste dans vos sauvegardes. »).

- **La promesse est la vôtre.** Ne déclarez inerte que ce que le module ne lit plus et n'écrit plus, *dans cette version et les suivantes* : un module qui relit plus tard une collection déclarée inerte fait perdre des données à la personne qui l'a supprimée. Une collection que le module lit encore (état de la reprise, compteur, marqueur) ne se déclare **jamais** inerte. Le kit (`manifest.inertCollections`, `manifest.inertCollections.unused`) vérifie la cohérence et signale un code qui cite encore le nom.
- **Ce que le cœur garantit.** Il relit le manifeste installé **au moment du clic** (une mise à jour qui reprend la collection la rend aussitôt non supprimable) ; refuse toute collection non déclarée inerte, ainsi que toute instance dont les données sont en retard, mises à l'écart ou dont une reprise (`seeds`) n'est pas faite ; ne touche qu'à **cette collection de cette instance** (rien d'autre dans le stockage, rien des instances retirées « en gardant mes données ») ; supprime par tranches de 500 lignes, 40 tranches (20 000 lignes) au plus par clic, sans minuteur : s'il en reste, la page le dit et un nouveau clic continue.
- **Droits et journal.** Droit `core:updates` et mode avancé, contrôlés dans l'action serveur. Le Journal central garde « Copie de sécurité inerte supprimée » avec l'extension, l'instance, le nom de la collection et le nombre de lignes : jamais un contenu. Un refus est journalisé aussi.
- **Sauvegardes.** Les lignes supprimées restent dans les sauvegardes déjà faites ; il n'y a pas d'annulation dans le site.
- **Rapport.** Chaque élément de `collectionsToEmpty` (outil `maintenance_legacy`) gagne `inert: true | false` ; aucun outil pour assistant ne supprime quoi que ce soit.

### Adresse courte demandée par le module (`shortLink`, cœur 0.6.1)

Les redirections (« liens courts », page *Liens courts*) **appartiennent au cœur** : un module ne les écrit pas dans sa propre base, il en **demande** une. Le manifeste déclare, sans aucun code :

```json
"shortLink": { "enabled": "createShortLink", "name": "shortLinkName", "default": "discord", "target": "social.link" }
```

- `enabled` : clé d'un réglage `boolean` du module (désactivé par défaut : c'est la personne qui l'allume, c'est son consentement). Sans lui, rien n'est créé.
- `name` : clé d'un réglage `text` (facultatif, à ranger avec `rare: true` et un `example`) qui porte le nom de l'adresse ; vide, c'est `default` (minuscules, chiffres, tirets, 32 caractères au plus).
- `target` : où l'adresse mène. `"social.link"` : l'adresse du bouton que ce module fournit au cœur (le module doit fournir ce sujet) ; `{ "setting": "<clé>" }` : un réglage `url` ou `text` du module qui contient une adresse https. Le cœur relit la destination à chaque mise en accord ; sans destination, il n'y a pas d'adresse.
- Une seule adresse par instance (la clé est au singulier). Le cœur refuse un manifeste dont les clés ne désignent pas des réglages du bon type.

**Ce que fait le cœur** (`src/core/managedRedirects.ts`, seul endroit qui écrit ces liens) : il crée l'adresse **seulement si le nom est libre** ; il ne modifie, ne renomme, ne désactive ni ne supprime **jamais** un lien créé par la personne (un nom déjà pris est un conflit : rien n'est créé, l'erreur s'affiche sous le champ avec un exemple, et la page *Liens courts* le rappelle avec un lien vers les réglages du module) ; il garde l'adresse d'accord avec le module (nouvelle destination : même lien, mêmes compteurs ; nouveau nom : renommée sur place) ; il la retire, avec ses compteurs, quand l'option est coupée, que la destination disparaît, que l'instance est retirée ou le module désinstallé. Un lien géré porte la colonne `Redirect.managedBy` (l'instance), s'affiche avec une pastille « Extension X » et un bouton vers les réglages du module, et ne se modifie ni ne se supprime à la main (ni par les outils MCP). La mise en accord a lieu à la sauvegarde des réglages, au retrait ou à la restauration d'une instance, à l'installation, la mise à jour et la désinstallation du module, et à l'ouverture de la page ; aucun minuteur. Rien de plus n'est collecté : les compteurs sont ceux de tout lien court.

**Le bouton du réseau dans l'en-tête ne change pas de comportement** : il passe par l'adresse courte seulement si la personne a activé « Compter les clics sur mes liens » (le cœur réécrit alors le bouton vers le lien court actif de même destination, voir `ctx.api.links.measured`). Activer l'adresse courte n'envoie donc aucun clic dans les statistiques sans que la personne l'ait choisi.

**Pas de nouvelle valeur dans `permissions`** : un cœur plus ancien refuserait le manifeste. Il **ignore** la clé `shortLink` : le module marche, sans adresse courte, donc votre `minCore` n'a pas à monter (la version précédente du réglage `boolean` suffit).

### Adresses données à un service tiers (`returnAddresses`, `siteAddressUses`, cœur après 0.6.1)

Quand la personne change de nom de domaine, la page *Adresse du site* (réglages avancés) liste ce qui dépend de l'ancienne adresse. Deux clés **facultatives** du manifeste lui disent ce que votre module a donné à l'extérieur :

```json
"returnAddresses": [{ "path": "/m/{instance}/oauth/callback", "label": { "fr": "Twitch", "en": "Twitch" }, "where": { "fr": "Console de développement, « URL de redirection »", "en": "Developer console, \"redirect URL\"" } }],
"siteAddressUses": [{ "label": { "fr": "Home Assistant", "en": "Home Assistant" }, "where": { "fr": "Appareils et services, Curiosa, Reconfigurer", "en": "Devices and services, Curiosa, Reconfigure" } }]
```

- `returnAddresses` (5 au plus) : une **adresse de retour** (OAuth…) enregistrée chez le service tiers. `path` commence par `/m/` ou `/api/` (lettres, chiffres, `- _ . /` et `{instance}`, remplacé par la clé de l'instance ; ni paramètre, ni `..`, ni `//`). `label` : le nom du service. `where` : où l'enregistrer chez lui. Le cœur affiche l'ancienne et la nouvelle adresse complètes, avec un bouton « Copier ».
- `siteAddressUses` (5 au plus) : un endroit **hors du site** où la personne a tapé l'adresse du site (`label`, `where`).
- Lecture seule : le cœur ne contacte jamais le service tiers et ne modifie rien. Seules les instances **actives** sont listées.
- **Sans danger pour un cœur plus ancien** : il ignore les clés, donc aucun `minCore` à déclarer. Une clé mal formée rend le manifeste invalide, comme toute autre. Les retours de connexion ne sont jamais redirigés depuis un ancien domaine (voir [MIGRER-DOMAINE.md](MIGRER-DOMAINE.md)).

### Languages (`i18n`, core after 0.6.6)

**English and French are always supported.** Every text a person reads is written in both, with the same `{variables}`; other languages are optional and may be partial.

| Where | How |
|---|---|
| `name`, `description`, `privacy`, setting `label` / `help` / `unit` / `example` / option labels, tab, group, right, panel, overlay element, dashboard, `logEvents`, `previews`, `content.templates`, `onboarding.sample` | a record `{ "en": "...", "fr": "..." }`. Add `"nl": "..."` for a third language if you want; or leave it to the community (below). Only `example` may be a plain string (a value to type, the same in every language). |
| MCP tool `description` | stays **one English string** (it is read by an AI assistant, and an older core refuses a record there). Translate it with the optional top-level block `"i18n": { "fr": { "mcp.list_items": "..." } }`. Keys are `mcp.<tool name>` and must match a declared tool; an older core ignores `i18n` (the English string is used). The first sentence of the text is what an assistant reads in the catalogue sheet and in `maintenance_my_access`, in the site language: write it as a plain sentence of 140 characters at most, in English and in French. A tool with no French text is shown in English and reported (`maintenance_modules`, and `agentTools` in the modules repository kit). |
| Messages of the module's code (`ctx.t("key")`) | `locales/en.json` and `locales/fr.json`, same keys, same `{variables}`. |
| A community language | `locales/<code>.json` only: messages by key, and manifest texts under `manifest.<path>` keys (`manifest.name`, `manifest.setting:color.label`...). The core merges them when the module loads; `module.json` is not edited. `node scripts/i18n-add-language.mjs <code> --modules <repo>` writes the skeleton. |

**Fallback chain** for any text: the requested language, then the main language of the site, then English. Never "the first language of the object", never French by default (`pickText` in `src/core/i18n/audit.mjs`; `localized()` uses it). An empty text counts as missing.

**Unknown keys.** `module.json` is read by `manifestSchema` (zod): unknown top-level keys are *stripped*, not refused, which is why an older core ignores `i18n`. Inside some objects (`tabs`, `logEvents` fields, dashboard blocks) the schema is `.strict()`: an unknown key there refuses the manifest. Do not invent keys inside those objects.

**Checks.** The test kit has `i18n.complete` (every manifest text in English and French, no plain string, no empty text, same `{variables}`, valid language codes, valid `i18n` block) and `i18n.parity` (locale files). `i18n.complete` works like the ergonomics baseline: a repository lists its known gaps in `tests/i18n-baseline.json`; a **new** gap fails, a gap that disappeared must be removed from the baseline, so it can only shrink. At install and update time a module with missing English or French texts is installed with a **warning** (`warnings: [{ code: "i18n", ... }]` in the result and a line in the log), never refused: the missing texts fall back to English. The state is visible in the admin (Settings > Languages > Translations) and through the MCP tool `maintenance_modules` (`translations` per module, `languages` for the site).

**Catalogue index.** Each entry of `catalogue/index.json` has `name` and `description` in **English** (what an older core reads) and `i18n: { "en": { "name", "description" }, "fr": { ... } }`. The core uses the language of the person (setup wizard, Extensions > Add, MCP catalogue tools). See `catalogue/README.md`.

See [TRANSLATING.md](TRANSLATING.md) to add a language.

### Actions MCP (`mcp`)

| Clé | Rôle |
|---|---|
| `name` | Identifiant de l'action (minuscules, chiffres, `_` ; 2 à 40 caractères). Clé de `mcp.<name>` dans le code. |
| `description` | Ce que fait l'action, **écrit pour l'assistant qui la lit** (1000 caractères au plus). |
| `readOnly` | Lecture seule (défaut : non). Les jetons « lecture » n'ont accès qu'aux actions en lecture seule. |
| `default` | Accordée d'office aux jetons ? Défaut : oui pour une lecture seule, non pour une action qui écrit. |
| `destructive` | Irréversible (suppression…). Jamais `default: true`, jamais `readOnly` : le manifeste est refusé sinon. |
| `uploads` | (core 0.18.0) The action receives a file from the assistant through `ctx.api.files.upload` (see "Files an assistant sends"). Needs the `files` permission; never `readOnly`, never `default: true`. An older core ignores the key. |
| `right` | (core 0.46.0) What an **AI access** (it belongs to a person and can do only what that person can do) needs from its owner to see and call this action: a LOCAL right id of this module (one of its `rights`, or the implicit `open` / `history`), for example `"phone.edit"`. **An action without `right` is hidden from a NEW access** until the module declares one; an access that existed before every access had an owner keeps it, under the admin tier (the coarse fallback of PERSONAL-AI.md). Declare `right` so that an editor-owned access can use the action too. (T-095) A `right` declared after the site first ran a core with the guard (a new action, a new `right` on an old one, or a higher level) opens nothing to an assistant key or connection (even with full powers) until the site owner chooses **Grant the new actions** on the AI assistants page; meanwhile a legacy access gets what an action without `right` gets (the admin fallback) (`rightAck.ts`, PERSONAL-AI.md); rights already declared then keep their behaviour, and a new version that keeps the same actions, rights and levels needs no new agreement. A module version that adds `right` to its actions should declare `"minCore": "0.63.0"`, so that it never reaches a site without the guard. A right of another module, or an unknown id, is refused by the manifest check. An older core ignores the key. An access connected through OAuth (T-022) follows exactly the same rule. Whatever its `right`, an action whose name says it restores a backup, manages accesses, rights, tokens or approvals, or touches `oauth` or `mcp_enabled`, is refused to an access connected through OAuth (`neverForPersonal`, docs/SECURITE.md); keys are not concerned. See [PERSONAL-AI.md](PERSONAL-AI.md). |
| `input` | Schéma des arguments (sous-ensemble de JSON Schema, voir « API MCP »). |
| `category` | (core 0.63.0, T-095) The **area** of this action when it differs from the module's `mcpCategory` (see below). One of the ten area ids; an unknown id is refused. An older core ignores the key. |
| `level` | (core 0.63.0, T-095) Makes this action **stricter** than the level the core computes: `"read"`, `"prepare"`, `"publish"` or `"manage"`. Never looser: see below. An older core ignores the key. |
| `label` | (core 0.63.0) The **short label** of the action for people: `{ "en": "List the scenes", "fr": "Liste des scènes" }` (English and French, like every label of the manifest; other languages through `locales/<code>.json`, key `manifest.mcp:<name>.label`). Each text 40 characters at most, without a colon or an underscore, never the action name itself: the manifest is refused otherwise. The screens of assistant rights (the advanced editor, the agreement card, the rights of an access) title the action with it; `description` stays in the « ? ». Without it, they show a readable form of the name (`scenes_list` → « Scenes list », the same in every language) and the test kit gives the advice `mcp.labelled`. Never sent to the assistant. An older core ignores the key. |

#### Areas and levels of assistant rights (`mcpCategory`, `mcp[].category`, `mcp[].level`)

An owner can give an assistant a **level** in an **area** (« Domaine » in French) instead of ticking actions one by one. A module says where its actions belong:

```jsonc
"mcpCategory": "audience",            // root key: the area of every action of the module
"mcp": [
  { "name": "poll_results", "readOnly": true, "right": "open", "description": "…" },
  { "name": "voters_list", "readOnly": true, "default": false, "level": "manage", "category": "people", "right": "open", "description": "…" }
]
```

- **Areas** (`mcpCategory` at the root, `category` on an action): `content`, `appearance`, `audience`, `live`, `partners`, `shop`, `people`, `connections`, `upkeep`, `other`. Any other value refuses the manifest. Without the keys: a content module (`type: "content"` or a `content` block) is in `content`, an overlay module (`type: "overlay"`) in `live`, any other module in `other`. The tools of the content engine (`list_entries`, `publish`…) take the module's `mcpCategory`.
- **Levels** are cumulative: `read` (look), `prepare` (create and change without making anything public or losing data), `publish` (make something visible to the public), `manage` (delete, install, and read what the module keeps off by default). The core computes the level of every action from what it declares: `destructive` → `manage`; `readOnly` with `default: false` → `manage`; `readOnly` → `read`; any other write (`uploads` included) → `prepare`.
- **Stricter, never looser.** `level` may only raise the computed level. A lower one refuses the manifest (« a module can make a tool stricter, never looser »): a `destructive` action is always `manage`, a read kept off by default is always `manage`.
- **Data about people come first.** An action is **always** in the area `people`, whatever the module declares, when its name is on the core's closed list of tools about people (`PEOPLE_TOOLS` in `src/core/services/mcp/categories.ts`: `contacts_list`, `contact_get`, `partner_get`, `testimonials_list`…). The list holds reads of private data, and one write by exception: `testimonials_delete` (deleting a review stays with the reviews). Only this closed list forces the area: a `right` marked `sensitive` does not (an action such as opening a draw stays in its module's area). Declaring another `category` on an action of the list refuses the manifest; an inherited `mcpCategory` is overridden by the core. No starting point (« read everything ») ever opens `people`: it is granted knowingly. A read that returns names, addresses or notes of people also declares `default: false`.
- **Older cores ignore the three keys** (the root and `mcp[]` are not strict): on such a core the area is the default above and the level is the computed one, so a stricter `level` is lost. When the stricter level matters, raise `minCore` to 0.63.0, the core that reads these keys.
- These keys decide which area and level an action belongs to. An access set by area (every new access made from a starting point; an older one once the owner converts it) gets the actions its levels open; an older access keeps its actions one by one until converted.

### Module à contenu (`content`) : zéro code

```jsonc
"content": {
  "display": "cards",                  // cards | list | links | codes
  "clickAction": "detail",             // detail | external
  "features": ["cover", "summary", "body"],   // cover icon summary body url code expiresAt featured tags
  "basePath": "blog", "showInNav": true, "search": true,
  "allowGoLinks": false, "fallbackToDefault": true,
  "fieldSchema": [{ "key": "price", "label": "Price", "type": "number" }],
  "templates": [{ "id": "about-us", "name": { "fr": "Qui sommes-nous", "en": "Who we are" }, "title": { "fr": "Qui sommes-nous", "en": "Who we are" }, "body": { "fr": "…", "en": "…" } }]
}
```

| Clé | Rôle |
|---|---|
| `display` | Présentation de la liste publique : `cards`, `list`, `links`, `codes`. |
| `clickAction` | `detail` (page de l'entrée) ou `external` (lien sortant). |
| `features` | Champs proposés par l'éditeur : `cover`, `icon`, `summary`, `body`, `url`, `code`, `expiresAt`, `featured`, `tags`, and (core 0.45.0, `"minCore": "0.45.0"`) `skin`: "Skin for this page", a select in the entry editor's "Options", drawn only when more than one site skin is installed; see [PAGE-SKIN.md](PAGE-SKIN.md). |
| `fieldSchema` | Champs personnalisés (20 au plus) : `{ key, label, type, topic? }`, `type` ∈ `text`, `url`, `number`, `boolean`, `ref` (référence vers un sujet, voir plus bas). |
| `allowGoLinks` | Active les liens courts `/go/<instance>/<entrée>`. Quand l'entrée n'existe pas (supprimée, dépubliée, jamais créée, ou adresse jugée non sûre), le cœur répond 404 sur place avec UNE seule page, la même dans tous les cas : « Ce lien n'existe pas ou plus » et un bouton « Voir {nom de l'instance} » vers la liste de l'instance, sans jamais montrer la destination ; sans page publique pour la liste (réglage de page éteint), la page n'a pas de bouton. La page d'une entrée `/<basePath>/<slug>` de toute instance de contenu fait de même ; une instance inconnue, une instance sans `allowGoLinks`, un chemin plus profond et une instance montée à la racine gardent le 404 habituel. Rien à déclarer dans le module. |
| `fallbackToDefault` | Retomber sur la langue par défaut quand une entrée n'est pas traduite. |
| `basePath` | Chemin public proposé à la création d'une instance. |
| `showInNav` | **Suggère** que la page de l'instance soit au menu du site (même effet que `suggestInMenu`, qui l'emporte s'il est déclaré). Depuis cette version le cœur n'ajoute plus rien au menu sans la décision de la personne. |
| `search` | (cœur après 0.6.17) Booléen facultatif : **valeur par défaut** du réglage « Afficher un champ de recherche » des instances qui n'ont pas fait leur choix. Absent : activé pour `display: "list"`, désactivé pour les autres affichages. La personne qui gère le site le change ensuite pour chaque instance (page de l'instance, onglet Général). Le champ filtre la liste publique **en direct** (sans majuscules ni accents, dans le titre, le résumé, les mots-clés et le code) ; sur une liste de plusieurs pages, le serveur filtre toute la liste (`?q=`, 250 ms après la dernière frappe) et redécoupe les pages. Un cœur ancien ignore la clé : aucun `minCore` n'est exigé pour l'ignorer, mais déclarez `"minCore": "0.6.18"` si le module compte dessus. |
| `templates` | (cœur après 0.6.2) **Modèles d'entrée**, 8 au plus : `{ id, name, description?, title, summary?, body? }` (textes en français ET en anglais ; `name` 60 caractères, `description` 120, `title` 120, `summary` 300, `body` 6 000). Le cœur ajoute « Partir d'un modèle » à la liste des entrées (en-tête et état vide) : un modèle crée **toujours un brouillon** prérempli, dans la langue par défaut du site, que la personne modifie ensuite. Les profils de départ de l'assistant d'installation peuvent proposer ces modèles comme pages d'exemple (voir « Profils de départ »). Un cœur ancien ignore la clé : le bouton n'apparaît pas, rien d'autre ne change, aucun `minCore` n'est à déclarer. Mettez un texte d'exemple reconnaissable en tête du corps (« Texte d'exemple : modifiez-le avant de publier. »), jamais de texte juridique, de nom réel ni d'adresse réelle. |

Avec `content`, le cœur fournit gratuitement l'éditeur d'entrées (multilingue, brouillons, dates, image), les pages publiques (liste +
entrée), le sitemap, le flux RSS, les liens `/go/…`, la section d'accueil `latest`, le sujet `core.entry` et quatre actions MCP
(`list_entries`, `get_entry`, `create_draft`, `update_draft`). Les listes publiques sont **paginées** (voir « Pagination du contenu » ci-dessous). Un module « galerie », « FAQ » ou « événements » peut n'être qu'un `module.json`.

### Pagination du contenu

- **Page publique d'une collection** : 12 entrées par page (50 pour une liste de liens en pastilles), adresse `?page=N` (jamais `/page/N`, qui entrerait en conflit avec une entrée dont l'adresse serait « page »). Sous 12 entrées rien ne change : aucune navigation n'apparaît. `?page=1` et toute valeur invalide (`0`, `abc`, `-2`, `2.5`, répétée) renvoient vers l'adresse sans paramètre ; une page au-delà de la dernière répond 404. Chaque page a sa propre adresse `canonical`, son titre (« … (page 2) ») et ses liens `rel=prev` / `rel=next` ; les langues alternatives (`hreflang`) ne sont déclarées que sur la première page. Une liste = une langue (même repli de langue qu'avant).
- **Tri** : par date ou à la main, la pagination est faite par la base (un `count`, puis `skip/take` sur les entrées non expirées, puis sur les expirées, qui passent à la fin) ; le tri par titre se fait en mémoire, borné à 5 000 entrées (au-delà, la liste retombe sur « plus récent d'abord » et l'administration l'indique).
- **Administration** (`/admin/entries?c=<clé>&page=N&q=…&state=all|published|draft|scheduled|expired`) : 50 par page, recherche (100 caractères au plus) dans le titre et l'adresse de chaque traduction. SQLite ne distingue pas la casse que pour A–Z : la recherche essaie donc aussi la saisie en minuscules, en majuscules et avec majuscule initiale ; les accents restent significatifs.
- **Flux RSS** : les 50 dernières entrées de chaque instance (triées par date par la base, quel que soit le tri de l'instance), fusionnées, puis les 50 plus récentes.
- **Plan du site** : une seule page `sitemap.xml`, tant qu'il y a au plus 50 000 adresses. Au-delà, il garde les pages fixes puis les entrées les plus récentes, une erreur est écrite une seule fois dans le journal et la page *Visibilité dans les réponses des IA* affiche un bandeau. Pas de plan en plusieurs fichiers dans cette version.

### First installation (`onboarding`)

The core does not know any module by name. Since the setup wizard was cut to three screens (language and first name, site name, e-mail and password), **the wizard no longer offers starting profiles, suggested modules, sample pages or first links**. Choosing modules and connecting an AI assistant are optional steps of the **Getting started** list on the dashboard; the "choose modules" step opens the catalogue (**Modules > Add**).

The **catalogue suggestion** is still not a field of the manifest (any author could claim it): it is a list, `catalogue/suggested.json`, kept by the `curiosa-extras` modules repository; only a catalogue module that is in that list is marked "suggested" in the catalogue. The code that used to feed the wizard (`core/modules/starter.ts`, `profiles.ts`, `catalogue/profiles.json`) is kept, and the setup action still accepts a module choice, but none of the three screens sends one. The keys of `onboarding` below set what happens when a module is ticked through that code path; a module may still declare them, and they have no visible effect on the three-screen wizard:

| Clé | Rôle |
|---|---|
| `home` | `{ section, count? }` : section placée sur l'accueil à la création (`count` = nombre d'entrées pour `latest`). |
| `sample` | `{ title, summary?, body? }` : entrée d'exemple créée pour que le site ne soit pas vide. |
| `collectsLinks` | L'assistant demande ses liens à la personne (Twitch, YouTube…) et les range dans ce module. |

## Le code `index.mjs`

```js
export default {
  slots:    { "layout.banner": (ctx) => [{ type: "banner", text: ctx.setting("text") }] },
  sections: { note: (ctx, options) => [{ type: "markdown", text: ctx.setting("homeText") }] },
  page:     (ctx, { segments }) => ({ title: "…", blocks: [/* … */] }),     // page publique sur le chemin de l'instance
  overlay:  (ctx, { query }) => ({ html, css, script }),                    // modules de type overlay
  exports:  { "mon.sujet": (ctx, query) => [/* éléments au format du sujet */] },
  routes:   { send: async (request, ctx) => Response.json({ ok: true }) },  // /m/<clé de l'instance>/send
  filters:  { entryBody: (body, ctx) => body.replaceAll(":wave:", "👋") },
  adminPanel:   async (ctx, { query }) => [{ type: "heading", text: "…" }],
  adminActions: { save: async (ctx, values) => ({ ok: "Enregistré." }) },
  entryPanels:  { "ma-section": { render: async (ctx, entry) => [/* blocs */], actions: { save: async (ctx, entry, values) => ({ ok: "Enregistré." }) } } },
  entrySwitches: { "mon-interrupteur": { read: async (ctx, entries) => ({ /* [entry.id]: true | false */ }), toggle: async (ctx, entry, on) => ({ ok: "Enregistré." }) } },
  mcp:      { my_action: async (ctx, args, actor) => ({ done: true }) },
  migrations: { 2: async (ctx) => { /* données v1 → v2 */ } },
  backup:   { readable: async (ctx) => [{ path: "data.csv", content: "…" }] },
  services: { "contact.store": { add: async (ctx, args) => ({ id: "…" }) } },
  tasks:    { sync: { everyMinutes: 15, run: async (ctx) => { /* travail de fond */ } } },
  hooks:    { onInstanceCreate: async (ctx) => {}, onInstanceDelete: async (ctx) => {} },
};
```

Toutes les clés sont facultatives. Une fonction qui lève une exception est journalisée et **n'affecte jamais le reste du site** :
un slot en échec disparaît, une section en échec donne `[]`, une page en échec donne une 404, une route en échec répond 500.

| Clé | Appelée quand | Reçoit | Doit renvoyer |
|---|---|---|---|
| `slots.<emplacement>` | on rend l'emplacement, pour chaque instance active | `SlotContext` | blocs, `null` ou `undefined` |
| `sections.<id>` | on rend un placement d'accueil | `ctx`, `options` du placement | blocs, `null` ou `undefined` |
| `adminBadge` | le cœur construit le menu de l'admin | `ctx` | un nombre : éléments qui attendent l'équipe (pastille sur le lien du menu et carte « À traiter » du tableau de bord) ; 0 = rien |
| `news` | le cœur construit le menu du site | `ctx` (avec `ctx.visit.lastVisit`) | `true` s'il y a du nouveau pour cette personne (pastille sur le lien du menu) |
| `page` | on visite le chemin de l'instance | `ctx`, `{ segments }` | `PageResult` ou `null` |
| `overlay` | on visite `/overlays/<clé>` | `ctx`, `{ query }` (`URLSearchParams`) | `OverlayResult` |
| `exports.<sujet>` | un consommateur (ou le cœur) collecte | `ctx`, `{ locale, limit, tags }` | liste d'objets au format du sujet |
| `routes.<nom>` | requête GET ou POST sur `/m/<clé>/<nom>` | `Request`, `ctx` | `Response` |
| `filters.entryBody` | on rend le corps d'une entrée | `body` (markdown), `SlotContext` | le corps transformé (texte) |
| `adminPanel` | on ouvre la page d'admin de l'instance | `ctx`, `{ query }` | blocs |
| `adminActions.<nom>` | un bloc `adminForm` ou un bouton de ligne | `ctx`, `values` (texte) | `{ ok?, error?, redirect? }` (`grid?` pour une `generateAction` de `gridEditor`) |
| `entryPanels.<id>.render` | on ouvre l'éditeur d'une entrée d'un module visé (déclaré dans `entryPanels` du manifeste) | `ctx` (de CETTE instance), `entry` (`EntryPanelTarget`), `{ advanced, role }` (mode avancé de la personne ; son rôle `owner`, `admin` ou `editor`) | blocs ; `[]` masque la section |
| `entryPanels.<id>.actions.<nom>` | un bloc `adminForm` ou un bouton de ligne de la section | `ctx`, `entry`, `values` (texte) | `{ ok?, error? }` (`redirect` est ignoré) |
| `entrySwitches.<id>.read` | on ouvre la liste des entrées d'un module visé (déclaré dans `entrySwitches` du manifeste), pour une personne qui a le droit `right` | `ctx` (de CETTE instance, `ctx.can` vaut pour la personne), `entries` (les `EntryPanelTarget` des lignes affichées : une page, 50 au plus) | `{ [entry.id]: true \| false }` ; appelé UNE fois par page |
| `entrySwitches.<id>.toggle` | la personne bascule l'interrupteur d'une ligne | `ctx`, `entry` (relue en base par le cœur), `on` (l'état VOULU, jamais « inverser ») | `{ ok?, error? }` ; `error` (texte du module, montré tel quel et non traduit par le cœur) fait revenir l'interrupteur en arrière |
| `mcp.<action>` | un assistant appelle l'action | `ctx`, `args` validés, `actor` | une valeur JSON |
| `migrations.<N>` | après une mise à jour du module ou une restauration, pour chaque instance dont les données sont en retard | `ctx` | rien (lever une erreur annule tout) |
| `backup.readable` | on exporte une sauvegarde | `ctx` | liste de `{ path, content }` |
| `services.<service>.<méthode>` | un module qui `requires` ce service l'appelle | `ctx` (celui du fournisseur), `args` | une valeur (objet JSON de préférence) |
| `tasks.<nom>` | toutes les `everyMinutes` minutes, pour chaque instance active (jamais deux fois en même temps) | `ctx` | rien (une erreur est mémorisée, rien d'autre ne s'arrête) |
| `hooks.onInstanceCreate` / `hooks.onInstanceDelete` | cycle de vie d'une instance | `ctx` | rien |

### `slots` : emplacements

| Emplacement | Où | Notes |
|---|---|---|
| `layout.head` | `<head>` de chaque page | uniquement des blocs `head` |
| `layout.banner` | tout en haut, avant l'en-tête | typiquement un bloc `banner` |
| `layout.footer` | pied de page | |
| `nav.items` | menu du site | un bloc `links` |
| `page.top` / `page.bottom` | autour de la page d'une instance (liste ou page de module) | `ctx.page` = l'instance dont on affiche la page — pas forcément la vôtre |
| `entry.top` / `entry.bottom` | autour d'une entrée | `ctx.page` et `ctx.entry` (`{ id, title, slug }`) |

Plusieurs modules peuvent contribuer au même emplacement : les blocs sont mis bout à bout.

### `sections` : morceaux d'accueil

`sections.<id>(ctx, options)` : `options` = les options du placement (valeurs saisies par l'administrateur, **à convertir et borner** :
`Math.min(10, Math.max(1, Number(options.count) || 3))`). Voir « Sections d'accueil » pour la taille.

### `page` : page publique

Montée sur le chemin (`basePath`) de l'instance. `segments` = ce qui suit ce chemin, en minuscules et décodé : `/guestbook/page/2`
→ `["page", "2"]`. Il n'y a pas de paramètres de requête (`?x=y`) : faites passer ce que vous voulez par le chemin. `PageResult` :

| Clé | Rôle |
|---|---|
| `title` | Titre de la page (affiché en `<h1>` et dans l'onglet) |
| `description` | Description (méta) |
| `blocks` | Contenu |
| `notFound` | `true` : affiche la page d'erreur 404 (ou renvoyer `null`) |
| `scripts` | (cœur 0.2.6) Scripts de **cette page seulement** : 3 noms de fichiers au plus du dossier `scripts/` du module (`["faq.js"]`), 32 Ko chacun. Voir ci-dessous. |
| `robots` | (cœur 0.2.14) `"noindex"` : le cœur pose lui-même `<meta name="robots" content="noindex, nofollow">` sur **cette** page (avertissement, attente, confirmation…). Toute autre valeur est ignorée : un module ne peut que **réduire** l'exposition de sa page, il n'écrit jamais un en-tête. |
| `sitemap` | (cœur 0.2.14) Chemins de l'instance à ajouter au plan du site et à `llms.txt`, **lus sur la page de l'instance** (`segments` vide) d'un module qui déclare `"sitemapFromPage": true`. Voir « Métadonnées de page » ci-dessous. |

Les slots `page.top` et `page.bottom` entourent le contenu. Une instance n'a de page que si son chemin public est défini
(`ctx.instance.basePath` n'est pas `null` ; `""` = racine du site).

#### Métadonnées de page : `robots` et `sitemap` (cœur 0.2.14, `"minCore": "0.2.14"`)

```js
// module.json : "sitemapFromPage": true
async page(ctx, { segments, for: purpose }) {
  const base = "/" + ctx.instance.basePath;
  if (segments[0] === "confirm") return { title: "…", blocks: [...], robots: "noindex" };   // une page d'attente n'a rien à faire dans un moteur de recherche
  if (purpose !== "sitemap") countThisVisit(ctx);                                          // le cœur lit aussi la page pour le plan du site : ne comptez pas cela
  return { title: "Mentions", blocks: [...], sitemap: [base + "/cookies", base + "/terms"] };
}
```

- **`robots: "noindex"`** : la page porte la balise `noindex, nofollow` posée par le cœur ; si c'est la page de l'instance elle-même (et que le module déclare `sitemapFromPage`), l'instance **et ses chemins déclarés** quittent aussi le plan du site et `llms.txt`. Il n'existe pas d'autre valeur, ni d'en-tête libre.
- **`sitemap`** : chemins **complets du site**, sous l'adresse de l'instance (`"/" + ctx.instance.basePath + "/cookies"` ; pour une instance montée à la racine, tout chemin qui ne commence pas par un nom réservé du cœur). 50 au plus, 5 niveaux au plus sous l'adresse de l'instance, segments `[A-Za-z0-9_-]{1,80}` (passés en minuscules, comme le cœur les sert), dédoublonnés. Tout ce qui ne respecte pas cela (autre préfixe, `?x=y`, `#`, `..`, adresse complète, n'importe quel autre type) est **écarté sans bruit**. Les règles de `hasPublicPage` s'appliquent : page éteinte (`pageSetting`) ou sans adresse = rien n'est listé. Le cœur ne vérifie pas que la page existe : ne déclarez que des chemins que `page()` sait servir.
- **Coût et prudence** : le module n'est lu pour cela que s'il déclare `sitemapFromPage` ; la lecture se fait au plus **une fois par minute et par instance**, avec `for: "sitemap"` dans la requête (ne comptez pas de visite, ne notez rien). Dans `llms.txt`, chaque chemin est titré d'après son dernier segment (`cookie-policy` → « Cookie policy »).
- **Sans ces clés, rien ne change** : un module qui ne les utilise pas n'est jamais appelé par le plan du site.

#### Un script pour une seule page (`scripts`, cœur 0.2.6)

Avant, un script ne pouvait être chargé que par le slot `layout.head`, donc sur **toutes** les pages du site. Pour un petit script de confort qui ne sert qu'à la page du module :

```js
// scripts/faq.js dans le dossier du module
async page(ctx) { return { title: "FAQ", blocks: [...], scripts: ["faq.js"] }; }
```

- **Fichiers du module** : le nom désigne `scripts/<nom>` dans le dossier du module (minuscules, chiffres, `.` `-` `_`, fini par `.js`). Pas de script en ligne, pas d'adresse extérieure. Un nom invalide, un fichier absent, plus gros que 32 Ko ou qui est un lien symbolique est **ignoré** (la page s'affiche sans lui).
- **Servi par le cœur** : `<script src="/m/<clé>/page-script/<nom>?v=<empreinte>" defer integrity="sha256-…">` placé en bas de la page, **uniquement sur cette page** (pas sur les pages d'erreur ni sur les autres). Même origine : compatible avec une politique `script-src 'self'` sans `'unsafe-inline'`, aucun nonce à gérer. Le chemin `page-script` est réservé dans `/m/<clé>/` (une route de module de ce nom ne serait pas atteinte).
- **Cache** : l'adresse porte l'empreinte du contenu ; servi `immutable` seulement si cette empreinte est la bonne, `no-cache` sinon. Un fichier modifié change d'adresse.
- **Limites** : 3 scripts par page, 32 Ko chacun, 64 fichiers gardés en mémoire (puis le plus ancien est oublié).
- **Kit de test** : l'exigence `page.scripts` (conseil) ; déclarez `minCore` : `0.2.6` (un cœur plus ancien ignore la clé : la page s'afficherait sans son script).
- Le script s'exécute avant que la page soit « réveillée » : travaillez sur des éléments de votre contenu, jamais sur les attributs de `<html>` ou `<body>` (ils sont remis à zéro).
- Ce n'est pas une porte ouverte : le script s'exécute dans la page avec les droits de la personne qui visite, comme tout script. Écrivez-le défensivement (rien d'`eval`, rien de personnel).

### `overlay` : source navigateur OBS

Voir « Overlay (type `overlay`) ». `OverlayResult` : `html`, `css?`, `script?`, `title?`.

### `overlayElements` : des éléments pour les pages d'overlay (cœur 0.5.0)

Pour chaque élément déclaré dans `overlayElements` du manifeste (`"minCore": "0.5.0"`), une fonction `(ctx, request) => ({ url }) | null` qui répond, côté serveur et avec les secrets du module, **l'adresse (un chemin du site) de la page de l'élément**. Elle reçoit `request` : `element`, `fit`, `width`, `height` (la fenêtre de l'élément), `style` (le style commun, ou `null`), `options` (déjà contrôlées par le cœur ; le module les valide encore et ignore l'inconnu) et `lang`. Le cœur ajoute à l'adresse les paramètres réservés `ov-*` et `opt-*` (dont `ov-tv`, 0.11.0, seulement avec `tvScale`). La personne règle la **taille du texte** de la page et de chaque élément (50 à 300 %) : le cœur l'applique sans rien demander au module, voir « Text size and TV legibility » dans OVERLAY-ELEMENTS.md. Un élément supporte **plusieurs lecteurs en même temps** (un repère par lecteur). Tout le détail, le contrat, les jetons `--ov-*`, le test multi-lecteurs et la liste de contrôle d'adoption : [OVERLAY-ELEMENTS.md](OVERLAY-ELEMENTS.md). Exemple : `examples/overlay-demo/`.

(core 0.8.0) **Overlay contexts**: `overlayContexts: { id: { current: (ctx) => ({ id, name }) | null, values?: (ctx, { search, limit }) => [{ id, name }] } }` for each context declared in `overlayContexts` of the manifest. Server side, with the module's secrets; an error, a timeout or an invalid answer means "no value". Contract and examples: [OVERLAY-SKINS.md](OVERLAY-SKINS.md).

### `exports` : fournir un sujet

`exports["mon.sujet"](ctx, { locale, limit, tags, from?, to? })`, pour chaque instance fournisseuse. Le sujet doit être déclaré dans `provides`.
`from` / `to` n'existent que si le consommateur a demandé une période (voir « sujets » › Période) : ce sont des `Date`, que vous pouvez utiliser pour ne renvoyer que ce qui tombe dans la période, ou ignorer.
Le cœur ne garde que les champs du schéma du consommateur et écarte les éléments invalides ; voir « sujets ».

### `routes` : endpoints HTTP

`routes.<nom>(request, ctx)` est servie sur `/m/<clé de l'instance>/<nom>` pour **GET et POST** (un nom peut contenir `/`).
**Dernier segment libre (cœur 0.2.14, `"minCore": "0.2.14"`).** Une clé qui finit par `:slug` (`"go/:slug"`, ou `":slug"` seul) répond aussi à `/m/<clé>/go/<segment>`, où `<segment>` passe le motif strict `[A-Za-z0-9_-]{1,80}` : le cœur le vérifie (hors motif : 404, avant d'appeler le module) et le donne dans **`ctx.params.slug`**. Un seul segment libre, toujours le dernier ; la route de nom **exact** l'emporte toujours (`go` reste `go`) ; `ctx.params` vaut `{}` pour les autres routes. Le segment reste une entrée d'une personne qui visite : validez-le comme toute entrée (par exemple en cherchant la fiche dans votre stockage, jamais en construisant une adresse ou une requête avec). Kit de test : le kit appelle la route avec un segment plausible ; `fakeCtx({ params: { slug: "abc" } })` pour la tester vous-même.
`?lang=fr` choisit la langue du contexte. Le cœur refuse les écritures venues d'un autre site (en-tête `Origin` différent de l'hôte : 403) :
vous n'avez pas à gérer le CSRF, mais **vous restez responsable de la validation des données, de l'anti-abus (limiteur de débit, piège à
robots) et de la méthode** (répondre 405 aux méthodes que vous n'attendez pas). Le bloc `form` poste en `fetch` en `multipart/form-data`,
ajoute un champ piège `website` et ne lit que le code HTTP de la réponse (2xx = succès affiche `successText`, autre = message d'erreur générique).

### `filters` : transformer le corps des entrées

`filters.entryBody(body, ctx)` reçoit le markdown d'une entrée avant son rendu et renvoie le texte transformé (ex. des shortcodes). Les
filtres de toutes les instances actives s'appliquent en chaîne. `ctx.entry` indique l'entrée.

### `adminPanel`, `adminActions` : administration

Le panneau s'affiche dans l'onglet **Utiliser** de la page de l'instance, ouvert en premier (voir « Onglets de la page d'admin »). `query.tab` contient l'onglet
demandé dans l'adresse : ignorez-le. Voir « Panneau d'admin riche ». Deux formes pour une action :

- **fonction** `(ctx, values) => …` : réservée au rôle Administration (comportement d'avant la 0.2.0, inchangé) ;
- **objet** `{ right: "phone.edit", run: (ctx, values) => … }` (cœur 0.2.0) : le cœur vérifie `<module>:open` et `<module>:phone.edit` pour la personne
  connectée (relue en base à chaque requête) **avant** d'appeler `run`. Une personne d'un rôle personnalisé qui a ces deux droits peut l'exécuter ;
  le droit d'un autre module (`"autre:x"`) est toujours refusé. Le module ne fait jamais lui-même le contrôle d'accès, mais il peut adapter ce qu'il
  montre avec `ctx.can`.
- Le kit de test (`def.loads`, `def.matches`, sonde d'exécution) reconnaît les deux formes partout : un formulaire ou un bouton `adminForm` qui vise une action `{ right, run }` est valide, et la sonde exécute son `run`. Déclarez le droit dans `rights` de module.json pour qu'un rôle personnalisé puisse le recevoir.

### `adminDownloads` : un fichier à télécharger depuis l'administration

(Cœur 0.2.0, `minCore` 0.2.0 : un cœur plus ancien ignore la clé et le bloc `download`.) Un export (fiches, journal…) contient souvent des **données personnelles** : il ne passe
**jamais** par `routes` (les routes `/m/…` sont publiques et ne connaissent aucune personne connectée). Il se déclare dans `adminDownloads`, et c'est le cœur qui le sert :

```js
export default {
  adminDownloads: {
    contacts: {
      right: "contacts.export",              // droit déclaré dans `rights` de module.json ; absent = rôle Administration
      contentType: "text/csv",               // ou "application/json", "text/plain"
      filename: (ctx, params) => "contacts", // le cœur nettoie le nom et ajoute .csv
      async *generate(ctx, params) {         // générateur asynchrone : du texte, morceau par morceau
        yield "nom,courriel\n";
        let cursor = null;
        do {
          const page = await ctx.api.store.page("contacts", { limit: 1000, cursor });
          for (const r of page.items) yield `${cell(r.data.name)},${cell(r.data.email)}\n`;
          cursor = page.next;
        } while (cursor);
      },
    },
  },
  async adminPanel() {
    return [{ type: "download", name: "contacts", label: "Télécharger les contacts (CSV)" }];
  },
};
```

- **Bloc** `{ type: "download", name, label, params? }` (panneau d'admin seulement) : un petit formulaire POST. Le bouton n'est montré qu'aux personnes qui ont le droit de télécharger (même décision que la route) ; les autres ne le voient pas. `params` (20 valeurs de 1 000 caractères au plus) revient dans `generate(ctx, params)` ; il vient du navigateur, **validez-le** comme toute entrée.
- **Qui peut** : `<module>:open` ET `right` (préfixe imposé par le cœur ; le droit d'un autre module est refusé) ; sans `right`, le rôle Administration. La personne est relue en base à chaque requête. `ctx.can` y est vrai comme dans `adminActions`.
- **Jamais construit en entier** : lisez le stockage par `store.page` (1 000 lignes) et faites des `yield` ligne par ligne. Le cœur tire le générateur à la demande du navigateur.
- **Limites du cœur** : 512 Mo et 10 minutes au plus ; un générateur qui reste muet 60 s est coupé ; 2 téléchargements en même temps par personne (4 pour tout le site, puis « réessayez » avec un message clair) ; si le navigateur coupe, le générateur est fermé (`finally` exécuté). Un flux coupé arrive **en erreur** (le navigateur affiche « échec », jamais un fichier tronqué qui aurait l'air complet).
- **En-têtes** : `Content-Disposition: attachment` (nom assaini : pas de chemin, de guillemet ni de retour à la ligne, extension toujours celle du type), `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, CSP `sandbox`. Pas de GET : un lien ne déclenche jamais un export.
- **Audit** : `module.<clé>.download.<nom>` au début, `module.<clé>.download.<nom>.end` à la fin avec le nombre d'octets et la cause (`done`, `client`, `bytes`, `time`, `idle`, `error`).
- **Tableurs** : une cellule texte qui commence par `=`, `+`, `-` ou `@` est lue comme une formule par un tableur ; préfixez-la d'une apostrophe (le kit ne le vérifie pas encore).
- **Kit de test** : l'exigence `downloads.bounded` (conseil) vérifie que le générateur finit, produit du texte et que le droit est déclaré.

### Sons : réglage `audio` et champ `kind: "audio"` (cœur 0.10.0)

Le cœur accepte maintenant les **sons** envoyés par l'administration (`/api/admin/upload`), en plus des images et des vidéos. Le format est lu dans les **octets** du fichier (jamais le nom ni le `Content-Type` annoncé) : Ogg Vorbis ou Opus (`.ogg`), MP3 (étiquette ID3 ou trames brutes, `.mp3`), WAV (RIFF/WAVE PCM ou flottant, `.wav`), M4A/M4B (`.m4a`) et AAC brut ADTS (`.aac`). Un fichier tronqué (première page Ogg, trame MP3, bloc `data` WAV, boîte `moov` M4A incomplets), un faux (script, HTML, image, vidéo avec une extension de son) ou un format voisin (Theora, FLAC) est refusé. **Plafond : 10 Mo** par son (5 Mo une image, 50 Mo une vidéo) ; le serveur web devant le site doit déjà accepter 60 Mo (`client_max_body_size 60m`). Le fichier est servi sous `/uploads/<identifiant>.<extension>` avec le bon `Content-Type` (`audio/mpeg`, `audio/ogg`, `audio/wav`, `audio/mp4`, `audio/aac`), `X-Content-Type-Options: nosniff`, `Accept-Ranges` et les lectures par morceaux (`Range` → 206), comme une vidéo.

- **Réglage de module** : `{ "key": "alertSound", "type": "audio", "label": {…} }`. Le cœur n'enregistre que `/uploads/<uuid>.<mp3|ogg|wav|m4a|aac>` (rien d'autre : ni adresse extérieure, ni image, ni paramètre `?…`) ; le réglage vide est permis. Dans l'administration : envoi du fichier ou adresse, et **écoute native** (`<audio controls>`, libellé du champ comme texte alternatif, rien n'est téléchargé avant de lancer la lecture).
- **Champ d'`adminForm`** : `{ name: "sound", label: "Son", kind: "audio" }`. Même contrôle ; la valeur reçue par l'action est l'adresse `/uploads/…` (ou `""`). Comme pour `kind: "image"`, **l'action revérifie la valeur** : elle doit correspondre à `^/uploads/[0-9a-f-]{36}\.(mp3|ogg|wav|m4a|aac)$`. Un champ « son » n'accepte à l'envoi que des sons (une image ou une vidéo est refusée par le serveur, même si le navigateur a été contourné).
- **Garder et supprimer** : `ctx.api.files.claim(url)` / `remove(url)` / `owns(url)` acceptent les sons comme les images (voir « Fichiers envoyés »).
- **Lecture publique d'un son** : balise `<audio>` ou `new Audio("/uploads/…")` depuis une page du site ou un élément d'overlay (`allow="autoplay"` dans l'iframe d'overlay). Le site n'envoie aucune politique CSP globale ; si le vôtre en ajoute une, `media-src 'self'` suffit. Sur une page publique, la lecture ne peut démarrer qu'après un geste de la personne (règle des navigateurs) : n'essayez pas de la contourner.
- **Outil MCP `media_upload`** : inchangé, **images seulement** (base64 limité à 3 Mo, texte alternatif obligatoire). Un assistant ne peut pas envoyer de son ; il peut seulement choisir un son que la personne propriétaire a déjà envoyé (`maintenance_module_configure` sur un réglage `audio`, ou `site_settings_set` pour le son de fond).
- **Test** : `fakeCtx({ permissions: ["files"], uploads: [...] })` accepte les noms de sons ; `testsupport` donne `/uploads/demo.mp3` comme valeur d'exemple d'un réglage `audio`.
- Un cœur plus ancien ne connaît pas `audio` : exigez `"minCore": "0.10.0"`.

### Gallery field (`kind: "gallery"`, core 0.14.0)

One control for an ordered list of files sent to the site: a photo set, a list of alert pictures, sounds. It exists for `adminForm` (in the page and in an edit dialog); module settings keep their single `image` / `video` / `audio` types. Declare `"minCore": "0.14.0"`: an older core shows a plain text field holding the JSON below.

```js
{ name: "pictures", label: "Pictures", kind: "gallery", accept: ["image", "video"], max: 12, itemLabel: true,
  value: JSON.stringify(saved.map((src) => ({ src }))) }
```

| Key | Role |
|---|---|
| `accept` | A subset of `["image", "video", "audio"]`. Images only when absent. Images are PNG, JPEG, WebP, GIF; videos MP4, WebM; sounds MP3, OGG, WAV, M4A, AAC. The kind is read from the BYTES of every file (like single uploads); a file of another kind is refused with an error under its tile. Size caps are the single-upload ones: 5 MB an image, 50 MB a video, 10 MB a sound. |
| `max` | Items, 12 by default, 60 at most. When reached, the "Add files" tile is replaced by "Maximum reached". |
| `min` | Items, 0 by default. `required: true` means at least one. |
| `itemLabel` | `true`: an optional caption field (120 characters) under every item. Off by default. |
| `library` | `[{ label, value, kind }]`: files ALREADY on the site (`value` is `/uploads/<uuid>.<ext>`, of an accepted kind). A "Choose from the site" button opens a list with a search box (accents and case ignored, first 100 matches); picking adds items without any upload. At most 500 entries are read. |
| `value` | The items already saved, as the JSON text below (an array of strings or of `{ src, label }` is read too). |

**What the person sees.** A grid of tiles (picture, video poster with a play mark, sound icon) with the name under it and an "Add files" tile that opens the picker with several files at once; files can also be dropped on the field. Every tile has a remove button and two move buttons (towards the start, towards the end), each 44 px, each with a name for screen readers; a move is announced ("Photo 2 moved to position 1 of 3") and the focus stays on the moved item. Every file shows its own progress while it travels (three at a time, in the order picked) and, if it fails, its own error under the tile with an example ("…Choose a PNG, JPEG, WebP or GIF image, for example photo.png"); a connection failure offers "Try again". Saving waits while a file is still sending. The grid wraps on a phone (two tiles per row at 390 px). The field counts as ONE field for the budget R4.

**What the module receives.** `values[name]` is a JSON text, rebuilt by the core from what the form posted:

```json
[{"src":"/uploads/0b1e4d6c-5f0e-4f6a-9a53-1c6b0f0e7a11.png","label":"Opening night"},{"src":"/uploads/-other.mp4"}]
```

`label` is present only when written. The core has already checked, before the action runs: valid JSON list, every `src` matches `^/uploads/[0-9a-f-]{36}\.(png|jpg|webp|gif)$` (video: `mp4|webm`, sound: `mp3|ogg|wav|m4a|aac`) AND is of an accepted kind (no outside address, no `?c=` crop, no other folder), duplicates removed, `min` and `max` respected. A failure comes back as an error under the field and the action does not run. The form also posts `<name>__gallery` (the rules to re-check); the core removes it from `values`. That check only covers forms that post the marker, so an action must still treat `values` as untrusted: `ctx.api.files.claim` refuses anything that is not an upload this person just sent.

**Keeping and releasing files** (permission `files`, see "Fichiers envoyés"): diff the old and the new list, claim what is new, release what was removed.

```js
async savePictures(ctx, values) {
  const next = JSON.parse(values.pictures);                     // already checked by the core
  const row = await ctx.api.store.getByKey("alerts", "main");
  const old = row?.data.items ?? [];
  const keep = new Set(next.map((i) => i.src));
  for (const item of next) {
    if (old.some((o) => o.src === item.src)) continue;          // already ours
    const claim = await ctx.api.files.claim(item.src);          // new upload (or picked from the library: owns() is then true)
    if (!claim.ok && !(await ctx.api.files.owns(item.src))) return { errors: { pictures: ctx.t("pictures.notKept") } };
  }
  for (const o of old) if (!keep.has(o.src)) await ctx.api.files.remove(o.src);   // released (idempotent; not-yours is ignored)
  if (row) await ctx.api.store.update(row.id, { items: next }); else await ctx.api.store.add("alerts", { items: next }, { key: "main" });
  return { ok: ctx.t("saved") };
}
```

Uploading goes through `/api/admin/upload` with the declared kinds (`kind=gallery&accept=image,video`): the server refuses any other kind even if the browser was bypassed, and answers `format` or `size` which the tile turns into a message. A file that is not claimed stays unowned (forgotten from the registry after 30 minutes, like any upload). When the action belongs to ANOTHER module (a service), see "Keeping an uploaded file through a service". Tests: `fakeCtx({ permissions: ["files"], uploads: [...] })`; the kit checks the options (`blocks.valid`) and counts the field once (R4).

### Shares field (`kind: "shares"`, core 0.57.0)

One control for a split in whole percents over a list of items (sponsors, partners, prizes...; the texts of the field say "item" until you give your own words): the total is always 100 and the sliders are linked, so that moving one adjusts the others. It exists for `adminForm` (in the page and in an edit dialog). Declare `"minCore": "0.57.0"`: an older core shows a plain text field holding the JSON below.

```js
{ name: "split", label: "Share of each sponsor", kind: "shares",
  shares: sponsors.map((s) => ({ id: s.id, label: s.name, image: s.logo ? { src: s.logo, alt: s.name } : undefined })),
  value: JSON.stringify(saved),            // {"a": 50, "b": 30, "c": 20}; absent or invalid: equal shares
  addHref: "/admin/...",                   // optional: the "Add an item" button of the empty and one-item states
  words: { search: "Find a sponsor", never: "Not shown" } }   // optional: your own words, already translated
```

| Key | Role |
|---|---|
| `shares` | The items, 60 at most: `{ id, label, image? }`. `id` (text, 1 to 64 characters, no repeat) is the key in the value; `label` the name; `image` an optional logo `{ src, alt }`: a page of the site (`/uploads/...`) or an `https://` host declared in `imageHosts`, `alt` required (like a table thumbnail; anything else is dropped on the server). Without a logo the initials are shown. |
| `label` | The title of the card (and the name of its "?" bubble); write it with the word "share", for example "Share of each sponsor". |
| `help` | Optional: replaces the sentence of the "?" bubble. Nothing else is written on the card (R32). |
| `words` | Optional. Your own words instead of the neutral ones, **already translated** by the module (the core does not translate them). Keys, all optional: `tip` (the "?" bubble), `search`, `noMatch`, `zeroT` and `zeroB` (no item: sentence and button), `oneT` and `oneB` (one item), `restHint`, `never` (the short word next to "0 %", default "Excluded"), `warn` (above 50 %, default "More than all the others combined."). Plain text of 120 characters at most; another key or a value that is not text is dropped. Without `words` nothing changes. |
| `value` | The saved split as JSON text `{"<id>": <integer>}`. Absent, invalid, with unknown ids or new items: read by `normalizeShares` (below). |
| `addHref` | Optional: a page of the site (starts with `/`). It gives the "Add an item" and "Add a second item" buttons; without it no button is drawn. |

**What the person sees.** A card with the state ("Equal shares" or "Custom shares"), "Split evenly", a sticky bar of the split (a label, a pattern AND a colour per item: the colour is never alone) and its written legend, a live search from two items, then one row per item: logo or initials, name, slider, percent field, lock (a fixed label "Lock the share of X", pressed or not: the closed or open padlock and the colour show the state). One word for one notion: "Share of X" names the slider and the field. After each change a polite status (visually hidden) reads the split ("Shares: A 40 %, B 35 %, ..."; the first 12 items, then "... and N more"); nothing is read at the first display. Keyboard: arrows +-1, PageUp / PageDown +-10, Home 0, End the highest possible share; every target is 44 px. The form's own button saves; the field has none.

**The rules.** Whole numbers from 0 to 100, total always 100. Moving a share to `v` is capped at `100 - (sum of the locked shares of the others)`; the rest is spread over the unlocked others in proportion to their values (all at 0: equal shares), by the largest remainder. A locked share never moves when others change (the screen disables its own slider; a tool that sets a locked share still obeys the other locks); when every other share is locked the slider is disabled and says why. "Split evenly" shares `100 - locks` between the unlocked items (34/33/33; 15/15/14 x5). An item at 0 % is flagged "0 % · Excluded" (the badge never changes the height of the row).

**The guard rail "more than 50 %".** An item above 50 % gets, under its row, the warning "More than all the others combined." It is a warning only: the split is saved as is. With one item there is no warning.

**What the module receives.** `values[name]` is the JSON text the form posted, `{"a":50,"b":30,"c":20}`. The core does not rebuild it for you (the items can change between the page and the save): read it with `ctx.api.shares.normalize(ids, values.split)`, which always returns whole numbers that sum to 100, in the order of `ids`:

- absent, empty, not JSON or without any known id: equal shares;
- an id that is no longer in `ids` is dropped and its share goes to the others in proportion;
- a new id (in `ids`, not in the text) arrives at `floor(100 / (n + 1))`, `n` being how many there were before it, taken from the others in proportion;
- a bad value (negative, not a number) counts as absent; other totals are scaled to 100.

```js
async saveSplit(ctx, values) {
  const sponsors = await ctx.api.store.list("sponsors");
  const split = ctx.api.shares.normalize(sponsors.map((s) => s.id), values.split);   // { "<id>": integer }, total 100
  await ctx.api.store.add("splits", { split }, { key: "main" });
  return { ok: ctx.t("saved") };
}
```

The same code exists as `normalizeShares` in `src/core/shares.ts`, next to `moveShare(values, locks, id, v)` and `splitEvenly(values, locks)` (pure, no DOM). Tests: `fakeCtx().api.shares.normalize` is the core's own code; the kit counts the field once (R4).

### Compositions: "Place the text" on a picture (`compose` option of a gallery, core 0.19.0)

A **composition** is a backdrop (a picture or a GIF of the gallery; a video since 0.21.0, see "Videos" below) with 1 to 4 **text boxes** placed on it. The core gives the whole editor; the module declares what its texts may say and keeps the result. Words of the interface: see the glossary in [TRANSLATING.md](TRANSLATING.md) (composition, Place the text, backdrop, text box, automatic value).

```js
{ name: "variants", kind: "gallery", accept: ["image", "video"], max: 12, value: JSON.stringify(items),   // items: [{ src, compose? }]
  compose: {
    variables: [{ token: "name", label: t("var_name"), sample: "etoile_nord" }, { token: "amount", label: t("var_amount"), sample: "500" }],  // 0 to 20 chips
    phrase: { label: t("phrase"), sample: "Merci etoile_nord" },   // what a "sentence" box shows in the editor
    formats: ["media", "16:9", "9:16", "1:1", "4:3", "21:9"], defaultFormat: "media", maxBoxes: 4,
    testAction: "testReaction",   // optional: "Test on the overlay" runs this adminAction with the form, the placement and <name>__composeFor = the file
    phraseField: "text",          // (0.27.0) optional: the field of the same form that holds the sentence; the inline preview follows what is typed there
  } }
```

- Every picture tile then offers **Place the text** (or **Edit the text** and a "With text" badge). Videos get one only with `video: true` (0.21.0). The tile shows two actions (Place the text, Remove); the moves are in its "⋯" menu (R16). A gallery with `compose` holds 12 files at most.
- The editor is a full-screen window above the module's window: drag and resize the boxes (44 px handles), zoom (buttons, wheel, pinch, `+` `-` `0` `1`), move the view (space and drag, two fingers), magnet lines (edges, centre, 5 % safe margins, other boxes), arrows and Alt+arrows, undo and redo (50 steps). Visible fields: Text, Size, Readability; the rest is folded. One main button: **Use this placement**; the result stays in the form until the module's own save button.
- **Value**: each item may carry `compose`, a checked composition (canonical JSON, 4 KB at most). The server checks every composition again (`checkComposition`, the backdrop must be the item's own file, only the declared `variables`), and refuses the form under the field otherwise. The field may post 64 000 characters (20 000 for any other field).
- **`<name>__compose` = "1"** in `values` means the core could place text: an item WITHOUT `compose` then means "no text on this file". Without it (an older core), keep what you had: the person could not change it.
- Automatic values are stored as `{token}` (`content: { kind: "custom", text: "Merci {name}" }`); people never see braces (chips and `[Label]` in the editor). A box of kind `phrase` shows the module's own sentence.
- **Showing it**: keep the compositions where an older version of your module will not wipe them (a collection of their own, not your configuration object). For each alert, fill the texts on the server with `ctx.overlay.resolveComposition(c, { phrase, values })` and send the result to your page, which draws it with the engine: put `ctx.overlay.composeCss()` in your `css` and `ctx.overlay.composeScript()` before your `script`, then `window.CuriosaCompose.mount(container, resolved, { seconds })` and, at the end, `CuriosaCompose.unmount(root)`. The engine sets texts with `textContent`, sizes them in px of a 1080-high frame (`size` 24 to 220), shrinks a long text down to `minSize`, then cuts it with "…", keeps the frame whole inside your element (transparent bands), and draws it in `data-ov-region="composition"`: the appearance kit of the overlay page gives it its tokens but never overrides a box's own colour or outline. A box with `look: "element"` follows the element's readability preset (`--ov-fg`, `--ov-surface`, `--ov-text-shadow`).
- Add the engine to your page only when you have something to draw: without a composition your page stays byte for byte what it was.
- Tests: `fakeCtx()` gives the real kit as `ctx.overlay` (`fakeCtx({ overlay: null })` = an older core).

#### Videos (core 0.21.0)

**The inline preview (core 0.27.0).** A gallery with `compose` shows, under its files, the alert as the overlay draws it: the SAME engine (`CuriosaCompose`), the file with its placed texts filled with the samples of `variables`, their entrance and exit, the readability look; a file without placed text shows alone, with the sentence (`phrase.sample`, or what is typed in `phraseField`, its `{word}`s filled with the samples) under the frame. A row of small buttons picks the file shown when there are several (the overlay picks at random or in turn); three grounds (checkerboard, dark, light) show what is behind a transparent file; "Play" plays it, muted until the sound button is on, then "Play again". Light on purpose: the still picture first (a video loads its first picture only: `mount(…, { still: true, light: true })`), one video decodes at a time, nothing plays while the composition editor is open. The module adds nothing: an older core ignores `phraseField` and shows no preview.

Add `video: true` to the `compose` option when your page plays a video backdrop as the engine says: video tiles then get **Place the text** too. Without it, an older module keeps pictures only. Test the core first: `ctx.overlay.features?.includes("video")` (absent on 0.19.0, and then do not send `video: true`).

- The editor shows the first picture of the video, **Play** plays the alert in the editor (muted unless the sound button is on), and the folded "Backdrop" section adds **Playback** (`backdrop.play`: `"loop"`, `"once"` = the video goes at its end, `"hold"` = its last picture stays), **Sound of the video** (`backdrop.sound`) and **Length of the alert** (`duration`: `{ mode: "media", seconds }` = the video's own length, read by the browser and rounded up, or `{ mode: "fixed", seconds }`, 2 to 60). A new placement on a video plays once and lasts as long as the video.
- The data refuses `play`, `sound`, `poster` and `duration.mode: "media"` on a picture or a GIF (code `choice`): a GIF always loops.
- "Auto" text colour on a video measures 8 pictures taken while the box shows; an area that is mostly see-through (a transparent WebM) gives white with its outline.
- **Your page**: make the alert last `ctx.overlay.alertSeconds(composition)` seconds when it is not null (null: as before). Call `window.CuriosaCompose.preload(nextResolved)` for the alert that waits next: its backdrop loads ahead (one at a time; the next `mount` of the same file takes the buffered video). The engine plays one video at a time per page (a new one stops the previous one and frees its decoder), falls back to muted when the browser refuses a sound, and keeps the transparency of a VP8/VP9 WebM with alpha.
- `ctx.overlay.copyPlacement(c, src, { seconds })`, `defaultComposition(src, { seconds })` and `isVideoSrc(src)` know videos.

#### For an assistant: preview, render kit, errors in plain words (core 0.25.0)

`ctx.overlay.features` includes `"preview"`. A module that offers MCP tools on its compositions uses:

- `await ctx.overlay.preview(resolved, { width, background, at, media })`: an approximate still picture made on the server with `sharp` (no browser on the server). Returns `{ png, mimeType, info }`; `info` says `approximate: true`, the frame size, what backdrop was drawn (`picture`, `gif-first-frame`, `video-still` = the video's still picture `backdrop.poster`, or `none` with a note), and per box the text as drawn, `sizePx1080` after shrinking, `lines`, `overflow`, `colour`, `band`, `outline`, `contrast` (5th percentile of the text over what is under it) and `readable` / `readableBy` (`band` 65 % or more, `outline`, or `contrast` 4.5 or more). The font is the bundled preview font (Inter Bold, `fonts/preview`), not OBS's. Width 320 to 1280; the longest side stays under 1280; about 0.1 to 0.5 s per picture. Send it with `ctx.overlay.mcpImage(r.png, r.mimeType, r.info)` and rate-limit the tool.
- `ctx.overlay.renderKit(resolved, { siteUrl, width, background, seconds })`: a self-contained HTML page (the engine inline, the site's files through `<base href>`, no secret) for the assistant's OWN browser: exact render, `#t=2.5` freezes the moment, `<html data-ready="1">` when it can be looked at.
- `ctx.overlay.explainErrors(errors, { variables })`: one plain English sentence per problem of `checkComposition` (all at once).


### Champ fichier (`kind: "file"`) dans un `adminForm`

(Cœur 0.2.0.) `{ name: "list", label: "Fichier CSV", kind: "file", accept: ".csv,.txt", maxBytes: 1048576, required: true }`. Le formulaire est envoyé à une **route dédiée du cœur**
(`POST /api/admin/modules/<instance>/action/<action>`) et non à une action serveur : celles de Next sont plafonnées à 1 Mo, et le cœur ne relève pas cette limite pour tout le site.

- **Mêmes gardes que les `adminActions`** (même site, connecté, `<module>:open` + droit de l'action), vérifiées **avant** de lire le fichier.
- **Taille** : 5 Mo au plus par fichier (`maxBytes` ne peut que l'abaisser), 2 fichiers par envoi. La lecture est comptée et coupée : un envoi énorme n'est jamais lu en entier. Message : « Fichier trop gros (5 Mo au plus) ».
- **Type** : du texte seulement (`.csv`, `.tsv`, `.txt`, `.json`, `.vcf`, `.ics`, `.md`, ou un type MIME `text/*`) ; `accept` restreint encore. Pas d'octet nul, **UTF-8 strict** (un octet invalide est refusé, jamais remplacé), BOM retiré. Pas de fichier binaire en v2.
- **Ce que reçoit le module** : le contenu en **texte** dans `values[name]` (jusqu'à 5 Mo ; `""` si aucun fichier n'a été choisi), avec les autres champs. Le nom du fichier envoyé n'est pas transmis.
- **Pas dans l'éditeur d'entrée** (`entryPanels`) : le champ y est écarté.
- **Display** (core 0.50.x, nothing to declare): the field is drawn as a « Choose a file » button with the chosen name beside it, in the language of the interface (not the browser's « Choose File - No file chosen »). `required` is checked before sending and the message appears under the field.
- Un cœur plus ancien rend un simple champ fichier mais l'envoie à une action serveur qui ignore les fichiers : `values[name]` reste vide. D'où `minCore` 0.2.0.

La page d'administration d'un module s'ouvre avec `<module>:open`. Une personne qui n'est pas administratrice n'y voit que le panneau du module
(`adminPanel`) : ni réglages, ni retrait.

### `mcp` : actions pour les assistants

Voir « API MCP ». Les clés de `mcp` doivent être déclarées dans le manifeste : une action déclarée mais non implémentée (ou l'inverse) n'est pas exposée.

### Réinstaller un module (maintenance)

Quand un module se comporte comme une ancienne version alors que son numéro est à jour (le cœur compare l'empreinte git d'un module installé depuis un dépôt), la personne propriétaire ouvre *Modules › le module › Maintenance* (en mode simple : « Problème avec ce module ? Réinstaller »). La section montre la version, la **source** (dépôt `adresse#référence` ; « source inconnue » pour une ligne `bundled` restée d'une des premières versions) et l'**empreinte du code installé** (7 caractères d'une empreinte SHA-256 du contenu du dossier). Le bouton « Comparer avec la source » fait un téléchargement explicite du dépôt pour dire si le code installé est **identique ou différent**.

« Réinstaller ce module » remet le **code** à neuf depuis la source : la référence que suit la mise à jour (celle du catalogue s'il en vient, sinon la sienne), même à numéro et à empreinte identiques. Une ligne `bundled` (restée d'une des premières versions) n'a plus de source : refus (plus aucun code ne la convertit en module du catalogue ; la page *Entretien* propose de la retirer en gardant ses données puis de la réinstaller depuis le catalogue). Un module installé à la main n'a pas de source : refus. La réinstallation **conserve tout le reste** : instances, réglages, données, état activé/désactivé, rangement et épinglage, placements d'accueil, droits MCP. Elle remet la version de la **source actuelle** du module.

Garde-fous : refus si le module est inconnu, si une mise à jour du site est en cours, si le manifeste porte un autre `id`, un `main` absent, plus de 10 Mo ou un `minCore` plus récent que le cœur, et si la source demande de **nouvelles permissions** (jamais accordées en silence : passer par « Mettre à jour »). L'ancien dossier est mis de côté pendant l'échange (`.previous-<pid>`) et revient tel quel au moindre échec, y compris si le nouveau code ne se charge pas (voir « Mise à jour sûre »). Si la `dataVersion` change, les migrations de données sont rejouées comme après une mise à jour. Action de journal : `module.reinstall` (identifiant, versions et empreintes, jamais d'adresse ni de réglage). Idempotente : sur un code déjà identique, « Code identique : rien n'a changé ».

**Cache d'imports.** Voir la section suivante : depuis le cœur 0.2.13, un module est toujours rechargé depuis une copie neuve de tout son dossier ; la réinstallation ne demande plus jamais de redémarrer le site.

### Mise à jour sûre : chargement à chaud et contrôle de chargement (cœur 0.2.13)

**L'incident qui l'a motivée.** Le cœur rechargeait le code d'un module en important son fichier d'entrée avec `?v=<commit ou version>`. Mais Node garde en mémoire, sans jamais pouvoir l'oublier, chaque fichier déjà importé, et une adresse `?v=` ne vaut que pour LE fichier qu'on importe : un fichier voisin importé statiquement (`import { x } from "./source.mjs"`) restait à l'ancienne version. Après une mise à jour (module 1.16.0 de l'époque), le nouveau fichier d'entrée ne s'accordait plus avec l'ancien voisin : « The requested module './source.mjs' does not provide an export named … », le module devenait *impossible à charger*, et seul un redémarrage du processus (mise à jour du cœur) le réparait. Le test `tests/modules-mgmt/hot-reload.test.mjs` reproduit exactement cela (module de test à 2 fichiers, mis à jour dans le même processus) ; il échoue sur le cœur 0.2.12.

**1. Une copie neuve à chaque chargement (`src/core/modules/snapshot.ts`).** Node ne permet pas d'invalider un graphe d'imports. Le cœur ne demande donc plus à Node d'oublier : à chaque chargement d'un module (installation, mise à jour, réinstallation, restauration, réinitialisation d'un module bloqué, redémarrage du site), il copie le dossier du module dans `<DATA_DIR>/modules-run/<pid>/<module>/<n>` et importe le fichier principal DEPUIS CETTE COPIE. Tous les fichiers du module — voisins importés statiquement, dynamiquement, voisins de voisins, sous-dossiers — ont alors des adresses que Node n'a jamais vues : aucune ancienne copie ne peut se mêler à la nouvelle. **Aucune règle nouvelle pour les personnes qui écrivent des modules** : `import … from "./x.mjs"` fonctionne. L'adresse du fichier principal garde son `?v=…` (le motif `const q = new URL(import.meta.url).search` des modules reste valable). Le dossier d'installation (`<DATA_DIR>/modules/<id>`) reste LA référence : sauvegarde, scripts de page, droits et manifeste continuent de le lire. Hygiène : un dossier par processus, effacé au premier usage ; les dossiers de processus disparus sont nettoyés ; les **4 dernières générations** de chaque module sont gardées (l'ancien code peut avoir une requête en cours qui importerait encore un fichier tardivement), les autres sont supprimées.

**2. Le contrôle de chargement, AVANT de basculer (`src/core/modules/loadCheck.ts`).** Avant d'installer, de mettre à jour ou de réinstaller un module, le cœur vérifie que le nouveau code SE CHARGE, en deux temps :

1. *dans un processus Node tout neuf* (15 s au plus) qui importe le fichier principal avec tous ses imports. Ce processus ne reçoit ni la base, ni les secrets, ni l'environnement du site (seulement `PATH`) et ne vit que le temps du contrôle. S'il ne peut pas être lancé, le contrôle est « non fait » et ne bloque pas (le second temps reste) ;
2. *dans le processus du site*, depuis une copie neuve : c'est ce que le site exécutera vraiment.

Sont vérifiés : le fichier principal existe et s'importe (syntaxe, voisins, exports demandés), il exporte par défaut un objet, et chaque morceau (`sections`, `slots`, `routes`, `exports`, `adminActions`, `adminDownloads`, `mcp`, `tasks`, `services`, `migrations`, `page`, `overlay`, `news`, `adminBadge`, `adminPanel`, `entryPanels`) a la forme que le cœur attend (même règle que l'exigence `def.loads` de la suite de conformité). Un module à contenu, sans fichier principal, n'a rien à importer. Les contrôles simples habituels (manifeste, `main` absent, taille, `minCore`) passent avant, pour que l'erreur dite soit la plus précise.

**3. Échec : retour automatique, rien n'a changé.**

| Opération | Quand le contrôle a lieu | En cas d'échec |
|---|---|---|
| Installation | dans le dossier récupéré, avant d'installer le module et ses fournisseurs ; puis dans le site, juste après la création | rien n'est installé (ni module, ni fournisseurs, ni dossier) |
| Mise à jour (dépôt, étiquette) | le nouveau code est posé à part (sans toucher au dossier ni à la branche du module) et essayé ; puis, après l'échange des fichiers et AVANT de changer la ligne en base | l'ancienne version est remise (`git reset` vers le commit d'avant), la ligne en base n'a pas bougé, les migrations de données n'ont pas commencé |
| Mise à jour (dossier d'un dépôt de modules) | dans le dossier récupéré ; puis après l'échange, avant la ligne en base | l'ancien dossier, gardé à côté (`.previous-<pid>`) jusqu'à la validation, revient tel quel |
| Réinstallation | dans la source récupérée ; puis après l'échange, avant la ligne en base | l'ancien dossier revient tel quel |

Le site continue de servir l'ancienne version pendant tout le contrôle : la ligne en base ne change qu'après sa réussite. L'erreur est `modules.error.loadCheck` (résultat `loadError` : raison courte en anglais, sans chemin du serveur ; `rolledBack: true`). Ce que voit la personne propriétaire, en mots simples : « Cette version du module ne se charge pas sur ce site : elle n'a donc pas été mise en place. Si le module était déjà installé, la version qui fonctionnait est restée en service et vos données n'ont pas bougé. Prévenez la personne qui a écrit le module : une version corrigée règlera le problème. » La page du module garde un avis (tant que la prochaine mise à jour n'a pas réussi) : « La mise à jour vers la version X a été refusée le … ». La raison technique n'est jamais affichée à la personne propriétaire.

**Mémoire et journal.** Un refus écrit : une ligne au journal du serveur (`[modules] update of "x" 1.1.0 refused, previous version kept: …`, jamais une pile) ; une ligne d'audit `module.update.blocked` (acteur `system`) ; et, sauf pour une installation (rien n'est resté), un réglage `module.<id>.__blockedUpdate` (`src/core/modules/blockedUpdate.ts`) que lisent l'admin (avis ci-dessus) et la maintenance par assistant (`maintenance_modules` : `lastRefusedUpdate` ; `maintenance_updates` : `alreadyRefused` et `aiCanUpdate: false` pour CETTE version ; `maintenance_diagnose` : un problème « refusée … ne se charge pas », avec « n'essaie pas de nouveau cette version »). Il est effacé par la prochaine mise à jour ou réinstallation réussie et par la désinstallation.

**4. Imports statiques de voisins : signalés, jamais refusés.** À l'installation, à la mise à jour et à la réinstallation, le cœur lit (sans exécuter) les fichiers `.mjs` du module et, s'il y trouve des `import … from "./x.mjs"` ou `export … from "./x.mjs"`, l'ajoute au résultat (`warnings: [{ code: "staticImports", files }]`) ; `maintenance_modules` les liste (`staticNeighbourImports`). Sur ce cœur ils ne posent aucun problème ; ils restent fragiles sur un cœur d'avant la 0.2.13 (et même avec la bonne pratique : un voisin importé avec `?v=` qui importe lui-même un autre voisin de façon statique retrouve, lui, une ancienne copie). La suite de conformité en fait le conseil `code.neighbourImports` (voir `docs/TESTSUPPORT.md`) : pour qu'un module reste sûr partout, importez les voisins avec `const q = new URL(import.meta.url).search; const { x } = await import(new URL(`./source.mjs${q}`, import.meta.url).href);`.

**Ce que cela ne garantit pas.** (a) Le contrôle prouve que le code *se charge* et a la bonne forme ; pas qu'il fonctionne (une erreur dans une route, une section ou une migration ne se voit qu'à l'usage). (b) Chaque rechargement laisse l'ancien code en mémoire jusqu'au redémarrage du processus (Node ne décharge jamais un module) : la mémoire croît de la taille du code des anciennes versions ; les mises à jour sont rares et la réinitialisation d'un module bloqué est limitée à une par heure et par module. L'état gardé *en mémoire* par l'ancien code (caches, promesses, minuteurs qu'il aurait lancés malgré la règle) ne disparaît pas. (c) Le processus de contrôle exécute le code du module (comme le fera le site) : ce n'est pas un bac à sable ; un module malveillant n'est pas arrêté par ce contrôle (voir « Sécurité : à lire avant d'installer »). (d) Un module déjà installé qui ne se charge plus (fichiers abîmés sur le disque) n'est pas réparé : le site l'ignore et `maintenance_diagnose` propose la réinstallation.

### `migrations` : faire évoluer ses données

Votre stockage (`ctx.api.store`) est du JSON libre : quand une nouvelle version de votre module change la **forme** de ses données (champ renommé, champ ajouté,
collection coupée en deux), **c'est à vous de les convertir** — le cœur ne peut pas deviner. Vous déclarez :

```json
"dataVersion": 3
```
```js
export default {
  migrations: {
    // N = la version vers laquelle on va : migrations[2] fait passer de la v1 à la v2.
    2: async (ctx) => { for (const r of await ctx.api.store.list("notes")) { const { name, ...rest } = r.data; await ctx.api.store.update(r.id, { ...rest, author: name }); } },
    3: async (ctx) => { /* … */ },
  },
};
```

Le cœur retient la version des données **de chaque instance** (absente = 1) et, après une **mise à jour du module** ou une **restauration de sauvegarde**, exécute pour
chaque instance en retard les migrations manquantes, **dans l'ordre** (si la personne a sauté des versions, le cœur rejoue chaque étiquette intermédiaire `vX.Y.Z` avec son propre code, l'une après l'autre, puis installe la dernière ; s'il y a un échec il s'arrête sur la version fautive) (une version sans fonction avance simplement le numéro). Une instance **créée** après coup
naît directement à la version courante. Garanties :

- une **copie de la base** est gardée avant (`data/backups/pre-migration-*.db`), sauf si une copie de lot (`pre-bulk-update`, prise avant une mise à jour groupée) date de moins d'une heure ;
- si une migration **lève une erreur**, l'instance est **remise exactement dans son état d'avant** (stockage et réglages, rien à moitié converti), **mise à l'écart** (elle ne
  tourne pas) et l'admin affiche l'erreur avec un bouton « Réessayer » ; les autres instances ne sont pas touchées. Publiez une version corrigée : la mise à jour relance la migration ;
- des données **plus récentes** que votre code (sauvegarde restaurée dans un module plus ancien) sont aussi mises à l'écart, jamais modifiées.

#### Semer une instance d'un autre module (`seeds`, `ctx.seedInstance`, `ctx.clearSetting`)

Cas typique : votre module gardait lui-même une adresse (un calendrier iCal) et, dans la nouvelle version, c'est un autre module dont vous dépendez qui s'en charge. Votre migration peut **créer UNE instance de ce
module, une seule fois, avec des réglages initiaux** (secrets compris), puis **effacer vos propres réglages**. Un module ne peut toujours ni lire ni écrire les réglages ou les instances d'un autre : le cœur fait le travail,
dans des limites qu'il contrôle.

```jsonc
// module.json : déclaration explicite (l'administrateur la voit), + le lien avec la cible : un service dont vous dépendez...
"requires": [{ "service": "calendar.source" }],
"seeds": [{ "module": "calendar-provider", "reason": { "fr": "Reprendre votre adresse iCal", "en": "Carry over your iCal address" } }],
"dataVersion": 2
```
```js
migrations: {
  2: async (ctx) => {
    const url = ctx.setting("icalUrl");
    if (!url) return;
    const { created, instanceKey } = await ctx.seedInstance("calendar-provider", {
      nickname: "Agenda iCal",              // surnom d'admin (rendu unique : « Agenda iCal 2 »…)
      names: { fr: "Agenda", en: "Calendar" }, // facultatif ; sinon le surnom
      settings: { url, token: ctx.setting("icalToken") },   // validés par le manifeste du module cible, comme dans l'admin
      seedKey: "ical-url",                  // identifiant stable de cette graine
    });
    await ctx.clearSetting("icalUrl");      // seulement après le semis
    await ctx.clearSetting("icalToken");
  },
}
```

- **`ctx.seedInstance(cible, { nickname, names?, settings, seedKey })`** n'existe que **pendant une migration de données** (`undefined` ailleurs). Renvoie `{ created, instanceKey }`. Le module `cible` doit figurer dans votre `seeds`,
- **Deux liens possibles, au choix de la personne qui écrit le module.** *Dépendance* (`requires`) : votre module ne marche pas sans la cible, le cœur la garde en place et la marque « installée automatiquement ». *Lien souple* (`consumes`, sans `requires`) : votre module marche sans la cible (il lit un sujet que n'importe quel module peut fournir) ; la migration l'installe quand même pour reprendre l'ancien réglage, mais elle n'est **pas** marquée « installée automatiquement » (aucun nettoyage ne la proposera : elle porte désormais l'adresse). Exemple : un planning qui affiche les streams de n'importe quel agenda (`"consumes": [{ "topic": "planning.slot" }]`, `"seeds": [{ "module": "calendar-ical" }]`).
  **et** offrir un service que vous `requires` (version comprise) : on ne sème que chez un fournisseur dont on dépend. Sinon : erreur, la migration échoue.
- **Les réglages** (`settings`) sont validés par le manifeste du **module cible**, avec les **mêmes règles que le formulaire d'admin** (type du champ : adresse `http(s)`, nombre, choix dans `options`, couleur…) ; une clé inconnue ou une valeur invalide
  refuse tout, **sans que la valeur apparaisse dans l'erreur** (ce peut être un secret). Un réglage traduisible accepte un texte (toutes les langues du site) ou `{ langue: texte }`. Un texte vide n'enregistre rien. Les secrets sont stockés comme ceux de l'admin.
- **Une seule fois par `seedKey`** (`a-z0-9._-`, commence par une lettre, 41 caractères au plus) et par instance du module semeur : une graine déjà semée renvoie `{ created: false, instanceKey }`, **même si l'instance a été supprimée depuis** ;
  la marque est dans les réglages de l'instance semeuse (hors de portée du module, sauvegardée avec elle). Vous pouvez donc appeler `seedInstance` à chaque passage sans risque de doublon.
- **Jamais d'écrasement** : le semis crée toujours une **nouvelle** instance (clé libre dérivée du surnom) ; les instances existantes du module cible ne sont ni lues ni modifiées. Un module cible en `"instances": "single"` qui a déjà une instance : refus.
- **Active d'office** : un module installé est actif, donc l'instance semée l'est aussi. Le module cible n'est pas encore installé : voir la séquence ci-dessous.
- **`ctx.clearSetting(clé)`** (migration seulement) efface l'un de **vos** réglages d'instance (déclaré dans votre `settings`, toutes langues). Il est **refusé tant qu'aucun `seedInstance` n'a abouti** dans cette migration
  (`created: false` compte : la graine est confirmée). Si la migration échoue plus tard, le réglage revient.
- **Tout ou rien** : si une étape lève une erreur, la migration échoue comme d'habitude (vos réglages et votre stockage reviennent comme avant, l'instance est mise à l'écart, « Réessayer »), **et** tout ce que le semis avait créé est défait
  (instance, marque, module cible installé pour l'occasion). L'audit `module.seed` (module semeur, module cible, clé de l'instance créée : jamais de valeur) et les crochets `onInstanceCreate` de la cible ne passent qu'**une fois la migration réussie**.
- **Module cible absent.** La migration d'une mise à jour s'exécute **avant** la résolution des dépendances de cette mise à jour. Pour qu'une graine ne laisse pas une instance vide à côté de l'instance semée, le cœur, au premier `seedInstance` :
  (1) vérifie que le catalogue annonce un module compatible qui offre le service ; (2) l'installe **sans créer d'instance par défaut** ; (3) vérifie dans son manifeste réel qu'il offre bien le service ; (4) installe ses
  propres dépendances ; (5) crée l'instance semée ; (6) à la réussite, marque le module cible « installé automatiquement » pour vous (comme une cascade de dépendances) ; en cas
  d'échec, le retire avec ses fichiers. La résolution des dépendances qui suit la migration trouve alors le service déjà fourni et ne crée rien de plus. Cible introuvable (ni installée ni au catalogue, ou catalogue injoignable) : la migration échoue,
  « Réessayer » plus tard.
- Pour tester un module : `fakeCtx({ migration: true, settings: {...} })` ajoute `ctx.seedInstance` et `ctx.clearSetting` factices (appels enregistrés dans `ctx.calls.seeds` et `ctx.calls.cleared`, résultat réglable par `seedResult`).

#### Réglages hérités et plancher (`legacySettings`, `ctx.legacy`, `dataFloor`) — cœur 0.2.0

Quand un réglage change de propriétaire (par exemple un identifiant d'API repris par un module « connecteur »), ne le laissez pas dans `settings` avec un libellé « (ancien réglage) » :
déplacez sa clé dans `legacySettings`. Le cœur ne l'affiche plus nulle part (ni en mode avancé), mais la valeur reste lisible par **votre** module :

```js
const secret = await ctx.legacy?.get("clientSecret");   // null si vide ou absent ; ctx.legacy absent sur un cœur plus ancien
if (secret) {
  const r = await ctx.api.services.call("x.api", "adopt", { clientSecret: secret });
  if (r.ok && r.value.ready) await ctx.legacy.clear("clientSecret");   // effacer APRÈS la confirmation
}
```

- `ctx.legacy.keys()` liste vos clés déclarées ; `get(clé)` rend une chaîne, un nombre, un booléen ou `null` ; `clear(clé)` efface la valeur (toutes langues) et laisse une ligne d'audit `module.legacy.clear` (la clé, jamais la valeur). Une clé non déclarée lève une erreur (code `undeclared`).
- Disponible dans tous les contextes serveur de l'instance (migration, tâche, panneau d'admin, service). Une valeur `secret` ne sort jamais de la mémoire : ni journal, ni message d'erreur, ni réponse de service, ni bloc.
- Au démarrage, le cœur efface seul les valeurs **vides** de ces réglages (et des réglages que plus rien ne déclare) ; une valeur remplie n'est jamais effacée par le cœur. La page *Entretien* compte celles qui restent.
- `dataFloor` : si votre migration v3 suppose des données déjà en v2, déclarez `"dataFloor": 2`. Une instance en v1 n'est alors **pas** étiquetée « à jour » (le cœur saute sinon en silence les versions sans migration) : elle est mise de côté (`error: "floor"`) avec un message clair. Une **restauration** d'une ancienne sauvegarde passe par les mêmes règles : des données sous le plancher de la version du catalogue traversent d'abord les anciennes versions du dépôt qui les convertissent (le « pont »), puis la version du catalogue (docs/BACKUP.md, « Anciennes sauvegardes »). Ne **baissez jamais** `dataVersion` d'une version à l'autre : les instances déjà converties seraient mises de côté (« plus récentes que le module »).
- Un test du cœur (`tests/core/legacy-labels.test.mjs`, copie dans le dépôt de modules) refuse « ancien », « ancienne », « legacy », « reprise automatiquement », « anciennes versions » (et l'anglais) dans un libellé ou une aide visible, et vérifie que chaque clé de `settings` est lue par le code du module.
- Pour tester : `fakeCtx({ legacy: { clientSecret: "x" } })` ajoute `ctx.legacy` (effacements notés dans `ctx.calls.legacyCleared`).

Écrivez des migrations **idempotentes** quand c'est possible (elles peuvent être rejouées après un échec) et **testez-les** sur des données réelles de l'ancienne version.
Ne supprimez jamais une migration déjà publiée : un site peut sauter plusieurs versions d'un coup.

### `backup` : sauvegarde lisible

Voir « Sauvegarde lisible sans le framework ». `backup.readable(ctx)` renvoie des fichiers `{ path, content }`.

### Dépendances entre modules : `offers` / `requires` / `services`

**Principe : pas de doublons.** Les modules sont comme des microservices à l'intérieur du backend de Curiosa. **Un module fait une chose** ; ce qui appartient à un autre module s'obtient **par service, jamais par copie** ; **une donnée n'a qu'un propriétaire**. Un module qui a besoin d'une capacité d'un autre le **déclare** dans `requires`, et **le cœur s'occupe d'installer le fournisseur** : « si on installe Partenariats, Contacts s'installe aussi », avec une instance prête à l'emploi.

On dépend d'un **service** (un nom : `contact.store`), jamais d'un module précis : n'importe quel module qui l'offre convient.

```jsonc
// module.json du FOURNISSEUR (Contacts)                          // module.json du CONSOMMATEUR (Partenariats, formulaire…)
"offers":   [{ "service": "contact.store", "version": 2 }]        "requires": [{ "service": "contact.store", "min": 2 }]
```

```js
// fournisseur : les méthodes du service                // consommateur
services: { "contact.store": {                           const r = await ctx.api.services.call("contact.store", "add", { name, email });
  add: async (ctx, args) => ({ id: await ctx.api.store.add("contacts", args) }),   // r = { ok: true, value } | { ok: false, reason }
} },
```

Exemple court : *Contacts* offre `contact.store` et possède le carnet ; *Partenariats* et le formulaire de contact le `requires`. Ni l'un ni l'autre ne recopie un champ de contact : ils appellent le service. Installer Partenariats depuis le Catalogue installe, active et prépare Contacts (une instance), puis Partenariats.

#### Versions de services (rétrocompatibles)

`offers[].version` (entier ≥ 1, **défaut 1**) : la version de l'interface offerte, à augmenter quand le service gagne une capacité. `requires[].min` (entier ≥ 1, **défaut 1**) : la plus ancienne version dont le consommateur s'accommode. Un fournisseur ne **satisfait** une exigence que si sa version est ≥ `min` (ce que fait aussi `ctx.api.services.call` : il ignore les fournisseurs trop anciens). Un manifeste sans version reste valide (version 1 partout). Si seul un fournisseur trop ancien est disponible, l'installation ou l'activation est refusée avec un message dédié : *« Il faut Contacts en version 2 (vous avez la 1) : mettez le module à jour »* ; mettre à jour le fournisseur lève le blocage. Les modules sont versionnés indépendamment du cœur : changez la `version` du service quand vous ajoutez une méthode dont dépendent des consommateurs, pas à chaque correctif.

#### Ce que fait le cœur

- **Un fournisseur est « présent »** quand une **instance** d'un module installé l'offre, en version suffisante. Un module installé sans instance, ou une instance dont les données sont à l'écart, ne compte pas : le service est alors `unavailable`.
- **Résolution avant l'installation** (Catalogue, dépôt personnel, activation d'un module installé) : pour chaque service qui manque, le cœur cherche un fournisseur — (1) un module **déjà installé** qui l'offre (par identifiant ; ses données gardées, s'il en a, reviennent à la place d'une instance neuve) ; (2) le **premier module non installé du catalogue** qui l'offre (dans l'ordre de l'index). Il l'**installe et crée son instance par défaut** (`single` : une ; `multiple` : une, sans surnom — la première n'en a pas besoin), après avoir fait de même pour **ses propres besoins** (profondeur 3 au plus ; un cycle est refusé). Le consommateur vient ensuite. Jamais un dépôt personnel n'est choisi comme fournisseur.
- **Rien à moitié** : si un maillon échoue (clone impossible, dépôt qui ne sert pas le module annoncé, service absent du manifeste réel, cycle, profondeur), tout ce que la cascade avait fait est **défait** (modules installés, activés, instances créées, fichiers) et le message dit **quel module** a échoué et **pourquoi**. L'index peut se tromper : c'est le manifeste réellement téléchargé qui tranche, et le candidat suivant est essayé.
- **Deux fournisseurs déjà actifs** : rien n'est choisi ni installé ; le mécanisme maître/répliques ci-dessous décide.
- **Installé automatiquement** : un module (ou une instance) apporté par la cascade est noté dans le réglage cœur `modules.auto` (`{ "<id>": { "for": ["<consommateurs>"], "module": true, "instances": ["<id d'instance>"], "at": … } }` ; sans migration de base, sauvegardé avec les réglages). La page du module dit *« Installé automatiquement pour : … »*, et quand plus aucun module **actif** n'en dépend, un **nettoyage est proposé** (page du module, et encadré dans Modules › Installés). **Jamais de suppression automatique** : la personne propriétaire confirme, et si le module porte des données ou des réglages saisis, l'avertissement est affiché et une case « je comprends » est exigée. « Le garder » retire la marque.
- **Mises à jour (cœur 0.2.0) : les `requires` d'abord, les migrations ensuite.** Ordre de `updateModule` : (1) la nouvelle version est récupérée et validée (cœur compris), sans rien migrer ; (2) ses fichiers remplacent les anciens ; (3) ses `requires` **durs** sont satisfaits : fournisseur du catalogue officiel installé avec son instance, ou fournisseur installé **trop ancien mis à jour** si le catalogue propose la version voulue (une mise à jour de fournisseur réussie n'est jamais défaite : elle est valide seule) ; (4) s'il manque quelque chose, **tout est défait** : le module reste dans son ancienne version, ses données intactes, et l'erreur `modules.error.requires` dit quoi (*« Il manque : … »*) ; (5) sinon seulement, les migrations de données tournent (un échec met l'instance à l'écart avec « Réessayer », les fournisseurs restent). Tout cela dans un seul journal d'annulation. **Versions sautées** : l'étape 3 est rejouée avant les migrations de **chaque** version intermédiaire, avec son manifeste ; si un besoin manque en cours de route, le module s'arrête sur la dernière version dont les données ont été migrées (jamais un code plus ancien que ses données). Exception : un besoin que la migration elle-même couvrira en **semant** une instance (`seeds`) est vérifié après elle, et seulement signalé s'il manque encore. **« Tout mettre à jour »** passe les **fournisseurs avant leurs consommateurs** (besoins lus dans l'index du catalogue, version visée ; à égalité par identifiant ; un cycle garde l'ordre d'origine) ; un module refusé n'empêche jamais les autres. Un module dont la migration appelle un service déclare `minCore: "0.2.0"` (un cœur 0.1.x migre avant d'installer les fournisseurs).
- **Besoin facultatif** (`"requires": [{ "service": "…", "optional": true }]`, cœur 0.2.0 ; un cœur plus ancien ignore la clé et le traite comme dur) : il n'empêche ni l'installation ni l'activation, n'est **jamais installé d'office**, n'apparaît jamais dans *« Il manque »* et ne retient pas son fournisseur (le désinstaller est permis : votre module doit alors dégrader proprement). L'appel reste permis s'il existe un fournisseur (sinon `unavailable`). L'aperçu d'installation l'affiche sous *« Fonctionne mieux avec… (facultatif) »*. Pour proposer l'installation à la personne propriétaire, renvoyez un bloc `suggestInstall` (voir « Blocs »).
- **Restauration** ([BACKUP.md](BACKUP.md)) : les modules sont réinstallés dans l'ordre des dépendances (fournisseurs d'abord), puis les `requires` de chaque module actif restauré sont vérifiés ; un fournisseur absent de la sauvegarde mais disponible est installé avec son instance par défaut. Sinon le consommateur est restauré avec ses données, l'état « activé » de la sauvegarde est respecté, et l'aperçu comme le bilan disent *« il manque : … »*.
- **Désinstaller** un module que d'autres modules installés requièrent (parce que lui seul fournit le service, dans la version voulue) est refusé en nommant ces modules (leurs noms, pas leurs identifiants), ce qu'ils perdraient, et ce qu'il faut faire (*« retirez d'abord … »*).
- **Interface** : le Catalogue (liste et fiche) annonce *« Installe aussi : Contacts »* **avant** d'installer — ce qui sera installé, activé ou déjà en place ✔ — pour un module du catalogue qui déclare ses services. Le bouton **Installer** fait tout en une action. La page d'un module montre *« A besoin de »* et *« Utilisé par »* en noms lisibles (identifiants techniques et versions en mode avancé).
- `ctx.api.services.call` n'accepte que les services déclarés dans `requires` (sinon `undeclared`), prend le premier fournisseur actif de version suffisante (par clé d'instance), ne lève jamais : à vous de gérer `unavailable` (par exemple après une restauration) en dégradant proprement.
- **Choisir le fournisseur (cœur 0.2.0)** : `ctx.api.services.providers(service)` → `[{ id, key, name, module, version, each, master }]` (50 au plus, par ordre de création) : les instances que **votre** module peut appeler (service déclaré dans `requires`, version ≥ `min`). `id` est l'identifiant **stable** de l'instance, `name` son libellé lisible, `master` vaut vrai pour celle que `call` viserait sans option. Service non déclaré ou sans fournisseur : `[]`. Puis `ctx.api.services.call(service, method, args, { provider: id })` : seule cette instance répond (sans réplique, sauf si c'est le maître). Un `id` qui n'est plus dans `providers` (instance supprimée, mise à l'écart, trop ancienne, ou d'un autre service) donne `{ ok: false, reason: "unavailable" }` : dites-le à la personne (« La source choisie n'existe plus : choisissez-en une autre »). Sans `provider`, la règle reste la même : maître pour un service classique, **première instance par ordre de création** pour un service `each`. Un module qui passe `provider` déclare `minCore: "0.2.0"` (un cœur plus ancien ignorerait l'option et appellerait une autre instance) ; pour détecter `providers` : `typeof ctx.api.services.providers === "function"`.
- **Plusieurs fournisseurs du même service** (un doublon, ou un changement de fournisseur) : dès qu'un deuxième module qui offre le service est activé (ou qu'une de ses instances est créée), l'admin est invité (page *Modules* → *Services offerts par plusieurs modules*) à choisir un **maître** — il reçoit les appels et c'est sa réponse que voit l'appelant — et des **répliques**, qui reçoivent aussi les appels qui **écrivent**, au mieux (la panne d'une réplique ne fait jamais échouer l'appel ; celle du maître, si). Le fournisseur peut déclarer ses méthodes de lecture dans `offers` (`"readOnly": ["count"]`) : elles ne sont jamais répliquées. Tant que rien n'est choisi, le premier fournisseur (par clé d'instance) est le maître, sans réplique ; un choix périmé (maître retiré) retombe sur le premier. **Une réplique reçoit les appels futurs** : les données déjà reçues par l'ancien fournisseur ne sont pas copiées (aucun conflit à fusionner, mais un historique réparti : pour une bascule propre, mettez le nouveau en maître, gardez l'ancien en réplique le temps voulu, puis retirez-le).
- **Un service où chaque instance parle de SA propre chose : `each`** (voir aussi « Quand choisir quoi » ci-dessous). Deux chaînes Twitch offrent toutes deux `twitch.live` : chacune répond pour sa chaîne, il n'y a donc **aucun maître à choisir**. Le fournisseur le déclare : `"offers": [{ "service": "twitch.live", "each": true }]` (booléen facultatif, défaut `false` ; cohérent avec `version` : `{ "service": "twitch.live", "version": 2, "each": true }`). Pour un service `each` : (1) la page *Services offerts par plusieurs modules* n'en parle plus (ni « À choisir », ni pastille Maître, ni graphe) ; (2) une exigence `requires` est satisfaite dès qu'**une** instance active du service existe ; (3) `ctx.api.services.call` garde son comportement et renvoie la réponse de la **première instance active par ordre de création** (jamais un « maître », aucune réplique) ; (4) `ctx.api.services.callAll` les interroge **toutes**. Si, parmi les fournisseurs actifs, un seul ne déclare pas `each`, le service reste classique (maître/répliques) : le choix le plus prudent pour une donnée partagée.
- **`ctx.api.services.callAll(service, method, args)`** → `Promise<Array<{ instance, name?, ok: true, value } | { instance, name?, ok: false, error }>>`. Une entrée par instance **active**, dans l'ordre de création (`instance` = clé de l'instance, `name` = son surnom ou nom lisible). Mêmes règles que `call` (service déclaré dans `requires`, version suffisante, la méthode s'exécute avec le contexte de l'instance fournisseuse). Un fournisseur qui lève, ou qui n'a pas la méthode, donne `{ ok: false, error: "failed" | "no_method" }` : le message du fournisseur n'est jamais transmis (il pourrait contenir un secret, il n'est que journalisé) et les autres entrées ne sont pas touchées. Service **non-each** : **une seule** entrée, la réponse du maître (comme `call`). Service non déclaré dans `requires`, inconnu ou sans fournisseur actif : `[]`. Ne lève jamais.
- **Quand choisir quoi.** *Une donnée, un propriétaire* (un carnet de contacts : `contact.store`) → service classique, l'admin choisit un maître. *Chaque instance parle de sa propre chose* (une chaîne Twitch par instance, un compte par instance : `twitch.live`) → `each: true`, et le consommateur appelle `callAll` pour tout agréger (« en direct sur chaîne A et sur chaîne B ») au lieu de n'en voir qu'une. Dans le doute : si deux instances répondent des choses **différentes et toutes vraies**, c'est `each`.
- Le `ctx` reçu par la méthode est celui de l'instance **fournisseur** : elle écrit dans **son** stockage, jamais dans celui de l'appelant.
- **Appeler un service avec les droits de la personne connectée : `asCaller` (cœur 0.2.4, `minCore: "0.2.4"` pour compter dessus).** Par défaut, un service appelé par un autre module n'a aucun droit (`ctx.can` y est toujours faux). Pour une écriture qui doit rester réservée à une personne précise (par exemple « créer une catégorie »), le **fournisseur** (propriétaire de la donnée) liste la méthode dans son manifeste, `"offers": [{ "service": "contact.book", "callerRights": ["createCategory"] }]` (dix noms au plus ; un cœur plus ancien ignore la clé), puis vérifie lui-même son droit avec `ctx.can("categories.create")` comme pour le `create` d'un `choice`. Le **consommateur** le demande à chaque appel : `ctx.api.services.call("contact.book", "createCategory", { label }, { asCaller: true })`. Le fournisseur reçoit alors `ctx.can` pour **la personne qui vient de cliquer**, et seulement si les quatre conditions sont réunies : (1) l'appel est fait dans une `adminAction` (ou l'action d'un champ fichier) déclenchée par cette personne ; (2) `{ asCaller: true }` est passé ; (3) la méthode est listée dans `callerRights` du fournisseur ; (4) la personne a le droit **du fournisseur** (relu en base, le droit d'un autre module ne vaut rien ; la personne propriétaire du site les a tous). Dans un panneau (`adminPanel`, même ouvert par le rôle Administration), une route, un overlay, une tâche, un service ou le MCP, `asCaller` est ignoré : l'appel est ordinaire et le fournisseur répond « denied ». Chaque appel qui porte des droits est consigné au journal d'audit (`module.<instance>.asCaller`, cible `service.méthode`, jamais les arguments). Sur un cœur plus ancien l'option est ignorée : traitez « denied » comme « demandez à la personne de le faire dans le module propriétaire ».

  **Keeping an uploaded file through a service (core 0.14.0, `minCore: "0.14.0"` to rely on it).** `ctx.api.files.claim` needs the person who uploaded the file, and a service method runs in the provider's own context, where that person is unknown (`no-person`). The same four conditions above now ALSO carry the person to the provider's `ctx.api.files.claim` (and the actor of its `remove` in the audit log), and nothing else: the provider keeps declaring `"callerRights": ["saveAlertImages"]` for the method, the consumer calls `ctx.api.services.call("alert.overlay", "saveAlertImages", { files }, { asCaller: true })` from its admin action, and the provider's method calls `ctx.api.files.claim(url)` as usual (it needs the `files` permission itself; the file then belongs to the PROVIDER's instance). `services/files.ts` still checks that the person is the one who uploaded the file, within 30 minutes, on an unowned file. Not carried: an undeclared method, a panel, a route, a task, a service called by another service, the MCP, a replica of the provider (only the master answers a call that carries the person), and any call without `asCaller: true`. A provider must still check its own right with `ctx.can`, and revalidate the addresses it keeps. On an older core `claim` answers `no-person`: tell the person to upload the file in the module that owns it.

#### Who calls a service: the caller identity (core 0.48.0, `"minCore": "0.48.0"`)

A service method is `(ctx, args, caller)`. The core tells it **which module instance called**, so that a provider can enforce rules such as "only the module that created this resource may change it". An older method written as `(ctx, args)` keeps working unchanged: it simply ignores the third argument.

```js
services: { "chat.messages": {
  edit: async (ctx, args, caller) => {            // the same object is also `ctx.caller`
    if (caller.kind !== "module") return { ok: false, reason: "denied" };
    const row = await ctx.api.store.get(args.id);
    if (!row || row.data.ownerInstance !== caller.instanceId) return { ok: false, reason: "denied" };   // compare the STABLE id
    // ...
  },
} },
```

`caller` is one of (type `ServiceCaller` in `types.ts`):

| Value | Meaning |
|---|---|
| `{ kind: "module", id, instance, instanceId }` | an instance of another module called `ctx.api.services.call` or `callAll`. `id` is the module id, `instanceId` the **stable** id of the instance (store this to remember an owner: an instance deleted and created again with the same key gets a new `instanceId`, so it does not inherit anything), `instance` its key (readable: logs and messages only). |
| `{ kind: "core" }` | the core itself called the method: the legacy `ctx.api.rawg` relay and the backup conversion. No module is behind it. |

Who is the caller on each path that reaches a service method (the only code that does it is `src/core/modules/dependencies.ts`, and a test fails if another file does):

| Path | Caller |
|---|---|
| `ctx.api.services.call` from any context of module A: page, route, section, overlay, admin panel, admin action (with or without `asCaller`), task, hook, migration, MCP action of A | `{ kind: "module", ... }` of the **calling instance of A**. The person behind an admin action, and the assistant behind an MCP call, are **not** the caller: they are not identities of a module. Use `callerRights` and `ctx.can` for a person. |
| `ctx.api.services.callAll` | the calling instance, the same for every provider instance |
| replicas of a write method (master + replicas) | the same calling instance as the master call |
| a `choice` setting resolving its list or creating a choice on the fly | the instance of the module that declares the setting |
| `callProvider` (core only): the legacy `ctx.api.rawg` relay, the backup conversion | `{ kind: "core" }` |
| the assistant (MCP) | no path: it reaches only the `mcp` actions of a module, whose code may then call a service as that module |
| a person in the admin | no path: it reaches only `adminActions` |

Rules the core keeps (all covered by `tests/modules-mgmt/service-caller.test.mjs`):

- **Set by the core, from its own registry.** It is never read from the arguments, from the options of `call`, from a returned value or from a header. A module that puts `caller`, `kind: "core"` or anything else in its arguments only sends data: the method still sees the real caller.
- **Not carried through chains.** If X calls A and A calls B, B sees A (never X). If A calls B and B calls C, C sees B. A provider that relays on behalf of another module must say so itself in its arguments, and the provider that receives it decides whether to trust B for that.
- **Never grant privileges to `kind: "core"`.** It means "the core itself called" (legacy relay, backup conversion), not "trusted". A provider must treat it like any other fact and never open an owner-level action to it just because of the kind.
- **Method lookup (core 0.48.0).** The service and the method name come from the caller. Only an own function of the provider's own `services` table with a plain name (`^[A-Za-z][A-Za-z0-9_]{0,63}$`) is ever run; `constructor`, `__proto__`, `toString` and the like answer `no_method`, on every path (`call`, `callAll`, replicas, `callProvider`).
- **Cannot be tampered with.** The object is frozen, has **no prototype** (a polluted `Object.prototype` adds nothing to it) and is built fresh for every call; `ctx.caller` is read-only and not configurable.
- Absent outside a service method (`"caller" in ctx` is false in a page, a task...) and on an older core: in a module that must also run on an older core, check `typeof caller === "object"` and refuse the sensitive operation when it is missing.
- It is **not** a permission. It does not stop a consumer from calling a service; it lets the provider decide. A provider that ignores it is exactly as open as before.
- Residual risk: a module's code runs inside the site process (see "Sécurité : à lire avant d'installer"). A module that is willing to run arbitrary code can read the database or patch the runtime, so the caller identity protects against a module that uses the **API** to claim to be someone else, not against code the owner chose to install and trust. The provider's rule is only as strong as that trust.

The conformance kit asks for `"minCore": "0.48.0"` when a service method takes a third parameter or reads `ctx.caller` (`compat.minCore`), and `fakeCtx({ caller })` sets `ctx.caller` in a unit test.

#### Dire ses services dans l'index du catalogue

Pour qu'un module d'un dépôt reconnu puisse être choisi comme fournisseur (ou annonce ses besoins) **avant d'être téléchargé**, son entrée de `catalogue/index.json` peut porter, en plus de ses champs habituels, deux listes facultatives : `"offers": ["contact.store"]` et `"requires": ["contact.store"]` — chaque élément est un nom de service, ou un objet `{ "service": "contact.store", "version": 2 }` (offres ; `"each": true` possible, voir plus haut : `{ "service": "twitch.live", "each": true }`) / `{ "service": "contact.store", "min": 2 }` (besoins). Valeurs validées (noms de services, entiers ≥ 1, 10 au plus, doublons écartés) ; un cœur plus ancien ignore ces clés. À ne pas confondre avec `"requires": { "core": "0.1.10" }` (version minimale du cœur, un objet) : le cœur distingue les deux par la forme. Un besoin peut porter `"optional": true` (`{ "service": "contact.store", "optional": true }`) : il faut le recopier dans l'index (le script qui génère l'index du dépôt de modules doit le transporter), sans quoi un cœur 0.2.0 le prendrait pour un besoin dur. Ces listes ne servent qu'à **choisir et annoncer** ; à l'installation c'est le `module.json` réel qui fait foi. Un module dont l'entrée n'annonce rien n'a rien à ajouter : son manifeste est lu à l'installation.

#### Vérifier le principe dans un dépôt de modules

`tests/helpers/builtinChecks.mjs` fournit `findSrpViolations(manifests, opts)` (fonction pure) et `assertNoSrpViolations`. Règles exactes : (1) **service** — un même `offers[].service` dans plusieurs modules est une violation, sauf s'il est listé dans `opts.substitutes` (substitution voulue, gérée par maître/répliques) ; (2) **mcp** — deux modules déclarent une action MCP du même nom (sauf `opts.mcp`) ; (3) **secret** — la même clé de réglage de `type: "secret"` dans deux modules qui ne sont **pas** fournisseur/consommateur l'un de l'autre (sauf `opts.secrets`). Elle ne juge que les manifestes qu'on lui passe.

### `adminBadge` : ce qui attend l'équipe

`adminBadge: async (ctx) => (await ctx.api.store.list("messages", { limit: 500 })).filter((m) => !m.data.read).length` fait apparaître ce nombre dans une pastille sur le lien de l'instance dans le menu de l'admin, et la liste sur le tableau de bord (« À traiter »). Rendez-la rapide (elle s'exécute à chaque page d'admin) ; une erreur n'affiche simplement pas de pastille. Le cœur ajoute lui-même une pastille « Mises à jour » pour la personne propriétaire quand une version est disponible.

### `news` : y a-t-il du nouveau depuis la dernière visite ?

Le cœur retient, dans le navigateur de la personne qui visite, la date de son passage précédent (deux cookies qui ne contiennent que des dates) et affiche une **pastille** sur le lien du menu des instances où il y a du nouveau. Sans `news`, la règle du cœur s'applique : des entrées **publiées** (ni brouillon ni expirées) depuis cette date. Un module qui compte autre chose (un message, un résultat…) fournit sa propre règle :

```js
news: async (ctx) => (await ctx.api.store.get("lastPostAt") ?? 0) > ctx.visit.lastVisit.getTime(),
```

`ctx.visit.lastVisit` vaut le 1er janvier 1970 pour une visite inconnue ; le cœur n'affiche alors aucune pastille (il n'a rien « manqué »). La date est figée pour toute la durée d'une visite : la pastille ne disparaît pas dès la deuxième page ouverte. Une erreur dans `news` n'affiche simplement pas de pastille.

### `tasks` : travail en arrière-plan

Pour surveiller un service externe, publier à l'heure, envoyer une annonce : déclarez des tâches, le cœur les exécute (pas de cron à installer).

```js
tasks: {
  // nom en minuscules/chiffres/tirets ; everyMinutes ≥ 1
  announce: { everyMinutes: 5, run: async (ctx) => { /* ctx.api.store, ctx.api.mail, ctx.api.topics… comme partout */ } },
},
```

Le cœur passe **une fois par minute** : une tâche jamais exécutée l'est au premier passage, puis pas avant `everyMinutes` minutes. Elle ne tourne que pour les instances **actives**, **jamais deux fois en même temps** (une tâche encore en cours est
ignorée au passage suivant), est interrompue du point de vue du suivi après 5 minutes, et son dernier résultat (date, durée, erreur) est mémorisé et affiché sur la page de l'instance dans l'admin. Une tâche qui plante n'arrête ni les autres ni
le serveur. Rendez-la **idempotente** : le serveur peut redémarrer ou manquer un passage. Retenez ce que vous avez déjà traité dans `ctx.api.store` plutôt que de supposer.

### `hooks` : cycle de vie

- `hooks.onInstanceDelete(ctx)` : appelé **avant** la suppression d'une instance, pour nettoyer ce que seul le module connaît (mémoire,
  service externe). Le cœur supprime ensuite lui-même les réglages et le stockage de l'instance. Une erreur est journalisée et la
  suppression continue.
- `hooks.onInstanceCreate(ctx)` : appelé une fois l'instance créée (depuis l'admin ou l'assistant de première installation), quand son
  stockage est utilisable. Une erreur du module est journalisée, jamais bloquante. Restez **idempotent** : l'instance peut aussi naître d'une
  restauration de sauvegarde, qui ne rappelle pas ce crochet — initialisez aussi paresseusement, au premier usage.

## Le contexte `ctx`

Chaque fonction du module reçoit un `ctx` (`ModuleContext`) ; les slots reçoivent un `SlotContext`, qui y ajoute `ctx.page` et `ctx.entry`.

| Membre | Contenu |
|---|---|
| `ctx.moduleId` | identifiant du module (celui du manifeste) |
| `ctx.instance` | `{ id, key, basePath, name }` de l'instance courante (`name` = nom public dans la langue courante ; `basePath` : `null` = pas de page, `""` = racine) |
| `ctx.locale` | langue de la personne qui visite (ou de l'admin, dans le panneau d'admin) |
| `ctx.defaultLocale` | langue par défaut du site |
| `ctx.locales` | toutes les langues du site |
| `ctx.timezone` | (cœur 0.6.4) le **fuseau horaire du site**, un nom IANA valide (« Europe/Brussels », « UTC ») : le réglage `site.timezone`, sinon le fuseau du serveur, « UTC » si la plateforme ne le dit pas. Jamais vide ni inconnu de `Intl.DateTimeFormat`. C'est dans ce fuseau que « aujourd'hui » change pour le site : utilisez-le pour comparer les dates d'un réglage `period` ou `datetime` (`new Intl.DateTimeFormat("en-CA", { timeZone: ctx.timezone }).format(new Date())` donne le jour du site, « 2026-12-24 »). **Additif** : un cœur plus ancien ne le fournit pas, testez sa présence (`typeof ctx.timezone === "string"`) et gardez votre repli d'avant (le fuseau du serveur, ou un réglage de votre module). Un module qui ne le lit pas ne change pas. Dans les tests, `fakeCtx({ timezone })` (voir [TESTSUPPORT.md](TESTSUPPORT.md)). |
| `ctx.setting("clé")` | réglage de l'instance pour la langue courante, avec sa valeur par défaut (voir « Réglages ») |
| `ctx.t("clé", { vars })` | texte de `locales/<langue>.json` du module, `{variable}` remplacée. Repli : langue par défaut, puis `en`, puis les textes du cœur, puis la clé elle-même. |
| `ctx.theme` | thème du site : `{ accent, accentFg, bg, surface, fg, muted, line, success, successFg, warning, warningFg, danger, dangerFg, accent2, accent2Fg, gradient, font, fontKey }` (couleurs `#RRGGBB`, sauf `gradient`, un dégradé CSS ; `font` = pile CSS, `fontKey` = `sans`, `serif` ou `mono`) |
| `ctx.theme.background` | (core after 0.67.0, read only, **no permission**; **absent on an older core**: test `ctx.theme.background` before using it and treat "absent" as "no background") `{ layers, skin }`, the page background as the site paints it. `layers`: the layers of the background `.cbg` (the person's setting in Appearance, else the start of the active skin: exactly the layers the page computes). `skin`: the `pageBackground` of the **active** skin (what its style sheet paints on top, see [SKINS.md](SKINS.md) §5.2), with the pictures' `src` rewritten to the address the skin's files are served at (`/skins/<id>/<version>/images/…`). Layers are the format of [BACKGROUND.md](BACKGROUND.md) (colours stay tokens such as `accent` or `#rrggbb`: resolve them with `ctx.theme`). **Painting order of the page: the `bg` colour, then `layers`, then `skin` on top.** A skin's background is never replaceable by the person. Values are recomputed for each request from the same sources as the page; each context gets its own copy. A site with no background and no skin layers gives `{ layers: [], skin: [] }`. **Never in it**: CSS or style-sheet rules, the raw text of the person's own description, a setting that is not saved or a skin that is only previewed, a page's own skin (only the site's active skin), an upload that no layer uses. A picture at an `https://` address is **never given**: its layer stays in the list **without `src`** and with `external: true` (a canvas cannot export a picture loaded from another site, so draw a plain colour instead). A drawing (`svg` layer) is the markup rewritten by the core's checker, with its `{accent}`-style colour tokens kept. |
| `ctx.visit` | `{ lastVisit: Date }` : le passage précédent de la personne qui visite (cookie tenu par le cœur, rien de personnel) ; **1er janvier 1970** s'il est inconnu |
| `ctx.page` | (slots `page.*` et `entry.*`) `{ key, basePath }` de l'instance dont on affiche la page |
| `ctx.entry` | (slots `entry.*`) `{ id, title, slug }` de l'entrée affichée |
| `ctx.api` | tout ce que le cœur met à disposition (ci-dessous) |
| `ctx.overlay` | (core 0.19.0) compositions of alerts (text placed on a picture; (0.21.0) on a video: `features: ["video"]`, `alertSeconds(c)`, `isVideoSrc(src)`; (0.25.0) for assistants: `preview`, `renderKit`, `explainErrors`, `mcpImage`): `composeScript()` and `composeCss()` (the core's engine for an overlay page), `checkComposition(raw, { src, variables, maxBoxes, formats })` (codes by path, every problem at once), `resolveComposition(c, { phrase, values })` (texts filled, what the page receives), `copyPlacement(c, src)`, `defaultComposition(src)`. Pure functions, nothing read or written. Absent on an older core: test `typeof ctx.overlay?.composeScript === "function"` and keep showing the media alone. See "Compositions". (core 0.25.0) Also `tokens(query, selector?)` (the common-style tokens of an overlay element as one rule), `tvFactor(query)` and `tvTokens(query)` (the TV type scale): see docs/OVERLAY-ELEMENTS.md, section 3. |
| `ctx.search` | (core 0.38.0, no permission) the matching rule of the live search for a list the module paginates itself: `fold(text)`, `query(raw)` (the `q` of the address, trimmed, 80 characters at most) and `matches(parts, raw)` (accents and case ignored, every word found, empty search = everything). See « Server search ». Absent on an older core. In tests, `fakeCtx()` has it (`fakeCtx({ search: null })` = an older core). |
| `ctx.legacy` | (cœur 0.2.0) réglages hérités de **cette** instance déclarés dans `legacySettings` : `keys()`, `get(clé)`, `clear(clé)` (voir « Réglages hérités et plancher »). Absent sur un cœur plus ancien. |
| `ctx.can("droit")` | (cœur 0.2.0) la personne qui regarde l'administration a-t-elle ce droit du module (identifiant **local**, voir « Droits (`rights`) ») ? Vrai seulement dans `adminPanel`, `adminActions` et `entryPanels` ; **toujours faux** ailleurs (page publique, route, overlay, tâche, service, MCP). Toujours présent depuis la 0.2.0 : un module à `minCore` ≥ 0.2.0 l'appelle directement, sans garde. |
| `ctx.viewer` | (cœur 0.66.0, `minCore: "0.66.0"`) la personne qui regarde l'administration : `{ id, name }` dans un contexte d'administration d'un humain (`adminPanel`, `adminActions`, `entryPanels`, `entrySwitches`), `null` partout ailleurs (page publique, route, overlay, tâche, assistant IA et fournisseur d'un service appelé avec `asCaller` : il apprend ce que la personne peut faire, jamais qui elle est). Jamais l'e-mail, le niveau ni les droits (`ctx.can` répond pour les droits). `id` est stable (celui du sujet `core.user`) : c'est ce qu'un module garde pour dire qu'une chose appartient à une personne. Un cœur plus ancien n'a pas la clé. |

| `ctx.can("droit")` | (cœur 0.2.0) la personne qui regarde l'administration a-t-elle ce droit du module (identifiant **local**, voir « Droits (`rights`) ») ? Vrai seulement dans `adminPanel`, `adminActions`, `entryPanels`, le `create` d'un réglage `choice` (appelé pour la personne connectée) et une méthode de service listée dans `offers[].callerRights` appelée avec `{ asCaller: true }` depuis une `adminAction` (cœur 0.2.4) ; **toujours faux** ailleurs (page publique, route, overlay, tâche, service, MCP). Toujours présent depuis la 0.2.0 : un module à `minCore` ≥ 0.2.0 l'appelle directement, sans garde. |
| `ctx.resolveChoice("clé")` | (cœur 0.2.0) résout un réglage `choice` : `{ status: "chosen" \| "only", id, label }`, `{ status: "missing", id?, label? }`, ou `none` / `ambiguous` / `unverified`. Borné à 3 s, ne lève jamais, n'écrit rien. Voir « Réglage `choice` ». |

### `ctx.api`

Deux familles : les **services** du cœur (génériques, voir [PLATFORM.md](PLATFORM.md)) et la **lecture du site** (lecture seule).

| Appel | Famille | Rôle |
|---|---|---|
| `ctx.api.services.call(service, méthode, args, { provider? })` / `.available(service)` | dépendance | Appelle un service offert par un autre module (déclaré dans `requires`) ; renvoie `{ ok: true, value }` ou `{ ok: false, reason }` (`undeclared`, `unavailable`, `no_method`, `failed`), ne lève jamais. `provider` (cœur 0.2.0) : l'`id` d'une instance de `providers(service)`. |
| `ctx.api.services.providers(service)` | dépendance | (cœur 0.2.0) Les fournisseurs que ce module peut appeler : `[{ id, key, name, module, version, each, master }]`, par ordre de création, 50 au plus ; `[]` si le service n'est pas déclaré. |
| `ctx.api.qr(texte)` | service | QR code en SVG (fond transparent) pour un texte ou une URL |
| `ctx.api.png({ width, height, tree })` | service | Image PNG (une `Response`) à partir d'une arborescence de boîtes `{ type: "div"\|"span"\|"p"\|"b"\|"img", props: { style, children, src } }` (flexbox, styles en ligne, 16 à 2000 px). Une `img` n'accepte qu'un chemin du site ou une adresse https publique. Exemple : l'image de la semaine du module *planning* (`/m/<clé>/image`). |
| `ctx.api.store.add(collection, data, { key? })` | service | ajoute un document JSON, renvoie son `id` ; `key` : clé facultative (200 caractères au plus, non unique) pour le retrouver sans parcourir la collection |
| `ctx.api.store.get(id)` | service | `{ id, createdAt, data, key }` ou `null` (aussi `null` pour un document d'une autre instance) |
| `ctx.api.store.update(id, data, { key? })` | service | **remplace** le document ; renvoie `false` s'il n'existe pas. `key` absente = inchangée, `key: null` l'efface. Pour modifier un champ, relisez, fusionnez, réécrivez. |
| `ctx.api.store.list(collection, { limit? })` | service | les plus récents d'abord ; 100 par défaut, **10 000 au plus** (au-delà : `page`) |
| `ctx.api.store.page(collection, { limit?, cursor?, order?, key? })` | service | `{ items, next }` : lecture par pages (100 par défaut, **1 000 au plus**), `order` `"desc"` (défaut) ou `"asc"`. Passez `next` comme `cursor` à l'appel suivant ; `next` vaut `null` à la dernière page. Le curseur est opaque ; un curseur illisible donne une page vide. |
| `ctx.api.store.getByKey(collection, key)` | service | l'enregistrement le plus ancien portant cette clé, ou `null` (index : pas de parcours de la collection) |
| `ctx.api.store.listByKey(collection, key, { limit?, cursor? })` | service | la liste paginée (`{ items, next }`, comme `page`) de ceux qui portent cette clé, du plus récent au plus ancien |
| `ctx.api.store.addMany(collection, [{ data, key? }])` | service | jusqu'à 5 000 lignes d'un coup (tranches de 500, **une transaction** : tout ou rien) ; renvoie les `id` dans l'ordre |
| `ctx.api.store.generation()` | service | entier propre à l'instance, **augmenté par le cœur** quand ses données sont remplacées de l'extérieur (restauration d'une sauvegarde, annulation d'une migration, reprise de données gardées). Vos propres écritures ne le changent pas. Comparez-le à la valeur notée quand vous avez construit un index en mémoire : s'il a changé, reconstruisez. |
| `ctx.api.store.remove(id)` | service | supprime (sans erreur si absent) |
| `ctx.api.store.count(collection)` | service | nombre de documents |
| `ctx.api.store.addIfAbsent(collection, id, value)` | service | (core 0.62.0) atomic insert-if-absent, see "Conditional writes" below |
| `ctx.api.store.getWithVersion(collection, id)` | service | (core 0.62.0) `{ id, createdAt, value, version }` or `null`; `id` is the name you gave |
| `ctx.api.store.updateIf(collection, id, expectedVersion, value)` | service | (core 0.62.0) atomic compare-and-set on the version |

#### Store: conditional writes (safe with several processes)

`get` then `update` is a read-then-write: two processes can both read 5 and both write 6. Use these three calls whenever the result must not be lost or granted twice (counters, reservations, quotas, sign-up limits, one-vote-per-person):

- `addIfAbsent(collection, id, value)` creates the document named `id` and returns `true`, or returns `false` if it already exists. It never overwrites; with many callers exactly one gets `true`. `value` is a plain object. The new document is at version 1.
- `getWithVersion(collection, id)` returns `{ id, createdAt, value, version }` or `null`: `id` is the name you passed (not the row id that `list` shows), `createdAt` a `Date`, `value` the plain object, `version` a positive integer.
- `updateIf(collection, id, expectedVersion, value)` replaces the document only if its version is still `expectedVersion`. Result: `{ ok: true, version }` (the new version), `{ ok: false, reason: "conflict", version }` (someone wrote first: read again, recompute, retry) or `{ ok: false, reason: "not-found" }`.

`id` and `collection` are non-empty strings of at most 200 characters. The documents are ordinary documents of the collection (`list`, `page` and `count` see them; the version is never shown in `data`). The field name `__casVersion` is reserved. A plain `update` of such a document still moves its version. Removing a document and creating it again restarts at version 1. Same space and rules as `get` / `update`: private to the instance, no extra permission. `get`, `update` and `remove` take the row id that `list` / `page` give; `getWithVersion` and `updateIf` take the name. A backup restore and a module reinstall keep the instance id, so a document created by `addIfAbsent` is never created a second time. The only exception: data copied by hand under a NEW instance id is a different space, and `addIfAbsent` creates the same name there once more.

```js
// A counter that never loses an increment, whatever the number of processes
async function increment(ctx, name) {
  await ctx.api.store.addIfAbsent("counters", name, { n: 0 });   // false when it already exists: fine
  for (;;) {
    const cur = await ctx.api.store.getWithVersion("counters", name);
    const res = await ctx.api.store.updateIf("counters", name, cur.version, { n: cur.value.n + 1 });
    if (res.ok) return cur.value.n + 1;
    // conflict: another writer got in first, read again
  }
}
```
| `ctx.api.topics.collect(sujet, { limit? })` | service | éléments des sources auxquelles l'instance est abonnée (le sujet doit figurer dans `consumes`, sinon erreur) |
| `ctx.api.topics.collectPage(sujet, { limit?, cursor? })` | service | comme `collect`, page par page : `{ items, next }` (200 au plus par page ; `cursor` = le `next` précédent, opaque ; `next: null` = fini). Seul `core.entry` est lu par curseur (du plus récent au plus ancien, expirées écartées) ; un sujet fourni par un module n'a qu'une page. Curseur illisible : erreur. |
| `ctx.api.mail.configured()` | service | un serveur d'e-mail est-il réglé ? |
| `ctx.api.mail.send({ to, subject, text, replyTo? })` | service | e-mail au nom du site (permission `mail`, voir « Envoyer un e-mail ») |
| `ctx.api.files.claim(url)` | service | (cœur 0.2.13, permission `files`) revendique un fichier `/uploads/…` que la personne connectée vient d'envoyer ; voir « Fichiers envoyés : garder et supprimer » |
| `ctx.api.files.remove(url)` | service | (cœur 0.2.13, permission `files`) supprime un fichier que CETTE instance a revendiqué (original et dérivés) ; idempotent |
| `ctx.api.files.owns(url)` / `ctx.api.files.usage()` | service | (cœur 0.2.13, permission `files`) ce fichier est-il à cette instance ? / espace pris et plafonds du module |
| `ctx.api.rawg.configured()` | service | **déprécié depuis la 0.3.0** (simple relais vers le service `game.cover` ; préférez ce service, voir « Jaquettes de jeux (RAWG) ») une clé RAWG est-elle réglée par la personne propriétaire ? (permission `rawg` ; `false` sans elle ou sans le module) |
| `ctx.api.rawg.cover(title)` | service | **déprécié depuis la 0.3.0** : relais vers `game.cover`, `{ status, url, name?, id?, ambiguous? }` avec `status` = `found` (`url` en https), `none` (aucun résultat, ou « aucune jaquette » choisi par la personne propriétaire), `no-key` (pas de clé, pas de module, ou pas de permission), `refused` (RAWG refuse la clé), `unreachable` ; `name`, `id` et `ambiguous` sont **facultatifs** (cœur 0.2.10) ; permission `rawg`, voir « Jaquettes de jeux (RAWG) » |
| `ctx.api.rawg.candidates(title)` | service | **déprécié depuis la 0.3.0** : relais vers `game.cover`, les jeux proposés pour ce titre, `{ status, candidates: [{ id, name, year, platforms, url }] }` (6 au plus, jaquette obligatoire) ; même permission `rawg`, mêmes statuts, ne lève jamais |
| `ctx.api.net.request({ url, method?, headers?, body?, timeoutMs?, maxBytes?, dedupe?, retry?, priority?, bucket? })` | service | appel réseau **neutre et borné** vers une API externe (https seulement, aucune permission) : `{ ok: true, status, headers, json?, text?, shared }` ou `{ ok: false, error, status?, retryAt? }` ; ne lève jamais. Voir « Appeler une API externe : `ctx.api.net` » |
| `ctx.api.net.health()` | service | état des hôtes contactés depuis le démarrage : `[{ host, state: "ok" \| "slow" \| "rate" \| "quota" \| "down", since, retryAt? }]` |
| `ctx.api.net.budgetMs()` | service | temps restant (ms) de la page publique en cours, ou `null` hors page publique |
| `ctx.api.site(locale?)` | lecture | `{ name, tagline, logo }` du site |
| `ctx.api.brand(locale?)` | lecture | identité visuelle complète (`ModuleBrand`, ci-dessous) |
| `ctx.api.fonts.library()` | lecture | (core after 0.67.0, **no permission**, **absent on an older core**: write `ctx.api.fonts?.library()` and fall back to the system fonts) the fonts of the core's **library** only (see [POLICES.md](POLICES.md)): `[{ id, family, weights: number[], files: [{ weight, subset, url }] }]`, where `url` is the public address the core already serves (`/fonts/<family>-<weight>-<subset>.<hash>.woff2`, `font/woff2`). Load one in the browser with `FontFace` + `document.fonts.add`. Never given: a font a person uploaded (`/fonts/u-…`), a path on disk, a family outside the library. Read only. |
| `ctx.api.adminTheme({ scheme? })` | lecture | (cœur après 0.6.6, aucune permission) l'apparence de l'**administration** pour une page secrète du module : `{ css, scheme, wordmark }`. Voir « Thème de l'admin pour vos pages secrètes ». |
| `ctx.api.instances.list({ module?, locale? })` | lecture | `[{ id, key, module, basePath, name, adminPath }]` des instances actives ; `adminPath` (`/admin/instances/<id>`) est la page de réglages de l'instance : de quoi y renvoyer l'administrateur par un lien (`href`) |
| `ctx.api.instances.pending({ locale? })` | lecture | (cœur 0.15.0, permission `instances.setup`, sinon `[]`) `[{ module, name, services }]` (`services` : ceux que vous déclarez et que ce module offre) : les modules **installés, sans instance** (donc qui ne fournissent rien) qui offrent un service que votre module déclare dans `requires` (version ≥ `min`). Ne lève jamais. |
| `ctx.api.instances.setUp(moduleId)` | service | (cœur 0.15.0, permission `instances.setup`, `minCore: "0.15.0"`) crée l'instance par défaut d'un module de `pending` (depuis la 0.16.0 : un module dont la personne a retiré la copie, ou dont la création a échoué ; une installation crée déjà la première), comme le bouton « Mettre en place » de la page des extensions. **Seulement** depuis une `adminAction` déclenchée par une personne de rôle administrateur (`no-person` ailleurs : panneau, route, tâche, service, MCP ; `denied` pour un autre rôle), pour un module installé qui offre un service que vous déclarez (`undeclared` sinon), sans instance (`present` : rien n'est créé). Consigné au journal (`instance.setup`, cible « module état », rattaché à votre instance). **N'installe ni ne met à jour jamais de code** (pour un module absent : bloc `suggestInstall`). Réponse : `{ ok: true, state: "created" \| "restored" \| "present" }` ou `{ ok: false, reason: "no-permission" \| "no-person" \| "denied" \| "undeclared" \| "not-installed" \| "failed" }`. Après le clic, l'action rend la main et le panneau est redessiné : l'instance existe déjà (pas de `refreshWhile` nécessaire). |
| `ctx.api.entries.list({ instance?, locale?, limit? })` | lecture | entrées publiées (`EntrySummary`) ; par défaut celles de l'instance courante ; **200 au plus** (sans `limit`, ou au-delà : 200), dans l'ordre de la liste publique (non expirées d'abord, puis expirées) ; pour tout lire, passez par `ctx.api.topics.collectPage` |
| `ctx.api.siteUrl` | lecture | adresse publique du site, sans `/` final |
| `ctx.api.links.measured(url, opts?)` | service | (cœur après 0.5.0, aucune permission) l'adresse à mettre dans un **bouton qui mène hors du site** : si la personne qui gère le site a activé « Compter les clics sur mes liens » et possède un lien court **actif** (ni coupé, ni terminé) vers cette destination, vous recevez le chemin de ce lien court (`/ig`), sinon `url` telle quelle. `{ absolute: true }` donne l'adresse complète (e-mail, flux). Seules les adresses `http(s)` vers un autre site sont concernées. Ne lève jamais et ne lit rien de la personne qui visite : `<a href={await ctx.api.links.measured(url)}>`. Le cœur applique déjà la même règle au menu, à l'en-tête (dont les boutons de réseaux fournis par le sujet `social.link`) et aux listes de contenus ; ce service sert aux boutons que votre module écrit lui-même. Déclarez `minCore` avec la version qui le contient. |
| `ctx.api.social.profile(value)` | service | (core after 0.65.0, no permission, declare `"minCore"` with that version) `{ url, handle, tag }` for a pasted profile address read with the `social` block of YOUR manifest, or `null` (empty, malformed, another site, no valid block). The same function the core uses for the `social.link` button of a network without code (see "A network without code" above). Pure; never throws. |
| `ctx.api.rateLimit.check(scope, key?)` / `fail` / `succeed` | service | (core 0.62.0, no permission; declare `"minCore": "0.62.0"`) a limiter for FAILED attempts, so that a module never writes its own. See [Rate-limiting failed attempts](#rate-limiting-failed-attempts-ctxapiratelimit). |
| `ctx.api.visitor.fingerprint(request, scope?)` | service | (cœur 0.2.6, aucune permission) une **empreinte** de 22 caractères de la personne à l'origine de la requête (celle d'une `route`, ou ses `Headers`), pour une limite de débit : `const who = ctx.api.visitor.fingerprint(request, "envoi")`. **À utiliser à la place de la lecture de `X-Forwarded-For`**, dont le début est écrit par la personne qui visite (un robot change d'adresse inventée à chaque envoi et passe sous la limite). Le cœur prend l'entrée ajoutée par SON proxy (règle de [SECURITE.md](SECURITE.md#derrière-un-reverse-proxy) ; IPv6 par réseau /64) et rend un HMAC avec un sel au hasard, gardé en mémoire, renouvelé chaque jour, propre à votre module et à `scope` : non réversible, jamais l'adresse. Le cœur ne garde rien par personne ; bornez vos propres compteurs (par exemple 5 000 empreintes, les plus anciennes oubliées) et ne gardez que l'empreinte. Sans proxy devant le site, toutes les personnes qui visitent ont la même empreinte. Le kit signale (conseil `routes.visitorIp`) la lecture directe de ces en-têtes. |
| `ctx.api.log.write({ action, target?, level?, data? })` | écriture | (cœur 0.6.0, aucune permission) écrit une ligne au journal du cœur : renvoie `true`/`false`, ne lève jamais. Voir `logEvents` : champs non déclarés écartés, acteur déduit par le cœur, bornes à l'écriture. |
| `ctx.api.overlays.placement(element?)` | read | (core 0.26.0, no permission) where THIS instance's overlay elements are placed: `{ placed, onActivePage, pages: [{ name, active }] }` (visible elements, 20 pages at most, never an address). For an honest "placed on an active overlay page" step in your own list of what is left to do. Absent on an older core: `await ctx.api.overlays?.placement?.("alerts")`. Test kit: `fakeCtx({ overlayPlacement: [{ name, active, elements }] })`. |
| `ctx.api.privacy.declarations()` | lecture | (cœur 0.2.6, permission `privacy` ; sans elle : rien) les déclarations `privacy` des modules **actifs** : `{ modules: [{ module, name, instances: [{ key, name }], declares, text: { langue: texte } }], truncated }`. Un élément par module (100 au plus, triés par identifiant ; `truncated` si davantage ; 10 instances par module). `declares` : vrai si le module déclare quelque chose ; `text` : sa déclaration par langue (un texte simple vaut pour la langue par défaut ; 500 caractères et 20 langues au plus). Texte et noms seulement : jamais un réglage, un secret ni une donnée. Pour qu'un module « Mentions légales » reprenne la liste au lieu de la recopier à la main. |
| `ctx.api.seo.jsonLd(données)` | service | prépare des données structurées (JSON-LD) pour le slot `layout.head` : renvoie la balise `{ tag: "script", jsonLd }` à mettre dans un bloc `head`, ou `null` si la donnée est inutilisable (pas de `@type`, trop volumineuse). Le cœur ajoute `@context`, borne la taille (texte 5 000 caractères, 100 éléments par liste, 8 niveaux, 20 000 caractères au total) et échappe `</script>`. Voir « Données structurées » dans [CREATE-A-MODULE.md](CREATE-A-MODULE.md). |

**Stockage** : privé à l'instance (une instance ne voit jamais celui d'une autre), en collections libres de documents JSON, sans
requête (filtrez en code, d'où le `limit`). Il est sauvegardé par le cœur (JSON) et supprimé avec l'instance ou la désinstallation du module.

`ModuleBrand` : `name`, `tagline`, `about`, `logo` (le visuel principal : l'icône, sinon le logo horizontal), `logos` (`[{ kind: "wide" | "square" | "wideDark" | "squareDark", src }]` : le jeu complet), `contactEmail`, `colors` (`[{ key, name, hex, role }]`), `font` (`{ key, name, stack }`),
`defaultLocale`, `locales`. Lecture seule : un module qui *montre* l'identité (kit presse) la lit au lieu de la copier.

`EntrySummary` : `id`, `title`, `cover`, `icon`, `tags`, `fields` (valeurs des champs personnalisés ; les champs `ref` contiennent
l'identifiant référencé), `slug`, `summary`, `url`, `code`, `path` (chemin public), `publishedAt`.

## Blocs

Un module renvoie des **blocs déclaratifs** ; le cœur se charge du rendu, des thèmes et des langues. Le module ne manipule jamais React.

| `type` | Champs |
|---|---|
| `markdown` | `text` — **sans HTML brut** (les liens et images Markdown fonctionnent : ne mettez pas de texte saisi par le public ici) |
| `html` | `html` — **brut**, sous la responsabilité du module : échappez tout ce qui vient d'une personne qui visite |
| `heading` | `text` |
| `swatches` | `items: [{ name, hex, role? }]` — pastilles de couleur avec code copiable |
| `netHealth` | `items: [{ host, label, lastGoodAt? }]` — **admin panel only**: health of the external services called through `ctx.api.net`. **Silent when everything answers** (no card, no sentence, nothing for a host that was never contacted). A host with a problem gets one line written by the core in EN/FR ("responds slowly since 10:42; the data shown is from 10:30", "too many requests, paused until 11:00", "daily quota used up, back at 09:00", "is not responding since 10:15"); hosts with the same problem since the same time share ONE line ("A and B are not responding since 10:15"); the detail ("recovers by itself") is in a "?" bubble. `label` is the module's readable name (the core knows no provider). Prefer `connection.net` (below) when the page has a connection block: the problem then shows in its state. |
| `connection` | (core 0.36.0, `minCore` 0.36.0) The one-line state of an application, a connection or a feature, see "Connection block" below. **Admin panel of an instance only.** |
| `downloads` | `items: [{ src, label, detail? }]` — images à télécharger, avec aperçu |
| `copy` | `text`, `label?` — texte à copier d'un clic |
| `hero` | `title`, `text?`, `image?`, `eyebrow?`, `button?` (`label`, `href`), `video?` (fichier envoyé sur le site), `videoPoster?`, `videoSound?` |
| `panel` | `kind` (`media`, `tabs`, `stats`, `cta`, `video`), `eyebrow?`, `title?`, `text?` (Markdown), `button?` (`label`, `href`), `images?` (jusqu'à 3), `imageSide?`, `tone?` (`plain`, `surface`, `accent`), `bg?` (`src`, `size`, `position`, `veil`), `items?` (`title`, `heading?`, `text?`, `image?`), `video?` — un morceau de page d'accueil ; fonction du cœur, créée dans Page d'accueil → Ajouter un bloc (voir `core/homeBlocks.ts`) ; un module peut aussi renvoyer ce bloc depuis une section |
| `banner` | `text`, `href?`, `tone?` (`info` · `success` · `warning`) |
| `links` | `items: [{ label, href, icon? }]` — les adresses non sûres deviennent `#` |
| `entries` | `instance` (clé), `limit?`, `title?`, `link?`, `pick?` (`"random"`) — entrées d'une instance, rendues par le cœur |
| `entryContent` | `lang`, `fallback`, `title`, `summary?`, `body` (Markdown), `cover?`, `icon?` — le contenu complet d'UNE entrée publiée, déjà résolu pour la langue de la personne qui visite ; produit par le cœur pour la section d'accueil `entry` (tout module à contenu avec une page l'offre), pas à renvoyer depuis un module |
| `embed` | `src` (https uniquement), `title`, `ratio?` |
| `form` | `action` (`<clé d'instance>/<route>`), `fields: [{ name, label, kind?, required? }]` (`kind` : `text`, `email`, `textarea`), `submitLabel`, `successText` |
| `table` | `columns`, `rows` (tableaux de texte ; cœur 0.6.0 : ou de cellules `TableCell`), `rowIds?`, `rowActions?` (admin seulement, voir plus bas) et, depuis le cœur 0.6.0, `searchable?` (`true` or `"server"`), `searchParam?`, `searchReset?`, `searchPlaceholder?`, `filters?`, `truncate?`, `pageSize?`, `empty?` : voir « Tableau enrichi » |
| `adminForm` | `action`, `fields`, `submitLabel`, `title?`, `cancelHref?` — panneau d'admin uniquement ; champs `switch`, `segmented`, `period`, `datetime`, `duration`, `example`, `folded`… depuis le cœur 0.6.0 |
| `gridEditor` | éditeur de **grille** (panneau d'admin uniquement) : `action`, `width`, `height`, `cells` (un caractère par case, ligne après ligne), `palette` (`[{ value, label, color }]`, une `value` = un caractère), `submitLabel`, `title?`, `minSize?`, `maxSize?`, `cancelHref?`, `labels?` (`width`, `height`, `fillAll`, `border`, `reset`, `hint`, `generateError`), et, en option, `generateAction` + `generateLabel` (bouton « générer ») et `autoLabel` + `autoNotice` + `autoActive?` (mode « automatique »). La personne choisit un pinceau et peint à la souris ou au doigt, redimensionne, et enregistre : l'action reçoit `width`, `height` et `cells` en texte (à valider !). Les options sont décrites sous le tableau. Exemple : le tracé du module *maze-overlay*. |
| `head` | `tags`: `meta` / `link` / `script` (uniquement dans `layout.head`) |
| `suggestInstall` | `service`, `min?`, `reason` — **panneau d'admin uniquement** (cœur 0.2.0 ; ignoré ailleurs et par un cœur plus ancien). « Il vous manque un module qui `reason` » : le cœur cherche lui-même dans le catalogue les modules qui offrent `service` (version ≥ `min`) — officiels d'abord, puis ceux de l'index supplémentaire avec l'avertissement « non vérifié par le catalogue officiel » et une case à cocher. Le **propriétaire** voit la liste (nom, description), un bouton *Installer* (le module et son instance) et *Ne plus proposer* ; les autres lisent *« Demandez à la personne propriétaire du site d'installer un module qui … »*. Rien n'est affiché si un fournisseur actif existe, ou si la personne propriétaire a dit *Ne plus proposer* (mémorisé par instance et par service, jusqu'à *Afficher de nouveau les suggestions* sur la page de l'instance). Le catalogue est lu 2 s au plus ; au-delà, « Catalogue injoignable, réessayez plus tard ». Rien n'est jamais installé sans ce clic : `ctx.api` n'offre aucune installation (ni service, ni tâche, ni migration, ni MCP). `reason` : une fin de phrase en mots simples, dans la langue du panneau (« affiche vos prochains lives »). Audit : `module.install.suggested`. |

**`gridEditor` : génération et mode automatique (optionnels, un module qui ne les passe pas se comporte comme avant).** Aucun de ces boutons n'enregistre quoi que ce soit : tout reste dans l'éditeur jusqu'à « Enregistrer » (la barre flottante d'enregistrement et l'avertissement en quittant la page s'appliquent), et « Annuler les modifications » revient exactement à l'état chargé (grille et mode).

- `generateAction` (nom d'une `adminAction`) + `generateLabel` : le bouton appelle cette action (réservée au rôle Administration, comme toute `adminAction`, `values` vide). Elle **renvoie** un tracé sans le persister : `{ grid: { width, height, cells } }` (ou `{ error }`). Le cœur n'enregistre rien et charge le résultat dans l'éditeur ; il refuse une réponse invalide (largeur/hauteur non entières ou hors de `minSize`–`maxSize`, `cells` de longueur différente de `width × height`, caractère absent de la `palette`) et affiche `labels.generateError`.
- `autoLabel` (+ `autoNotice`, `autoActive`) : bouton qui met l'éditeur en mode « automatique » : la grille est atténuée et `autoNotice` s'affiche. Enregistrer envoie alors à `action` `auto` = `"true"` **à la place** de `width`, `height` et `cells` ; l'action décide de ce que cela veut dire (supprimer son tracé, par exemple). Retoucher la grille, la redimensionner ou générer sort du mode. `autoActive: true` : l'éditeur démarre dans ce mode (la grille passée dans `width`/`height`/`cells` sert alors de support si on le quitte).

Une valeur de cellule de `table`, un `text` de `heading`, de `banner`… sont du **texte** : le cœur les échappe. Seul `html` est brut.

Balises de `head` : `{ tag: "meta", name?, property?, content }`, `{ tag: "link", rel, href, type?, title? }`, `{ tag: "script", src?, inline?, defer?, jsonLd? }`. `jsonLd` (un objet, obtenu par `ctx.api.seo.jsonLd`) : le cœur écrit une balise `application/ld+json` sûre ; `src` et `inline` restent du code exécuté, à éviter.

Champs d'un `adminForm` (`AdminField`) : `{ name, label, kind?, value?, required?, help?, options?, example?, placeholder?, min?, max?, step?, unit?, optionalTime?, openEnded?, folded? }`. `kind` : `text`, `textarea`, `email`,
`url`, `number`, `date`, `select` (avec `options: [{ value, label }]`), `hidden`, `image` (téléversement), `checkbox` (case à cocher : cochée si `value` vaut `on`, `1` ou `true` ; une fois envoyée, le module reçoit `values[name] === "on"`, et rien du tout si elle est décochée), puis, depuis le **cœur 0.6.0** (`"minCore": "0.6.0"`, un cœur plus ancien les montre comme un champ texte) :

- `switch` : un **interrupteur** dans le formulaire. Comme `checkbox` : `value` `on` = activé, le module reçoit `values[name] === "on"` ou rien.
- `segmented` : 2 à 4 `options` en **boutons côte à côte** (comme `select`, la valeur choisie arrive dans `values[name]`).
- `period` : une **période** en un champ ; `values[name]` vaut `"11-01/11-30"` (chaque année) ou `"2026-11-01/2026-11-30"`, ou rien. Une période nouvelle part de « une seule fois » (« Chaque année » décoché). Avec `openEnded: true` (cœur 0.6.4), une seule date suffit et `values[name]` peut aussi valoir `"2026-12-01/"` (début seul) ou `"/2026-12-24"` (fin seule) ; sans, vous ne recevez jamais ces deux formes (mais **revérifiez toujours** dans votre action : un navigateur ne fait pas foi). Voir « Contrôles `period`, `datetime`, `duration` ».
- `datetime` : **date et heure** en un champ ; `values[name]` vaut `"2026-11-30T18:30"` (heure du site) ou rien. Avec `optionalTime: true`, l'heure peut rester vide et la valeur est alors `"2026-11-30"` : au module de dire ce que cela veut dire (« jusqu'à la fin du jour »).
- `duration` : un nombre et une unité ; `values[name]` est un nombre entier de **secondes** (`min` et `max` en secondes).
- `number` avec `min`, `max`, `step`, `unit` : un nombre borné, l'unité à droite, `placeholder` grisé (la valeur utilisée quand le champ reste vide). **Le module revérifie toujours dans son action** (un navigateur ne fait pas foi).
- `example` : un exemple concret sous le champ (écrivez la valeur seule : « insta, ig », le cœur écrit « Par exemple : »).
- `folded: true` : champ **rare**, rangé sous un panneau replié **« Plus d'options »** qui résume ce qui y est déjà réglé et s'ouvre d'office quand l'un de ses champs a une valeur. Il ne compte plus parmi les 5 champs visibles (règle R4) ; les champs repliés partent avec le formulaire.

#### Tableau enrichi (`table`, cœur 0.6.0)

Un bloc `table` reste le même tant qu'il n'utilise aucune des clés ci-dessous (**compatibilité totale**, avec son défilement horizontal d'avant). Dès que l'une est présente, le tableau devient « enrichi » : sous 640 px de large, chaque ligne est une **carte** (jamais de défilement horizontal), et il se pagine par 50 lignes. Un cœur plus ancien affiche le tableau simple (déclarez `"minCore": "0.6.0"` si la recherche ou l'interrupteur sont indispensables).

| Clé | Rôle |
|---|---|
| `searchable: true` | (`searchable: "server"`, cœur 0.38.0 : voir « Server search » plus bas.) Un champ **« Rechercher »** au-dessus, qui filtre **en direct** pendant la frappe (sans bouton, sans seuil, sans tenir compte de la casse ni des accents, dans tout ce qui est affiché). Rien ne correspond : « Aucun résultat » et « Effacer la recherche ». Présent même quand la liste est courte aujourd'hui (règle R15). `searchPlaceholder?` change son texte. |
| `filters: [{ column, allLabel? }]` | Des **pastilles de filtre** « Tout · … » tirées des valeurs distinctes de la colonne `column` (rang à partir de 0), chacune avec son nombre de lignes. Combinables avec la recherche. |
| `truncate: [colonnes]` | Les colonnes dont le texte long est coupé avec « … » (le texte complet est dans l'info-bulle) : des lignes de même hauteur (règle R16). |
| `pageSize` | Lignes par page (50 par défaut, `0` = tout sur une page). |
| `empty` | La phrase affichée quand il n'y a aucune ligne : dites quoi faire (règle R18). |
| cellules | Une cellule peut être un objet `TableCell` : `{ text, badge?, href?, title?, image?, switch? }`. **`badge`** (`accent`, `info`, `ok`, `warn`, `danger`, `neutral`) : une **pastille colorée ET écrite** (`text`), pour une colonne d'origine, de type ou de source (règle R30) ; **`href`** : le texte est un lien ; **`title`** : l'info-bulle ; **`switch: { on, action, label, onText?, offText?, note? }`** : un **interrupteur d'état** dans la ligne (règles R17 et R37 : aucun mot d'état n'est écrit à côté, `onText` / `offText` ne servent qu'au nom accessible, `note` (facultatif, ajout sans risque : un cœur plus ancien l'ignore) écrit l'exception à côté, par exemple « En pause jusqu'à lundi », sur les seules lignes qui sortent de l'ordinaire). **`image: { src, alt, fit? }`** : une **vignette** devant le texte (règle R16, voir « Vignette dans une cellule »). |
| `rowActions[].inMenu` | Range l'action dans le menu **« ⋯ »** de la ligne. Dans un tableau enrichi, **deux actions** au plus restent visibles ; les suivantes, celles marquées `inMenu` et celles marquées `danger` vont dans le menu (règle R16). |

L'interrupteur appelle l'`adminAction` nommée par `switch.action` avec `values.id` (pris dans `rowIds`, même ordre que `rows`) et `values.enabled` : `"1"` ou `"0"`. **L'action DIT l'état voulu, elle n'inverse rien** (un double clic ne défait donc jamais le premier). Elle renvoie `{ ok }` (le message s'affiche à côté de l'interrupteur) ou `{ error }` (l'interrupteur revient en arrière et le message s'affiche). Hors du panneau d'admin, la cellule n'est que le texte de l'état. Dans le panneau d'admin, le nom accessible est « `label`, `onText` » (ou `offText`) : écrivez `label` comme l'objet (« Commande !bonjour »), pas comme l'état. L'interrupteur montre l'état par sa position, sa couleur et une coche (activé) ou un tiret (désactivé).

```js
{ type: "table", columns: ["Commande", "Origine", "Réponse", "État"], rowIds: cmds.map((c) => c.id), searchable: true, filters: [{ column: 1 }], truncate: [2],
  rows: cmds.map((c) => [c.name, { text: c.own ? "Les vôtres" : "Partenaires", badge: c.own ? "accent" : "info" }, c.reply,
    { text: c.on ? "Actif" : "Désactivé", switch: { on: c.on, action: "setEnabled", label: `Commande ${c.name}`, onText: "activée", offText: "désactivée" } }]),
  rowActions: [{ label: "Modifier", href: "?edit={id}" }, { label: "Supprimer", action: "remove", danger: true, confirm: "Supprimer cette commande ?" }] }
```

##### Server search (`searchable: "server"`, core 0.38.0)

A list that the module paginates on the server (contacts, entries, any list of thousands) cannot be filtered by the browser: it only holds one page. Declare `searchable: "server"` and the core shows the same "Search" field as `searchable: true`, with the same behaviour for the person (rule R15: present from the start, live, no button), but the typing asks the module:

1. 250 ms after the last keystroke the core replaces `?q=<text>` in the address of the admin page, **without reloading it** (the focus stays in the field; the address is the state, so a reload, "Back" and a shared link work). Other parameters are kept; the paging parameters in `searchReset` (default `["page"]`) are dropped, so a new search starts on page 1. `searchParam` (default `"q"`) renames the parameter. On a shared place page (core 0.34.0) both are rewritten to your namespace (`<instance>.q`), exactly like your `?…` links: you still read `query.q`.
2. Your `adminPanel` (or `placeSections` `render`) reads `query.q`, filters, paginates and returns the table with **only the matching rows of the page**. The core never filters them a second time (you may match on data you do not show, such as an e-mail address). Use `ctx.search`: `const q = ctx.search.query(query.q); const hits = all.filter((c) => ctx.search.matches([c.name, c.nick, c.email], q));` (accents and case ignored, every word found, same rule as the other lists).
3. With no match, **still return the table** with `rows: []`: the field stays, and the core says "No result" and offers "Clear the search" (it clears the parameter). With no search and no row, your `empty` sentence shows as before.

```js
async adminPanel(ctx, { query }) {
  const q = ctx.search.query(query.q);
  const hits = (await loadAll(ctx)).filter((c) => ctx.search.matches([c.name, c.nick, c.email], q));
  const page = Math.max(1, Number(query.page) || 1), rows = hits.slice((page - 1) * 50, page * 50);
  return [{ type: "table", columns: ["Name", "Nick"], searchable: "server", empty: "No contact yet.", rowIds: rows.map((c) => c.id), rows: rows.map((c) => [c.name, c.nick]) /* + your own page links */ }];
}
```

Compatibility: an older core does not know `ctx.search` (guard with `typeof ctx.search?.matches === "function"` and keep your own fold) and only filters the page it receives. Declare `"minCore": "0.38.0"` when the list needs the server search. A table with `searchable: true` or without it is unchanged. Tests: `fakeCtx()` provides `ctx.search`; the demo module `tests/fixtures/server-search/` shows the whole pattern.

##### Touch targets (`touch: true`, next core release)

An opt-in variant for pages that people use on a phone (rule R27: targets of at least 44 px). Set `touch: true` on the block; an older core ignores the key (no `minCore` needed: the controls keep their usual size). **Nothing changes unless you ask**: without the key, the markup is byte-for-byte what it was (a test compares it with recorded files).

| Block | What `touch: true` does |
|---|---|
| `links` | Every pill link is at least 44 px tall and 44 px wide, text centred (size pills, "Show the address"). |
| `copy` | The "Copy" button is at least 44 x 44 px. |
| `table` | The row buttons (links and actions) are at least 44 x 44 px; the "..." menu items already are. |
| `adminForm` | The submit button, the `extraActions` buttons and the cancel link are at least 44 x 44 px at every width (the usual buttons only guarantee 44 px under 640 px). |

```js
{ type: "links", touch: true, items: [{ label: "Small", href: "?size=s" }, { label: "Large", href: "?size=l" }] },
{ type: "copy", touch: true, label: "Address", text: url },
```

On the public side the size is the skin token `--sk-target` (2.75 rem = 44 px under basic; a skin cannot go lower). For the bricks of the core themselves: `CopyText` takes `touch`, `RowActionButton` takes `touch`, and `ui.tap` / `ui.tapChip` (`src/components/admin/ui.ts`) hold the classes; `ui.btn` is unchanged.

##### Edit dialog (`presentation: "dialog"`, next core release)

Editing an item from a list should not push the list down: the form opens in a **window above the admin interface** (the same window as the extension details before an installation: same backdrop, same panel, same "Close" button, full screen on a phone). The module declares it, it runs no script (the core executes none): the address stays the source of truth, as with `?edit={id}`.

| Where | Key | Role |
|---|---|---|
| `table.rowActions[]` | `presentation: "dialog"` | The link `href` (for example `"?edit={id}"`) opens **without reloading the page** (the list keeps its search, filter and scroll) and adds a history entry, so "Back" closes the window. Needs an `href`, not an `action`. |
| `links.items[]` | `presentation: "dialog"` | Same, for a "New item" button (`href: "?new=1"`; a relative `?…` address is accepted for such a link). |
| `adminForm` | `presentation: "dialog"` | The form returned by `adminPanel` shows in the window instead of in the page. `title` names the window (and is its heading), `submitLabel` is the ONE main button (a precise verb, R3), `cancelHref` is where the window returns when it closes (for example `"?"`). A form with a `file` field stays in the page. |

How it behaves, for the person: the form is the SAME form (same fields, same `adminAction`, same validation). A field error shows under the field with its example and the first field in error gets the focus; what was typed is kept; the main button shows its pending state. A success closes the window and the saved row shows a visible "Saved." (the list is refreshed in place). "Esc", the "Close" button, "Cancel" and a click beside the panel close it; if fields were edited the person is first asked "Discard changes?". The focus enters the window, stays inside it, and returns to the link that opened it. The page behind does not scroll. A reload or a shared link reopens the window (the address is `?edit=…`); without JavaScript the link opens the same page in full.

**Older cores.** Every key is optional and additive: a core without it ignores the key, `href: "?edit={id}"` navigates and the form shows at the top of the page, exactly as before. So a module can adopt it **without raising `minCore`**. The one exception is a "New item" `links` entry with a `?…` address: an older core shows it as `#` (it only accepts site pages and https addresses), so use a `rowActions`/toolbar fallback or raise `minCore` for that button.

**What the module does.** Return the form only when the address asks for it, and let the action answer `{ ok }` (not `redirect`: the core closes the window on a success; with a redirect the window disappears but the row is not highlighted).

```js
async adminPanel(ctx, { query }) {
  const rows = await ctx.api.store.list("commands");
  const editing = query.edit ? rows.find((r) => r.id === query.edit) : query.new ? { id: "", data: {} } : null;
  return [
    ...(editing ? [{ type: "adminForm", presentation: "dialog", action: "save", cancelHref: "?",
      title: query.new ? "New command" : "Edit command", submitLabel: "Save the command",
      fields: [{ name: "id", kind: "hidden", label: "id", value: editing.id }, { name: "name", label: "Name", required: true, value: editing.data.name ?? "", example: "hello" }] }] : []),
    { type: "links", items: [{ label: "New command", href: "?new=1", presentation: "dialog" }] },
    { type: "table", columns: ["Command"], rows: rows.map((r) => [r.data.name]), rowIds: rows.map((r) => r.id), searchable: true,
      rowActions: [{ label: "Edit", href: "?edit={id}", presentation: "dialog" }, { label: "Delete", action: "remove", danger: true, confirm: "Delete this command?" }] },
  ];
},
```

Keep the destructive action ("Delete the command") in the row menu (`danger: true`, with `confirm` saying what is lost), separate from the dialog's main button. The form's hidden field named `id` is how the list knows which row to highlight after the save. The test kit (`admin.ergonomics`) counts the fields of such a form against R4 (5 visible fields) like any form, ignores them for the section of the list, and asks for a `cancelHref` (R24).

##### Destructive action in the dialog (`secondaryAction`, `danger`, core 0.12.0)

A window can carry ONE destructive button, apart from the main one, and a form can ask for a red main button. Both are optional and additive.

| Where | Key | Role |
|---|---|---|
| `adminForm` (with `presentation: "dialog"`) | `secondaryAction: { label, action, confirm }` | A button at the START of the window footer, separated from the main button by a gap and a rule (stacked above it on a phone). `label` is a verb and its object ("Delete the partner", R3). A click opens a confirmation box showing `confirm` (say what will be lost, R24: "Delete this partner? Their history is lost."), whose red button is NOT the default focus, then posts the SAME fields (so the hidden `id`) to the adminAction `action`. A success closes the window like the main button. Without `presentation: "dialog"` the key is ignored. |
| `adminForm` | `danger: true` | The main button is solid red: only for a form whose own purpose is to destroy something (a "Remove…" confirmation form), never for an ordinary edit. |

Keyboard and focus: the window opens with its own panel focused (never a button); Tab goes Close, fields, the destructive button, then Cancel and the main button, which is the order on screen; Esc and Close behave as in any window. The kit (`admin.ergonomics`) asks for a `confirm` text and a precise label. **Older cores** ignore both keys and show no destructive button, so keep the same action reachable from the row menu (`danger: true` with `confirm`) if the module must work there; no `minCore` is needed.

```js
{ type: "adminForm", presentation: "dialog", action: "save", cancelHref: "?", title: "Edit partner", submitLabel: "Save the partner",
  secondaryAction: { label: "Delete the partner", action: "remove", confirm: "Delete this partner? Their history is lost." },
  fields: [{ name: "id", kind: "hidden", label: "id", value: partner.id }, { name: "name", label: "Name", value: partner.name, example: "etoile_nord" }] }
```

Texts: no reassuring or descriptive filler on a page (R32); a precision goes in the "?" tooltip, a warning that prevents a loss stays visible.

##### Extra buttons (`extraActions`, core 0.14.0)

A form (in a window footer or in the page) can carry up to two NON-destructive buttons next to the main one: "Test the alert", "Preview". Optional and additive; an older core ignores the key and shows no such button, so keep the module usable without it.

| Where | Key | Role |
|---|---|---|
| `adminForm` | `extraActions: [{ label, action }]` | Each button posts the SAME fields (the hidden `id`, the gallery, everything typed) to the adminAction `action`, with the same checks as the main button. Nothing closes and nothing resets: the answer shows next to the buttons (`ok` as a status, `error` as an alert, `errors` under the fields, the first field in error takes the focus) and what was typed stays. In a dialog the buttons sit between "Cancel" and the main button (stacked above "Cancel" on a phone); they show their pending state. `label` is a verb and its object (R3); the main button stays the only primary one. |

A normal second submit button inside the form body would not work in a dialog (the form posts to ONE action, and a success closes the window): use `extraActions`. A destructive action stays in `secondaryAction`. The kit (`admin.ergonomics`) refuses a vague label (R3) or the label of the main button.

```js
{ type: "adminForm", presentation: "dialog", action: "save", cancelHref: "?", title: "Edit the alert", submitLabel: "Save the alert",
  extraActions: [{ label: "Test the alert", action: "test" }],
  fields: [{ name: "id", kind: "hidden", label: "id", value: alert.id }, { name: "pictures", label: "Pictures", kind: "gallery", accept: ["image"], value: alert.pictures }] }
```

##### Panel that refreshes itself (`refreshWhile`), secondary submit button (`submitStyle`), status pill (core 0.14.0)

Three additive keys for admin panels. An older core ignores each of them (no `minCore` needed): the panel then does not refresh itself, the button is the usual one, and the pill keeps its old look.

| Where | Key | Role |
|---|---|---|
| panel block | `{ type: "refreshWhile", pending: true, everySeconds: 3 }` | While something is pending (a check running, a connection waiting), the panel **refreshes itself softly**: the server renders `adminPanel` again and the page updates in place (no page reload, no flicker; an open window and what was typed stay). Every `everySeconds` (2 to 30, default 3) for the first 30 seconds, then every 10 seconds until 3 minutes have passed, then it **stops by itself** and shows "Automatic update stopped" with a "Check again" button (44 px). Paused while the tab is hidden; refreshes once when it comes back. A polite status line ("Updating automatically") tells screen readers; its dot pulses only when motion is allowed. **The module decides when it is final**: return the block only while `pending` is true (`pending: false`, or no block, ends it). The 3 minutes are counted by the page and survive the refreshes themselves, so it never loops forever. Admin panel of an instance only; ignored on public pages and in the entry editor. Make `adminPanel` cheap: it runs at every refresh. |
| `adminForm` | `submitStyle: "secondary"` | The submit button is outlined instead of filled, for a form whose action is not the page's main task ("Check now"). Keep ONE filled button per page or window (R3). In a dialog it applies to the footer button. |
| table cell `{ text, badge }` | (always) | A status pill is **one line**: never wrapped into a round blob, at least 24 px tall with even padding; a text longer than the cell is cut with "…" and the full text is the tooltip (`title`, or the text itself). Same in the card layout under 640 px (checked at 390 px). |

```js
async adminPanel(ctx) {
  const check = await ctx.api.store.getByKey("checks", "last");
  const waiting = check?.data.state === "running";
  return [
    ...(waiting ? [{ type: "refreshWhile", pending: true, everySeconds: 3 }] : []),
    { type: "adminForm", action: "check", submitLabel: "Check now", submitStyle: "secondary", fields: [] },
    { type: "table", columns: ["Connection", "State"], rows: [["Channel", { text: waiting ? "Checking" : "Connected", badge: waiting ? "warn" : "ok" }]] },
  ];
},
```

##### Connection block (`connection`), `valueHint` and `kind: "secret"` (core 0.36.0, R33)

Everything a person sees about an application, a connection or a feature has ONE shape: a title, a chip with one of three words written by the core (**Configured**, **Degraded**, **Not configured**), what is configured on one line, and ONE "Edit" button that opens the module's form in a window. Nothing else is shown once the setup is done (rule R33 in `docs/ERGONOMIE-ADMIN.md`). Additive: an older core ignores the block (declare `"minCore": "0.36.0"` in a module that needs it); a module that does not use it keeps working unchanged.

| State | The core shows | Never shown |
|---|---|---|
| `configured` | chip + `summary` + **Edit** (+ the "⋯" menu) | `setup`, `reason`, `primary` (the core drops them) |
| `degraded` | the same + `reason` (one line, "since 15 November" when `since`) + the fix `primary` + the accounts of `rows` that are not fine; ONE button when `primary.href` equals `edit.href` | `setup` |
| `notConfigured` | chip + `reason` (what is missing) + `setup` blocks + `primary` | the edit button (the setup is the edit), `summary` |

```js
async adminPanel(ctx, { query }) {
  const set = Boolean(ctx.setting("clientId"));
  return [
    {
      type: "connection", id: "app", title: "Streaming application",
      state: !set ? "notConfigured" : accountsToRenew.length ? "degraded" : "configured",
      summary: `Client …${tail} · ${n} accounts connected`,                    // configured / degraded: ONE line of what is configured
      reason: !set ? "No application is registered yet" : "2 accounts must be authorised again", // degraded / notConfigured: in the person's words
      primary: { label: "Authorise again", href: authorizeUrl },               // the fix: a link, or { label, action } for an adminAction
      edit: { href: "?edit=app" },                                             // opens the window below
      menu: [{ label: "Disconnect", action: "disconnect", confirm: "The modules that use it stop until the next connection.", danger: true }],
      setup: [{ type: "copy", label: "Address to paste", text: redirectUrl }], // shown ONLY while notConfigured
      rows: [{ text: "lune_douce (bot)", state: "degraded", reason: "To renew", primary: { label: "Renew", href: renewUrl } }], // only the ones that are not fine are shown
      net: [{ host: "api.example.org", label: "Streaming service" }],          // a host that is down turns a configured connection into degraded, with one line
    },
    ...(query.edit === "app" ? [{
      type: "adminForm", action: "saveApp", presentation: "dialog", cancelHref: "?", submitLabel: "Save the application",
      fields: [
        { name: "clientId", label: "Application", kind: "text", valueHint: "kept", valueTail: tail },
        { name: "secret", label: "Secret code", kind: "secret", valueHint: "kept" },
      ],
    }] : []),
  ];
}
```

- `state` is computed by the module at render time (the core cannot know it); the three words are written by the core in the person's language (no free chip text).
- `title`: a short noun phrase. `summary`: ONE line, 200 characters at most. `reason`: one line, in the person's words (R9), never an internal word ("Taken over", "Legacy"). `primary`: `href` (a page of the admin, `?query` of the same page, or an `https` address) or an `action` of the module, with a verb as label (R3).
- **One button per destination** (core 0.61.0, R3). In the `degraded` state, when the fix is a link to the very address the edit button opens (`primary.href` equals `edit.href`, both trimmed), the core shows only the fix, with its own label ("Open the payment module"): never two buttons to the same page. When that address is a window of the page (`?edit=…`), the button still opens the window. Different addresses, or a fix that is an `action`: both buttons, as before. Declare `edit` anyway (`edit: { href: primary.href }`): the kit still asks for it, and an older core simply shows both buttons. No new key.
- `menu`: 4 entries at most; each `{ label, action, confirm?, danger?, id? }` runs an adminAction. A destructive entry says what will be lost in `confirm` (R24).
- `rows`: accounts or sources; the core shows only the ones that are not `configured` (the summary says how many are fine). `net`: same items as `netHealth`; when every host answers, nothing is added.
- `setup` blocks may not contain a `connection`. Several `connection` blocks on one page stack as cards of the same height.
- **Test it in the three states** with the kit: `assertConnectionStates({ notConfigured, configured, degraded })` (the blocks `adminPanel` returns in each fixture) from `testsupport/ergonomics.mjs`; it applies R33a (state model), R33b (no filled form left visible), R33c (no duplicate line), R33d, R33f (no setup instruction once configured) to each state. A degraded card always needs a fix (`primary`) and an `edit`; when both lead to the same address it passes, and the core shows one button.

**`valueHint` on `adminForm` fields.** A value that IS set but must not be shown: a secret never looks like an empty field. `kind: "secret"` is a password field (hidden characters, no password manager; `value` is never sent to the page). `valueHint: "kept"` shows dots (a `text` shows `…` and the last 1 to 4 characters given in `valueTail`, never for a secret) and writes under the field "Leave empty to keep the current one"; `valueHint: "carried"` adds "Taken from {valueSource}" for a value carried over from elsewhere. Leave `value` empty and treat an empty posted value as "keep". A `required` field with a `valueHint` is no longer required. The manifest `secret` settings get the same sentence once they are set, with no key to add.

##### Vignette dans une cellule (`image`, cœur 0.6.5)

`{ text: "Zelda", image: { src: "/uploads/zelda.webp", alt: "Jaquette de Zelda" } }` met une **vignette de 40 × 40 px** devant le texte : toutes les lignes ont la même hauteur (règle R16), sur 1280 px comme sur 390 px (la carte d'une ligne la garde). `text` peut rester vide : le texte alternatif sert alors de texte de la cellule.

| Clé | Rôle |
|---|---|
| `src` | Une **page du site** (`/uploads/…`, `/m/<clé>/image`…) ou une adresse **`https://`** dont l'hôte est l'un de ceux que le module déclare dans `imageHosts` de `module.json`. Rien d'autre : ni `http:`, ni `data:`, ni `//hôte`, ni port, identifiant ou adresse numérique, ni sous-domaine non déclaré. Une page du site ne peut pas viser `/api/…` ni `/admin…` (une image est chargée avec les cookies de la personne connectée) et ne contient ni `..` ni `\`. |
| `alt` | **Obligatoire** (règle R28) : la description de l'image, 160 caractères au plus. **Sans texte alternatif, l'image n'est pas montrée** (la cellule garde son texte). |
| `fit` | `cover` (défaut : la vignette est remplie) ou `contain` (l'image entière, avec des marges). |

- **Validation côté serveur.** Le cœur contrôle chaque `src` avant d'envoyer le tableau au navigateur ; une image refusée devient simplement la cellule de texte, sans erreur. Le navigateur ne reçoit que des adresses déjà validées.
- **Aucun contenu exécuté.** La vignette est une balise `<img>` : pas de cadre, pas de script, pas de `srcset`. L'adresse de la page d'administration n'est pas envoyée à l'hôte de l'image (`referrerpolicy="no-referrer"`).
- **Chargement paresseux.** Les images hors écran ne sont demandées qu'à l'approche ; une page compte 50 lignes au plus.
- **Repli propre.** Si l'image ne se charge pas, une pastille neutre (la première lettre du texte) prend sa place : jamais d'icône cassée. Une colonne qui a des vignettes **réserve** leur place à chaque ligne, même pour une ligne sans image.
- **Sur le site public**, seules les pages du site sont permises : aucune personne qui visite ne contacte un hôte tiers à cause d'un tableau. L'`imageHosts` du module ne vaut que pour son administration.
- **Vie privée.** Une image d'un hôte déclaré est demandée par le navigateur de la personne qui administre : dites-le dans le `README.md` et dans `privacy` si l'hôte reçoit des données (au minimum son adresse IP). Pour ne contacter aucun hôte, enregistrez l'image sur le site (`/uploads/…`).

Une page du cœur n'exécute **aucun script** venu d'un module : ces briques natives sont le moyen d'avoir une recherche en direct, un interrupteur ou un champ de période dans l'administration d'un module (n'essayez pas de les refaire avec un bloc `html`).

Le `help` d'un champ (réglage ou `adminForm`) suit la même règle partout : une aide longue s'affiche dans une bulle « ? » (survol, clavier ou toucher) ; gardez les aides utiles et courtes. Les messages d'erreur ne passent jamais par cette bulle : ils restent sous le champ.

**Native checks, said under the field** (core 0.50.x, nothing to declare). Every core form that submits through an action (`adminForm`, module settings) is sent with `novalidate`: the browser no longer shows its own bubble (in the browser's language, over the label). The same constraints (`required`, address, URL, number with `min`/`max`, length, `pattern`) are checked by the core and the message is written under the field in the language of the interface, with an example, the first field in error takes the focus and the input is kept (rule R22). A field's `title` is used as the message of a failed `pattern`: write it as what to do (« Use letters and digits, for example etoile_nord »). Fields in a hidden tab are not checked.

## Échanger des informations entre modules : les sujets

Un overlay « labyrinthe » affiche des affiches tirées d'articles, un overlay « sponsors » affiche
les offres de partenaires… sans que le module d'overlay connaisse le blog ou les codes promo. Le
principe : **le consommateur déclare ce qu'il sait digérer, les fournisseurs exposent des
informations dans ce format.**

**Convention de nommage : les identifiants de sujets et de rubriques sont en anglais**, en minuscules, `domaine.objet` pour
un sujet (`sponsor.card`, `planning.slot`, `feed.item`) et un mot ou des mots reliés par des tirets pour une rubrique
(`announcement`, `behind-the-scenes`). C'est le standard de notre propre code et de nos exemples, pour que des modules écrits
par des personnes différentes se retrouvent sur les mêmes noms ; rien ne l'impose (un module peut publier sur `annonce`),
mais deux modules ne partagent un sujet ou une rubrique que s'ils s'écrivent pareil. Les **libellés** montrés aux humains,
eux, sont traduits comme le reste.

**Le registre des sujets n'est pas ici.** Le cœur ne documente que les sujets **qu'il lit ou qu'il fournit lui-même** ; tous les autres
sujets (`planning.slot`, `map.place`, `ha.state`…) sont une affaire entre modules et se déclarent dans le registre du dépôt qui
les publie : pour le catalogue officiel, `docs/TOPICS.md` du dépôt `curiosa-extras`. Publier un nouveau sujet entre modules ne
demande donc **jamais** une nouvelle version du cœur. Un dépôt tiers de modules tient son propre registre (voir
`docs/CREATE-A-MODULE.md`, « Le registre des sujets de votre dépôt »).

Sujets lus ou fournis par le cœur :

| Sujet | Fourni par | Rôle |
|---|---|---|
| `core.entry` | le cœur | entrées publiées de toute instance à contenu |
| `core.user` | le cœur, seul | les comptes de connexion (cœur 0.47.0) : `id`, `name`, `email`, `level`, `roles`, `createdAt`, `updatedAt`, rien d'autre (voir « Topic `core.user` : les comptes de connexion ») |
| `feed.item` | tout module | éléments proposés au flux RSS (voir plus bas) |
| `social.link` | tout module « réseau social » | le bouton d'un réseau (`label`, `url`, `icon`, et facultativement `rel`, `referrerPolicy`, `target`) que le cœur affiche dans l'en-tête (voir « Réseaux sociaux ») |

**Règle d'évolution d'un sujet lu par le cœur.** Le cœur décide, à partir de ces valeurs, de ce que le navigateur reçoit (adresse,
attributs d'un lien…) : il possède donc le schéma et les listes de valeurs permises. Pour qu'un module récent ne casse pas un cœur
plus ancien, et inversement :

- un champ nouveau est toujours **facultatif** et **additif** : on n'en retire pas, on n'en renomme pas, on ne change pas le sens
  d'un champ existant (un champ renommé est un nouveau champ, l'ancien reste lu) ;
- chaque valeur a une **liste fermée** (par exemple les mots permis de `rel`) : une valeur hors liste est ignorée, le défaut sûr
  s'applique, l'élément reste affiché ;
- **un champ = sa version** : la documentation dit à partir de quelle version du cœur chaque champ est lu, et un module qui en
  dépend déclare `minCore` ; sans lui, sur un cœur plus ancien, le champ est simplement ignoré (le cœur nettoie les champs
  inconnus) ;
- on regroupe les champs probables au moment où l'on touche au sujet, pour ne pas publier une version du cœur par attribut.

```jsonc
// module.json du CONSOMMATEUR (un overlay)
"consumes": [
  { "topic": "core.entry", "label": { "en": "Entries…" }, "tags": true },
  { "topic": "overlay.item", "label": { "en": "Items offered by other modules" },
    "schema": [
      { "key": "title", "type": "string", "required": true },
      { "key": "text",  "type": "string" },
      { "key": "image", "type": "url" }
    ] }
]

// module.json d'un FOURNISSEUR
"provides": [{ "topic": "overlay.item" }]
```

```js
// index.mjs du FOURNISSEUR : exécuté pour chacune de ses instances
export default {
  exports: {
    "overlay.item": (ctx, { locale, limit, tags }) => [{ title: ctx.setting("text") }],
  },
};

// index.mjs du CONSOMMATEUR
const items = await ctx.api.topics.collect("overlay.item", { limit: 20 }); // [{ title, text, image, source }]
```

- **Le cœur est l'entremetteur** : il valide chaque élément selon le `schema` du consommateur
  (champs inconnus supprimés, éléments invalides écartés) et ajoute sa provenance (`source` : `{ instance, module, name }`).
  Un fournisseur qui plante est ignoré. Un fournisseur n'est interrogé que si son manifeste déclare `provides` **et** que son code définit `exports.<sujet>`.
- **Abonnements dans l'admin** : sur la page d'une instance consommatrice, section « Sources de
  données » : on coche quelles instances fournisseuses l'alimentent (tout coché = toutes, y compris
  celles ajoutées plus tard) et, si le consommateur a déclaré `"tags": true`, on filtre par étiquette (`tags` est alors transmis à `exports`).
- **`core.entry`** est fourni d'office par toute instance à contenu (sauf si l'option « Proposer ses
  entrées aux autres modules » est décochée) : titre, résumé, chemin, lien, image, icône, code,
  étiquettes, date. Un blog, une liste de codes promo ou de liens alimentent donc n'importe quel
  consommateur **sans écrire une ligne de code**. Les entrées ont des **étiquettes** (`tags`) pour
  que le consommateur ne prenne que ce qui l'intéresse (« sponsor », « mur »…).
- **Pull à la consommation** : rien n'est copié ni synchronisé ; le consommateur lit l'état courant
  à chaque appel. Un overlay rafraîchit ses données depuis sa propre route (`routes.items`), ce qui
  garde le cœur sans état. Un push (SSE) pourra s'ajouter plus tard sans changer ce contrat.
- Formats de champs : `string`, `url` (http(s) ou chemin `/…`), `number`, `boolean`, `string[]`, `any` (réservé aux sujets du cœur, refusé dans un manifeste : la valeur passe telle quelle, le cœur la vérifie et l'ignore si elle ne convient pas), `datetime` (chaîne ISO 8601 : `2026-10-14`, `2026-10-14T20:30`, `2026-10-14T20:30:00Z` ou avec décalage `+02:00` ;
  la date et l'heure doivent exister — le 30 février est refusé ; sans décalage, l'heure est lue en UTC). Un élément dont un champ est invalide est **écarté seul** : les autres éléments du même
  fournisseur, et les autres fournisseurs, sont servis. Un élément qui n'est pas un objet (`null`, texte…) est écarté de même ; un fournisseur qui ne renvoie pas un tableau ne donne rien.
  Les types d'avant sont inchangés : un manifeste qui n'emploie pas `datetime` marche aussi sur un ancien cœur (un module qui l'emploie doit déclarer `minCore`).
  Choisissez un identifiant de sujet préfixé par votre domaine (`monmodule.truc`) ; `core.*` est réservé.
- `limit` : 50 par défaut, 200 au plus.

#### Période : `from` / `to`

Un consommateur dont les éléments ont une date (un calendrier, des évènements) peut demander une **période** :

```js
const events = await ctx.api.topics.collect("calendar.event", { from: "2026-10-12", to: new Date("2026-10-19T00:00:00Z"), limit: 100 });
```

- `from` et `to` sont **facultatifs** et indépendants (`from` seul : à partir de cet instant). Acceptés : un objet `Date` ou une chaîne ISO 8601 (mêmes formes que `datetime`), entre 1970 et 2100.
- Le cœur **valide** : `from` ne peut pas être après `to`, et la période ne dépasse pas **400 jours**. Une période invalide **lève une erreur** chez le module qui appelle `collect` (c'est un bogue du consommateur,
  pas une donnée à ignorer) ; rien n'est collecté.
- Les fournisseurs reçoivent `{ locale, limit, tags, from, to }` avec `from` / `to` en objets `Date` (les clés sont **absentes** si le consommateur n'a rien demandé). Un fournisseur qui les **ignore** continue de marcher :
  ses éléments sont servis tels quels, c'est au consommateur de filtrer ce qu'il ne veut pas. Un fournisseur qui les utilise doit rester borné (`limit` s'applique toujours).
- Le cœur ne filtre pas lui-même les éléments par date : le champ qui porte la date (`start`…) n'a pas de sens pour lui.
- Exemple de schéma d'un évènement de calendrier : `id`, `title` (`string`), `start`, `end?` (`datetime`), `allDay?` (`boolean`), `description?`, `location?`, `status?`, `color?`, `sourceLabel?` (`string`), `url?` (`url`).
- Pour tester : `fakeCtx({ topics: { "calendar.event": (opts) => [...] } })` appelle la fonction avec `{ limit, from, to }` tels que le module les a passés, et lève comme le vrai cœur si la période est invalide.

Pour qu'un module tiers alimente un consommateur existant, il lui suffit de déclarer
`provides: [{ "topic": "…" }]` et d'implémenter `exports` — sans rien savoir du consommateur.

### Topic `core.user`: the accounts that can log in (core 0.47.0)

A module sometimes needs to know **who the people of the site are** (the owner and the collaborators with roles): for example the address book keeps one card for each of them. A module never reads the database. The core tells it, through the normal topics path, and **only through a closed list of fields**.

```jsonc
// module.json of the CONSUMER (permission "topics" is REQUIRED for this topic)
"permissions": ["topics"],
"consumes": [{ "topic": "core.user", "label": { "en": "Accounts of the site" } }]
```

```js
const accounts = await ctx.api.topics.collect("core.user", { limit: 200 });
// [{ id, name, email, level, roles, createdAt, updatedAt, source }]
```

| Field | Content |
|---|---|
| `id` | the stable key of the account. It never changes and is never reused: link to it, never to the e-mail. |
| `name` | the display name |
| `email` | the sign-in e-mail (personal data: never publish it, never put it in a public route, a section, a slot or an overlay) |
| `level` | `owner`, `coordinator`, `admin`, `editor` or `none` (only custom roles). Not translated: compare it. |
| `roles` | the names of all the roles of the account, in the main language of the site whoever asks (predefined roles translated, custom roles as named by the owner) |
| `createdAt`, `updatedAt` | ISO 8601 dates (`updatedAt` also moves for changes unrelated to the profile: compare the fields, not the date) |

**What is never given**: password hash, passkeys, recovery codes, double-verification secrets, session counters, trusted addresses, sign-in locks, interface preferences, assistant access. The core reads only the columns above (`ACCOUNT_SELECT`) and builds each item field by field; a test fails when a column is added to the account table without a decision.

- **Who can read it**: only a module that **declares** `core.user` in `consumes` **and** the `topics` permission (otherwise `collect` throws). No module can provide this topic (a `provides` of `core.user` is never called), and no « Sources » choice is shown for it.
- **Pull, nothing copied by the core**: the answer is the current state at each call (oldest account first, 200 at most; a list as long as `limit` may be cut). The core sends no event when an account changes: read it when you need it (opening your admin page, a `tasks` entry).
- **Older core** (before 0.47.0): the topic does not exist and `collect` answers an empty list, exactly like a topic nobody provides. A site always has at least one account, so **an empty answer means « the core does not know this topic », never « there is nobody »: do nothing, and never treat the absence of an account as a deletion** unless the list is not empty. No `minCore` is needed for a module that works without it.
- A read error gives an empty list too (logged); the module keeps what it knows.

### Références entre modules

Un champ personnalisé d'un module à contenu peut être une **référence** vers un élément d'un autre module :
dans `content.fieldSchema`, `{ "key": "partner", "label": "Partenaire", "type": "ref", "topic": "partnership.partner" }`
(dans l'admin : `partner | Partenaire | ref:partnership.partner`). Le module déclare le sujet dans `consumes`
(avec un schéma contenant au moins `id` et `title`), l'éditeur affiche une liste déroulante alimentée par les
fournisseurs, et la valeur stockée est l'`id`. Le module résout la référence dans son code
(`ctx.api.topics.collect(...)`) ; elle n'est jamais affichée sur le site public.

## Panneau d'admin riche : formulaires et boutons pilotés par le module

Un module dont l'administration dépasse les réglages (suivi de partenaires, modération, liste de contacts…) construit
son panneau avec des blocs et reçoit les actions correspondantes — sans jamais écrire de React ni gérer les
droits (réservé au rôle Administration, vérifié par le cœur) :

```js
export default {
  async adminPanel(ctx, { query }) {            // query = paramètres de l'URL d'admin (?edit=…)
    const rows = await ctx.api.store.list("things");
    return [
      { type: "table", columns: ["Nom"], rows: rows.map((r) => [r.data.name]), rowIds: rows.map((r) => r.id),
        rowActions: [{ label: "Modifier", href: "?edit={id}" }, { label: "Supprimer", action: "remove", confirm: "Sûr ?", danger: true }] },
      { type: "adminForm", action: "save", submitLabel: "Enregistrer",
        fields: [{ name: "name", label: "Nom", required: true }, { name: "logo", label: "Logo", kind: "image" }] },
    ];
  },
  adminActions: {
    async save(ctx, values) { await ctx.api.store.add("things", { name: values.name }); return { ok: "Enregistré." /* , redirect: "?x" */ }; },
    async remove(ctx, values) { await ctx.api.store.remove(values.id); return { ok: "Supprimé." }; },
  },
};
```

- **Champs** d'un `adminForm` : `text`, `textarea`, `email`, `url`, `number`, `date`, `select` (`options`), `image`, `hidden`, `checkbox`, `file` (voir « Champ fichier »), et depuis le cœur 0.6.0 `switch`, `segmented`, `period`, `datetime`, `duration` (voir « Champs d'un `adminForm` »). Les blocs
  `adminForm` ne s'affichent que dans l'admin (jamais sur le site public).
- **Boutons de ligne** d'une `table` (`rowActions`, admin seulement) : `{ label, action?, href?, confirm?, danger?, inMenu? }` (`inMenu` : cœur 0.6.0, voir « Tableau enrichi »). `action` exécute une
  `adminAction` en lui envoyant `values.id` (pris dans `rowIds`, même ordre que `rows`) ; `href` navigue (`{id}` est remplacé par l'identifiant) ;
  `confirm` demande confirmation ; `danger` colore le bouton en rouge.
- **Valeurs** : `adminActions.<nom>(ctx, values)` reçoit les champs du formulaire **en texte** (20 000 caractères au plus par champ) ; **validez-les**.
- **Résultat** (`AdminActionResult`) : `ok` (message vert), `error` (bandeau rouge, pour une erreur qui ne concerne AUCUN champ), `errors` (erreurs PAR CHAMP : `{ monChamp: "Écrivez une adresse complète, par exemple https://www.monsite.be/contact." }` ; chaque message s'affiche juste sous son champ, le champ prend un contour rouge, reçoit le focus et la page défile jusqu'à lui ; l'erreur disparaît quand la personne corrige le champ ; un cœur plus ancien qui ne connaît que `error` affiche simplement le bandeau, donc ajouter `errors` est sans risque), `redirect` — par exemple `{ ok: "Enregistré." }`. `redirect: "?"` reste sur la page de l'instance
  (`"?edit=abc"` y ajoute des paramètres, lus par `adminPanel` dans `query`) ; `"/admin/…"` va ailleurs dans l'admin ; toute autre cible est ignorée.
  Une exception donne un message d'erreur générique (détail dans les journaux).
- Chaque action est consignée dans le journal d'audit (`module.<clé>.<action>`), sans son contenu.
- `ctx.locale` est la langue de l'administrateur ; `ctx.api.store` offre `add`, `get`, `update`, `list`, `page`, `getByKey`, `listByKey`, `addMany`, `generation`, `remove`, `count`.

## Ajouter une section à l'éditeur d'un autre module

Un module peut ajouter **une section de réglages à la fiche d'une entrée d'un autre module** (une commande de chat dans la fiche d'un sponsor, une publication sociale dans la fiche d'un article…).
Le principe : la donnée reste chez le module qui ajoute la section (clé = `entry.id`), et le module hôte **ne sait rien** de la section. Le cœur ne l'affiche que si le module qui la fournit est installé ET
actif (au moins une instance en marche) et que l'entrée correspond ; sans lui, la fiche reste exactement ce qu'elle était. Rien n'est jamais requis du module hôte.

Dans `module.json` (permission `admin`) :

```json
"entryPanels": [
  { "id": "chat-command",
    "for": { "topic": "sponsor.card" },
    "title": { "en": "Chat command for this partner", "fr": "Commande de chat de ce partenaire" },
    "help": { "en": "…", "fr": "…" } }
]
```

`for` désigne les entrées concernées SANS nommer de module quand c'est possible : `{ "topic": "sponsor.card" }` vise les entrées de toute instance dont le module **fournit** ce sujet (`provides`) ;
`{ "module": "sponsors" }` vise un module précis (à éviter : c'est une dépendance). Exactement l'un des deux. `title` est le titre de la section (et `help` une phrase d'aide). Si le module fournisseur a
plusieurs instances, chacune montre sa section, suivie de son nom.

Dans le code :

```js
export default {
  entryPanels: {
    "chat-command": {
      // `entry` : { id, title, slug, path, instance, published } — relu en base par le cœur, jamais envoyé par le navigateur.
      async render(ctx, entry, { advanced, role }) {   // advanced : options techniques ; role : un « editor » n'ouvre pas les pages d'admin des modules (pas de lien vers elles) ; [] masque la section
        const saved = (await ctx.api.store.list("commands")).find((r) => r.data.entryId === entry.id)?.data;
        return [
          { type: "adminForm", action: "save", submitLabel: ctx.t("save"), fields: [
            { name: "enabled", kind: "checkbox", label: ctx.t("enable"), value: saved?.enabled ? "on" : "" },
            { name: "text", kind: "textarea", label: ctx.t("text"), value: saved?.text ?? "" },
          ] },
        ];
      },
      actions: {
        async save(ctx, entry, values) {          // `values` : texte seulement ; validez-les
          // … enregistrer sous la clé entry.id (c'est la donnée de VOTRE module) …
          return { ok: ctx.t("saved") };            // ou { error: "…quoi faire…" }
        },
      },
    },
  },
};
```

- **Blocs** : ceux du panneau d'admin (`adminForm`, `table` avec `rowActions`, `markdown`, `banner`, `heading`, `links`…), sauf `gridEditor`. Une `action` de bloc désigne une clé de `actions` **de la section**.
- **Aucun rechargement** : une action ne redirige jamais (`redirect` est ignoré). Le cœur la lance, rafraîchit la section et affiche `ok` / `error` dans la section : la position de défilement, le texte en cours de saisie
  de l'éditeur et l'état ouvert ou fermé des sections ne bougent pas. La section est un bloc repliable (ouvert d'office) avec ses propres boutons ; elle s'enregistre seule, indépendamment du bouton « Enregistrer » de la fiche.
- **Droits** : les mêmes que pour modifier l'entrée (éditeur et plus), contrairement au panneau d'admin d'une instance (Administration). Le cœur relit l'entrée et vérifie que la section s'applique bien à elle avant
  d'appeler votre action ; la protection contre les requêtes forgées est celle de toutes les actions d'admin. Chaque action est consignée dans le journal d'audit (`module.<clé>.entry.<id>.<action>`), sans son contenu.
- **Rien à montrer, pas de section** : si `render` renvoie `[]` (l'entrée n'est pas concernée finalement, une condition manque…), la section n'apparaît pas. **Pas de fiche, pas de section** : elle n'apparaît que sur une entrée existante (pas pendant la création). Une exception dans `render` n'affiche qu'un message d'erreur à la place de la section.
- **Orphelins** : si l'entrée est supprimée, votre donnée ne l'est pas ; nettoyez-la vous-même (une tâche `tasks` qui compare avec `ctx.api.entries.list`).
- **Test** : la vérification de conformité (`npm run module:check`) appelle `render` et les actions avec une fausse fiche (`{ id: "e0", title, slug: "demo-0", path, instance, published: true }`), y compris avec des données piégées, et contrôle que chaque bouton vise une action de la section.

## Ajouter un interrupteur à la liste des entrées d'un autre module

(Cœur 0.66.0.) Un module peut ajouter **une colonne à la liste des entrées d'un autre module** (la page Contenu du cœur) : **un interrupteur par ligne**, par exemple « Premium » sur les fiches de sponsors, sans ouvrir chaque fiche.
Même principe que `entryPanels` : la donnée reste chez le module qui ajoute la colonne, le module hôte **ne sait rien** de la colonne, et sans le module fournisseur (installé et actif) la liste reste exactement ce qu'elle était.

Dans `module.json` (permission `admin`, et un droit dans `rights`) :

```json
"rights": [{ "id": "premium.edit", "label": { "en": "Change premium partners", "fr": "Changer les partenaires premium" } }],
"entrySwitches": [
  { "id": "premium",
    "for": { "topic": "sponsor.card" },
    "label": { "en": "Premium", "fr": "Premium" },
    "help": { "en": "Shown in the premium overlay.", "fr": "Affiché dans l'overlay premium." },
    "right": "premium.edit" }
]
```

`for` désigne les entrées comme pour `entryPanels` (un sujet fourni par le module hôte, ou à défaut un module ; exactement l'un des deux). `label` est le titre de la colonne : il est écrit **une fois**, au-dessus de la liste, jamais sur chaque ligne (R14).
`help` (facultatif) va dans une bulle « ? ». `right` est **obligatoire** : un droit de CE module (déclaré dans `rights`, ou `open` / `history` ; jamais celui d'un autre module ni un droit du cœur). 5 colonnes au plus, un `id` une seule fois.

Dans le code :

```js
export default {
  entrySwitches: {
    premium: {
      // Appelé UNE fois par page de la liste, avec les lignes affichées (`entry` : { id, title, slug, path, instance, published }).
      async read(ctx, entries) {
        const on = new Set((await ctx.api.store.list("premium")).map((r) => r.data.entryId));
        return Object.fromEntries(entries.map((e) => [e.id, on.has(e.id)]));   // une ligne absente vaut « désactivé »
      },
      // `on` est l'état VOULU. Validez ce qui doit l'être (le titre est modifiable par la Rédaction) ; `{ error }` fait revenir l'interrupteur en arrière.
      async toggle(ctx, entry, on) {
        if (on && !entry.published) return { error: ctx.t("premium.draft") };
        // … enregistrer ou retirer, sous la clé entry.id …
        return { ok: ctx.t("saved") };
      },
    },
  },
};
```

- **Qui voit la colonne** : seulement une personne qui détient le droit `right` (la personne propriétaire et l'Administration par défaut ; la Rédaction seulement si le droit lui est donné, `default.editor: true` ; un rôle personnalisé qui a ce seul droit en plus de la modification des contenus). Le droit `<module>:open` n'est pas exigé. Sans le droit, rien n'est dessiné et `read` n'est pas appelé (R35).
- **Qui peut agir** : le cœur refuse l'action sans ce droit, **relu en base à chaque requête**, avant d'appeler votre `toggle`. Il relit aussi l'entrée et vérifie que la colonne la vise : le navigateur n'envoie que des identifiants et l'état voulu. Masquer n'est jamais la protection.
- **Ce que la personne voit** : un interrupteur par ligne (R17, R37), qui montre l'état par sa position, sa couleur et sa forme, sans mot d'état écrit. Son nom accessible garde l'entrée, la colonne et l'état (« Fiche d'exemple : Premium, activé »). Le retour s'écrit à côté de l'interrupteur, qui revient en arrière si `toggle` répond `error`, plante ou ne répond pas.
- **Journal d'audit** : `module.<clé de l'instance>.entry.<id>.on` ou `.off`, sans contenu ; rien n'est consigné quand `toggle` échoue.
- **Une erreur dans `read`** (exception) masque cette seule colonne et s'inscrit dans le journal du serveur ; la liste s'affiche toujours. Une exception dans `toggle` donne « Enregistrement impossible » sans détail à l'écran.
- **Test** : la vérification de conformité (`npm run module:check`) appelle `read` avec une fausse ligne (`{ id: "e0", title, slug: "demo-0", … }`), exige un objet `{ identifiant: vrai ou faux }`, appelle `toggle` à l'état voulu `true` puis `false`, y compris avec des données piégées, et contrôle que module.json annonce ce que le code fournit (et inversement).

## API MCP : exposer des actions aux assistants

Le cœur héberge un serveur MCP (`/api/mcp`, désactivable depuis l'admin → *Assistants IA*, qui s'intitule aussi « API & MCP » en mode avancé) **sans aucun outil codé
en dur** : il collecte les actions déclarées par tous les modules actifs. Le cœur y ajoute ses propres outils `site_info`, `redirects_…` (liens courts : voir [PLATFORM.md](PLATFORM.md)) et `maintenance_…` (maintenance du site par une IA : voir [MAINTENANCE-IA.md](MAINTENANCE-IA.md)) ; un jeton « Maintenance » n'a que ceux-là, jamais vos actions de module sans que vous les lui accordiez.

**Content modules and the AI (English note).** A module with a `content` block needs to do nothing to be editable by an assistant: the content engine (`src/core/content/mcp.ts`) gives its instance `list_entries`, `get_entry`, `create_draft`, `update_draft` and, as separate rights that are never granted by default, `publish` and `unpublish` (`<instance key>__publish`). Publishing only turns an existing draft of that instance into a published entry (same checks as the admin's Publish button, no edit of content) and follows the approval setting of the access: a request the owner approves, or done at once when the owner chose "act without asking". If your module declares its own `mcp` action named `publish` or `unpublish`, yours is kept and the generic one is not added. Every tool the core adds must be assigned to a preset or explicitly excluded in `src/core/services/mcp/profiles.ts`; module tools are classified by what they declare (`readOnly`, `default`, `destructive`). See [MAINTENANCE-IA.md](MAINTENANCE-IA.md).

```jsonc
// module.json
"mcp": [
  { "name": "partners_list", "readOnly": true, "description": "List partnerships…",
    "input": { "type": "object", "properties": { "status": { "type": "string", "enum": ["envoye", "discussion"] } } } },
  { "name": "partner_create", "description": "Create a partnership file…",
    "input": { "type": "object", "required": ["brand"], "properties": { "brand": { "type": "string", "maxLength": 120 } } } }
]
```
```js
// index.mjs : (ctx, args, actor) — `args` est déjà validé selon `input` ; `actor.name` = nom du jeton
export default { mcp: {
  async partners_list(ctx, args) { return [...]; },
  async partner_create(ctx, args, actor) {
    if (!args.brand) throw Object.assign(new Error("brand is required"), { expose: true }); // message visible de l'agent
    …
  },
} };
```

- Chaque action devient l'outil `<clé de l'instance>__<action>` (autant d'outils que d'instances).
- **Toute instance à contenu** reçoit aussi `list_entries`, `get_entry`, `create_draft` et `update_draft`. `list_entries` rend 30 entrées par défaut, 100 au plus (`limit`), de la plus récemment créée à la plus ancienne ; l'argument `cursor` reprend après la dernière entrée lue. Tant qu'il ne reste rien après et qu'aucun `cursor` n'est passé, la réponse est le simple tableau d'avant ; sinon c'est `{ items, next }` (`next: null` sur la dernière page). Le curseur est opaque : on le renvoie tel quel. `list_entries` et `get_entry` donnent aussi, en plus des champs d'avant (aucun retiré), le chemin public `path` de l'entrée dans la langue rendue et `paths` (`{ <langue>: chemin }`, une ligne par traduction), calculés avec `entryPath` et le `basePath` de l'instance : la langue par défaut du site n'a pas de préfixe (`/blog/bonjour`), les autres si (`/fr/blog/bonjour`). Un droit à part, jamais accordé par défaut, `update_published_meta` (`id`, `locale`, `summary` de 2000 caractères au plus, rien d'autre) corrige le résumé d'une entrée **publiée** sans la dépublier ; les brouillons passent par `update_draft`.
- **Schéma des arguments** (`input`) : un objet plat. `type` doit valoir `"object"` ; `properties` : chaque propriété a un `type`
  (`string`, `number`, `integer`, `boolean`, `array`) et, selon le cas, `description`, `enum` (texte), `maxLength` (texte, 20 000 au plus),
  `minimum` / `maximum` (nombres), `items` (`{ "type": "string" }`, pour `array` : 100 textes courts au plus) ; `required` : liste des
  propriétés obligatoires. Les propriétés inconnues sont **refusées** (l'agent doit savoir que son argument n'a pas été pris en compte).
  Votre fonction reçoit des arguments conformes — mais vérifiez quand même ce qui touche vos données (un identifiant existe-t-il ?).
- Une valeur renvoyée est sérialisée en JSON pour l'agent (200 000 caractères au plus). Une erreur n'est visible de l'agent que si elle porte `expose: true` ; les
  autres sont masquées (l'agent lit seulement « The action failed. ») et journalisées.

### Qui a accès à quoi : un module implémente plus qu'il n'active

Un jeton n'a pas « tout » : l'administrateur règle, **jeton par jeton et action par action** (admin → Assistants IA →
page de l'accès, en mode avancé), ce qu'il peut faire. Les changements sont **immédiats** : le serveur relit les accès à chaque requête,
inutile de regénérer le jeton.

Le module décide de ses **défauts** — l'ensemble d'actions accordé d'office aux jetons — et peut implémenter bien plus :

```jsonc
{ "name": "partner_list",   "readOnly": true },                          // lecture : accordée par défaut
{ "name": "partner_create", "default": true },                           // écriture accordée d'office (choix du module)
{ "name": "partner_update" },                                            // écriture sans « default » : désactivée par défaut
{ "name": "partner_delete", "destructive": true, "default": false }      // implémentée, JAMAIS accordée d'office
```

| Champ | Effet |
|---|---|
| `readOnly` | lecture seule ; défaut `default: true` |
| `default` | accordée aux jetons sans réglage explicite (défaut : `true` si `readOnly`, sinon `false`) |
| `destructive` | irréversible (suppression…) : signalée comme telle (`destructiveHint`), **jamais** `default: true` (le manifeste est refusé sinon), confirmation à l'octroi |

Droit effectif d'un jeton = **plafond du jeton** (un jeton « lecture » n'écrit jamais, quoi qu'on lui accorde) **ET**
(accès accordé à ce jeton **OU** défaut du module). Un jeton ne découvre pas ce qu'on ne lui a pas accordé : l'appel renvoie
« outil inconnu », comme si l'action n'existait pas. Voir `src/core/services/mcp/access.ts`.

- **Garde-fous du cœur** : un jeton « lecture » n'écrit jamais ; une action destructrice n'est jamais active par défaut ; les
  arguments inconnus sont refusés ; les erreurs internes sont masquées (seules celles avec `expose: true` sont renvoyées) ;
  toute écriture et tout changement d'accès sont consignés dans le journal d'audit ; l'éditeur de contenu du cœur ne propose
  à un assistant que de créer ou modifier des **brouillons**.
### Offering admin buttons to assistants (`assistantActions`, core 0.63.0, T-095)

What a person does with the buttons of your admin pages (`adminActions`: the forms and row buttons of `adminPanel`, `adminForm`, place sections) is **never** offered to assistants on its own. You opt in **one action at a time** with the manifest key `assistantActions`; the core then serves each entry as the tool `<instance key>__<name>`, next to your `mcp` tools. An older core ignores the key.

```jsonc
// module.json
"assistantActions": [
  {
    "action": "saveNote",                     // the key in adminActions (your code)
    "name": "note_save",                      // the tool's short name, like mcp[].name
    "label": { "en": "Save a note", "fr": "Enregistrer une note" },   // required, English AND French, 40 characters, no colon
    "description": "Saves a note on the board, as the Save button of the module page does.",
    "destructive": false,                     // required: does it delete something?
    "request": false,                         // required: true = the owner approves each call
    "right": "notes.edit",                    // exactly the right of { right, run } in the code; absent = a plain function (administrators)
    "fields": [                               // the fields of the admin form, same keys as an adminForm field
      { "name": "title", "label": "Title", "required": true, "maxLength": 200 },
      { "name": "body", "label": "Text", "kind": "textarea" },
      { "name": "pinned", "label": "Pinned", "kind": "switch" },
      { "name": "season", "label": "Season", "kind": "period" }
    ]
  }
]
```

**Design: a bridged tool is exactly as strict as the button.**

- **Same right check.** Every call runs `decideAdminAction` for the PERSON who owns the access (read from the database at that moment): `<module>:open` and the declared right for `{ right, run }`, the administrator level for a plain function. The owner's ceiling on the list uses the same requirement (`<module>:<right>`, or `<module>:open` plus the administrator level). A tool whose manifest entry does not match the code (missing action, another right) is not served. An access that belongs to nobody never gets a bridged tool (`ownerOnly`), whatever is ticked or its full powers.
- **Same server path.** The tool calls `performAdminAction` (`src/core/modules/adminActionRun.ts`), the function the admin form posts to: the same period and gallery checks, the same context (`ctx.can` and the rights carried to services are the owner's), the same module code. Nothing is re-implemented.
- **Same journal.** The line is the button's own, `module.<instance>.<action>`, with the access as the actor (`mcp:<name>`, kind « assistant »); a refusal writes `access.denied`. No second, generic line.
- **Same fields and errors.** The tool's input schema is built from `fields` (unknown arguments are refused; text is bounded, numbers by `min`/`max`, choices by `options`), then turned into the values the form would post (a box that is on is `"on"`, absent when off; a period carries its mode). The assistant reads the module's `ok` message, or its `error` and the errors under each field; never a stack trace.
- **Catalogue like any tool.** Area: `category`, else the module's `mcpCategory`, else the default by type; a name on the core's list of tools about people is always in « People ». Level: computed from `destructive` (manage), `publishes` (publish), `request` (manage), else prepare; `level` may make it stricter, never looser. **Never on by default** (no bridged tool is read-only). Labels: required in English and French. The rights editors, `maintenance_my_access` and `maintenance_available_operations` list them without anything else to do.
- **The owner agrees first.** A bridged tool is a new right for the guard (`<module>/<name>` in the agreement): it is hidden from every access, legacy ones included, until a holder of `core:mcp.tokens` agrees on the assistants page. The site's baseline never records bridged tools, so this holds on a new site too.
- **Requests.** `request: true` turns each call into a level 3 request (`module_admin_action`): nothing runs until the owner approves it in Admin › AI assistants (the request shows the label, then every value in full on its own line; a long text folds under « See all », it is never cut), unless the access acts without asking where the site allows it. At approval the owner of the access must still be able to press the button; then the plan is prepared again and the same path runs.

**Review a module that opts in, action by action (notes of the review of the bridge):**

- **A destructive action without `request` runs without approval.** `destructive: true` makes the tool « Manage », never on by default, with a confirmation when it is granted; it does NOT make each call wait for the owner. An access that holds the tool calls it at once. When a deletion must be approved each time, declare `request: true` as well. Re-read every opt-in with `destructive: true` and `request: false`, module by module.
- **Hidden fields are bridged too.** A `hidden` field of the admin form (a row id, a mode) becomes an argument the assistant fills freely: the module's code must check it as it checks any value (does the row exist, may this person touch it), never trust it because the form hid it. Check every `hidden` field when a module opts in.

**Never bridgeable (the manifest is refused, with the reason):** a field of kind `file`, `audio`, `image`, `gallery`, `shares` or `secret`; an action, tool or field name that speaks of logging in, consent, OAuth, tokens, keys, passwords, webhooks or connecting an account (`REFUSED_WORDS` in `assistantActions.ts`); a missing `destructive` or `request`; a label without `en` and `fr`; a name already used by `mcp` or by the content engine; a right of another module; a declared `level` below the computed one. Supported field kinds: `text`, `textarea`, `email`, `url`, `number`, `date`, `select`, `hidden`, `checkbox`, `switch`, `segmented`, `period`, `datetime`, `duration` (a row button's `id` is a `hidden` field). The values of one call are 16 000 characters at most together (a request keeps them until it is approved).

### Connecting: header, connection without an access code, or secret address (older accesses only)

Le serveur parle le transport MCP « Streamable HTTP » dans sa forme la plus simple : les requêtes JSON-RPC 2.0 arrivent en **POST** sur `/api/mcp`, la réponse est un JSON (`Content-Type: application/json`), sans session (`Mcp-Session-Id` n'est jamais exigé) ni flux SSE. `initialize` négocie `protocolVersion` (2025-06-18, 2025-03-26, 2024-11-05) ; toute notification (message sans `id`, dont `notifications/initialized`) reçoit **202 sans corps** ; `ping`, `tools/list` (sans pagination), `tools/call` et les lots sont acceptés ; `GET` et `DELETE` répondent **405** avec `Allow: POST`.

Three ways to authenticate, depending on the access:

| Mode | Shape | For whom |
|---|---|---|
| Header (always possible) | `POST {site}/api/mcp` with `Authorization: Bearer vit_…` | Claude Code (`claude mcp add --transport http curiosa <address> --header "Authorization: Bearer vit_…"`), Cursor, VS Code, Windsurf, MCP Inspector, scripts |
| Connection without an access code (OAuth 2.1, core T-022; **off by default**, the owner turns it on site by site) | `POST {site}/api/mcp` with `Authorization: Bearer vio_…`, obtained by the assistant itself after the person approves it on the site | claude.ai and ChatGPT (a person opens it from My account, "Connect an assistant") |
| Secret address (**only** for an access created before every access had an owner, 0.47.0) | `POST {site}/api/mcp/vit_…` (a path segment, never a query parameter) | clients that accept only an address, claude.ai |

**A new access has no secret address.** Since 0.47.0 every access belongs to a person, and the secret address is refused for it: `createToken` throws when asked for one, and `authenticateByUrl` refuses any access that has an owner (unless it carries the legacy `coarseCeiling` marker). The creation form has no such option any more. Accesses that already had the address before 0.47.0 keep it, with the switch on the access page (kept in the core setting `mcp.urlTokens`, a list of token ids, removed when the access is revoked). The connection guide says so instead of showing an address that would be refused. Connecting claude.ai or ChatGPT to a new access goes through the connection without an access code, once the owner has turned it on (Admin › AI assistants › Settings; it needs an `https` site address): each connection is an access of the person, listed with the keys (My account › My AI accesses, and the Team list), with the same levels, rights and approval of risky actions as a key, and removed the same way. Claude Code and existing accesses keep their key: nothing changes for them. See [SECURITE.md](SECURITE.md), "OAuth for AI assistants".
The clear-text token exists only at creation: that is the only screen that shows the full address (for an older access) and the connection steps with the real value; elsewhere they show `<your-token>`. An unknown, malformed, revoked or not-allowed-by-address token gets the same 404 answer. Trade-off of the address: it appears in the web server logs, see [SECURITE.md](SECURITE.md).

- Les jetons sont créés par la personne propriétaire (affichés une fois, seul leur hash est conservé), révocables, limités à
  120 requêtes/minute. L'option avancée « Proposer ses actions à l'API MCP » retire une instance du MCP.

## Thème du site et apparence d'un module

Le thème réglé dans l'admin (*Réglages › Apparence*) atteint les modules de trois façons, sans rien demander :

- **`ctx.theme`** : `{ accent, accentFg, bg, surface, fg, muted, line, success, successFg, warning, warningFg, danger, dangerFg, accent2, accent2Fg, gradient, font, fontKey }` — exactement les valeurs que le site utilise (même calcul). Un module qui génère du HTML ou du CSS (overlay, bloc `html`) s'en sert au lieu de couleurs en dur.
- **`ctx.theme.background`** (core after 0.67.0, read only, no permission, absent on an older core) : `{ layers, skin }`. `layers` = the layers of the background `.cbg` (the person's setting, else the skin's start); `skin` = the `pageBackground` of the active skin, pictures already at the address the skin's files are served at. Painted in this order: the `bg` colour, `layers`, then `skin` on top. It describes the background; the core never hands out CSS, an unsaved setting, a previewed skin, an `https://` picture (the layer is listed without `src`, with `external: true`) or an upload that no layer uses. Example, to draw the site's background on a canvas:

  ```js
  const bg = ctx.theme.background; // undefined on an older core
  const stack = bg ? [...bg.layers, ...bg.skin] : [];   // bottom to top, over ctx.theme.bg
  const flat = stack.every((l) => !l.external);          // an external picture cannot be exported: fall back to a plain colour
  ```
- **Variables CSS** : sur le site comme dans les overlays, `:root` porte `--v-accent`, `--v-bg`, `--v-fg`, `--v-surface`, `--v-muted`, `--v-line`, `--v-accent-fg`, `--v-success`, `--v-warning`, `--v-danger` (chacune avec son texte : `--v-success-fg`, `--v-warning-fg`, `--v-danger-fg`) `--v-accent2` (avec `--v-accent2-fg`), `--v-gradient` et `--v-font`. Un bloc `html` ou un overlay peut écrire `color: var(--v-accent)`.
- **Polices choisies par la personne** : `--v-font` est la police du texte et `--sk-font-heading` celle des titres, **telles que la personne les a choisies** dans Apparence (une police de la bibliothèque du cœur ou la sienne : [POLICES.md](POLICES.md)). Un bloc ou une page de module qui s'écrit dans le site écrit `font-family: var(--v-font)` (texte) ou `var(--sk-font-heading, var(--v-font))` (titres) : les règles `@font-face` sont déjà dans la page, servies par le site, rien à charger. Ne jamais écrire en dur un nom de police du système ou d'un site tiers. Les overlays et les pages autonomes (leur propre `<!doctype html>`) gardent les piles du système (`ctx.theme.font`) : leur politique de sécurité n'autorise aucune police.
- **Lisibilité garantie** : `accentFg` est le texte (noir `#111111` ou blanc) au meilleur contraste WCAG sur `accent` ; `muted` est lisible (≥ 4,5:1) sur `bg` et sur `surface`. `success`, `warning` et `danger` sont les couleurs d'état (succès, avertissement, erreur) : une version claire sur fond sombre, une version foncée sur fond clair, toutes lisibles (≥ 4,5:1) sur `bg` et `surface` ; `successFg`, `warningFg` et `dangerFg` sont le texte à poser dessus. Ils n'existent pas dans les cœurs plus anciens : un module qui les utilise en valeur par défaut `theme:…` exige un cœur récent.
- **Accent secondaire et dégradé** : `accent2` est la deuxième couleur de la marque, que l'administrateur choisit facultativement (« ＋ Couleur secondaire »). Tant qu'il n'en a pas choisi, `accent2` est identique à `accent`. `accent2Fg` est le texte (noir `#111111` ou blanc) au meilleur contraste sur `accent2`. `gradient` (variable CSS `--v-gradient`) est le dégradé de l'accent vers l'accent secondaire, à 120° : à utiliser tel quel comme `background: var(--v-gradient)` (ou `background-image`), jamais comme couleur. Quand les deux accents sont identiques, c'est une couleur unie. Les navigateurs qui savent interpoler en OKLCH (milieu net, sans teinte boueuse) l'utilisent ; les autres reçoivent le même dégradé en sRGB. Pour du texte en dégradé : `background: var(--v-gradient); -webkit-background-clip: text; color: transparent`. Ces trois jetons n'existent pas dans les cœurs plus anciens : un module qui utilise `theme:accent2` ou `theme:accent2Fg` en valeur par défaut exige un cœur récent (`gradient` n'est pas utilisable en `theme:…`).
- **Règle `data-accent2`** : quand l'administrateur a choisi un accent secondaire différent de l'accent, le site pose `data-accent2="1"` sur `<html>` (et `data-surface="1"` s'il a choisi la couleur des cartes). Le site s'en sert pour passer ses boutons principaux en plein, colorer ses petits détails en `accent2` (puces, onglet actif, soulignements au survol), mettre ses chiffres clés et son panneau d'appel à l'action en dégradé et mieux séparer ses cartes. Un module n'a rien à faire pour suivre : il lit `--v-*` comme d'habitude. Pour adopter le même style, écrivez des règles scopées, par exemple `[data-accent2] .mon-badge { background: var(--v-accent2); color: var(--v-accent2-fg); }`, et gardez `accent2` pour les détails (environ 10 % de la surface) : fond plein = `accent2-fg` ; texte en dégradé = `background: var(--v-gradient); -webkit-background-clip: text; color: transparent`, avec une couleur unie en repli. Sans l'attribut, le rendu doit rester celui d'avant.
- **Surface et texte choisis** : l'administrateur peut aussi fixer lui-même `surface` (fond des cartes) et `fg` (couleur du texte) au lieu de les laisser dériver du fond ; `muted` et `line` se calculent alors à partir de ces valeurs. Un module n'a rien à faire de spécial : il lit toujours `ctx.theme.surface` et `ctx.theme.fg`.
- **Couleurs par défaut qui suivent le thème** : `{ "key": "accent", "type": "color", "default": "theme:accent" }` (jetons : `accent`, `accentFg`, `bg`, `surface`, `fg`, `muted`, `line`, `success`, `successFg`, `warning`, `warningFg`, `danger`, `dangerFg`, `accent2`, `accent2Fg`). Tant que l'administrateur n'a pas choisi sa propre couleur — case « Suivre le thème du site », cochée par défaut — la valeur change avec le thème.

Un module peut en plus déclarer **ses propres réglages d'apparence** (la texture des murs du labyrinthe, la couleur du sol, le style d'un bandeau…) avec `"group": "appearance"` : ils sont regroupés sous « Apparence de ce module » dans son panneau d'admin, séparés de ses réglages de comportement. Types utiles : `color`, `image` (téléversement), `select`.

## Thème de l'admin pour vos pages secrètes

Une page servie par votre module **hors de l'administration** mais réservée à l'équipe (télécommande pour téléphone, dock OBS) doit ressembler à l'administration, pas au site public. `ctx.api.adminTheme({ scheme })` (cœur après 0.6.6, aucune permission, ne lève jamais) vous donne :

- `css` : du texte CSS prêt à poser dans un `<style nonce>`. Il ne contient que des **variables** `--cur-*` (et `color-scheme`) : aucune adresse, aucune police à charger, aucun `@import`. Il respecte donc la vie privée et la politique de sécurité de votre page.
- `scheme` : `"light"`, `"dark"` ou `"auto"` (clair, et sombre si l'appareil l'est). Sans choix, ou si la valeur est inconnue : `"auto"`. Pour un dock OBS, demandez `"dark"`.
- `wordmark` : le nom « Curiosa » comme dans l'administration, `{ html, css }`. Posez `html` tel quel (un lien) et `css` avec le reste : ne réécrivez jamais le mot à la main (Fraunces italique 600, 1,15 em, souligné). La police n'est pas chargée par le cœur ; sans elle, l'appareil prend une police à empattement en italique.

Les variables (noms **stables** : un nom n'est jamais retiré) : `--cur-bg` (fond), `--cur-fg` (texte), `--cur-muted` (texte secondaire), `--cur-surface` (cartes), `--cur-line` (filets), `--cur-accent` et `--cur-accent-fg` (accent et son texte), `--cur-ok`, `--cur-warn`, `--cur-danger` (états) avec leur `-fg`, `--cur-focus` (anneau de focus), `--cur-radius`, `--cur-radius-lg`, `--cur-shadow`, `--cur-space`, `--cur-font` (police du système). Les textes sont lisibles (4,5:1 au moins) sur `--cur-bg` et `--cur-surface` ; l'accent et le focus font 3:1 au moins. `--cur-line` est décoratif : il ne porte jamais seul une information.

```js
const t = ctx.api.adminTheme?.({ scheme: "dark" }); // absent sur un cœur plus ancien
const css = t
  ? t.css + `body{background:var(--cur-bg);color:var(--cur-fg);font-family:var(--cur-font)}button{background:var(--cur-accent);color:var(--cur-accent-fg);border-radius:var(--cur-radius)}` + t.wordmark.css
  : ANCIENNES_COULEURS; // le module continue de marcher avec ses couleurs actuelles
return html(`<style nonce="${nonce}">${css}</style>…<footer>${t ? t.wordmark.html : ""}</footer>`);
```

Gardez les couleurs de votre module comme repli : un cœur plus ancien n'a pas cette méthode (déclarez `minCore` seulement si le thème est indispensable). Pourquoi un jeu de variables à part, et ce qu'un futur skin d'admin pourrait changer ou jamais : [ideas/skins-admin.md](ideas/skins-admin.md).

## Envoyer un e-mail

Un module qui déclare la permission `mail` peut appeler `ctx.api.mail.send({ to: "owner", subject, text, replyTo? })` (`to` : `"owner"` = contact du site, ou une adresse). Le serveur d'envoi (SMTP) est réglé une fois par la personne propriétaire dans *Réglages › E-mail* ; le module n'a ni identifiants ni choix de l'expéditeur. L'appel ne lève jamais : il renvoie `{ ok: true }` ou `{ ok: false, reason }` (`not_configured`, `no_recipient`, `invalid`, `rate_limited`, `failed`). Prévoyez que l'e-mail est un plus : conservez l'information (`ctx.api.store`) avant de l'envoyer. `ctx.api.mail.configured()` dit si un serveur est réglé.

Garde-fous du cœur : texte brut uniquement (20 000 caractères au plus), objet nettoyé (une ligne, 150 caractères), un seul destinataire,
`replyTo` doit être une adresse valide, 10 envois par heure et par instance et 40 par heure pour tout le site (`rate_limited` au-delà),
chaque envoi consigné dans le journal d'audit (sans contenu).

**Dashboard card.** While no e-mail server is set up, the owner's dashboard shows a card "Site e-mail is not set up" that names every running module declaring `mail`, with one button to *Settings › E-mail*; it disappears as soon as the server is set up. The core reads only the `mail` permission, never a module name: declare it if (and only if) your module calls `ctx.api.mail.send`, even when the e-mail is a bonus for it.


## Sealed secrets: `ctx.api.secrets` (core 0.48.0, permission `secrets`, `"minCore": "0.48.0"`)

**What it is for.** A value your instance must be able to use but that nobody should be able to read from a copy of the database: the token of a bot, an API password. Until now a module kept such a value in a `secret` setting or in `ctx.api.store`: both are stored as readable text in the database, so a copy of the database (or an unencrypted backup of it) shows them. `ctx.api.secrets` stores the value **sealed** instead.

**What exactly is protected.** The value is encrypted with AES-256-GCM, with a key derived from the **site secret** (`AUTH_SECRET`, or `data/auth-secret`) and the purpose `module-secret-seal` (the primitive of `src/core/seal.ts`, also used for the access code of a private repository). The ciphertext is bound to the instance id and the name. The site secret is not in the database and not in the backup, so a database copy, a database backup and the encrypted backup file all show only ciphertext. It does **not** protect against someone who holds the running server (files, process, the site secret), nor against a module that is hostile: module code runs inside the site process, so a module you install and trust can read its **own** secrets (that is the point) and, if it is malicious, much more. See `docs/SECURITE.md`.

```json
{ "permissions": ["secrets"], "minCore": "0.48.0" }
```

```js
await ctx.api.secrets.set("botToken", value);          // { ok: true } | { ok: false, reason }
const token = await ctx.api.secrets.get("botToken");   // string | null
```

| Call | Answer |
|---|---|
| `set(name, value)` | `{ ok: true }` (replaces) or `{ ok: false, reason }`: `no-permission`, `invalid-name`, `invalid-value` (empty, not a string, over 4096 characters), `too-many` (20 names), `rate-limited`, `failed` |
| `get(name)` | the value, or `null` (absent, not openable here, bad name, no permission, rate limit) |
| `has(name)` | `true` only when a value is stored **and** can be opened on this server |
| `state(name)` | `"set"`, `"absent"`, `"unreadable"` (stored, but sealed by another server: ask the owner for it again) or `"rate-limited"` (too many reads this minute: try again later). `get` answers `null` for all three non-set cases, so a caller that must tell them apart uses `state`. One read is charged per call (`has` is one `state`); `names` is one read |
| `remove(name)` | `true` when something was removed |
| `names()` | the names stored for this instance (never values), 20 at most |

Rules:

- **Per instance, decided by the core.** The instance comes from the core, not from an argument; a module can never read another module's or another instance's names or values (a ciphertext copied to another instance or name does not open).
- **A name** starts with a letter, then letters, digits, `_` or `-` (48 characters at most). A value is 1 to 4096 characters. Bounds: 20 names per instance, 20 writes (`set`, `remove`) and 600 reads (`get`, `has`, `state`, `names`) per minute and instance; over the limit the call answers a refusal, it never throws.
- **Nothing in the core shows it**: not the admin, the assistant (MCP) tools, the central journal, the audit log (it records `module.secret.set` / `remove` with the instance and the **name** only), the readable summary of a backup, the module list or the diagnostics. A test checks each of them.
- **Backup and restore.** The backup carries the sealed text only. Restored on the same server it opens again; restored on **another** server (another site secret) it cannot be opened: `get` answers `null` and `state` answers `"unreadable"`, exactly like the access code of a private repository. Your admin page then asks the owner for the value again, and `set` replaces it. Check `state` (not only `get`) so that your page can say "enter it again".
- **Removal.** Deleting an instance, or uninstalling a module without keeping its data, removes its sealed values with the rest of the instance. When the data is **kept** (the owner chose "keep my data"), the sealed rows are kept with the other settings of the instance and **come back with it** when the module is installed again; only erasing the kept data removes them.
- **The `secret` setting kind is not sealed.** A manifest setting `"type": "secret"` is still stored as readable text (it is only hidden in the admin and never given to an assistant). Use it for a value the owner types in the admin AND that you can accept in the database, or, better, read what the owner typed from the setting once and move it to `ctx.api.secrets.set` (then clear the setting). Moving the existing kind to sealed storage is a separate change.
- **Never copy the value elsewhere**: not into a setting, `ctx.api.store`, a log, `ctx.api.log`, a page, the answer of a service or of an assistant tool. A secret you echo is no longer sealed.

Unit tests: `fakeCtx({ permissions: ["secrets"] })` gives the same API in memory with the same rules (names, bounds, `unreadable` through the `secretsUnreadable` option); without the permission it answers the refusals above and `ctx.calls.denied` records it. The conformance kit asks for the permission when the code uses `ctx.api.secrets` (`perm.declared`) and for `"minCore": "0.48.0"` (`compat.minCore`).

## Appeler une API externe : `ctx.api.net`

Un service externe finit toujours par tomber, ralentir ou demander une pause. `ctx.api.net.request(…)` est le client réseau **du cœur**, partagé par tous les modules : préférez-le à `fetch`. Il ne demande **aucune permission** et ne connaît **aucun fournisseur**.

```js
const r = await ctx.api.net.request({ url: "https://api.example.org/v1/items?page=1", headers: { authorization: `Bearer ${ctx.setting("apiKey")}` } });
if (r.ok && r.status === 200 && r.json) { /* mettre en cache avec la date */ }
else { /* r.error : timeout | network | rate | quota | circuit | busy | too_large | invalid — afficher les dernières données connues */ }
```

- **Aucune liste d'hôtes à déclarer** : toute adresse `https://` est acceptée (les hôtes de `MODULES_ALLOWED_HOSTS` ne concernent que l'installation d'un dépôt). Ni le manifeste ni l'écran d'installation ne montrent les services que votre code contacte : dites-le dans le `README.md` et, si des données des personnes qui visitent sont concernées, dans `privacy`. Le corps de la réponse est du **texte** (`json` ou `text`) : pas d'octets, donc pas d'images (voir [CREATE-A-MODULE.md](CREATE-A-MODULE.md#20-vie-privée-cookies-et-licence)).
- **Ne lève jamais.** Toute réponse HTTP reçue donne `ok: true` avec son `status` (à vous de juger un 404) ; `json` si le corps est du JSON lisible, sinon `text` (un JSON tronqué arrive en `text`). Les redirections ne sont pas suivies (`status` 3xx, en-tête `location`).
- **Délai dur** : `timeoutMs` (8 000 par défaut, 20 000 au plus), file d'attente et lecture du corps comprises. Dans une page publique, jamais plus que le temps restant de la page (`ctx.api.net.budgetMs()`), moins une petite marge pour afficher votre repli. Corps limité à `maxBytes` (2 Mo par défaut, 10 Mo au plus).
- **Trop de demandes** : un 429 (ou un 503 avec `Retry-After`) met le **seau** en pause jusqu'à `retryAt`, lu dans `Retry-After`, puis `RateLimit-Reset` / `X-RateLimit-Reset`, `X-RateLimit-Reset-After`, enfin `retry_after` dans le corps JSON (60 s à défaut, 1 h au plus). Pendant la pause, chaque demande reçoit `{ ok: false, error: "rate", retryAt }` **sans appel réseau**. Une réponse normale avec `RateLimit-Remaining: 0` déclenche la même pause, préventive. Le seau est `bucket` (une même application chez un fournisseur, partagée par plusieurs modules ; haché, jamais journalisé), sinon l'hôte.
- **Quota du jour** : un 403 dont le JSON porte `error.errors[].reason` = `quotaExceeded` ou `dailyLimitExceeded` donne `quota`, sans aucun appel avant minuit, heure du Pacifique (`retryAt`).
- **Disjoncteur par hôte**, partagé par tout le site : 5 échecs (délai, réseau, 5xx) en 60 s l'ouvrent 30 s (`circuit`), puis un seul essai ; s'il échoue, la pause double, jusqu'à 5 min.
- **Déduplication** : des GET identiques en cours (même adresse, mêmes en-têtes) partagent un seul appel (`shared: true` pour les suivants ; chacun reçoit sa propre copie). `dedupe: false` pour s'en passer.
- **File bornée** : 4 appels simultanés par hôte, 16 admis par hôte, 32 pour tout le site ; au-delà, `busy` **tout de suite** (jamais d'attente). `priority: "interactive"` passe devant `background` (défaut).
- **Une seule reprise** au plus (`retry`, 1 par défaut pour GET/HEAD ; jamais pour les autres méthodes), après une erreur réseau ou un 502/503/504 sans `Retry-After`, après 200 à 800 ms au hasard, et seulement s'il reste 1 s de délai. Jamais après un 429 ou un quota.
- **Journal** : une ligne `[net] <module> <hôte> <méthode> <chemin> <statut|erreur> <ms>ms`, sans en-têtes, sans paramètres de requête, sans corps ; un segment de chemin qui ressemble à un jeton est masqué. Un refus sans réseau n'est écrit qu'une fois par minute.
- **Santé** : `ctx.api.net.health()`, et le bloc d'admin `netHealth` (voir « Blocs ») pour la montrer à l'administrateur en mots simples.

Un cœur plus ancien n'a pas `ctx.api.net` : exigez `"minCore": "0.2.0"`, ou prévoyez un repli (`ctx.api.net ? … : fetch(url, { signal: AbortSignal.timeout(8000) })`). Le kit de test vérifie les appels réseau (règles `net.bounded`, `net.429`, `net.fallback`, `net.noIdleTimer`, voir [TESTSUPPORT.md](TESTSUPPORT.md)) ; dans vos tests, `fakeCtx()` fournit le vrai client, à combiner avec `withFakeFetch` et `netReplies` (`rateLimited`, `quotaExceeded`, `silence`, `truncatedJson`, `slow`, `down`).

## Fichiers envoyés : garder et supprimer (`ctx.api.files`)

Une image ou une vidéo envoyée par l'administration (`/api/admin/upload`, champs « image » des formulaires) devient un fichier `/uploads/<identifiant>.<extension>`. Il appartient au **cœur** : un module qui retire une photo de ses données la *masque*, mais le fichier reste sur le disque et dans les sauvegardes. Avec la permission **`files`** (cœur 0.2.13, `"minCore": "0.2.13"`), un module peut **garder** (revendiquer) les fichiers qu'on lui envoie, puis les **supprimer** pour de bon. Texte montré à l'administrateur avant l'installation : « Garder et supprimer les fichiers que vous envoyez via ce module ».

```js
// Dans une action d'administration (adminActions) : la personne vient d'envoyer la photo, le formulaire donne son adresse.
async savePhoto(ctx, values) {
  const claim = await ctx.api.files.claim(values.photo);          // « /uploads/<uuid>.jpg », avec ou sans cadrage « ?c=… »
  if (!claim.ok) return { error: ctx.t(`photo.${claim.reason}`) }; // voir les motifs ci-dessous
  await ctx.api.store.add("photos", { url: claim.url });
  return { ok: true };
},
async deletePhoto(ctx, { id }) {
  const row = await ctx.api.store.get(id);
  await ctx.api.store.remove(id);
  if (row) await ctx.api.files.remove(row.data.url);              // original + versions cadrées en cache ; déjà supprimé = sans effet
  return { ok: true };
},
```

**Revendiquer** (`claim(url)`) : réussit seulement si **toutes** ces conditions sont vraies (sinon `{ ok: false, reason }`, rien n'est changé) :

| `reason` | veut dire |
|---|---|
| `no-permission` | le module n'a pas déclaré `files` |
| `no-person` | pas d'action d'administration en cours (page publique, route, tâche, MCP) : seule la personne qui vient de cliquer peut confier un fichier (an assistant uses `ctx.api.files.upload`, core 0.18.0). Dans une méthode de service, seulement si l'appel porte ses droits (`asCaller` + `callerRights`, cœur 0.14.0 : voir « Dépendances entre modules ») |
| `invalid` | pas une adresse d'envoi du cœur (`/uploads/<uuid>.<ext>`, ou le nom seul) : tout autre chemin, `..`, adresse externe… est refusé |
| `unknown` | le cœur n'a pas reçu ce fichier récemment (ancien envoi d'avant la 0.2.13, logo, couverture d'un autre écran, adresse inventée) |
| `not-uploader` | le fichier a été envoyé par quelqu'un d'autre |
| `expired` | plus de 30 minutes se sont écoulées depuis l'envoi |
| `missing` | le fichier n'est plus sur le disque |
| `taken` | un autre module (ou une autre instance) l'a déjà revendiqué |
| `quota` | le plafond du module est atteint : 4 Go et 20 000 fichiers au total, toutes ses instances ensemble |

Le succès rend `{ ok: true, url, bytes, already }` (`already: true` si cette instance l'avait déjà : redemander est sans danger). La revendication est atomique : si deux modules la demandent ensemble, un seul l'obtient.

**Supprimer** (`remove(url)`) : seul le propriétaire (l'**instance** qui a revendiqué) supprime. Efface l'original, toutes ses versions cadrées en cache, puis son enregistrement. Idempotent : un fichier déjà supprimé, jamais revendiqué ou inconnu donne `{ ok: true, removed: false }`. Le fichier d'un autre : `{ ok: false, reason: "not-yours" }`. Si le disque refuse (`failed`), l'enregistrement reste et on peut réessayer. Aucune suppression hors de `/uploads` n'est possible : seuls les noms `<uuid>.<ext>` sont acceptés et le chemin est recalculé par le cœur.

**Lire** : `owns(url)` (ce fichier est-il à cette instance ?) pour ne proposer « supprimer aussi le fichier » que lorsque c'est possible ; `usage()` → `{ files, bytes, limitFiles, limitBytes }` pour le module entier. Aucune de ces fonctions ne lève d'exception.

À savoir :
- **Les anciens fichiers** (envoyés avant la 0.2.13) n'ont pas de propriétaire : ils ne sont pas revendiquables et ne peuvent donc pas être supprimés par un module. Seuls les nouveaux envois le sont.
- **Journal d'audit** : chaque revendication (`file.claim`), suppression (`file.remove`) et effacement avec les données (`file.erase`) est consignée (nom du fichier et instance, jamais le contenu).
- **Sauvegardes** : le propriétaire de chaque fichier revendiqué est dans la sauvegarde (`data/upload-files.json`) avec le fichier. Restaurer une sauvegarde ramène le fichier **avec** les données du module qui le désignent : une suppression faite depuis n'est pas rejouée (c'est une photographie du site à un instant). Supprimer ne casse jamais la restauration.
- **Retirer le module ou l'instance** : « Retirer et garder mes données » **garde aussi les fichiers** (ils reviennent à la réinstallation). « Retirer et tout effacer », la suppression définitive d'une instance et « Effacer » des données gardées **suppriment aussi** les fichiers que le module avait revendiqués ; l'écran de confirmation le dit.
- **Pas de minuteur** : les envois jamais revendiqués sont simplement oubliés du registre à la lecture, après la fenêtre de 30 minutes ; leur fichier reste au cœur comme avant.
- Le propriétaire est l'**instance**, comme pour le stockage (`ctx.api.store`) : deux instances d'un même module ne se suppriment pas leurs fichiers, mais partagent le plafond du module.

Pour vos tests : `fakeCtx({ permissions: ["files"], uploads: [url, { url, by, ageMs, bytes, owner }], person, filesQuota })` applique les mêmes règles et les mêmes motifs de refus que le cœur ; `ctx.calls.files` garde les appels, `ctx.dumpFiles()` les fichiers encore présents (pour constater qu'un fichier a disparu). Voir [TESTSUPPORT.md](TESTSUPPORT.md).

### A picture as a tool result (core 0.25.0)

A tool may answer with a picture: return `ctx.overlay.mcpImage(bytes, mimeType, info)` (PNG, JPEG or WebP, 1 MB at most). The server sends an MCP `image` content item, then `info` as the usual JSON text; a client that does not show pictures reads the text. Larger than 1 MB: the text alone, with `image: "not sent…"`. Every other tool answers exactly as before (one text item).

### Files an assistant sends (`ctx.api.files.upload`, core 0.18.0)

`claim` keeps only a file that a PERSON just uploaded in the admin; an AI assistant has no person (`no-person`). An MCP action that declares `"uploads": true` (and the module has the `files` permission) gets `ctx.api.files.upload` instead, for the access (token) that calls it. Anywhere else (a page, a route, a task, a service, an action without the key) every method answers `{ ok: false, reason: "not-allowed" }`. The owner grants the action like any writing action: off by default, never in a preset.

```js
// module.json: { "name": "clip_upload_begin", "uploads": true, "description": "…", "input": { … } } (same for _chunk and _finish)
async clip_upload_begin(ctx, a) { return ctx.api.files.upload.begin({ bytes: a.bytes, sha256: a.sha256, accept: ["video", "image"], label: a.name }); },
async clip_upload_chunk(ctx, a) { return ctx.api.files.upload.chunk({ upload: a.upload, index: a.index, data: a.data }); },  // declare `data` WITHOUT maxLength
async clip_upload_finish(ctx, a) {
  const r = await ctx.api.files.upload.finish({ upload: a.upload });
  if (!r.ok) throw Object.assign(new Error(r.message), { expose: true });   // the message says what to do
  await ctx.api.store.add("clips", { url: r.url, name: r.label, by: "assistant" }); // already OWNED by this instance: no claim
  return r;
},
```

| Step | What happens |
|---|---|
| `begin({ bytes, sha256, accept?, label? })` | Opens a staging slot (outside `/uploads`, never served) for 30 minutes, bound to the access AND the instance. Returns `upload`, `putUrl` (one-time address), `chunkBytes` (700 000), `chunks`, `partBytes` (8 MB), `expiresAt`. Refused: size above the kind's cap (`size`), bad sha256 (`invalid`), 3 slots open for this access or 10 for the site (`busy`), the access's hourly "content" slots, 30 files / 250 MB per 24 hours for all assistants (the owner can lift it for 10 to 60 minutes or start it over, core 0.28.2; `finish` reads it again) or the module quota (`quota`). |
| `chunk({ upload, index, data })` | Base64 piece number `index`, exactly `chunkBytes` except the last; in order, a piece may be sent again. |
| `PUT putUrl[?offset=n]` | The same bytes over HTTP (8 MB per request), for an assistant that can run curl: `curl -T clip.webm "<putUrl>"`. Any problem answers the same 404. |
| `finish({ upload })` | Size, sha256 (on mismatch the bytes are discarded, send again), kind from the bytes (`type`), container probe (`probe`: nothing after the end, VP8/VP9/AV1 webm, H.264/VP9/AV1 mp4, 30 s and 1920x1080 at most, GIF walked to its trailer, PNG/JPEG/WebP ending where they should). Stores `/uploads/<uuid>.<ext>` owned by this instance, journal `file.upload` with the access name. Returns `{ url, kind, type, bytes, label, width, height, durationSeconds, codec, alpha, already }` (`alpha`: true for a transparent WebM, AlphaMode 1; false for other videos; null for pictures, GIFs and sounds); calling it again returns the same file with `already: true`. |
| `cancel({ upload })` | Drops an unfinished slot. |

Caps: pictures 5 MB, sounds 10 MB, videos 25 MB. Every refusal carries `message`, an English sentence for the assistant (what is wrong and what to do, often an ffmpeg example). The label is plain text (60 characters). Test kit: `fakeCtx({ permissions: ["files"], assistantUploads: { tokenId?, nowMs? } })` runs the same check of the bytes (`checkAssistantFile`), `ctx.putUpload(upload, buffer, offset?)` plays the one-time address.

## Jaquettes de jeux (RAWG)

**Le service de jaquettes est un module, plus une fonction du cœur.** Le module officiel **« Jaquettes de jeux »** (`game-covers`, dépôt des modules) détient la clé RAWG, cherche les jaquettes, garde les corrections « Quel est le bon jeu ? » de la personne propriétaire et offre le service **`game.cover`** (version 1). Un module qui veut des jaquettes le déclare comme besoin **facultatif** et l'appelle :

```jsonc
// module.json
"requires": [{ "service": "game.cover", "optional": true }]
```
```js
// Le service rend la même réponse que ci-dessous : { status, url, name?, id?, ambiguous? } ; jamais la clé.
const r = await ctx.api.services.call("game.cover", "cover", { title: "Hades" });
const cover = r.ok ? r.value : { status: "no-key", url: null };   // sans le module : pas de jaquette, le jeu s'affiche sans image
```

| Méthode de `game.cover` | Rôle |
|---|---|
| `status()` | `{ ready, configured, source, state }` : une clé est-elle réglée, et quel est le dernier état (`ok`, `refused`, `unreachable`) ; sans appel réseau |
| `cover({ title })` | la jaquette du jeu : `{ status: "found" \| "none" \| "no-key" \| "refused" \| "unreachable", url, name?, id?, ambiguous? }` |
| `candidates({ title, search? })` | les jeux proposés (6 au plus), pour **montrer** les choix |
| `fix({ title, rawgId \| none \| forget })` | écrit une correction ; appel avec `{ asCaller: true }` depuis une action d'administration d'une personne qui a le droit « choisir le bon jeu » |
| `adopt({ key?, fixes?, todo? })` | reprise des données de l'ancien service du cœur (voir ci-dessous) ; ne remplace jamais, ne rend jamais une valeur |

**Core 0.3.0: the core has no RAWG service any more.** The `services/rawg*.ts` files, the core's corrections screen, the "RAWG key" card of the settings and the old settings are no longer used: everything is in the module. Two small pieces remain, so that old modules keep working and nobody loses a key or a correction:

- **The final handover is gone (core 0.7.0, support floor 0.6.18).** Until 0.6.18 the core handed a RAWG key, "Not the right game?" corrections and the "to check" list that sites of the 0.2.x era still kept in the core settings over to the "Game covers" module (`adopt`), installing it if needed. A site older than 0.6.18 now first updates to 0.6.18, whose first start runs it (see [MIGRATIONS.md](MIGRATIONS.md)). The settings `rawg.key`, `rawg.fixes`, `rawg.toCheck`, `rawg.status` and `rawg.handover` are **never read nor deleted** by the core any more: a site that still has a key there enters it once in the module (the settings stay in the backup as before). The module keeps its `adopt` service.
- **`ctx.api.rawg` : déprécié, simple relais (`services/rawgRelay.ts`).** La permission `rawg` reste acceptée (aucun module du catalogue ne devient incompatible ni n'est refusé) mais `ctx.api.rawg.cover/candidates/configured` ne font plus que **relayer** vers le service `game.cover` du module, sans aucun repli sur du code du cœur : sans le module, ou sans la permission, ils répondent `no-key` (`configured()` : `false`) ; si le module est en panne ou répond n'importe quoi, `unreachable` ou `none`. Jamais d'exception, jamais une adresse qui ne soit pas en https. Un module récent appelle `game.cover` lui-même et n'utilise ce relais qu'en repli : mettez-le à jour (voir ci-dessous) et retirez la permission `rawg`. Le kit de conformité signale l'usage par le conseil `perm.rawgDeprecated` (jamais une erreur bloquante).
- **Liens et outils.** `/admin/settings/rawg-covers?titre=…` (les liens « Ce n'est pas le bon jeu ? » déjà publiés) redirige vers l'écran du module, `?titre=` conservé ; sans le module, vers sa fiche du catalogue. Les outils d'assistant gardent leur **nom court** `rawg_covers_to_check` et `rawg_cover_set` (les jetons déjà créés continuent de marcher) : ce sont des alias lus dans le manifeste du module, qui répond lui-même (mêmes règles) ; ils existent aussi sous `<clé du module>__<outil>`. Sans le module, les alias n'apparaissent pas.

**Pour un module récent**, rien de plus que l'appel à `game.cover` ci-dessus (besoin facultatif). La clé d'API RAWG se règle une seule fois, par la personne propriétaire, **dans le module « Jaquettes de jeux »** : un module ne demande jamais la clé à la personne, n'a pas de réglage « clé RAWG » et ne la voit jamais. La réponse de `cover` est celle que connaissent les anciens modules : `status` = `found` (`url` en https), `none` (RAWG ne connaît pas ce titre, ou « Aucune jaquette » choisi par la personne propriétaire), `no-key`, `refused` (RAWG refuse la clé) ou `unreachable`. `url` vaut `null` sauf pour `found`. La jaquette est un plus : affichez le jeu sans image dans tous les autres cas, et gardez l'adresse trouvée plutôt que de la redemander. Les garde-fous (https, délai court, cache, client réseau borné, corrections, journal « à vérifier ») sont ceux du module : voir son README.

### Le bon jeu, et « Ce n'est pas le bon jeu ? »

Trois champs **facultatifs** s'ajoutent à la réponse `found` (cœur 0.2.10) ; un module qui ne lit que `status` et `url` n'a rien à changer :

| Champ | Sens |
|---|---|
| `name` | le nom du jeu trouvé sur RAWG (à afficher à côté de la jaquette si vous voulez que la personne repère une erreur) |
| `id` | son numéro RAWG |
| `ambiguous` | `true` quand le choix est douteux : le meilleur n'est pas un titre quasi identique, ou un autre jeu est presque aussi proche. Absent quand le module n'a pas pu comparer |

Un titre douteux entre dans la liste **Jaquettes à vérifier** du module, où la personne propriétaire choisit le bon jeu, « Aucune jaquette », ou valide le choix du site. Sa décision est une **correction mémorisée par le module** : elle est appliquée à tous les modules, avant le cache et avant RAWG, et `cover` renvoie alors `found` avec `ambiguous: false` (ou `none`). `candidates({ title })` renvoie `{ status, candidates }` : **6 jeux au plus**, du plus ressemblant au moins ressemblant, chacun `{ id, name, year, platforms, url }` ; il sert à **montrer** les choix, le choix lui-même se fait dans l'admin.

**Lien stable vers l'écran de correction** : `/admin/settings/rawg-covers?titre=<titre>` (le titre encodé, par exemple `encodeURIComponent("Playrooms")`) reste valable et conduit à l'écran du module (voir plus haut). Il est réservé au rôle Administration : une personne sans ce droit est renvoyée comme pour toute page d'admin. Un module qui affiche une jaquette dont `ambiguous` est vrai peut écrire « Ce n'est pas le bon jeu ? » avec ce lien, dans l'espace d'administration du module seulement (jamais sur une page publique). Pour que le titre soit celui que la personne propriétaire verra, passez **le même titre** à `cover` et au lien. Un module ne peut pas écrire une correction (sauf par `fix`, avec le droit « choisir le bon jeu »). Les outils d'un assistant IA (`rawg_covers_to_check`, `rawg_cover_set`) sont décrits dans [MAINTENANCE-IA.md](MAINTENANCE-IA.md).

Pour vos tests : `fakeCtx({ services: { "game.cover": { cover: async ({ title }) => ({ status: "found", url: "https://media.example.test/c.jpg" }) } } })` pour le service ; l'ancienne interface (dépréciée) se simule avec `fakeCtx({ rawgCover, rawgCandidates })` (objets ou fonctions `(titre) => résultat`) ; `ctx.calls.rawgCandidates` garde les titres demandés. Exigez `"minCore": "0.2.13"` pour le service `game.cover` (le module officiel l'exige).

## Alimenter le flux RSS

### Réseaux sociaux

Le cœur ne connaît aucun réseau : il demande à **tous** les modules actifs qui fournissent `social.link` leur bouton et l'affiche dans l'en-tête. Un réseau est donc un module (`"type": "social"`, `"instances": "multiple"` pour en ajouter un par compte) : `"provides": [{ "topic": "social.link" }]` et `exports["social.link"] = (ctx) => [{ label, url, icon? }]`. `label` et `url` sont obligatoires (`url` : adresse https externe ; les autres sont écartées), `icon` est un identifiant d'icône (`twitch`, `youtube`…) ou un emoji. Le cœur garde 10 boutons au plus, sans doublon, dans l'ordre des instances. Renvoyez une liste vide tant que le module n'est pas réglé.

**Rendu du lien (facultatif, par bouton).** Un bouton peut aussi déclarer `rel`, `referrerPolicy` et `target`. Le cœur garde la maîtrise du rendu : il vérifie chaque valeur dans une **liste fermée**, ignore ce qui n'y est pas (le bouton reste affiché, avec le défaut sûr) et n'écrit jamais d'autre attribut.

| Champ | Valeurs acceptées | Défaut |
|---|---|---|
| `rel` | texte séparé par des espaces ou liste : `noopener`, `noreferrer`, `nofollow`, `sponsored`, `ugc` (casse ignorée, doublons retirés) ; `noopener` est **toujours** ajouté | `noopener noreferrer` |
| `referrerPolicy` | `no-referrer`, `no-referrer-when-downgrade`, `origin`, `origin-when-cross-origin`, `same-origin`, `strict-origin`, `strict-origin-when-cross-origin` (`unsafe-url` est refusée : elle transmet l'adresse complète de la page) | aucun attribut |
| `target` | `_blank` ou `_self` | `_blank` |

Un `rel` déclaré **remplace** le défaut (ne demandez pas `noreferrer` si vous voulez que la destination voie d'où vient la personne qui visite). Une `referrerPolicy` choisie **sans** `rel` remplace `noreferrer` par `noopener` seul, car `noreferrer` annulerait la politique. Une adresse `javascript:` (ou toute adresse qui n'est pas http(s)/mailto) reste écartée quels que soient ces champs. Un bouton qui ne déclare rien est rendu exactement comme avant (`rel="noopener noreferrer" target="_blank"`, sans `referrerpolicy`).

**`social` block (core 0.6.1).** A network declares in its `module.json` how to recognise the address of its profile; the catalogue (`catalogue/index.json`) copies it, so the core recognises the address **before** the module is installed. Keys: `name` (button text), `icon` (a simple-icons name, a short text, or `curiosa`: the "C" of the mark, drawn by the core), `hosts` (accepted sites, subdomains included; `null`: any server, for a federated network such as Mastodon, which then requires a profile shape), `template` (address of an account, `{h}` = its name; `null`: the full address is required), `example` (a text, or one text per language), and optionally `handle` (shape of a bare name), `tag` (text before the name in the button), `aliases` (`[short address, real site]`), `forms` (`[short form, full address with {1}]`), `shapes` (ways an address designates an account: `re` on the path, `host`, `fromHost`, `handle`, `prefix`, `withHost`, `template`), `fediverse` (accepts `@name@server`) and `detect` (`false`: the network is **never recognised from a pasted address**, it is only added by hand from its module; use it when the address of the network is any site, such as another Curiosa site, because a shape that matches every bare address would otherwise claim every link pasted in the paste box). Regular expressions are 200 characters at most and are refused if they contain a nested quantifier or a back reference; an invalid block is ignored (the module stays valid), except for a module with no `main` file that provides `social.link`: its manifest is then refused (see "A network without code" below). The reading logic is `src/core/socialRecognize.ts` (`recognizeOne`), the only copy: the core calls it for the button of a network without code and for `ctx.api.social.profile(value)`.

**Profile address (core 0.6.1, by convention).** If your network has a text setting with the key `profile`, the core tries it **before** saving it: it calls your `exports["social.link"]` with the proposed value instead of the saved one. An empty list means "address not recognised": the person reads, under the field, "This address is not X's. For example: …" (the `example` of your setting) and their input is kept. Otherwise the save answers "The button will show: <label>". So always give the **same** `label` and the **same** `url` for the same account, however the address was pasted. No new manifest key.

**A network without code (core after 0.65.0, `minCore` with that version).** A network module that only shows its button needs no code. Declare in `module.json`: `"type": "social"`, `"provides": [{ "topic": "social.link" }]`, the setting `profile` (with its `example`), the `social` block and **no `main`**. At load time the core sets `exports["social.link"]` itself: it reads the `profile` setting with `recognizeOne` (the function behind the `social` block) and answers one button `{ label, url, icon }` (`icon` = `social.icon`, else the module id), or none when the setting is empty or not an address of that network. The module stays a normal installable module (same id, catalogue entry, settings, instances, removal). Rules:
- **The module's own export wins.** If your code exports `social.link`, the core adds nothing: modules written before this version, and third-party modules, behave exactly as before.
- **A missing or damaged `social` block is refused**, for a module that provides `social.link` and has no `main`: the manifest is rejected at installation with a message that names the way out (add the block, or add a `main` that exports `social.link`). Without this rule the block, read as optional, would vanish silently and the module would show nothing.
- A module that keeps code for something else (for example statistics, `social.stat`) and has no `social.link` export of its own also gets the button from the core.
- `ctx.api.social.profile(value)` (no permission) gives such a module the same reading for its own purposes (for instance to find the account to query): `{ url, handle, tag }`, or `null`. Pure, never throws; `fakeCtx({ social: <your social block> })` runs the core's own function in tests.
- A site whose core is older than the version you declare in `minCore` refuses the installation or the update (the check is made then, never at run time): declare it, because on an older core a module without code would show nothing.

**Masquer, ordonner (cœur 0.6.1).** La page « Réseaux sociaux » du cœur permet de masquer un bouton et de changer leur ordre (réglages du cœur `social.hidden` et `social.order`, listes de clés d'instances). Un module n'a rien à faire. L'en-tête garde 10 boutons au plus ; au-delà, ou pour une adresse déjà affichée, la page le dit.

Le flux RSS est une fonctionnalité du cœur (`/feed.xml`). Les modules à contenu y sont déjà. Un autre module y ajoute ses éléments en fournissant le sujet `feed.item` : `"provides": [{ "topic": "feed.item" }]` et `exports["feed.item"] = (ctx, { locale, limit }) => [{ title, url, summary?, publishedAt?, id?, topics? }]`. `title` et `url` sont obligatoires (`url` : chemin du site `/…` ou adresse http(s) ; les autres schémas sont écartés), `publishedAt` est une date ISO **en texte**. `topics` : les rubriques **partagées** sur lesquelles publier (`["announcement", "concert"]`). Elles sont communes à tous les modules : si le blog et votre agenda publient tous deux sur `announcement`, tout abonnement à `announcement` reçoit les deux. Le cœur ajoute lui-même `@<instance>` ; un module ne peut pas le déclarer. Ne mettez que des éléments **publics** (jamais un message en attente de modération) : le flux est lisible par tous. Les éléments de `feed.item` sont aussi **cherchés par la recherche du site** (`/search`, après la 0.6.2 : titre et résumé, mêmes règles de dates et d'adresses) ; un module qui a sa propre recherche (annuaire, agenda…) la garde telle quelle et n'a rien à faire de plus. Le cœur échappe le XML : donnez du texte brut.

## Overlay (type `overlay`)

```js
export default {
  routes: { items: async (_req, ctx) => Response.json(await ctx.api.topics.collect("core.entry")) },
  overlay: (ctx, { query }) => ({
    html: '<div id="card"></div>',
    css: "body{background:transparent}",
    script: "fetch('/m/" + ctx.instance.key + "/items').then(…)",   // rafraîchissement côté navigateur
  }),
};
```

L'instance est servie sur `/overlays/<clé>` (`?lang=fr` pour la langue) : la page admin de l'instance
affiche l'URL à coller dans OBS, et la famille **Overlays** d'Extensions (Installées) les réunit toutes avec un bouton « Copier ». Un module de type `overlay` (ou qui déclare la permission `overlay`) est rangé dans cette famille par défaut. L'overlay livré, `ticker-overlay`, est un exemple complet : il ne sait
rien des blogs ni des codes promo, il digère `core.entry` et `overlay.item`.

## Sauvegarde lisible sans le framework

Le cœur sauvegarde déjà, pour tout module, ses réglages, son stockage (`ctx.api.store`, en JSON) et les entrées de ses instances.
`backup.readable(ctx)` ajoute des fichiers **lisibles sans le framework** (CSV, Markdown, texte…) pour les données que le module juge
importantes : si le framework disparaît, la personne les relit avec n'importe quel éditeur ou tableur.

```js
export default {
  backup: { readable: async (ctx) => [{ path: "messages.csv", content: '"id","name"\r\n"1","Ada"\r\n' }] },
};
```

`path` est relatif au dossier de l'instance : le fichier atterrit dans `readable/modules/<clé de l'instance>/<path>`. Règles : texte
uniquement, 50 fichiers et 5 Mo par fichier au plus, chemin relatif sans `..`, un chemin déjà pris est ignoré, une erreur est journalisée
et n'empêche pas la sauvegarde. Le contexte est celui de la langue par défaut. Pour un CSV : mettez chaque cellule entre guillemets (doublez
les guillemets internes) et neutralisez les cellules qui commencent par `=`, `+`, `-` ou `@` (injection de formule dans un tableur) — voir `cell()` dans l'exemple.


## Installé ou pas : le cycle de vie d'un module

Il n'y a que **deux états** : *installé* (actif : page, menu, tâches, outils MCP, routes publiques) et *pas installé*. Pas d'interrupteur « on/off » ni pour un module ni pour une instance ; pour ne plus avoir l'un ou l'autre, on le **retire**, en choisissant le sort de ses données :

| Choix (boutons) | Effet |
|---|---|
| **Retirer et garder mes données** | le module n'est plus installé (son code est retiré) ; ses instances, réglages, contenus et stockage sont **rangés**, inertes, dans la table `RetiredInstance` du cœur |
| **Retirer et tout effacer** | tout est supprimé, y compris des données rangées auparavant (irréversible ; la confirmation conseille une sauvegarde) |

- **Un module = propriétaire de ses données (SRP).** Le cœur ne les interprète pas : il les range en un bloc JSON par instance (ligne d'instance, traductions, entrées et traductions, réglages `instance.<id>.…`, stockage) et les remet **à l'identique** (mêmes identifiants), sans jamais les rendre au module. Aucune lecture par le module retiré, ni par l'API (`ctx.api`), le MCP, les flux, les tâches planifiées, le menu ou le site : les tables vivantes ne contiennent plus rien de lui. La sauvegarde du site contient ce bloc (`data/retired-instances.json`).
- **Réinstaller le même module** (catalogue, dépôt) remet ses instances et leurs données, puis les met à niveau si le module a changé de `dataVersion` (comme après une mise à jour). La liste *Ajouter* et la fiche du module annoncent « vos données ont été gardées ». Ce qui ne peut pas revenir (module à instance unique déjà servi) reste rangé, intact. Une adresse ou un identifiant pris entre-temps est remplacé par un libre (`-2`), rien n'est écrasé.
- **Retirer une seule instance** suit le même choix. En « garder », `hooks.onInstanceDelete` n'est **pas** appelé (rien n'est détruit) ; en « effacer », il l'est. La personne propriétaire qui retire la *seule* instance de son module retire le module.
- **Dépendances.** Retirer un module dont un autre module installé a besoin est refusé. Le nettoyage proposé des modules « installés automatiquement » (plus personne n'en dépend) offre le même choix. Si une cascade échoue après avoir retrouvé des données gardées, elles sont rangées de nouveau, jamais effacées.
- **MCP de maintenance.** `maintenance_module_uninstall` prend `keepData` (défaut **vrai**, non destructif) ; `keepData: false` efface. Comme tout outil destructif, il reste soumis à la validation humaine.
- **Balayage de conversion au démarrage (0.2.0).** À chaque démarrage, avant de servir la moindre page, lance les conversions de données en attente (une instance à la fois), puis note `core.legacyCleared`. Borné à 20 secondes ; ce qui n'est pas fini reprend au démarrage suivant. Tant que le marqueur manque, l'administration affiche un avertissement (le site public n'est pas touché) et la page *Entretien* (`/admin/maintenance/legacy`, outil MCP `maintenance_legacy`) dit ce qui reste. Code : `src/core/modules/legacySweep.ts`, `legacyReport.ts`.
- **Retiré au démarrage : les « éteints » et la conversion des lignes `bundled` / `builtin`.** Le démarrage de la 0.2.0 les a faits ; `upgrade.json` exige la 0.2.0, donc tout site y est passé. Depuis la 0.32.0, les colonnes `enabled` n'existent plus : la migration `20261118090000_drop_enabled_columns` range ce qui restait éteint (désinstallé ou retiré, **données gardées**), et une sauvegarde d'avant la 0.1.20 qui liste des éléments éteints est refusée à la restauration (message clair, rien n'est modifié). Une ligne `bundled` / `builtin` qui serait restée n'est plus convertie : le rapport la compte et la page *Entretien* propose de la retirer (données gardées, puis réinstallation depuis le catalogue) ou de la garder telle quelle.

## Installer, publier, catalogue

**Le Catalogue est gratuit** : aucun module ne s'y vend, tous sont sous licence ouverte. Une personne qui accepte des dons volontaires l'indique dans le **README.md** de son dépôt, que l'admin affiche avant toute installation ; jamais une condition d'installation.

**Avant d'installer**, l'admin affiche pour chaque module (du catalogue comme d'un dépôt personnel) son **README.md**, ses permissions, les services qu'il offre ou requiert et sa licence, lus **sans l'installer** (dépôt git : clonage superficiel temporaire, mêmes garde-fous que l'installation). Le README est du texte d'un tiers : rendu Markdown sans HTML brut, aucune image distante chargée, liens relatifs inertes. Écrivez donc un vrai README (à quoi sert le module, réglages, permissions).

**Installer** (propriétaire seulement). Admin → **Catalogue** :

- **Le catalogue** : dépôts git listés dans l'index du dépôt `curiosa-extras` (voir ci-dessous), chacun avec sa version épinglée par étiquette : celui qui publie l'index se porte garant des dépôts qu'il liste. C'est la seule source de vérité, lue sur le réseau : le cœur n'embarque aucun module ni copie de la liste. Le catalogue connaît par défaut UN seul dépôt (`curiosa-extras`) ; d'autres se configurent (`CURIOSA_CATALOGUE_REPO`, `MODULES_INDEX_URL`, *Mes dépôts de modules*).
- **Origine d'une entrée** (cœur 0.2.0) : `official` (le dépôt du catalogue, ou sa dernière copie reçue) ou `extra` (l'index supplémentaire `MODULES_INDEX_URL`). Un module `extra` est marqué *« non vérifié par le catalogue officiel »* ; il n'est **jamais installé d'office** (ni comme fournisseur d'un autre, ni par une graine, ni mis à jour par la cascade : le manque est signalé avec la raison « extra ») et ne s'installe que par la personne propriétaire, après avoir lu l'avertissement et coché la case. À service égal, l'officiel passe toujours avant.
- **Mes dépôts de modules** (mode avancé) : vous publiez vos modules dans UN dépôt git (un dossier par module, chacun avec son `module.json`, jusqu'à trois niveaux de profondeur ; ou un seul module à la racine). La personne propriétaire du site ajoute l'adresse du dépôt dans Catalogue → *Mes dépôts de modules* ; Curiosa lit les manifestes (sans rien exécuter) et liste les modules, qui s'installent un par un avec la même confirmation que ci-dessous. Chaque module se met à jour depuis son dossier de ce dépôt, et seulement quand ce dossier change. Dix dépôts au plus, 200 modules au plus par dépôt (au-delà, la liste est coupée et un message le dit ; `MAX_MODULES` dans `sources.ts`), trois niveaux de dossiers au plus. Un assistant IA ne peut jamais installer un dépôt personnel (`maintenance_module_install` ne connaît que le catalogue officiel) : c'est un geste de la personne propriétaire.
- **Installer un dépôt personnel (non vérifié)** (mode avancé seulement : l'admin simple cache cette option et *Mes dépôts de modules*) : n'importe quelle adresse de dépôt, avec un avertissement et une case « je comprends » à cocher. Pour un dépôt **à module unique, à la racine** ; un dépôt de plusieurs modules s'ajoute dans *Mes dépôts de modules* :

```
https://github.com/<vous>/<depot>          # dernière version de la branche par défaut
https://github.com/<vous>/<depot>#v1.2.0   # étiquette, commit ou branche épinglé
```

Hôtes autorisés : `MODULES_ALLOWED_HOSTS` (défaut `github.com,gitlab.com,codeberg.org,bitbucket.org` ; `*` = tous). Seul `https://` est
accepté, sans identifiant ni paramètres. Le module est installé **actif** (dans `data/modules/<id>`) : l'accord se donne avant, sur la fiche (case « je fais confiance » pour un dépôt personnel) ; on lui ajoute ensuite des instances. Chaque instance active a sa propre entrée dans le menu d'admin.
Les modules installés se gèrent dans **Extensions** : « Réglages » (une fenêtre), « Chercher une mise à jour » (compare avec le dépôt distant),
mettre à jour, retirer (voir « Installé ou pas : le cycle de vie » ci-dessous).
**Mise à jour d'un module — sans perdre aucune donnée** : seuls les fichiers du module changent ; ses instances, réglages, données (stockage, entrées) restent
tels quels. Le sens de « mise à jour » dépend de l'installation :

| Installé avec | « Chercher une mise à jour » propose |
|---|---|
| une **étiquette** (`#v1.2.0`, recommandé) | la plus haute version stable du dépôt (`v1.3.0`) ; le module passe d'étiquette en étiquette. Un changement **majeur** (`v2.0.0`) est signalé : lisez ses notes avant |
| un **commit** (`#a1b2c3d`) | jamais : c'est le but de l'épinglage |
| une **branche**, ou rien | une version **plus haute** dans le `module.json` de la branche : un nouveau commit sous le même numéro (ou un numéro plus bas, ou une version candidate `-rc.N`) n'est **pas** une mise à jour ; la cible affichée est toujours un numéro de version, jamais un commit |
| rien (ligne `bundled` restée d'une des premières versions) | pas de source : aucune mise à jour proposée (voir ci-dessous) |

Si la nouvelle version est **invalide** (manifeste illisible, autre identifiant, API incompatible, fichier principal absent, trop volumineuse) **ou ne se charge pas**
(contrôle de chargement : voir « Mise à jour sûre »), l'ancienne est rétablie automatiquement : un module ne reste jamais à moitié mis à jour.

**Développer en local** : avec `CURIOSA_ALLOW_LOCAL_MODULES=1` dans l'environnement du serveur, une adresse `file:///chemin/absolu/vers/depot`
est acceptée par « Installer un dépôt personnel ». Le dépôt doit avoir au moins un commit ; pour voir une modification, validez-la
(`git commit`) puis *Chercher une mise à jour* → *Mettre à jour*. À ne jamais activer sur un serveur public.

### Modules in beta (`catalogue/beta-index.json`, core 0.59.0)

A module in beta is **absent** from `catalogue/index.json` and listed in a separate file of the same repository, **`catalogue/beta-index.json`** (same envelope and same entry shape as the index). The rule is the same for **every catalogue**: the official one, each personal catalogue, and the extra index (`MODULES_INDEX_URL`, with a `beta-index.json` in the same folder). Format for catalogue authors: [PERSONAL-CATALOGUES.md](PERSONAL-CATALOGUES.md) ("Modules in beta"). Only a core **0.59.0 or newer** reads it: an older core never sees a beta, so it can never show one as a normal module. The module itself does not change its `minCore` for that.

- **Reading.** Same repository, same reference and same checks as the index (`sanitizeEntries`). An absent file (404, missing path) means "no beta". Any other failure on that file (5xx, timeout, network, not JSON) lists no beta and makes the channel of that catalogue unknown: its unmarked modules count as beta for updates (see below). The core sets `channel: "beta"` on each entry itself (a `channel` key in a file is ignored); an id that the index also lists stays stable.
- **Screen.** "Add a module" hides betas by default; a switch "Show modules in beta (n)" (`?beta=1`) appears only when there is at least one. A beta carries a "Beta" pill (shape and word). Its page has one box and one button, "Install the beta". With no beta, the screen is unchanged.
- **`confirmBeta`.** `installFromCatalogue` refuses a beta without `confirmBeta: true` (`modules.error.betaConfirm`), on the server, whatever its catalogue (a beta of the extra index also needs `confirmExtra`: its page shows both boxes; a beta of one of the owner's sources needs `confirmBeta` only). Only the owner's action on the module page passes it. A cascade (a stable module that needs a service only a beta offers), a seed, the setup assistant, an install suggestion, an AI assistant and a backup restore never pull a beta (a restore brings one back only as a "custom" module from its address, after the owner ticks it). Installing from an address is unchanged.
- **Updates.** "Update all" and an AI assistant leave a beta alone: its update is a click on that module. When the marks cannot be read, they leave every module alone; when a catalogue (or its beta file) cannot be read now, they leave every unmarked module that comes from THAT catalogue alone (the others are not affected; a module no catalogue claims is left alone only while the extra index cannot be read). A module installed as a beta that the catalogue later lists as stable shows "Beta over" on its update line until a person updates it.
- **Texts.** Every text about a beta has its key in [`betaTexts.ts`](../src/core/modules/betaTexts.ts). The wording of the confirmation box is provisional and **to be confirmed**; it is replaced in the language files only. See [ADR 0012](adr/0012-modules-in-beta.md).

### Un module installé et le catalogue

Il n'y a que deux états : un module est **installé** ou **non installé** (le reste du catalogue). Le catalogue (dépôt de modules, version épinglée par étiquette) est la source de vérité de tout module installé, quel que soit le moment de l'installation (à la configuration ou trois mois plus tard). Le cœur n'embarque aucun module et ne lit aucun dossier de modules local.

- **Catalogue injoignable.** Pas de copie locale : la dernière liste reçue (gardée dans `data/cache`) tient une panne passagère ; sans elle, le Catalogue est vide avec le message « Le catalogue n'est pas joignable, réessayez », et une installation ou une mise à jour échoue avec ce même message. Les modules déjà installés continuent de fonctionner.
- **Lignes `bundled` restées d'une des premières versions.** Les toutes premières versions du cœur copiaient des modules sur le serveur (ligne `source: bundled`). Le démarrage de la 0.2.0 en a converti ce qui était sûr ; **plus aucun code ne convertit** celles qui resteraient (retrait avec `minFrom` 0.2.0). Une telle ligne continue de fonctionner (son dossier est sur le disque) mais n'a pas de source : aucune mise à jour, ni réinstallation (`modules.error.unknownSource`), « source inconnue » dans la maintenance du module. Elle est comptée par le rapport d'héritage et la page *Entretien* propose, pour chacune, de la **retirer en gardant ses données** (puis de la réinstaller depuis le catalogue : instances, réglages et données reviennent) ou de la **garder telle quelle**. Elle reste « du catalogue » dans une sauvegarde tant que le catalogue la liste, pour que la restauration la réinstalle.
- **Installation initiale.** L'assistant de configuration propose les modules « suggérés » lus dans le catalogue et installe ceux que l'on coche depuis le catalogue (git, étiquette épinglée). Si le catalogue est injoignable à ce moment, le site se crée quand même, sans module, et le tableau de bord dit : « Aucun module n'a pu être installé (catalogue injoignable) : installez-les plus tard depuis Modules › Catalogue » ; aucune tentative de copie locale.

**Mises à jour en bloc.** Admin → **Mises à jour** (propriétaire) contient une section « Vos modules » : au chargement (résultat gardé quelques minutes, bouton « Revérifier »), elle vérifie chaque module installé qui a une source (catalogue ou dépôt) avec le même `checkForUpdate` et ne liste que ceux qui ont une version plus récente (`1.0.0 → 1.0.1`, avertissement pour un changement « majeur »). « Tout mettre à jour » les met à jour **un par un**, jamais en parallèle (`updateModule`) : l'échec d'un module n'arrête pas les autres, une **erreur de migration** de données arrête tout et nomme le module ; un bilan est affiché. Une vérification impossible (réseau, source absente) n'est qu'un message discret sur ce module. Après une mise à jour réussie du site, la section est mise en avant, et le lien « Mises à jour » du menu porte une pastille tant que des modules sont en retard (vérifiés en arrière-plan, jamais d'attente réseau dans le menu).

**Index des modules reconnus** : un fichier `catalogue/index.json` (format : [`catalogue/README.md`](../catalogue/README.md)) **dans le dépôt de modules `curiosa-extras`**, relu **à l'exécution**
sur le réseau (au plus toutes les 15 minutes) : **il ne suit pas le rythme des versions du framework**. Ajouter un module =
une demande de fusion sur ce fichier, visible par toutes les installations dès qu'elle est fusionnée (voir [`catalogue/README.md`](../catalogue/README.md)).

```json
{ "version": 1, "modules": [
  { "id": "my-module", "name": "My module", "description": "…", "repo": "https://github.com/<vous>/<depot>",
    "ref": "v1.0.0", "version": "1.0.0", "apiVersion": 2, "author": "…", "icon": "📖" } ] }
```

`id`, `name`, `description`, `repo` sont les champs de base ; `ref` (**étiquette ou commit relus** — c'est ce qui rend « vérifié » vrai), `version`, `apiVersion`,
`author`, `icon`, `requires` (`{ "core": "0.1.10" }` : cœur minimal, voir `minCore`) sont facultatifs. Chaque entrée est revalidée (identifiant, dépôt `https` sur un hôte autorisé ; 300 au plus). Un module dont `apiVersion`
diffère de celle du framework est listé mais **non installable**. Rien n'est installé automatiquement ; le dépôt installé doit servir le module annoncé
(`id` identique à celui de son `module.json`). Le catalogue ne vient que de ces dépôts (voir « Un module installé et le catalogue »).

D'où vient la liste, dans l'ordre : (1) le dépôt de modules `curiosa-extras` (constante nommée `DEFAULT_CATALOGUE_REPO`, son adresse par défaut : la seule adresse que le cœur connaît ; `CURIOSA_CATALOGUE_REPO` pour en choisir un autre, `CURIOSA_CATALOGUE_REF` pour une autre
branche ou étiquette que `HEAD`) ; (2) à défaut, la **dernière copie reçue** (`data/cache/`) : une panne réseau passagère ne vide pas le Catalogue ; sans elle, la liste est **vide** (jamais une copie locale) ; (3) **en plus**, un index JSON `https://` (`MODULES_INDEX_URL`, modèle : [`modules-index.example.json`](modules-index.example.json))
dont les entrées ne peuvent qu'**ajouter** des modules, jamais remplacer ceux du dépôt. Le dépôt publie aussi `catalogue/suggested.json` (les identifiants que le catalogue marque « suggérés », lu comme l'index). La page Catalogue indique d'où vient la liste affichée.

Pour qu'un module rejoigne le catalogue : une demande de fusion sur `curiosa-extras` avec un dossier dans `modules/` (modules complets) ou `examples/` (exemples), son `module.json` à sa racine.

## Les modules : dépôt `curiosa-extras`

**Le cœur ne contient aucun module** : il fait fonctionner le site et son admin, point. Blog, réseaux sociaux, codes promo, pages, collection vierge,
bandeau d'accueil, formulaire de contact, statut live, overlay défilant, **kit presse** (il lit l'identité réglée dans le cœur via `ctx.api.brand()` et
ne stocke rien) et tous les autres vivent dans le dépôt `curiosa-extras` et s'installent comme n'importe quel module. Si le cœur avait
besoin d'un module pour fonctionner, ce ne serait pas un module : ce serait une fonction du cœur (c'est le cas des blocs de page de l'accueil). Un test
vérifie que le cœur ne cite aucun module.

- **`examples/`** : exemples pour apprendre. `guestbook` (`curiosa-extras/examples/guestbook`) (livre d'or modéré : réglages de tous types,
  sections avec taille, page, formulaire, stockage, e-mail, sujets dont `feed.item`, admin, MCP, sauvegarde lisible, thème, i18n, crochets) et
  `announcement-banner` (`curiosa-extras/examples/announcement-banner`) (le plus petit module utile : un slot, une section, un sujet).
- **`modules/`** : modules complets. Par exemple
  `maze-overlay` (`curiosa-extras/modules/maze-overlay`), un labyrinthe 3D existant porté en module
  (moteur en JavaScript natif servi par ses propres routes, alimenté par les sujets `core.entry` et
  `maze.poster`). Il montre qu'un module riche — moteur de rendu, assets, réglages, abonnements — tient
  dans le contrat sans rien ajouter au cœur.

### Le trio sponsors

Trois modules communautaires qui coopèrent sans se connaître, uniquement par sujets :

```
 Partenariats ──partnership.partner──▶ Sponsors ──sponsor.card──▶ Overlay sponsors (OBS)
 (interne, sans page publique)         (pages publiques,          (bandeau + QR code)
  + actions MCP                         mention de partenariat)
```

- `partnerships` (`curiosa-extras/modules/partnerships`) : suivi privé (fiches, journal, contacts, relances) — aucune page publique, panneau d'admin complet, actions MCP.
- `sponsors` (`curiosa-extras/modules/sponsors`) : module à contenu ; chaque sponsor peut référencer un partenaire ; affiche la mention de partenariat ; fournit `sponsor.card`.
- `sponsor-ticker` (`curiosa-extras/modules/sponsor-ticker`) : l'overlay, qui ne connaît que `sponsor.card` (ou `core.entry`).

### Présence en ligne : annonces, live, vidéos, alertes

Des modules communautaires qui coopèrent aussi uniquement par sujets (aucun ne connaît les autres) :

```
 Chaîne Twitch ──stream.live──────────▶ Annonces Discord ◀──feed.item / core.entry── tout module qui publie
 (live, clips)  ──maze.poster────────▶ Overlay labyrinthe        (blog, vidéos YouTube, agenda…)
 Chaîne YouTube ──feed.item (vidéos)──▶ Annonces Discord · flux RSS
                ──maze.poster────────▶ Overlay labyrinthe
```

- `discord-announcer` (`curiosa-extras/modules/discord-announcer`) : webhook Discord, anti-doublon, journal, test ; utilise le service `tasks`.
- `youtube-channel` (`curiosa-extras/modules/youtube-channel`) : vidéo mise en avant (sans lecteur intégré), vidéos proposées au flux RSS et aux affiches.
- `twitch-channel` (`curiosa-extras/modules/twitch-channel`) : le live en cours (`stream.live`) et les derniers clips.
- `alerts-overlay` (`curiosa-extras/modules/alerts-overlay`) : alertes OBS en direct (SSE), alimentées par une requête authentifiée par jeton.
- `game-suggestions` (`curiosa-extras/modules/game-suggestions`) : suggestions de jeux avec statuts, votes « rejoue-le », jaquettes RAWG.

### Contacts et formulaire de contact : une dépendance

`contacts` (`curiosa-extras/modules/contacts`) est un carnet d'adresses privé (admin, MCP, sauvegarde lisible) qui **offre** le service `contact.store`. Le formulaire de contact intégré le **requiert** : il ne garde aucun message lui-même, il les range dans le carnet comme contacts « à vérifier » (même e-mail → note ajoutée, pas de doublon). Installer ou activer le formulaire installe et active `contacts` d'office, avec son carnet prêt à l'emploi ; tant que le formulaire est actif, `contacts` ne peut être ni désactivé ni désinstallé. Un assistant MCP complète ensuite la fiche et la passe « active », ou la supprime si c'est du spam.

### Planning

`planning` (`curiosa-extras/modules/planning`) **affiche** les prochains streams : section d'accueil, page `/planning`, image de la semaine et action MCP `planning_upcoming` (lecture seule), avec l'apparence
choisie (liste, alternance, semaine, timeline, affiches…). Il ne lit aucun agenda : ses streams viennent du sujet `planning.slot`, que fournissent des modules « agenda de streams » (`calendar-ical` lit un Google Agenda
ou tout flux iCal — répétitions, exceptions, fuseaux ; `calendar-manual` garde des streams saisis à la main), sans que le Planning sache lesquels. Le bot Twitch lit le même sujet : un agenda suffit, le Planning n'est pas
nécessaire. Aucun des deux n'en dépend : sans agenda, le Planning montre « pas de stream planifié ». L'adresse d'un agenda iCal est un réglage secret, n'accepte que du https public (aucune adresse interne, redirections
revérifiées) et n'est jamais réaffichée. Un Planning d'avant la 2.0.0 gardait lui-même cette adresse : sa migration la reprend dans une instance de `calendar-ical` (`seeds`, lien souple par le sujet).

## Tests

`npm test` lance toute la batterie (Node, sans dépendance de test) : cœur, services, gestion des modules
(installation depuis un vrai dépôt git local, registre, exécution, sujets, MCP) et chaque module. Les outils
sont dans `tests/helpers/` : un chargeur qui résout l'alias `@/` et les modules `next/*`, une base SQLite
temporaire (`useTestDb`), des dépôts git jetables (`makeRepo`) et un contexte de module factice (`fakeCtx`)
pour tester le code d'un module sans serveur (voir `tests/guestbook.test.mjs` de `curiosa-extras`, qui sert de modèle). `tests/docs-coverage.test.mjs` garde cette
documentation alignée sur le code.

## Sécurité : à lire avant d'installer

Un module s'exécute dans le serveur avec les mêmes droits que le site. Installez seulement des
modules dont vous connaissez la personne qui les écrit, épinglez une version (`#tag`), et relisez le code
avant d'activer. L'installation et la mise à jour sont réservées à la personne propriétaire.

Pour la personne qui écrit un module : tout ce qui vient d'une personne qui visite (formulaire, requête, `segments`, `query`) est une donnée non fiable — validez à
l'entrée, échappez à la sortie (surtout dans un bloc `html`), n'utilisez jamais `eval` ni `new Function`, ne journalisez ni secret ni contenu
privé, n'acceptez dans un lien que `https:`, `http:`, `mailto:` ou un chemin du site. Voir la checklist du tutoriel : [CREATE-A-MODULE.md](CREATE-A-MODULE.md#checklist-avant-de-publier).

## Rate-limiting failed attempts (`ctx.api.rateLimit`)

Use it for anything a person can guess: a code entry, a form answer, a giveaway claim, a poll access code. Do not write a limiter of your own. It needs no permission: it can only reach the counters of your own module.

```js
const rl = ctx.api.rateLimit;
const who = ctx.api.visitor.fingerprint(request, "claim");   // or a code, or nothing for one global counter
const gate = await rl.check("claim", who);                   // BEFORE looking at the attempt
if (!gate.allowed) return { status: 429, headers: { "Retry-After": String(gate.retryAfterSec) } };
if (!codeIsRight) { await rl.fail("claim", who); return { status: 403 }; }
await rl.succeed("claim", who);                               // right attempt: counters back to zero
```

| Call | Answer |
|---|---|
| `check(scope, key?)` | `{ allowed, retryAfterSec }`; changes nothing |
| `fail(scope, key?)` | `{ allowed, retryAfterSec, blocked }`; `blocked` is true when this very failure started a block |
| `succeed(scope, key?)` | resets the counters and lifts a block |

- **Tiers** are the sign-in ones ([SECURITE.md](SECURITE.md#essais-ratés--des-blocages-qui-ne-sont-jamais-définitifs)): 5 failures in a row block the key for 1 hour, the next 5 for 3 hours, then 5, 8, 13, 21, 34, 55 and 89 hours (capped). A block is never permanent; a pause of more than 1 hour between two failures starts a new series; 7 days without a failure lowers the tiers.
- **`scope`** is 1 to 40 letters, digits, `.`, `_` or `-` (for example `"claim"`). It is private to your module: another module, or the sign-in counters, can use the same words and never meet yours. **`key`** is any string up to 500 characters (omitted or empty: one counter for the whole scope). Only a keyed hash of it is stored. A wrong `scope` or `key` throws a `TypeError`.
- Counting is **atomic** (one SQL statement): parallel failures all count. The state is in the database and survives a restart. Calling `fail` while blocked still counts, so check first.
- **Always keep a GLOBAL counter too** (call with the key omitted) besides the per-visitor one: a row is deleted only after 7 days without a failure, so someone who rotates keys (for example IPv6 addresses) creates rows without limit, and only the global counter still stops them.
- Counters belong to the MODULE, not to the instance: two instances of one module share them.
- Each new block writes one line in the audit log (`ratelimit.locked`: module, scope, tier, end of the block). The key and any address are never written.
- Unit tests: `fakeCtx()` gives the same API in memory with the same tiers.
