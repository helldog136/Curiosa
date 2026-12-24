# Le cœur offre, les modules apportent

Curiosa sépare nettement deux choses :

| | **Services du cœur** (helpers) | **Fonctionnalités** (modules) |
|---|---|---|
| Nature | Des mécanismes génériques : « générer un QR code », « exposer un serveur MCP », « stocker des données privées »… | Ce qu'on *fait* avec : un overlay qui affiche un QR, des actions MCP pour suivre des partenaires, un blog… |
| Où | `src/core/services/` | le dépôt `curiosa-extras` (aucun module dans le cœur) |
| Connaît les modules ? | **Non** (sauf `topics`, dont c'est l'objet). Jamais un module en particulier. | Connaît uniquement `ctx.api` — rien d'autre du cœur. |
| Contient du contenu éditorial ? | Non | Oui |

Règle d'or : **si ça a un sens pour n'importe quel site, c'est un service ; si ça a un sens pour un usage, c'est un module.**
Ces frontières sont vérifiées par `tests/architecture.test.mjs`.

## Les trois couches

```
 ┌───────────────────────────────────────────────────────────────────────────────┐
 │ FONCTIONNALITÉS   curiosa-extras  ·  modules git (Catalogue ou dépôt perso)    │
 │ blog, sponsors, partenariats, overlays, formulaire de contact, RSS, kit presse…           │
 │ N'ont accès qu'à  ctx.api  (et déclarent leurs besoins dans module.json)      │
 └──────────────▲────────────────────────────────────────────────────────────────┘
                │ ctx.api  (src/core/modules/api.ts)
 ┌──────────────┴────────────────────────────────────────────────────────────────┐
 │ RUNTIME DES MODULES   src/core/modules/   registre · installateur · contexte  │
 │ + MOTEUR DE CONTENU   src/core/content/   entrées, éditeur, traductions       │
 └──────────────▲────────────────────────────────────────────────────────────────┘
                │ composés dans  src/core/platform.ts  (racine de composition)
 ┌──────────────┴────────────────────────────────────────────────────────────────┐
 │ SERVICES (helpers)   src/core/services/                                       │
 │ qr · store · topics · mail · rawg · files · mcp · uploads génériques, indépendants      │
 └───────────────────────────────────────────────────────────────────────────────┘
```

## Les services (`src/core/services/`)

Catalogue source : `src/core/services/index.ts`.

| Service | Fichier | Côté module | Rôle |
|---|---|---|---|
| `qr` | `services/qr.ts` | `ctx.api.qr(texte)` | QR code en SVG, fond transparent. Aucune dépendance côté module. |
| `store` | `services/store.ts` | `ctx.api.store` | Stockage privé par instance (collections de documents JSON) ; une instance ne voit jamais celui d'une autre. Lecture paginée par curseur, clé facultative indexée, `addMany`, compteur de `generation` (détails ci-dessous). |
| `topics` | `services/topics.ts` | `ctx.api.topics.collect(sujet)` | Échange d'informations typées entre modules : un consommateur déclare ce qu'il digère, des fournisseurs l'exposent, l'admin règle les abonnements, le cœur valide. |
| `rawg` | **déprécié depuis la 0.3.0** : `services/rawgRelay.ts`, simple relais, sans repli, vers le service `game.cover` du module « Jaquettes de jeux » (qui détient la clé et les corrections) ; sans le module ou sans la permission, `no-key`, jamais d'exception. (Core 0.7.0: the final handover of the key and corrections to the module is gone, see MIGRATIONS.md; the old `rawg.*` settings are left untouched.) Écran historique `/admin/settings/rawg-covers` : redirection vers l'écran du module | `ctx.api.rawg.configured()` / `ctx.api.rawg.cover(title)` / `ctx.api.rawg.candidates(title)` (permission `rawg`, dépréciée) | Voir [MODULES.md](MODULES.md#jaquettes-de-jeux-rawg). Les modules récents appellent `game.cover` eux-mêmes. |
| `mail` | `services/mail.ts` | `ctx.api.mail.send({ to, subject, text })` (permission `mail`) | Envoi d'e-mails au nom du site. Le SMTP est réglé dans *Réglages* (jamais visible des modules). Expéditeur fixé par le cœur, un seul destinataire (`"owner"` = contact du site, ou une adresse), texte brut, débit limité (10/h par instance, 40/h au total), audit sans contenu, jamais d'exception : `{ ok, reason }`. |
| `png` | `services/render.ts` | `ctx.api.png({ width, height, tree })` | Rend une image PNG depuis une arborescence de boîtes (Satori via `next/og`), sans navigateur. Dimensions et taille de l'arbre bornées ; une image distante n'est chargée que depuis un chemin du site ou une adresse https vers un nom d'hôte public. |
| `files` | `services/files.ts` (+ table `UploadFile`) | `ctx.api.files.claim(url)` / `remove(url)` / `owns(url)` / `usage()` (permission `files`, 0.2.13) | Un module garde et supprime les fichiers qu'il a fait envoyer. Le registre `UploadFile` note chaque envoi de `/api/admin/upload` (qui, quand, taille) ; la **revendication** n'est possible que par la personne qui l'a envoyé, depuis une action d'administration, dans les 30 minutes, sur un fichier sans propriétaire (atomique) ; le propriétaire est l'instance ; **supprimer** efface l'original et ses dérivés en cache (`imageDerive.ts` : `<uuid>-<empreinte>.webp`), idempotent. Plafond par module : 4 Go et 20 000 fichiers. Les envois non revendiqués sont oubliés à la lecture (pas de minuteur). Noms validés par `UPLOAD_NAME_RE`, jamais hors de `uploads/`. Journal d'audit (`file.claim`, `file.remove`, `file.erase`). Sauvegardé (`data/upload-files.json`). « Garder mes données » garde les fichiers ; « Tout effacer » les supprime. |
| `secrets` | `services/secrets.ts` | `ctx.api.secrets.set(nom, valeur)` / `get` / `has` / `state` / `remove` / `names` (permission `secrets`, 0.48.0) | Valeurs scellées d'une instance (jeton d'un bot, mot de passe) : AES-256-GCM avec le secret du site, liées à l'instance et au nom, lisibles par cette seule instance ; jamais montrées par l'administration, l'assistant, le journal, l'audit (le nom seulement) ni le résumé lisible de la sauvegarde ; la sauvegarde ne garde que le texte scellé (illisible sur un autre serveur : `state` répond `unreadable`) ; effacées avec l'instance ; 20 noms, 4096 caractères, 20 écritures et 600 lectures par minute. Voir [MODULES.md](MODULES.md) et [SECURITE.md](SECURITE.md). |
| `privacy` | `modules/privacyDeclarations.ts` | `ctx.api.privacy.declarations()` (permission `privacy`) | Lecture seule de ce que chaque module ACTIF déclare récolter (`privacy` du manifeste), par langue, avec l'indicateur « déclare quelque chose ». 100 modules et 10 instances par module au plus, texte borné, aucun réglage ni secret. Sans la permission : liste vide. |
| `links` | `core/redirectMeasure.ts` | `ctx.api.links.measured(url, { absolute? })` (aucune permission) | L'adresse à mettre dans un bouton : le lien court actif de la destination si la personne qui gère le site a activé « Compter les clics sur mes liens », sinon l'adresse inchangée. Ne lit rien de la personne qui visite. |
| `social` | `modules/socialLink.ts` | `ctx.api.social.profile(value)` (no permission, core after 0.65.0) | Reads a pasted profile address (`@name`, `instagram.com/name`, a full link) with the `social` block of the calling module's manifest and answers `{ url, handle, tag }` or `null`. It is the function the core itself uses to give a network module without code its `social.link` button (see `docs/MODULES.md`, "Social networks"). |
| `visitor` | `modules/visitorFingerprint.ts` | `ctx.api.visitor.fingerprint(request, scope?)` (aucune permission) | Empreinte salée, non réversible et cloisonnée (module + portée) de la personne qui visite d'une requête, calculée sur l'adresse de confiance (`clientIp`, règle de SECURITE.md). Sel au hasard en mémoire seulement, renouvelé chaque jour ; rien n'est gardé par personne. |
| `net` | `services/net.ts` | `ctx.api.net.request({ url, … })`, `ctx.api.net.health()`, `ctx.api.net.budgetMs()` (aucune permission) | Client réseau **neutre et borné**, un seul pour tout le processus (sur `globalThis`) : délai dur (8 s par défaut, 20 s au plus, file et corps compris ; dans une page publique, borné par le temps restant de la page, `budget.ts` → `remainingBudgetMs()`), https seulement ; pause du seau (`bucket` haché, sinon l'hôte) après un 429 ou un 503 avec `Retry-After` (`Retry-After`, `RateLimit-Reset`, `X-RateLimit-Reset-After`, `retry_after` du corps ; 60 s à défaut, 1 h au plus) et après `RateLimit-Remaining: 0` ; quota journalier (403 `quotaExceeded`/`dailyLimitExceeded`) jusqu'à minuit heure du Pacifique ; disjoncteur par hôte (5 échecs en 60 s → 30 s, un seul essai, durée doublée jusqu'à 5 min) ; déduplication des GET en cours (promesse partagée, expirée avec le délai) ; file bornée (4 simultanés et 16 admis par hôte, 32 au total, refus `busy` immédiat) ; une seule reprise (GET/HEAD, 200–800 ms au hasard, s'il reste 1 s) ; journal `[net]` sans en-têtes, requête ni corps ; états en mémoire (500 entrées par table) ; santé par hôte (`ok`, `slow`, `rate`, `quota`, `down`) affichée par le bloc d'admin `netHealth` (`core/netHealthText.ts`). Ne connaît aucun fournisseur, n'importe rien du cœur. |
| `mcp` | `services/mcp/` | *rien à appeler* : le module déclare `mcp` dans son manifeste | Serveur MCP : jetons hachés, plafond lecture/écriture, **accès action par action modifiables en direct**, validation des arguments, limitation de débit, audit, interrupteur. |
| `scheduler` | `services/scheduler.ts` | *rien à appeler* : le module déclare `tasks` | Tâches planifiées : un passage par minute, pour chaque instance active ; jamais deux fois la même en parallèle, erreurs isolées, dernier résultat mémorisé (`instance.<id>.__task.<nom>`). |
| `uploads` | `services/uploads.ts` | réglage de type `image`, champ `image` des formulaires d'admin | Envoi d'images (signature vérifiée, SVG refusé, taille bornée ; chaque envoi de la route d'administration est noté dans le registre des fichiers, voir `files`) et recadrage non destructif : la valeur d'un champ image est l'original + son cadrage (`/uploads/x.png?c=…`), la version cadrée est fabriquée par le serveur (`core/imageDerive.ts`, `sharp`) et mise en cache. Voir CREATE-A-MODULE.md. |

### Stockage : curseur, clé, `addMany`, génération

- **Curseur** : base64url de `"<createdAt ISO>|<id>"`, tri `(createdAt, id)` dans le sens demandé. L'`id` départage les enregistrements de même `createdAt` (un `addMany` donne le même `createdAt` à toutes ses lignes) : un parcours complet n'a ni doublon ni trou, même si des lignes arrivent ou partent entre deux pages. Un curseur illisible donne `{ items: [], next: null }`, jamais une exception.
- **Plafonds durs** : `list` 100 par défaut et **10 000 au plus** (avertissement journalisé une fois par instance au-delà ; les appels existants avec `limit` 1000 ou 5000 restent valides) ; `page` et `listByKey` 100 par défaut et **1 000 au plus** ; `addMany` **5 000 lignes** au plus par appel ; `key` **200 caractères** au plus.
- **`key`** : colonne facultative, non unique, indexée `(instanceId, collection, key)`. L'unicité est l'affaire du module. Les lectures par clé imposent cet index (`INDEXED BY`) : sans statistiques, SQLite préférerait l'index de date et parcourrait toute la collection (mesuré : 20 ms contre moins de 1 ms par appel à 50 000 lignes).
- **`addMany`** : validé et sérialisé avant d'écrire, puis écrit par tranches de 500 dans une seule transaction ; identifiants croissants dans l'ordre des lignes.
- **`generation()`** : réglage `instance.<id>.__storeGeneration` (absent = 0). Le cœur le passe à `max(avant, actuel) + 1` après une restauration de sauvegarde (toutes les instances), une migration de données annulée et une reprise de données gardées (`retired.ts`) ; il ne recule jamais. Les écritures du module ne le changent pas.
- **Migration de schéma** : additive (`ADD COLUMN` + `CREATE INDEX`), aucune suppression.

### Copie de sécurité avant une mise à jour groupée

`updateModules` (page *Mises à jour*, MCP `maintenance`) prend UNE copie `data/backups/pre-bulk-update-<AAAA-MM-JJ>-<ts>.db` avant le premier module (`backup/files.ts › bulkUpdateCopy`) :
`VACUUM INTO` (copie cohérente, la base reste utilisable), repli sur la copie du fichier ; 1,2 × la taille de la base de libre exigée (l'ancienne copie, remplacée, compte comme récupérable), sinon rien n'est mis à jour (`modules.error.noSpace`) ; **une seule copie gardée** (l'ancienne n'est retirée qu'une fois la nouvelle écrite), hors de la rotation de `safetyCopy` ; pendant 1 h, les copies `pre-migration` sont sautées.

Un service **ne dépend pas** d'une fonctionnalité. Les imports autorisés de chacun sont listés dans le test d'architecture
(par exemple le mécanisme MCP n'importe que la base, les réglages et les *types* de modules).

### MCP : le mécanisme et ses sources d'outils

Le service MCP sait *servir* des outils, pas *d'où ils viennent*. Il reçoit une liste de **fournisseurs d'outils**
(`McpToolProvider`) que la racine de composition `src/core/platform.ts` lui donne :

| Fournisseur | Fichier | Apporte |
|---|---|---|
| `site` | `platform.ts` | `site_info` : s'orienter sur le site |
| `maintenance` | `core/maintenance/tools.ts` | les outils `maintenance_…` du cœur (diagnostic, sauvegarde, mises à jour, contrôle du contenu `maintenance_content_check[_run]`, catalogue des modules `maintenance_catalog_list/get`, installation `maintenance_module_install`, réglages `maintenance_module_settings/configure[_advanced]` : `catalog.ts`, `install.ts`, `moduleSettings.ts`) : voir [MAINTENANCE-IA.md](MAINTENANCE-IA.md) et [SANTE-DU-SITE.md](SANTE-DU-SITE.md) ; désactivés pour un jeton ordinaire, niveau 3 `destructive` avec validation humaine |
| `modules` | `core/modules/mcpProvider.ts` | les actions déclarées par les modules (`mcp` du manifeste + du code) |
| `content` | `core/content/mcp.ts` | actions éditoriales (lister, lire, brouillons) de toute instance à contenu |
| `redirects` | `core/redirectMcp.ts` | `redirects_list`, `redirects_stats`, `redirects_summary` (lecture, accordés d'office) ; `redirects_create`, `redirects_update` (écriture, **jamais accordés d'office**) ; `redirects_delete` (`destructive`, jamais d'office). Mêmes règles que l'écran (voir « Liens courts ») |
| `rawg` | `core/rawgMcp.ts` | **alias** `rawg_covers_to_check` (lecture, accordé d'office) et `rawg_cover_set` (écriture, **jamais accordé d'office**) : noms courts d'avant (les jetons déjà créés continuent de marcher), lus dans le manifeste du module « Jaquettes de jeux » qui répond lui-même ; absents sans le module (voir [MAINTENANCE-IA.md](MAINTENANCE-IA.md)) |

Ajouter une source d'outils = écrire un fournisseur et l'ajouter à `mcpProviders` dans `platform.ts`. Le service n'est jamais modifié.
Les invariants (plafond lecture seule, accès action par action relus à chaque requête, erreurs internes masquées, audit des écritures)
sont dans le service (`mcp/access.ts`, `mcp/server.ts`) : aucun fournisseur ne peut les contourner. Chaque fournisseur ne fait que
*déclarer* ses outils, avec leur défaut (`default`) et leur caractère irréversible (`destructive`) ; **l'octroi est l'affaire de l'admin**.

### Sujets : le mécanisme et le sujet du cœur

`services/topics.ts` implémente le mécanisme (sources, abonnements, validation, filtrage par étiquette). Le sujet `core.entry`
(les entrées publiées de toute instance à contenu) est fourni par le **moteur de contenu** (`core/content/topics.ts`) via un
`TopicAdapter` : le service n'a aucune idée de ce qu'est une entrée.

## Appeler le service d'un autre module

`ctx.api.services.available(service)`, `.providers(service)`, `.call(service, method, args, { provider? })` et `.callAll(service, method, args)` (module `requires` le service, un autre l'`offers`) : le cœur ne connaît que des **noms** de services. `call` s'adresse au maître (service classique) ou à la première instance (service `each`), ou à l'instance `provider` choisie parmi `providers` (cœur 0.2.0 ; un fournisseur disparu → `unavailable`) ; `callAll` interroge toutes les instances d'un service `each` (`offers: [{ service, each: true }]`, une réponse par instance, une panne n'en gêne pas une autre). Un besoin `optional` n'est jamais installé d'office et ne retient pas son fournisseur. Le bloc `suggestInstall` propose à la personne propriétaire d'installer un module qui offre un service (jamais d'office). Voir [MODULES.md › Dépendances](MODULES.md).

Réglage `choice` (« choix parmi », 0.2.0, `src/core/modules/choice.ts`) : le cœur interroge les fournisseurs AU NOM de l'instance qui a le réglage (`providers`, ou `list` / `get` / `create` du service du module propriétaire de la donnée), toujours avec un délai dur (3 s par champ, 5 s par formulaire ; refus au délai), et garde les résolutions 15 s. `ctx.resolveChoice` n'écrit rien ; l'unique option n'est jamais enregistrée. La création à la volée passe `viewer` à `callService` (interne au cœur, jamais exposé aux modules) : le fournisseur reçoit `ctx.can` pour la personne connectée. `sweepFromText({ budgetMs })` convertit les anciennes valeurs texte (`fromText`) pour le balayage de démarrage.

## Le temps imparti au code des modules (une page ne reste jamais bloquée)

Règle du cœur : **une section ou un module qui se bloque ne peut jamais bloquer toute une page publique, et le journal nomme le fautif.** Tout le code de module qui fabrique un morceau de page publique passe par `core/modules/budget.ts` :

| Ce que le module fabrique | Délai | Si le délai est dépassé |
|---|---|---|
| une **section d'accueil**, un **emplacement** (`slots`), le **filtre** de texte, la **page** du module, la **pastille de nouveauté**, un **overlay** | **8 s** | l'élément est omis (page de module et overlay : 404 sobre) ; la page se termine normalement |
| un **service** d'un autre module (`ctx.api.services.call` / `callAll`) ou un **sujet** collecté (`ctx.api.topics.collect`), appelé PENDANT une page publique | **6 s** (un quart de moins que la section qui le contient) | l'appel rend `{ ok: false, reason: "failed" }` (`callAll` : `error: "failed"`) ; la section peut afficher son repli. C'est le **fournisseur** qui est nommé dans le journal |
| un **appel réseau** du module par `ctx.api.net.request`, PENDANT une page publique | le délai demandé (8 s par défaut), **jamais plus que le temps restant de la page** moins 0,5 s (`remainingBudgetMs()`) | l'appel rend `{ ok: false, error: "timeout" }` ; s'il ne reste rien, sans même appeler le réseau. Le module affiche les dernières données connues |
| les boutons de l'en-tête (`social.link`), le flux RSS (`feed.item`) : le cœur collecte lui-même | **8 s** par fournisseur | ce fournisseur est ignoré, les autres comptent |

**Ce qui n'est PAS limité** : l'administration, les tâches planifiées (5 minutes), les routes `/m/<instance>/…`, MCP. Un service appelé hors d'une page publique peut durer.
**Ce qui n'est pas masqué** : une exception levée par un module est journalisée comme avant (`[modules] … failed on section …`), le délai n'y change rien.

Le journal (`journalctl`) : **une ligne par épisode**, jamais une par visite.
- `[modules] La section « Nouveautés » du module exemple (instance exemple) n'a pas répondu en 8 s ; elle est ignorée pour cette page.` (rappel au plus toutes les heures si cela dure) ;
- `… est lente : 3,4 s pour répondre (seuil : 3 s) ; passé 8 s, elle est ignorée pour cette page.` (au plus une fois par heure et par élément : le coupable est nommé AVANT qu'il ne bloque) ;
- `… répond de nouveau.` à la fin de l'épisode.

Tant qu'un élément est bloqué, les visites suivantes ne l'attendent plus (il est omis aussitôt) ; une seule visite à la fois le retente, après une pause de 16 s. Sans cela chaque personne attendrait 8 s et chaque visite laisserait une attente de plus en mémoire.
**Réinitialisation automatique** : un même élément qui dépasse le délai **3 épisodes de suite** (une tentative qui échoue = un épisode) fait **recharger le code du module** (même mécanisme que « Réinstaller » : `forgetModule` + `bumpImportStamp` ; depuis le cœur 0.2.13 le rechargement part d'une copie neuve de tout le dossier du module, voisins compris : voir `docs/MODULES.md`, « Mise à jour sûre »), au plus **une fois par heure et par module**. Instances, réglages, données et entrées ne sont pas touchés ; seul l'état gardé en mémoire par le module (caches, promesses « en cours ») repart de zéro. Ligne : `[modules] Le module X est resté sans réponse 3 fois de suite : il est réinitialisé (…)`.

Côté technique : variable d'environnement facultative `CURIOSA_SECTION_TIMEOUT_MS` (100 à 120000, 8000 par défaut ; le seuil « lent », l'appel interne et la pause en découlent). La personne qui gère le site n'a rien à régler. Fichiers : `core/deadline.ts` (course contre l'horloge), `core/modules/budget.ts` (la borne, le périmètre « page publique »), `stallTracker.ts` (une ligne par épisode, pause, réinitialisation ; pure, testée avec une horloge factice), `stallMessages.ts` (les phrases).

## Ce que le cœur lit pour les modules (hors services)

`ctx.api.site()`, `ctx.api.brand()`, `ctx.api.adminTheme()` (l'apparence de l'administration pour les pages secrètes des modules, `src/core/adminTheme.ts`), `ctx.api.instances.list()`, `ctx.api.entries.list()` : lecture seule, pour que les modules
s'articulent avec le reste du site. Ce ne sont pas des services (ils exposent le site, pas un mécanisme).

**`ctx.api.brand()`** — l'identité visuelle : nom, accroche, présentation, logo, email de contact, palette (couleurs nommées et leur
rôle, traduits), police. C'est **la même source** (`src/core/brand.ts`, même `buildPalette`) que celle du rendu réel du site : ce que
l'administrateur règle dans *Réglages* (Identité, Apparence) est stocké une seule fois dans le cœur. Un module qui *montre* l'identité
(le **kit presse**) ne la copie ni ne la stocke : il la lit. Changer le thème du site change donc le kit presse, sans rien refaire.

## Rôles et droits : une fonctionnalité du cœur (0.2.0)

Ce n'est pas un service : les modules n'y écrivent rien. Le cœur tient les rôles (`Role`, `UserRole`, `src/core/auth/roles.ts`), le catalogue des droits
(`src/core/auth/rights.ts` : droits `core:` et droits déclarés par les modules dans `rights`, préfixés `<module>:` par le cœur) et la règle d'accès
(`src/core/auth/access.ts` : `can()`, `isOwner()`, `accessGate`). Un module lit seulement `ctx.can("<droit local>")` dans l'administration, et peut protéger une
`adminAction` par `{ right, run }` (décision : `src/core/modules/adminActionAccess.ts`). Voir [MODULES.md](MODULES.md) (« Droits ») et [SECURITE.md](SECURITE.md).

## Balayage de conversion au démarrage : une fonctionnalité du cœur (0.2.0)

Ce n'est pas un service : aucun module ne l'appelle. `register()` (`src/instrumentation.ts`) attend `runLegacySweep()` (`src/core/modules/legacySweep.ts`) avant que
Next serve une requête : migrations de données en attente (une instance à la fois),
valeurs vides des réglages hérités effacées, puis marqueur `core.legacyCleared`. Délai dur de 20 s, aucune attente réseau, idempotent et reprenable. Le rapport
(`legacyReport.ts`) est en lecture seule : page d'admin *Entretien* et outil MCP `maintenance_legacy`. Les modules « éteints » (avant la 0.1.20) et la conversion des lignes `bundled` / `builtin` ne sont plus faits au démarrage (`upgrade.json` exige la 0.2.0, dont le démarrage les a faits). Une ligne héritée qui resterait n'est plus convertie : la personne propriétaire la retire (données gardées ou effacées, puis réinstallation depuis le catalogue) ou la « garde telle quelle » (`legacyDismiss.ts`, réglage `core.legacyDismissed`, 50 au plus) ; une ligne gardée ne retient plus le marqueur `core.legacyCleared`, qui peut donc être posé quand le seul reste est un module retiré ou gardé par la personne propriétaire. La page est classée en trois états par `legacyUpkeep.ts` (`upkeepRows`) : « à faire » (une action utile : relance, choix pour un module venu des premières versions), « gardé par prudence » (copies de sécurité de `legacyCollections`, réglages masqués ou sans effet, reprises à venir : rien à faire, jamais supprimés par le cœur) et « terminé » ; le menu d'administration (entrée « Entretien », droit `core:updates`) en montre la pastille (`legacyUpkeepSummary`, mémoire de 15 s) et l'outil MCP le champ `upkeep`. `legacyStatus()` donne le message unique de la page (jamais « terminée » avec des éléments à faire) ; le bandeau de l'admin (`LegacyBanner`) se cache sur cette page. Les réglages hérités d'un module (`legacySettings`)
passent par `ctx.legacy` (`legacySettings.ts`) : jamais affichés, jamais journalisés. Voir [MODULES.md](MODULES.md) (« Réglages hérités et plancher »).

## Téléchargements et fichiers de l'administration : une fonctionnalité du cœur (0.2.0)

Ce n'est pas un service : un module déclare `adminDownloads` (un générateur de texte) ou un champ `kind: "file"`, et le cœur fait le reste. Deux routes authentifiées sous
`/api/admin/modules/[instance]/` (`download/[name]` et `action/[action]`, code dans `src/core/modules/adminTransfer.ts` et `adminTransferHandlers.ts`) appliquent le droit, l'audit, les limites
(512 Mo, 10 min, 5 Mo par fichier) et les en-têtes sûrs. Les routes de modules `/m/…` restent publiques : rien de privé n'y passe. Voir [MODULES.md](MODULES.md) et [SECURITE.md](SECURITE.md).

## Sauvegarde et catalogue : des fonctionnalités du cœur

- **Sauvegarde** (`core/backup/`, [BACKUP.md](BACKUP.md)) : un fichier chiffré (format OpenSSL, mot de passe choisi à chaque sauvegarde)
  contenant tout ce qui est à vous, **lisible sans le framework**. Elle collecte les données des modules installés
  (stockage, réglages, fichiers lisibles via `backup.readable`) et, à la restauration, réinstalle les modules depuis le catalogue.
- **Catalogue** (`core/modules/catalogue.ts`) : la liste des modules vérifiés — publiés par les dépôts reconnus, listés dans `catalogue/index.json` du dépôt `curiosa-extras` (le seul que le cœur connaît par défaut) — un fichier **lu sur le réseau à l'exécution**, qui ne suit pas le rythme des versions (le cœur n'embarque ni module ni copie de la liste ; `MODULES_INDEX_URL` pour un index supplémentaire). Un dépôt git **personnel** reste
  installable, mais signalé « non vérifié » et soumis à confirmation explicite.
- **Fiche d'une extension** (`core/modules/readme.ts`, `rawRead.ts`, `ficheCache.ts`) : copie sur disque d'abord, lecture directe d'un fichier par requête (`raw.githubusercontent.com`) ensuite, clonage temporaire seulement en dernier recours. La copie vit dans `DATA_DIR/cache/catalogue/` (50 Mo, 200 fiches, 2 versions par module, nettoyage à l'écriture, aucun minuteur) ; elle ne contient que les fichiers lus pour les fiches ouvertes. On la vide avec « Actualiser » (page Ajouter) ou en supprimant ce dossier. Détail : [MODULES.md](MODULES.md), « Visuels de la fiche ».

## Le flux RSS : une fonctionnalité du cœur

`/feed.xml` (tout le site) et `/feed/<instance>.xml` (une instance), `?lang=` pour la langue. Le cœur (`core/feeds.ts`) lit les données
des modules sans les connaître : le sujet `core.entry` (entrées publiées de toute instance à contenu qui propose ses entrées) et le
sujet `feed.item` (tout module peut en fournir : `provides: [{ "topic": "feed.item" }]` et `exports["feed.item"]` renvoyant
`{ title, url, summary?, publishedAt?, id? }`). Chaque instance apporte ses **50 dernières entrées** (`latestEntries`, triées par date par la base : jamais de lecture complète) et le flux garde les 50 plus récentes de l'ensemble. Le résultat est **déterministe** : tri par date décroissante puis par adresse, date de
construction = élément le plus récent (jamais l'heure courante), adresses `javascript:` écartées. Les pages du site annoncent le flux
dans `<head>` ; aucun module n'est nécessaire.

**S'abonner à une partie seulement.** Chaque élément porte des *rubriques* :
- des rubriques **partagées** (`announcement`, `concert`…) : ce sont les étiquettes des entrées et les `topics` que les modules proposent via `feed.item`. **Plusieurs modules peuvent publier sur la même rubrique** : s'abonner à `announcement` rassemble les annonces du blog, de l'agenda, etc. ;
- `@<instance>` (`@blog`) : tout ce qu'une instance publie. Le `@` est réservé au cœur, un module ne peut pas l'usurper.

`/feed.xml?topics=announcement,@videos` renvoie les éléments de l'une OU l'autre ; `/feed/<instance>.xml?topics=announcement` limite une rubrique à une instance.
Le catalogue de ce qu'on peut suivre (nom lisible, nombre d'éléments, instances qui l'alimentent) est sur `/feed/topics.json`.
Une rubrique inconnue est ignorée ; si toutes le sont, la réponse est 404 (une faute de frappe ne donne pas un flux vide en silence).

## La recherche dans le site : une fonctionnalité du cœur (après la 0.6.2)

`/search` (et `/<langue>/search`) : la recherche des **personnes qui visitent**. Distincte de la recherche de l'administration (`core/adminkit/search.ts`, réservée à l'équipe). Code : `src/core/search/` ; page : `src/app/(site)/search/page.tsx` + `components/site/SearchView.tsx` ; champ : `components/site/SearchForm.tsx`, posé dans la région `tools` de l'en-tête (ou le pied de page, ou nulle part) selon le réglage.

**Principes.** Sans JavaScript (formulaire GET `?q=`, aucun script ajouté au site public). « Vitrine sans état » : aucun journal des recherches, aucun cookie posé par la recherche, aucune statistique de requêtes, aucun service tiers, aucun minuteur. Le texte cherché n'est jamais écrit ni journalisé. Tout ce qui est affiché (titre, extrait, saisie) passe par React : jamais de HTML construit à la main, la mise en évidence est une pièce `mark` autour de segments de texte.

**Ce qui est cherché.** Uniquement du PUBLIC : les entrées publiées dont la date est atteinte, non expirées, des instances à contenu dont la **page publique existe** (`hasPublicPage`), dans la langue de la personne qui visite avec le repli de langue de l'instance ; plus les éléments `feed.item` que des modules proposent déjà au flux RSS (titre et résumé). Jamais un brouillon, une publication programmée, une entrée expirée, une instance sans page. Les instances à lien externe (`clickAction: "external"`) mènent à leur lien (http/https seulement). Les recherches propres aux modules (annuaire, agenda, vidéos, carte, boîte à idées, FAQ) restent telles quelles : leurs filtres (catégorie, date, lieu) n'ont pas de sens dans une recherche générale ; un module y apparaît seulement en fournissant `feed.item`, comme pour le flux. Une personne peut écarter des types de contenu dans les réglages.

**Texte et classement** (`search/text.ts`, `search/rank.ts`, purs). Insensible à la casse et aux accents : le repli (`fold`) ne change jamais la longueur du texte, donc la mise en évidence et l'extrait gardent les accents d'origine. La recherche est un `indexOf` sur des mots (jamais une expression régulière construite avec la saisie). Un résultat répond si CHAQUE mot saisi est trouvé (titre, résumé, étiquettes ou début du texte) ; rang 0 : tous les mots dans le titre ; rang 1 : chaque mot dans le titre ou le résumé ; rang 2 : il faut aussi le texte ; à rang égal le plus récent d'abord, puis le titre, puis l'identifiant (ordre déterministe). **Le site d'abord** : avant ce classement, les résultats « du site » passent devant les résultats « externes ». Est « du site » une fiche issue des entrées de contenu du cœur (`core.entry`, même si l'instance mène à un lien) ou un élément `feed.item` dont l'adresse est relative ou sur le même nom de domaine que `SITE_URL` (`www.` et port ignorés, `isOwnAddress`). Est « externe » un élément à adresse absolue vers un autre domaine (YouTube, réseaux…), **sous-domaines compris** : `boutique.monsite.be` peut être un service à part, seul le nom de domaine exact compte. Chaque groupe garde l'ordre ci-dessus ; le plafond de 200 résultats coupe d'abord les externes ; compteurs, pages et type affiché sous chaque résultat sont inchangés. Pas de titre de groupe ni de réglage : la pastille du type (« YouTube »…) suffit à dire où mène le lien. Un type lisible (« Page », « Article ») est le **nom de l'instance** dans la langue de la personne qui visite.

**L'index** (`search/index.ts`). Construit à la demande, en mémoire (sur `globalThis`), jamais écrit : titre, résumé et étiquettes, et les 3 000 premiers caractères du corps, sous forme pliée. Invalidé par une **signature du contenu** (nombre et dernière modification des entrées publiées, de leurs traductions et des instances : trois agrégats, rien de lu en entier) à chaque recherche, et de toute façon après 60 secondes (publication programmée, expiration, modules). Un seul calcul à la fois par langue. **Plafonds** : 4 000 fiches d'entrées par langue (les plus récentes d'abord ; le dépassement est dit sur la page), 500 éléments de modules (200 par module, 1,5 s accordées aux modules, sinon la recherche se fait sans eux et l'index n'est gardé que 10 s), titre 200, résumé 600, corps 3 000 caractères par fiche (≈ 12 Mo de texte au plus par langue), 4 langues en mémoire, lecture de la base par tranches de 250. Testés dans `tests/core/search-service.test.mjs` (4 300 entrées).

**Requête et réponse.** 100 caractères, 6 mots, 40 caractères par mot (le reste est ignoré et la page le dit) ; contrôles et guillemets séparent les mots ; `?q=` répété : le premier. Résultats parcourables : 200 au plus, 5 à 50 par page (10 par défaut), `?page=` invalide ramené dans les bornes. La page de résultats est `noindex, follow` (balise et `X-Robots-Tag` dans `next.config.mjs`), dynamique donc `Cache-Control: private, no-store` (Next) : aucun cache partagé ne garde une recherche. Une page de Next ne sait répondre qu'en 200 ou 404 : une limite atteinte est un message sur la page (200), pas un 429.

**Limite de débit** (`search/limit.ts`). 30 recherches par minute et par visiteur, 600 pour tout le site, par l'empreinte `visitorFingerprint("core.search", requête, "q")` (celle de `ctx.api.visitor.fingerprint` : condensé salé non réversible, sel au hasard en mémoire renouvelé chaque jour). Compteurs en mémoire du processus, une minute, 2 000 au plus, oubliés à la recherche suivante (aucun minuteur). Un champ vide ne compte pas.

**Réglages** (page *Réglages du site*, onglet « Recherche »). `search.enabled` (**vrai par défaut** : la recherche est utile sans rien régler ; un seul interrupteur la coupe, et la page répond alors 404 comme avant), `search.placement` (`header` par défaut, `footer`, `none`), `search.perPage` (5 à 50, 10 par défaut), `search.exclude` (clés d'instances écartées ; une instance nouvelle est donc cherchée d'office). `/search` est un chemin **réservé** (`RESERVED_PATHS`) : aucune instance ni lien court ne peut le prendre. Le JSON-LD du site ajoute la `SearchAction` de schema.org quand la recherche est active ; la page `/privacy` ajoute une courte section.

**Habillage.** Pièces `search` (le formulaire, `data-variant="tool|page"`) et `mark` (le terme mis en évidence), plus les pièces communes (`input`, `button`, `list`, `list-item`, `heading`, `link`, `badge`, `prose`, `notice`, `pagination`). Voir [SKINS.md](SKINS.md) §9.2.

## Liens courts (redirections) : une fonctionnalité du cœur

`/<nom>` envoie vers une adresse saisie dans l'administration (« Raccourcis de liens » en mode simple, « Redirections » en mode avancé). Le module « Liens courts » imaginé à part a été abandonné : tout son travail vit ici, sans doublon.

- **Règles en un seul endroit** : `src/core/redirects.ts` (création, modification, nom proposé, liste, CSV, résolution publique). L'écran et les outils MCP passent tous par là.
- **QR code** (`src/core/redirectQr.ts`, bibliothèque `qrcode` du cœur, même que `ctx.api.qr`) : noir sur blanc plein, zone de silence de 4 modules, niveau M (Q en option avancée), SVG en un tracé avec `<title>` et `aria-label`, PNG « grand » (au moins 1 500 px, modules entiers). Il encode l'adresse COMPLÈTE du lien (`SITE_URL` + `/<nom>`), jamais la destination : **le nom d'un lien ne change donc jamais** (et si le domaine change, l'ancien domaine redirigé par `LEGACY_HOSTS` garde les QR imprimés valables : voir [MIGRER-DOMAINE.md](MIGRER-DOMAINE.md)) (aucune fonction de modification ne l'accepte) et la destination se change sans réimprimer. Routes d'administration (équipe connectée, rôle éditeur) : `GET /api/admin/redirects/<id>/qr?fmt=svg|png&level=m|q&dl=1` et `GET /api/admin/redirects/export` (CSV, cellules neutralisées contre les formules). Un bandeau prévient quand `SITE_URL` est une adresse locale.
- **Date de fin** (`Redirect.expiresAt`, instant exact) : saisie en jour (« jusqu'à la fin de ce jour ») et, en avancé, en heure, dans le **fuseau du site** (`site.timezone`, réglage avancé ; à défaut celui du serveur). Les changements d'heure sont gérés (`src/core/siteTime.ts` : une heure sautée avance, une heure doublée prend la première). Passée la date, le lien répond **410** avec une page autonome aux couleurs du site (`redirectGone.ts`, message personnalisable `endMessage`, lien vers l'accueil, `Cache-Control: no-store`). Une page de Next ne sait pas répondre 410 : le **proxy** (`src/proxy.ts`) détourne vers `/api/redirect-gone` les chemins que la **porte** `redirectGate.ts` dit terminés. La porte est une carte en mémoire (chemin → fin, 2 000 au plus, relue au plus toutes les 30 s et à chaque modification), précise à la milliseconde, bornée à 1,5 s dans le proxy. « Réactiver » retire la date.
- **Désactivé = inexistant** : seul un lien actif réclame le chemin ; un lien désactivé répond exactement comme un nom inconnu (même 404, même repli vers une instance montée à la racine). Un lien terminé ne lit jamais sa destination.
- **Liste des agents non humains** (`src/core/agents.ts`, `classifyAgent` : `person` | `search` | `ai` | `preview` | `tool`) : une seule pour les liens courts (`isHumanVisit`) et les statistiques de pages (`stats.ts`, qui compte les robots dans `VisitDaily` genre `bot`, clé = catégorie, sans rien garder d'eux).
- **Statistiques** (`src/core/redirectStats.ts`, table `RedirectDay` : redirection, jour, nombre) : aujourd'hui, 7 jours, 30 jours, total (`Redirect.hits`, toujours cohérent), graphique en barres avec phrase et tableau. Sans cookie, sans adresse IP, sans provenance. Ne comptent pas : robots, aperçus de messagerie, scripts, agent vide, préchargements, personnes connectées à l'administration. Écritures **coalescées en mémoire**, vidées par paquets de 200 au plus, jamais dans le chemin de la redirection, **sans minuteur** (le vidage part au passage suivant si le dernier a plus de 5 s, ou à la lecture des chiffres) ; 500 compteurs en attente au plus (le reste est abandonné) ; une base en panne ne casse rien. Détail gardé 120 jours (le total garde tout). Un arrêt du serveur peut perdre les quelques secondes en attente. Les chiffres par jour ne sont pas dans la sauvegarde (comme les statistiques de visite) ; le total, la date de fin et le message le sont.
- **Mode simple** : coller une adresse (tolérante : guillemets, ponctuation finale, `https://` manquant), le cœur propose un nom lisible (titre de l'entrée liée, sinon fin de l'adresse, sinon site visé, sinon nom du site ; jamais réservé ni pris : `-2`, `-3`), puis la fiche affiche QR, « Copier » et « Tester le lien » (le test d'une personne connectée n'est pas compté). Liste de 50 par page avec recherche littérale (`%` et `_` ne sont pas des jokers), export CSV, désactivation sans suppression, suppression avec confirmation en clair. **Mode avancé** : sous-niveaux (`promo/ete`), lien suivant une entrée, 301/308, niveau Q, heure de fin.
- **Total par destination** (`src/core/redirectDestination.ts`, `redirectGroups.ts`, vue « Par destination » de l'administration, outil MCP `redirects_summary`) : les liens dont la destination est la même sont additionnés. Comparaison normalisée (`destinationKey`) : `http`/`https`, `www.`, casse du domaine, point final du domaine, port par défaut, barre finale et ordre des paramètres sont ignorés, ainsi que les paramètres de suivi (`utm_*`, `fbclid`, `gclid`, `igsh`, `si`…) ; le chemin (avec sa casse), les autres paramètres et le fragment comptent. Aucun stockage nouveau : lecture de `Redirect` et `RedirectDay`. Bornes : 200 liens lus (les plus visités), 30 jours, lectures par tranches de 50, 50 destinations montrées. Classement : total, puis 30 jours. L'outil est séparé de `redirects_stats` parce qu'il répond par une liste classée (une forme de réponse par outil) et que chaque outil est accordé séparément.
- **Compter les clics sur mes liens** (`src/core/redirectMeasure.ts`, réglage `redirects.measureLinks`, désactivé par défaut, modifiable par l'administration) : le cœur réécrit l'adresse des boutons qu'il produit lui-même (menu et liens d'extension du menu, réseaux de l'en-tête, lien secondaire et bouton de l'en-tête, listes de contenus dont le clic ouvre une adresse) vers le chemin du lien court ACTIF de même destination (même comparaison que ci-dessus). Jamais pour un lien désactivé, terminé (vérifié au rendu) ou supprimé ; jamais pour `mailto:`, `javascript:`, `data:`, un chemin du site ou une adresse du site (donc jamais de chaîne) ; le plus ancien lien est choisi quand il y en a plusieurs. La carte (2 000 liens au plus : chemin et date de fin) est relue au plus toutes les 30 secondes et aussitôt à chaque changement, sans minuteur. Hors périmètre : les boutons écrits par les extensions dans leurs propres pages et emplacements (elles utilisent `ctx.api.links.measured(url)`), le contenu Markdown des pages, et le pied de page du cœur (aucun lien sortant).
- **Adresse courte gérée par une extension** (`src/core/managedRedirects.ts`, clé de manifeste `shortLink`, colonne `Redirect.managedBy`) : une extension DEMANDE une adresse (« /discord »), le cœur la crée seulement si le nom est libre, la garde d'accord avec les réglages de l'extension et la retire avec l'option, l'instance ou le module ; il ne touche jamais un lien créé par une personne (nom pris = conflit signalé, rien de créé). Un lien géré se voit avec une pastille d'origine dans *Raccourcis de liens*, renvoie vers les réglages de l'extension et ne se modifie ni ne se supprime à la main (ni par MCP). Aucun minuteur : la mise en accord a lieu aux écritures listées dans MODULES.md. Elle ne change pas la réécriture des boutons : l'en-tête passe par ce lien seulement si « Compter les clics sur mes liens » est activé.
- **Bornes** : 2 000 liens, nom 80 caractères, adresse 2 000, message 300, pages de 50, export 2 000 lignes.
- **Données** : migration additive `20261022090000_redirections_2` (colonnes `expiresAt`, `endMessage`, table `RedirectDay`), testée sur la copie d'une base d'avant. Tests : `tests/core/redirections-*.test.mjs`.

## Faire évoluer la base (migrations du cœur)

La base évolue par migrations Prisma (`prisma/migrations/`), appliquées automatiquement par la mise à jour (`prisma migrate deploy`, après une copie de sécurité de la base ; retour arrière complet en cas d'échec).

Règles, **à partir de la première version publiée** :

- **Une migration livrée ne se modifie jamais.** `npm run migrations:freeze` (à lancer à chaque sortie, avant d'étiqueter `vX.Y.Z`) enregistre leur empreinte dans `prisma/migrations/frozen.json` ; un test échoue si l'une d'elles change.
- **Préférer les changements additifs** (nouvelle table, nouvelle colonne avec valeur par défaut). Pour renommer ou transformer, écrire la transformation des données **dans le SQL de la migration** (`INSERT … SELECT`, `UPDATE`) : elle s'exécute chez chacun, sur ses données.
- **Les sauvegardes suivent** : chacune note la version du schéma (`schemaVersion` dans `backup.json`). Restaurer une sauvegarde plus ancienne ignore les colonnes disparues et laisse les nouvelles à leur défaut ; si une migration change le *sens* d'une donnée, ajouter en même temps une étape dans `schemaUpgrades` (`src/core/backup/schema.ts`). Une sauvegarde plus récente que la base est refusée (« mettez d'abord le framework à jour »).
- Les données **des modules** ont leur propre mécanisme (`dataVersion` + `migrations`, voir `MODULES.md`).

## Référencement : une fonctionnalité du cœur

Voir aussi [GEO.md](GEO.md) (être cité par les IA, expliqué pour la personne propriétaire du site).

- **`robots.txt`** distingue deux familles de robots IA, deux réglages (Réglages › Confidentialité) : les robots d'**entraînement** (GPTBot, ClaudeBot, CCBot, Google-Extended…, bloqués par défaut) et les robots de **réponse** (OAI-SearchBot, ChatGPT-User, Claude-User, PerplexityBot…, autorisés par défaut : ils lisent une page pour répondre à une question et la citent). Jamais un moteur de recherche classique. Les listes sont dans `src/core/seo.ts` (`AI_TRAINING_BOTS`, `AI_ANSWER_BOTS`), à revoir à chaque version.
  **Règle de compatibilité** (`resolveAiBlocking`) : un réglage propre à une famille (`seo.blockAiTraining`, `seo.blockAiAnswers`), s'il est enregistré, l'emporte ; sinon l'ancien réglage unique `seo.blockAiBots`, **s'il a été enregistré**, s'applique aux deux familles (vrai : les deux bloquées ; faux : aucune) ; sinon (jamais touché) : entraînement bloqué, réponse autorisée. Enregistrer le formulaire des réglages écrit les deux nouveaux choix et retire l'ancien. Seuls les vrais booléens comptent.
- **`/llms.txt`** (`seo.llmsTxt`, activé par défaut) : titre, citation, puis des sections de liens (Pages, Dernières publications, Ailleurs, Optional), par langue (`/llms.txt` = langue principale, `/<langue>/llms.txt` pour les autres). Construit uniquement à partir de données publiques : réglages d'identité, pages et entrées publiées, éléments du sujet `feed.item`, liens `social.link` ; jamais d'e-mail ni de brouillon. 40 Ko, 120 liens au plus ; mis en cache 5 minutes. Code : `src/core/llms.ts`.
- **Données structurées** : chaque page porte un JSON-LD (`Organization` ou `Person` selon le réglage *Ce site est celui d'…*, `WebSite`, `sameAs` = liens `social.link` en https, dédoublonnés, 10 au plus) ; les pages à chemin ajoutent un `BreadcrumbList`. Un module ajoute les siennes par le slot `layout.head` avec `ctx.api.seo.jsonLd(…)` (voir [CREATE-A-MODULE.md](CREATE-A-MODULE.md)).
- **Plan du site** (`src/core/sitemap.ts`) : un seul fichier jusqu'à 50 000 adresses ; au-delà, pages fixes + entrées les plus récentes, erreur journalisée une fois, bandeau dans la page d'admin ci-dessous. Pas de `generateSitemaps` en v2. (0.2.14) Un module qui déclare `sitemapFromPage` y ajoute les chemins de sa page (`PageResult.sitemap`, 50 au plus, sous le préfixe de son instance, validés dans `src/core/modules/pageMeta.ts` ; lecture par `pageDeclarations.ts`, gardée 60 s) et peut s'en retirer avec `robots: "noindex"` ; `llms.txt` suit la même règle. Un module qui ne le demande jamais n'est jamais lu pour cela.
- **Métadonnées** : `canonical`, `hreflang` (dont `x-default`), Open Graph et carte Twitter cohérents, `lastmod` du plan du site quand une date de publication existe, flux RSS annoncé, `lang` de la page.
- **Page d'admin « Visibilité dans les réponses des IA »** (`/admin/ai-visibility`, `src/core/aiVisibility.ts`) : une liste de contrôles « fait / à faire » avec un bouton *Corriger* ; elle appelle en interne les fonctions de `robots.txt`, du plan du site et de `llms.txt` (aucun réseau) et n'affiche aucune note chiffrée.

## Contrôle du contenu (Santé de mon site) : une fonctionnalité du cœur

Extension de l'Entretien du cœur, pas un module : `src/core/maintenance/content/` lit la base **directement** (par paquets, 5 000 entrées au plus) et alimente la page d'administration *Santé de mon site*, `maintenance_diagnose` (en `info` seulement), l'audit, une ligne sobre du tableau de bord et les outils `maintenance_content_check[_run]`. Les visites de liens externes ne partent qu'à la demande, par paquets suivis par `OperationProgress`, avec les gardes `fetchTargetProblem` (`core/host.ts`) / `addressIsPrivate` (`core/url.ts`) et une connexion qui ne va qu'aux adresses vérifiées (`content/net.ts`). Voir [SANTE-DU-SITE.md](SANTE-DU-SITE.md).

## Liens des réseaux sociaux : `rel`, `referrerPolicy`, `target` (0.2.13)

Le cœur construit lui-même chaque lien d'icône de l'en-tête (`loadSocialLinks`, `src/core/social.ts` ; rendu dans `Header.tsx`). Un module qui fournit `social.link` peut déclarer par bouton `rel`, `referrerPolicy` et `target` ; le cœur les nettoie (`cleanSocialRel`, `cleanSocialReferrerPolicy`, `cleanSocialTarget`) contre des listes fermées et renvoie toujours `rel`, `referrerPolicy` (ou `null`) et `target` valides. Une valeur invalide est ignorée sans écarter le bouton (défaut : `noopener noreferrer`, pas de `referrerpolicy`, `_blank`) ; aucun autre attribut d'un module n'atteint le HTML et le filtre d'adresse (`isSafeExternalUrl`) s'applique d'abord. Pour cela le schéma du sujet accepte un type interne `any` (sujets du cœur uniquement, absent du manifeste) : la valeur passe telle quelle, le consommateur la vérifie. Détail du contrat : [MODULES.md](MODULES.md#réseaux-sociaux).

## Ce que le cœur ne fait pas

- Il ne cite **aucun module par son identifiant**. L'assistant de première installation propose les modules que suggère
  le Catalogue (`catalogue/suggested.json`, tenu par le dépôt de modules), les profils de départ (`catalogue/profiles.json`, même dépôt) et lit leurs manifestes (`onboarding.home`, `onboarding.sample`,
  `onboarding.collectsLinks`, `content.templates`) au lieu de connaître « blog » ou « hero ».
- Il ne contient aucune fonctionnalité de sponsor, de partenaire, d'overlay… Les cartes de sponsors, les fiches de partenaires, le
  labyrinthe sont des modules ; le cœur ne fournit que de quoi les faire (QR, stockage, sujets, MCP, formulaires d'admin).

## Ajouter un service

1. Créer `src/core/services/<nom>.ts` (ou un dossier), générique, sans import de module ni de contenu.
2. L'ajouter au catalogue `src/core/services/index.ts` et à la table ci-dessus.
3. L'exposer dans `ctx.api` (`src/core/modules/api.ts`), section « SERVICES », et dans le type `ModuleApi` (`modules/types.ts`).
4. Déclarer ses imports autorisés dans `tests/architecture.test.mjs`.

## Ajouter une fonctionnalité

Écrire un module (voir [MODULES.md](MODULES.md)). Si une fonctionnalité semble réclamer une modification du cœur, c'est souvent qu'il
manque un *service* générique : on ajoute le service, pas la fonctionnalité.

## Travail long sans bloquer le serveur : une règle du cœur (0.2.0)

Ce n'est pas un service. Le serveur ne fait qu'une chose à la fois dans son fil principal : tout calcul long y retarde TOUTES les requêtes. Règles : (1) le chiffrement d'une
sauvegarde (PBKDF2 600 000 itérations) et la compression (gzip niveau 9) passent par les versions asynchrones de Node (pool de threads) : `encryptBackupAsync`,
`decryptBackupAsync` (`src/core/backup/crypto.ts`), `createTarGzAsync`, `readTarGzAsync` (`tar.ts`), `openBackupAsync`, `parseBackupAsync` (`restore.ts`) ; les versions synchrones
restent pour les outils et les tests, avec les mêmes octets ; (2) le travail restant est découpé en petites étapes (`src/core/backup/steps.ts` : `runAsync` rend la main à la boucle
d'événements toutes les 8 ms) ; (3) les lectures d'entrées avec `limit` (accueil, `ctx.api.entries.list`, sujet `core.entry`) sont triées et tronquées par la base (`listEntries`, 200 au
plus, `MAX_LIST_LIMIT`) ; (4) un module en erreur de chargement n'écrit sa pile qu'une fois par module et par raison, puis un compteur toutes les 10 minutes
(`src/core/modules/loadLog.ts`, sans minuteur). `tests/core/backup-async.test.mjs` mesure qu'un minuteur de 10 ms n'est jamais retardé de plus de 200 ms pendant l'export et la
restauration de 20 000 enregistrements.

## Retour visuel des actions : une fonctionnalité du cœur (0.2.1)

Toute action de l'administration qui prend du temps montre qu'elle travaille ; celles dont le cœur connaît les étapes montrent une vraie progression. Ce n'est pas un service de module : c'est le cœur qui l'offre, et les modules n'ont rien à faire (leurs boutons et formulaires d'administration en profitent d'office).

**Suivi d'opération** (`src/core/operations/`, un service du cœur, en mémoire du processus) :
- `tracker.ts` : une opération a un identifiant, un type (`install`, `module-update`, `modules-update`, `module-reinstall`, `backup`, `restore`), des **étapes nommées** annoncées par le code (`opStep("download")`…), éventuellement un élément en cours (`opUnit(2, 5, "Agenda")` : « module 2 sur 5 »), un état et une erreur lisible. `runOperation` lance le travail **côté serveur** (il continue si l'onglet se ferme) ; un second lancement avec la **même clé** (`install:monmodule`) **rejoint** l'opération en cours au lieu d'en lancer une autre.
- Bornes : 40 opérations au plus, une opération finie est oubliée au bout de 10 minutes, une opération « en cours » depuis plus de 2 heures est déclarée perdue, rejoindre une opération attend au plus 30 minutes. Aucun minuteur : le ménage se fait à chaque appel. L'état est rangé sur `globalThis` (actions serveur et routes n'ont pas le même exemplaire du module).
- Honnêteté : sans étapes connues, pas de fraction (barre indéterminée) ; une étape inconnue du type d'opération est ignorée. Aucune donnée sensible : jamais de secret, jeton ni chemin disque (`safeText` les retire des erreurs) ; la clé d'une sauvegarde dépend d'une empreinte salée du mot de passe, qui ne sort jamais du processus.
- `coreUpdate.ts` : la mise à jour **du site** n'est pas en mémoire (le site redémarre en route) : son avancement est lu dans le fichier d'état écrit par `scripts/update-lib.mjs` (étapes : copie de sécurité, téléchargement, vérification, copie des fichiers, mise à niveau des données, redémarrage, attente).
- `run.ts` : `trackOperation(user, spec, fn, judge)`, à appeler par une action **après** son contrôle de droits (les droits ne changent pas).

**Lecture** : `GET /api/admin/operations/<id>` (lecture seule, jamais en cache). Le suivi d'une personne n'est lisible que par elle ou par une personne propriétaire ; inconnu, oublié ou interdit donnent la même réponse (404). `core-update` : propriétaire seulement. Le navigateur choisit l'identifiant de l'opération qu'il lance (`_op` dans un formulaire, argument d'une action) et ne lit **que pendant cette opération** : première lecture après 0,5 s, puis 0,7 s qui grandit jusqu'à 3 s, arrêt à la fin, pause quand l'onglet est caché, abandon après 45 minutes. Si le suivi est perdu, la barre devient indéterminée ; pendant le redémarrage du site elle attend `/api/health` (au plus 5 minutes) puis relit l'état.

**Boutons** (`src/components/admin/`) : `PendingButton` (bouton d'un formulaire, `useFormStatus`), `AnimatedActionButton` (action lancée par un clic, avec `track` pour la barre), `ConfirmButton`, `ActionForm` (`pendingLabel`, `track`) : inactif dès le clic, état « en cours » après 120 ms (rouet, `aria-busy`, `aria-live="polite"`), largeur stable, cible de 44 px, « Terminé » à la fin, immobile sous `prefers-reduced-motion`. Les textes sont `progress.*` (français et anglais), donnés par `ProgressLabelsProvider`.

**Erreurs par champ** : une action renvoie `errors: { champ: "message" }` (clés `items.2.href` pour une ligne d'un éditeur répétable). `FieldErrors.tsx` place chaque message sous son champ (contour rouge, `aria-invalid`, `aria-describedby`), défile et donne le focus au premier, et l'efface dès que le champ change. `error` reste le bandeau des erreurs qui ne concernent aucun champ. `normalizeLinkInput` (`src/core/url.ts`) comprend les adresses écrites à la main avant de les valider.

## Pages de module en onglets : une fonctionnalité du cœur (0.2.2)

Ce n'est pas un service : aucun module ne l'appelle. La page d'une instance (`InstanceView.tsx`, en page entière ou dans la fenêtre d'Extensions) est rangée en onglets
**Utiliser · Réglages · [onglets du module] · Sources · Général**, pour tous les modules. Le classement est une logique pure (`src/core/modules/tabs.ts` : `planTabs`,
`settingTab`, `visibleTabs`, `initialTab`, `tabIssues`) partagée par le manifeste (`tabs`, `settings[].tab`, validés par `manifest.ts`), la page et l'action
`saveInstanceSettings` (champ `__tab` : n'écrit que les réglages de cet onglet). Côté navigateur, `PageTabs.tsx` (motif WAI-ARIA, `?tab=` dans l'adresse, rangée collée
et défilante sur mobile) lit l'état des formulaires (`data-dirty` posé par `ActionForm`, `aria-invalid` posé par `FieldErrors`) pour le point « modifié » / « erreur »
et la bascule vers un onglet caché en erreur ; `reveal.ts` permet à un lien (« Il reste à renseigner ») d'ouvrir l'onglet d'un champ. La barre « Enregistrer »
collante reste celle d'`ActionForm` : une seule pour toute la page. Droits inchangés : un rôle qui n'a que `<module>:open` ne voit que l'onglet Utiliser.
Voir [MODULES.md](MODULES.md) (« Onglets de la page d'admin »).

## Menu du site : une fonctionnalité du cœur (cœur 0.6.1)

Ce n'est pas un service : aucun module ne l'appelle. Le menu de l'en-tête public est **composé par la personne** ; le cœur n'y ajoute plus rien tout seul.

**Modèle** (`src/core/menu.ts`, logique pure). Le réglage `nav.menu` vaut `{ "version": 1, "items": [...] }`. Un élément a une `kind` : `system` (page du cœur : accueil, confidentialité), `instance` (la page d'une instance de module : une par instance qui a une page propre), `entry` (une entrée de contenu publiée), `redirect` (un raccourci de lien), `link` (lien libre : `href` + libellés) ou `group` (sous-menu qui n'est qu'un titre). Les quatre premières sont des **références** (`ref` : clé, id d'instance, d'entrée ou de redirection) relues à chaque affichage : renommer une page ou changer son adresse met le menu à jour ; une page supprimée, dépubliée, désactivée ou dont le module ne tourne plus **disparaît du menu sans erreur** (ses sous-éléments remontent d'un niveau). `label` (par langue) est obligatoire pour un lien libre et un sous-menu, facultatif pour une référence (il remplace alors le nom d'origine, langue par langue).
**Plafonds** : deux niveaux, **8 éléments par sous-menu, 40 au total** (parents compris), libellés de 80 caractères. Le niveau principal n'a pas de plafond propre (un menu de 9 à 40 éléments d'avant reste valable). Le serveur refuse au-delà, sous l'élément concerné (`errors["items.N"]`) ou en erreur générale pour le total ; la lecture d'un réglage trafiqué le tronque à 40.

**Règle par défaut** (`src/core/modules/menuEligibility.ts`) : une instance **peut** entrer au menu si elle a une page publique (`hasPage`, chemin non vide) et n'est pas une simple source OBS (`isOverlayManifest` : type `overlay`, ou permission `overlay` sans `page` ni `sections` depuis 0.2.6 ; le même repère que `menuPlacement.ts`, qui range les instances dans le menu d'**administration** : « Extensions seulement » pour un overlay). Elle n'y entre **jamais** toute seule : un module installé, ajouté ou restauré n'apparaît pas au menu tant que la personne ne l'y met pas (liste « Pages qui ne sont pas dans le menu », bouton « Ajouter » ; ou la case « Afficher dans le menu de mon site » de l'instance). Un module peut **suggérer** (`suggestInMenu`, sinon `content.showInNav`) : sa page passe en premier dans cette liste, avec « Suggérée par l'extension ». Seul **l'assistant de départ d'un nouveau site** retient les suggestions (option `menu: "suggested"` de `createInstance`) : c'est le menu de départ, le site n'en a pas d'autre.

**Migration** (`src/core/menuStore.ts`, `ensureMenuMigrated`, idempotente, jamais destructive). Au démarrage (`instrumentation.ts`, après le balayage de conversion) et avant toute création d'instance, l'ancien état est figé dans `nav.menu` : d'abord les instances `showInNav` qui ont une page (ordre `navOrder`), puis les entrées de l'ancien réglage `nav.custom` (une adresse qui est une page publiée de la racine devient une `entry` qui garde son libellé). Un site existant montre donc **exactement** le même menu. `nav.custom` et la colonne `ModuleInstance.showInNav` restent en base, intacts (plus lus par l'en-tête) : revenir à une version plus ancienne rend l'ancien menu. Tant que `nav.menu` n'existe pas (sauvegarde d'un site plus ancien restaurée), l'en-tête reconstruit l'ancien état en mémoire, sans rien écrire. Un `nav.menu` illisible est traité comme absent.

**Catalogue et recherche** (`src/core/menuCatalog.ts`, action `searchMenu`, réservée à l'administration) : quatre groupes — pages du site, pages des extensions, contenus publiés (langue par défaut du site), raccourcis actifs. Accents et majuscules ignorés (`foldText`, tous les mots doivent se trouver). **Jamais tout en mémoire** : pages de 12, requête de 80 caractères au plus ; les contenus et les raccourcis sont lus **par paquets de 250** (`scanMatches`) jusqu'à 12 résultats ou 1 500 lignes regardées, avec un repère de reprise validé (« Voir plus »). Les actions du menu et du sélecteur n'écrivent rien tant qu'on n'a pas enregistré (barre d'enregistrement du cœur).

**Éditeur de menu** (`NavEditor.tsx`, `NavPicker.tsx`, `src/core/menuTree.ts`) : tout se fait par boutons — Monter, Descendre, « Mettre dans « … » » (l'élément du dessus devient son parent), « Sortir de « … » », Retirer ; cibles de 44 px, gestes annoncés (`aria-live`), focus conservé sur l'élément déplacé ; pas de glisser-déposer (facultatif, non fait). Les erreurs vont sous le champ (`items.2.href`, `items.1.items.0.label`) ou sous l'élément. En mode simple : noms, adresses, ordre ; le mode avancé ajoute l'identifiant technique des éléments.

**En-tête public** (`SiteNav.tsx`). Une liste de liens ordinaires : les sous-éléments sont de vrais liens dans le HTML (visibles sans JavaScript grâce à une feuille `<noscript>`). Avec JavaScript : un bouton flèche à côté du parent (`aria-expanded`, `aria-controls`) — Entrée/Espace ; ↓ sur le parent ouvre, ↑ ↓ Début Fin dans le sous-menu, Échap ferme et rend le focus, Tab hors du menu ferme ; au toucher un premier toucher sur un parent qui a une page ouvre, un second suit le lien ; à la souris le survol ouvre (CSS pur). Sur petit écran le menu tient dans un panneau (bouton « Menu »). Aucun minuteur, mouvement réduit respecté. Le menu de disposition « minimal » reprend les mêmes liens en liste imbriquée.

**Sauvegarde, export, MCP.** `nav.menu` est un réglage : il part dans `data/settings.json` de la sauvegarde et revient à la restauration (les identifiants d'instances, d'entrées et de raccourcis sont conservés, donc les références restent valables). Le menu n'est **pas** exposé aux assistants (MCP) : aucun outil ne le lit ni ne l'écrit dans cette version.
