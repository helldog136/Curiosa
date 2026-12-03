# Sécurité de la connexion

Ce que fait Curiosa pour protéger l'espace de gestion, et comment vous dépanner en cas de blocage.

## Essais ratés : des blocages qui ne sont jamais définitifs

Après **5 mots de passe faux de suite**, la connexion est bloquée **1 heure**. Après 5 erreurs de plus, **3 heures**, puis 5, 8, 13, 21, 34, 55 et 89 heures (la suite de Fibonacci, plafonnée). Le message dit toujours à quelle heure on peut revenir : une personne maladroite retrouve toujours son accès.

- Le blocage vaut pour l'**adresse IP** (tous les comptes) et pour l'**adresse e-mail** (même si elle n'existe pas : on ne révèle rien sur les comptes).
- Un inconnu ne peut pas enfermer la personne propriétaire dehors : le blocage d'un e-mail **ne s'applique pas depuis une adresse d'où cette personne s'est déjà connectée ces 30 derniers jours**.
- Une connexion réussie remet les compteurs à zéro ; sans aucune erreur pendant 7 jours, les paliers retombent aussi.
- Tout est gardé **en base** : redémarrer le site ne débloque personne. Chaque blocage est inscrit dans le journal d'audit.
- La personne propriétaire peut **débloquer** quelqu'un depuis *Équipe* (le message « Bloqué jusqu'à… » et le bouton *Débloquer* apparaissent à côté de son e-mail).

### Derrière un reverse proxy

L'adresse de la personne qui visite est lue dans l'en-tête `X-Forwarded-For`, **à la fin** : c'est l'entrée que **votre proxy** ajoute (voir la configuration nginx du [README](../README.md#installation-manuelle-avancé)). Le début de l'en-tête vient de la personne qui visite et peut être inventé, il est ignoré. Si plusieurs proxys se suivent devant le site, indiquez leur nombre avec `CURIOSA_TRUSTED_PROXIES` (1 par défaut). Une adresse IPv6 compte pour tout son réseau /64.

Cette règle est la **seule** : le comptage des visites (`/api/hit`) la suit depuis la 0.2.6, et les modules n'ont pas à la réimplémenter. Ils demandent `ctx.api.visitor.fingerprint(request, portée)` : une empreinte salée (HMAC-SHA-256, sel au hasard gardé en mémoire seulement, renouvelé chaque jour, propre au module et à la portée) qui ne permet pas de retrouver l'adresse. Le cœur ne garde rien par personne. Un module qui lit lui-même `X-Forwarded-For` prendrait la première entrée, que la personne qui visite écrit.

## Double vérification (code à usage unique)

Chacun peut l'activer dans **Mon compte → Double vérification** : on scanne un QR code avec une application d'authentification (Google Authenticator, Authy, 1Password…), puis on confirme avec le code affiché. Ensuite, la connexion se fait en deux temps : mot de passe, puis code à 6 chiffres.

- **8 codes de secours** sont donnés à l'activation (une seule fois) : chacun ne sert qu'une fois si le téléphone est perdu. On peut en générer de nouveaux (mot de passe demandé), ce qui annule les anciens.
- Un code ne sert **jamais deux fois**, même dans ses 30 secondes de validité. Un mauvais code compte comme un mot de passe raté : il alimente les mêmes blocages.
- Le mot de passe seul n'ouvre **jamais** un compte protégé, y compris en s'adressant directement à l'API d'authentification.
- Désactiver demande le mot de passe **et** un code.
- La personne propriétaire peut **exiger la double vérification de toute l'équipe** (page *Équipe*), à condition de l'avoir activée elle-même ; chaque personne la configure alors à sa prochaine visite. Il peut aussi **réinitialiser** celle d'un collègue qui a perdu son téléphone et ses codes.
- Le secret est gardé dans la base (comme le reste de vos données) : protégez-la et ses sauvegardes, qui sont chiffrées.

## Clés d'accès (passkeys)

La méthode la plus sûre : on se connecte avec l'**empreinte, le visage, le code de l'appareil** ou une clé de sécurité (YubiKey), **sans mot de passe ni code**. À enregistrer dans **Mon compte → Clés d'accès** (une par appareil, dix au plus ; le mot de passe est redemandé pour en ajouter ou en retirer). Sur la page de connexion, le bouton *Se connecter avec une clé d'accès* n'exige aucun e-mail.

- Le site ne garde que la **clé publique** ; la clé privée ne quitte jamais l'appareil. Une clé n'est valable que pour **le domaine du site** : un faux site ne peut pas s'en servir.
- La vérification de la personne (empreinte, code…) est **exigée** : une clé d'accès vaut les deux facteurs à elle seule, elle n'est donc pas suivie du code de la double vérification.
- Le mot de passe reste possible à côté (avec son code si la double vérification est activée) : une clé d'accès s'ajoute, elle ne remplace rien d'office.
- Les clés d'accès comptent pour l'exigence de double vérification de l'équipe.
- **Le domaine compte** : réglez `SITE_URL` dans `.env` avec l'adresse définitive du site. Si elle change, les clés d'accès déjà enregistrées ne fonctionnent plus (le mot de passe, lui, continue) et il faut les recréer.
- **Changer de domaine** perd toutes les clés d'accès (chaque personne les recrée) : voir [MIGRER-DOMAINE.md](MIGRER-DOMAINE.md).
- Une personne propriétaire qui perd l'accès à ses appareils se dépanne en SSH (voir plus bas) : la commande `reset-2fa` retire aussi ses clés d'accès. Pour un collègue, *Équipe → Réinitialiser sa double vérification et ses clés d'accès*.

## Ancien domaine : `LEGACY_HOSTS` (modèle de menace)

`LEGACY_HOSTS` fait répondre une redirection permanente aux requêtes GET et HEAD dont l'en-tête `Host` est un ancien domaine (voir [MIGRER-DOMAINE.md](MIGRER-DOMAINE.md)). La cible est **toujours** `SITE_URL` : aucun paramètre, chemin ni en-tête de la requête ne la choisit (pas de redirection ouverte, testé avec des chemins `//autre.site`, `/\autre.site`, `%2f%2f`, des retours à la ligne). Seul `Host` est lu, jamais `X-Forwarded-Host`, `Origin` ni `Referer`. Jamais pour `/api/*` ni les retours de connexion d'un service tiers, jamais pour un POST. Liste bornée à 10 noms valides ; un nom invalide ou celui du site est ignoré. La réponse est `Cache-Control: private` avec `Vary: Host`. La page *Adresse du site* est réservée au rôle administration en mode avancé : elle ne montre aucun secret (les jetons des assistants et les adresses d'overlay sont comptés, pas affichés) et sa recherche de l'ancien domaine ne rend que des emplacements, sans valeur. Les contrôles de « Après le changement » n'appellent que `SITE_URL` et `LEGACY_HOSTS`, sans suivre de redirection, en refusant les adresses privées ou locales.

## Robots IA et llms.txt

`robots.txt` exclut toujours `/admin`, `/api` et `/m/` pour tous les robots ; il ne protège de rien (un robot malhonnête l'ignore) : la protection d'une page privée est son authentification, jamais `robots.txt`. `/llms.txt` est généré à partir des seules données publiques (aucune adresse e-mail, aucun brouillon, aucune page non publiée), borné à 40 Ko et 120 liens ; les liens des réseaux sociaux n'y figurent qu'en `https`. Les JSON-LD des modules passent par `ctx.api.seo.jsonLd` : bornés, `</script>` échappé, jamais exécutés comme du code. Voir [GEO.md](GEO.md).

## Assistants IA (MCP) : deux façons de s'authentifier

Un assistant se connecte à `/api/mcp` avec un **jeton** (`vit_…`, créé par la personne propriétaire, affiché une seule fois, seul son hash est gardé). Deux modes :

- **En-tête (par défaut, recommandé)** : `Authorization: Bearer vit_…`. Le jeton ne figure ni dans l'adresse ni dans les journaux du serveur web. C'est ce qu'utilisent Claude Code, Cursor, VS Code, Windsurf, MCP Inspector et les scripts.
- **Adresse secrète (option par jeton, désactivée par défaut)** : `{SITE_URL}/api/mcp/<jeton>`, pour les clients qui ne savent saisir qu'une adresse (les « connecteurs personnalisés » de claude.ai). **L'adresse EST le mot de passe** : elle apparaît dans les journaux de votre serveur web ou de votre proxy (nginx…), elle ne doit pas être partagée, et si elle fuit il faut **révoquer le jeton**. Seule la personne propriétaire peut l'autoriser (à la création du jeton, ou ensuite sur la page du jeton) ; l'adresse complète n'est montrée qu'à la création. Un jeton qui n'a pas l'option est refusé par adresse, même s'il est valide en en-tête.

Garde-fous communs : droits réglés jeton par jeton et action par action, relus à chaque requête ; 120 requêtes par minute et par jeton ; révocation immédiate (elle retire aussi l'option d'adresse). Garde-fous propres à l'adresse : un jeton inconnu, mal formé, révoqué ou non autorisé par adresse reçoit **la même réponse** (404) ; le jeton n'est jamais écrit dans le journal d'audit (qui note seulement « connexion par adresse activée/désactivée » avec le nom du jeton), ni dans les erreurs ; les réponses portent `Cache-Control: no-store` et `Referrer-Policy: no-referrer`. Si vous activez l'option, évitez de journaliser les chemins des requêtes `/api/mcp/` dans votre proxy (le serveur de développement `next dev` les affiche aussi dans son terminal ; le serveur de production ne journalise pas les requêtes).

### Les assistants IA dans la page Équipe (cœur 0.6.1)
La page Équipe montre les assistants IA dans le même tableau que les personnes, mais **la présentation seule est unifiée** : un assistant reste un accès (plafond lecture/écriture, actions accordées une à une), sans rôle, sans mot de passe ni double vérification. Les lignes d'assistant, le formulaire d'ajout et le retrait ne sont affichés qu'à qui détient `core:mcp.tokens` (personne propriétaire, coordination technique) ; l'administration voit l'Équipe comme avant, sans assistant. Chaque action (ajout, retrait, droits) revérifie ce droit côté serveur. Le tableau n'affiche jamais de jeton, d'empreinte ni d'adresse de connexion (le secret n'existe qu'une fois, à la création). Retirer l'accès reste immédiat et confirmé. La dernière activité vient du Journal central (origine « assistant »), sans nouveau minuteur.

## Maintenance par IA : modèle de menace

Le serveur MCP du cœur propose des outils de **maintenance** (`maintenance_…`, voir [MAINTENANCE-IA.md](MAINTENANCE-IA.md)) pour qu'une IA surveille le site et l'entretienne. Ce sont des outils du cœur, pas d'un module, au même format que les autres (annotations `readOnlyHint` / `destructiveHint`, `default`, accès jeton par jeton, relus à chaque requête).

**Ce que chaque niveau permet, et ce qui le borne**

| Niveau | Permet | Défaut | Borne |
|---|---|---|---|
| 1 : lecture | état, santé, modules, mises à jour, diagnostic, audit, **catalogue des modules et fiche d'un module** (`maintenance_catalog_list/get`) | actif **seulement** pour un jeton « Maintenance » (désactivé pour tout autre jeton) | lecture seule ; sorties masquées et bornées |
| 2 : sans risque | revérifier, copie de la base sur le serveur, réinstaller un module (données gardées), relancer une instance, vérifier le contenu du site (visites de liens bornées), **lire et régler les réglages d'une instance** (`maintenance_module_settings`, `_configure`, `_configure_advanced`) | désactivé | accordé action par action ; verrou ; 12 actions par heure et par jeton ; jamais un secret ; les réglages avancés ont leur outil à part |
| 3 : à risque (`destructive`) | **installer un module du catalogue**, mises à jour du cœur et des modules, désinstallation | désactivé, **jamais** `default: true` | **validation humaine par défaut** ; versions stables seulement ; revérification à l'exécution |

Il n'y a **volontairement pas** d'outil de restauration : elle remplace tout le site et demande le mot de passe de la sauvegarde. Jamais exposés : secrets, mots de passe, jetons, variables d'environnement, contenu des sauvegardes, réglages de sécurité, comptes, gestion des jetons, fichiers arbitraires, commandes arbitraires. Un jeton « Maintenance » n'a **que** ces outils : les actions des modules y sont désactivées par défaut, y compris celles qu'un module ajouterait plus tard (`access.ts`, `MAINTENANCE_PROFILE`).

**Menaces et réponses**

- *IA compromise ou manipulée (injection de consignes dans un texte qu'elle lit)* : au pire elle peut **demander**. Avec la validation humaine, le niveau 3 se limite à une demande en attente que seul le **propriétaire connecté** peut approuver (les rôles Administration et Rédaction n'ont pas ce droit) ; l'approbation ne s'applique qu'à ce qui est décrit dans la demande, en langage simple. Les niveaux 1 et 2 ne peuvent rien détruire ni rien exfiltrer : pas de secret dans les sorties, la copie de la base n'est ni lisible ni téléchargeable par l'API, et la file est bornée (5 demandes par jeton, 12 actions par heure).
- *Jeton volé* : mêmes limites que ci-dessus (c'est le pire cas d'une IA compromise), et la personne propriétaire le **révoque** en un clic ; l'exécution directe, elle, doit avoir été choisie **explicitement** pour ce jeton, avec un avertissement : ne l'activez que pour une IA de confiance. La connexion par adresse secrète reste désactivée par défaut.
- *Demande forgée* : une demande n'existe que créée par un outil appelé avec un jeton qui en a le droit ; elle est liée à ce jeton (une IA ne relit que les siennes). Son contenu (le « plan » : versions de départ et d'arrivée) est figé à la création, puis **revérifié au moment d'exécuter** ; une demande dont la cible a changé n'est pas exécutée. Une demande ne s'approuve **qu'une fois** (passage atomique « en attente → en cours »), expire au bout de **24 heures**, et une demande refusée ou expirée ne s'exécute jamais, même si on tente de l'approuver ensuite.
- *Mise à jour vers un code non éprouvé* : le cœur **n'exécute jamais** de mise à jour demandée par une IA vers une version candidate (`X.Y.Z-rc.N`) ou un instantané `dev-…`, quel que soit le canal du site (un site sur le canal des candidates peut être mis à jour à la main par l'administrateur, jamais par l'IA), et jamais de rétrogradation. Une candidate n'a pas fini d'être éprouvée : si elle est défaillante, une mise à jour automatisée sans regard humain étendrait le dégât. `core_update` ne vise que la plus haute release **stable**, `startUpdate(…, { stableOnly })` le refuse une seconde fois en dernier recours, et un module n'est mis à jour que s'il suit des étiquettes stables `vX.Y.Z` (pas une branche, pas un commit, pas une préversion). Un module qui exige un cœur plus récent est refusé.
- *Fuite par les sorties* : tout texte venu d'ailleurs (journaux, erreurs, adresses de dépôt, notes de version, détails d'audit) passe par un masquage de secrets (jetons `vit_…`, clés, mots de passe, adresses avec jeton, longues suites opaques) et des bornes de taille. Il n'y a pas de lecture libre des journaux du serveur : seulement la fin du journal de mise à jour, filtrée, et les erreurs des instances.
- *Installer du code à la place de la personne propriétaire* : `maintenance_module_install` ne prend qu'un **identifiant du catalogue officiel** (jamais une adresse : pas de SSRF, pas de dépôt choisi par l'IA ; l'index supplémentaire non vérifié et les dépôts personnels sont refusés, `confirmExtra` n'est jamais passé). Il crée **toujours une demande**, même pour un jeton en exécution directe (aucune classification « module sans danger » n'existe dans le modèle ; le réglage direct vaut pour les mises à jour et désinstallations). La demande fige la version et la liste des modules qui viendront avec (jamais installés en cachette) ; l'approbation relit tout et refuse si l'un a changé. L'installation passe par `installFromCatalogue` comme l'admin (étiquette épinglée, identifiant relu, cœur minimal, annulation en bloc). Toutes les lectures du catalogue passent par le client existant (hôtes permis, 15 min de cache, attente bornée à 20 s).
- *Réglages lus ou posés par l'IA* : un réglage `secret` n'est **jamais** lu (seulement « renseigné ») ni écrit (refus avec le chemin de l'écran d'admin) ; les adresses sont montrées sans identifiant, requête ni ancre ; la valeur de chaque réglage passe par le masquage des secrets ; seuls les réglages déclarés par le manifeste sont touchés (ni droits, ni rôles, ni nom, menu ou chemin public) ; la validation est celle de l'admin, tout est contrôlé avant d'écrire ; 20 réglages au plus par appel ; l'ancienne et la nouvelle valeur (hors secrets) sont dans le journal d'audit. Les réglages « avancés » exigent l'outil `maintenance_module_configure_advanced`, que la personne propriétaire accorde à part.
- *Fausse sécurité* : toute action de niveau 2 ou 3 est inscrite au journal d'audit (`mcp.maintenance.<outil>` : nom du jeton, paramètres sans secret, résultat) ; les décisions humaines aussi (`approve`, `deny`). Les adresses e-mail des humains ne sont jamais données à l'IA.
- *Avertissement* : la personne propriétaire est avertie dans l'admin (pastille, tableau de bord) et, si elle le choisit, par le service e-mail du cœur, sans secret dans le message.

## Contrôle du contenu : visites de liens sortants

Le cœur visite lui-même des adresses venues du contenu (liens d'un texte, du menu, des raccourcis) : c'est une porte d'entrée classique pour sonder le réseau interne (SSRF). Les réponses, dans `src/core/maintenance/content/` et `src/core/url.ts` :

- *Adresse interne ou piégée* : refusée **avant toute résolution** (`fetchTargetProblem`, `src/core/host.ts`) : autre schéma, identifiants, port ≠ 443, adresse numérique sous toute écriture, noms `localhost` / `.local` / `.lan` / `.internal` / sans point. Idem à **chaque redirection** (5 au plus, une boucle est coupée).
- *Nom qui mène à une adresse privée, et rebinding* : le nom est résolu **une fois** ; une seule adresse privée, locale ou réservée (`addressIsPrivate`) refuse tout le nom. La connexion est ouverte avec un `lookup` qui ne rend que les adresses vérifiées : pas de seconde résolution, un nom non vérifié n'est jamais contacté (fail closed). Le certificat reste celui du nom.
- *Marteler un site* : 200 liens par vérification, 25 par site, jamais deux visites de suite sur le même site, 250 ms entre visites, HEAD puis GET de 2 Ko, délai de 6 s par demande, et un site qui répond « trop de demandes » n'est plus contacté. Le disjoncteur du client réseau du cœur s'applique.
- *Visites non voulues* : jamais en arrière-plan ni planifiées ; un clic dans l'administration (ou l'outil `maintenance_content_check_run`, niveau 2, accordé jeton par jeton) ; un seul passage à la fois.
- *Fuite* : le rapport ne garde ni paramètres, ni fragments, ni identifiants d'adresse ; les outils de l'assistant IA ne donnent que le **nom** du site visité, sans secret. Le lien « Corriger » est choisi dans une liste fermée d'écrans d'administration (aucune redirection ouverte, même si le rapport gardé était modifié).

## Réinstaller un module (propriétaire seulement)

Remettre le code d'un module à neuf (*Modules › le module › Maintenance*) exécute du code côté serveur : l'action est réservée au **propriétaire**, avec confirmation dans la page. Elle ne reprend que la source du module (le dépôt du catalogue ou le dépôt git déjà connu, mêmes règles d'hôtes que l'installation), **n'accorde jamais de nouvelle permission** (refus, il faut passer par la mise à jour), met l'ancien dossier de côté et le rétablit au moindre échec, et est inscrite au journal (`module.reinstall`, sans adresse ni secret).

### Contrôle de chargement avant de basculer (0.2.13)

Installer, mettre à jour ou réinstaller un module commence par **essayer de charger son nouveau code** (`src/core/modules/loadCheck.ts`) : d'abord dans un processus Node à part, puis dans le site depuis une copie neuve. Un code qui ne se charge pas est refusé et l'ancienne version reste (ou rien n'est installé) ; la raison est journalisée (une ligne, jamais de pile), inscrite à l'audit (`module.update.blocked`, acteur `system`) et gardée pour la personne propriétaire et l'assistant. Ce que cela protège : un module qui, mis à jour, devient « impossible à charger » ne prive plus le site de son ancienne version. Ce que cela **ne protège pas** : le processus de contrôle **exécute** le code du module (comme le fera le site) avec les droits du serveur ; il n'a ni la base, ni les secrets, ni l'environnement du site (seulement `PATH`), mais ce n'est **pas un bac à sable** (il peut écrire sur le disque, ouvrir le réseau). La confiance se décide avant, par le catalogue vérifié ou la case « je fais confiance » (voir `docs/MODULES.md`, « Sécurité : à lire avant d'installer »). Les copies de chargement (`<DATA_DIR>/modules-run/<pid>/…`) ne contiennent que les fichiers du module (jamais `.git`) et sont effacées au redémarrage.

## Installer d'office : seulement l'officiel, seulement ce qui est exigé

- **Origine** : une entrée du catalogue vaut `official` (dépôt du catalogue ou sa dernière copie reçue) ou `extra` (index supplémentaire `MODULES_INDEX_URL`). Une entrée `extra` n'est **jamais** installée ni mise à jour d'office (cascade de dépendances, graine, restauration d'un fournisseur manquant) : le manque est signalé (raison « extra »). Elle ne s'installe que par la personne propriétaire, après l'avertissement « non vérifié par le catalogue officiel » et une case cochée (`confirmExtra`, revérifié côté serveur). À service égal, l'officiel passe toujours avant. Seule exception : restaurer une sauvegarde remet un module `extra` que la personne propriétaire avait déjà installé (la personne confirme la restauration).
- **Besoin facultatif** (`requires[].optional`) : jamais installé d'office, ne retient pas son fournisseur.
- **Bloc `suggestInstall`** : seul un clic de la **personne propriétaire** installe (action serveur `installSuggested`, rôle propriétaire exigé, puis revérifiés : l'instance existe, son module déclare le service dans `requires`, l'entrée du catalogue offre bien ce service en version suffisante, est compatible, et une entrée `extra` porte la case cochée). Une personne du rôle Administration ou Rédaction lit seulement « Demandez à la personne propriétaire… ». `ctx.api` n'expose aucune installation : ni un service, ni une tâche, ni une migration, ni le MCP ne peuvent en déclencher. Audit : `module.install.suggested` (module, service, origine ; jamais de secret). La lecture du catalogue pendant le rendu est bornée à 2 s.
- **Mise à jour** : aucune migration de données tant qu'un `requires` dur de la nouvelle version manque ; sinon tout est défait (fichiers, ligne du module, modules apportés par la cascade) et les données restent intactes.

## Module qui sème une instance (modèle de menace)

Pendant la migration de données d'un module, il peut demander au cœur de créer une instance d'**un autre** module avec des réglages initiaux (`ctx.seedInstance`, voir [MODULES.md](MODULES.md#migrations--faire-évoluer-ses-données)). Un module ne peut toujours ni lire ni écrire les réglages ou les instances d'un autre ; ce que le cœur autorise est étroit :

- *Module malveillant qui sème n'importe où* : refusé. La cible doit être déclarée dans `seeds` du manifeste **et** être reliée au module : offrir un service que le module `requires`, ou fournir un sujet qu'il `consumes`. Une mise à jour qui ajoute `seeds` ne contourne rien : la cible n'est qu'un fournisseur dont le module dépend déjà (ou dépendrait, s'il est installé) ou dont il lit déjà les sujets, et l'installation reste celle du catalogue (modules du catalogue reconnus et compatibles seulement, jamais un dépôt personnel).
- *Écraser ou lire une instance existante* : impossible. Le semis crée toujours une instance **neuve** ; il n'y a aucune lecture. Un module cible en instance unique déjà instancié refuse.
- *Semer en boucle (spam d'instances)* : une graine (`seedKey`) ne sème qu'une fois par instance semeuse, la marque est hors de portée du module ; l'API n'existe que pendant sa migration (une fois par version de données), pour 3 cibles au plus.
- *Réglage détourné* : les réglages sont validés par le manifeste du **module cible** avec les règles de l'admin (adresses `http(s)`, nombres, choix, couleurs) ; une clé inconnue refuse tout. Un secret n'apparaît ni dans le message d'erreur, ni dans le journal d'audit, ni dans les journaux du serveur.
- *Effacer les réglages d'autrui* : `ctx.clearSetting` ne touche que les réglages **déclarés par le module lui-même**, pour **sa propre** instance, et seulement après un semis abouti ; tout revient si la migration échoue.
- *Échec à mi-chemin* : l'instance créée, la marque et le module cible installé pour l'occasion sont retirés ; l'instance semeuse est remise à l'écart (« Réessayer ») ; le journal ne garde rien d'un semis défait.
- *Traces* : `module.seed` (semeur → cible : clé de l'instance créée), jamais de valeur. Limite connue : un secret semé est stocké comme tous les réglages de l'instance (dans la base, donc dans ses sauvegardes chiffrées) ; un module cible malveillant pourrait le lire, comme n'importe quelle instance de lui — c'est pourquoi on ne sème que chez un module dont on dépend et que l'administrateur a choisi d'installer.

## Réglages hérités et balayage du démarrage (0.2.0)

- Un réglage déclaré dans `legacySettings` n'est **jamais affiché** (ni en mode simple, ni en mode avancé : il n'est pas dans `settings`). Seul le module de l'instance le lit, par `ctx.legacy.get` ; la valeur reste en mémoire.
- `ctx.legacy.clear` n'efface que **sa** clé déclarée ; l'audit (`module.legacy.clear`) dit le module et la clé, jamais la valeur. Une clé non déclarée lève une erreur sans valeur.
- Le rapport d'héritage (page *Entretien*, propriétaire seulement ; outil MCP `maintenance_legacy`, lecture) donne des nombres et des noms de clés, **jamais** une valeur, même masquée. Le journal du balayage (`[legacy]`) ne contient que des nombres.
- Le balayage du démarrage n'utilise pas le réseau et ne dure pas plus de 20 secondes : il ne peut ni bloquer le site, ni être déclenché par une personne qui visite. « Relancer » est réservé à la personne propriétaire.
- Une sauvegarde chiffrée contient ces valeurs (comme tous les réglages) pour pouvoir les restaurer ; le résumé lisible de la sauvegarde ne cite aucun réglage d'instance.

## Sessions

Une session dure **14 jours au plus**. Elle se coupe aussi à tout moment :
- **Mon compte → Appareils connectés → En cas de perte ou de prêt d'un appareil → Déconnecter tous mes appareils** (à faire si vous avez perdu un téléphone ou prêté un ordinateur) ;
- **changer son mot de passe** coupe toutes les sessions ouvertes et demande de se reconnecter ;
- la personne propriétaire peut **couper les sessions** de quelqu'un depuis *Équipe*.

### Mot de passe temporaire (propriétaire seulement)

Dans *Équipe → Actions sensibles → Définir un mot de passe temporaire*, la personne propriétaire peut remplacer le mot de passe d'une personne des rôles Administration ou Rédaction (jamais le sien, qui se change dans *Mon compte*, ni celui d'un autre propriétaire). Le rôle est vérifié par le serveur, pas seulement par l'interface.

- Par défaut le site **génère** un mot de passe de 16 caractères lisibles (sans `0/O` ni `1/l/I`), affiché **une seule fois** avec un bouton *Copier* ; la personne propriétaire peut aussi en choisir un (10 caractères au moins). Le mot de passe n'est ni enregistré en clair, ni écrit dans le journal d'audit, ni envoyé par e-mail, ni placé dans l'adresse ou un cookie.
- Toutes les sessions ouvertes de la personne sont coupées. Le journal note *qui*, *pour qui* et *quand* (`user.password.reset`). Si l'e-mail du site est réglé, la personne reçoit un courrier (sans le mot de passe) ; sinon, rien n'est envoyé et la personne propriétaire la prévient elle-même. L'action est limitée en débit (10 par quart d'heure, 5 par heure pour une même personne).
- **La prochaine connexion réussie, quel que soit le moyen** (mot de passe, mot de passe + code, clé d'accès), mène uniquement à la page « Choisissez votre mot de passe » : aucune page, action ni route d'administration ne s'ouvre avant (seule la déconnexion reste possible). Le nouveau mot de passe doit faire 10 caractères au moins et différer du temporaire ; ensuite le drapeau est levé, les *autres* sessions sont coupées, la session en cours continue (journal : `user.password.chosen`).
- La double vérification et les clés d'accès **restent en place** : réinitialiser le mot de passe ne les retire pas (c'est une autre action).
- Les **jetons des assistants IA (MCP)** appartiennent au site, pas à la session de la personne : ils restent valables et ne sont pas touchés. Si un compte est compromis, révoquez aussi les jetons concernés dans *Assistants IA*.

## Rôles et droits (0.2.0)

Une personne a **un ou plusieurs rôles** ; elle peut faire tout ce que l'un d'eux permet (union des droits).

- **Rôles prédéfinis**, non modifiables, du plus haut au plus bas : *Propriétaire* (tout ; la première personne, intouchable), *Coordination technique* (0.4.0, voir ci-dessous),
  *Administration* (tout sauf ce qui est réservé : équipe, rôles, sauvegardes, mises à jour, installation de modules, jetons des assistants IA, sécurité),
  *Rédaction* (écrire, modifier et publier les contenus). Ils sont créés au démarrage (`src/core/auth/roles.ts`, idempotent) ; chaque personne reçoit celui de son niveau.
- **Rôles personnalisés** (*Équipe → Rôles*, **propriétaire et coordination technique** : droit `core:roles`) : un nom, une phrase, des cases à cocher par module en mots simples
  (« Contacts : voir les e-mails »). Sur la fiche d'une personne, des **puces cumulables** (Rédaction + Modérateur) et l'aperçu « Ce que cette personne peut faire ».
- **Droits** : ceux du cœur (`core:entries.edit`, `core:entries.publish`) et ceux des modules, toujours **préfixés par le cœur** (`<module>:<droit>`) : un module ne peut
  ni déclarer ni tester le droit d'un autre. `<module>:open` ouvre la page d'un module (Administration : oui ; Rédaction : non, comme avant).
- **Jamais proposés** dans un rôle (et refusés par le serveur s'ils arrivent dans un formulaire forgé) : `core:team`, `core:roles`, `core:backup`, `core:updates`,
  `core:modules.install`, `core:mcp.tokens`, `core:security`. Ils ne s'obtiennent que par le **niveau** (propriétaire, coordination technique), jamais par un rôle personnalisé.

### Le Coordination technique (0.4.0)

Une personne peut installer Curiosa pour elle ou son organisation et confier toute l'administration à un tiers : *Équipe → Ajouter → Coordination technique*.
Hiérarchie : **propriétaire > coordination technique > Administration > Rédaction**. La première personne reste TOUJOURS la personne propriétaire.

**Droits** : une seule table, `LEVEL_RESERVED` dans `src/core/auth/rights.ts` (décision de la personne propriétaire ; pour la changer, modifier cette ligne, les pages, actions et tests suivent).
La coordination technique a tous les droits du rôle Administration (dont les droits de module `default.admin !== false`, y compris les droits `sensitive` déclarés par défaut pour l'Administration), plus
**les sept droits réservés** : `core:updates`, `core:modules.install`, `core:backup`, `core:mcp.tokens`, `core:security`, `core:team`, `core:roles`. Là où une page exigeait « propriétaire » pour une
opération technique, elle exige désormais le droit (`adminCtx({ right })`, `can`) : mises à jour et restauration du site, modules et skins (installer, mettre à jour, retirer), sauvegardes
(page et routes HTTP), assistants IA (jetons, droits, validation des demandes de maintenance), journal d'audit, « exiger la double vérification », suivi des opérations longues, rôles et équipe.

**Ce qui reste à la personne propriétaire SEULE** (inventaire) : son compte (modifier, rétrograder, supprimer, mot de passe temporaire, sessions, double vérification, déblocage) ; nommer, modifier, rétrograder, supprimer ou
réinitialiser un compte de coordination technique ; affecter le niveau propriétaire (jamais possible, ni par la personne propriétaire : le site se transfère hors de l'application) ; transférer ou supprimer le site ; les réglages d'envoi des
e-mails (*Réglages → E-mail*) et la clé du service de jaquettes, qui n'ont pas de droit propre.

**Garde-fous** (`team.ts`, `members.ts`, `roles.ts`, testés par `tests/core/coordinator.test.mjs`) : tout est revérifié côté serveur, l'acteur relu en base ; une coordination technique ne se promeut pas et n'en crée pas ;
ne donne à un rôle ou à une personne que des droits qu'il possède lui-même (les droits de module `default.admin: false` ne sont donc pas à sa portée) ; ne remodèle pas un rôle qui donne plus que lui ; ne supprime pas un
rôle tenu par un compte de coordination technique ; il reste toujours une personne propriétaire. Journal : `user.create` (avec le niveau), `user.roles`, `role.*`, `user.delete`, etc.

**Stockage et retour en arrière** : le niveau historique `User.role` d'un compte de coordination technique vaut **`admin`** (valeur de repli la plus sûre : un ancien cœur le traite en rôle Administration, jamais en propriétaire ni en « aucun accès »),
et la colonne `User.coordinator` (migration `20261029090000_coordinator`, faux par défaut : aucun compte existant ne change) porte le drapeau. Le drapeau ne vaut **que** si `role` est `admin` : si un ancien cœur change `role`,
le drapeau est ignoré puis effacé au démarrage du nouveau cœur. Une sauvegarde porte la colonne ; restaurée sur ce cœur, elle redonne le niveau ; sur un ancien cœur ou depuis une sauvegarde d'avant, le compte est du rôle Administration.
Cas limite assumé : si, sur un ancien cœur, la personne propriétaire rétrograde un compte de coordination technique puis le remet au rôle Administration avant tout démarrage du nouveau cœur, le drapeau est encore là et le compte redevient coordination technique.

**Ce que vérifie le serveur** (testé par `tests/core/roles-security.test.mjs`) :

- La personne est **relue en base à chaque requête** : un droit retiré est refusé dès la requête suivante, sans reconnexion. Le jeton de session garde un champ `role`
  (compatibilité) mais **ne décide de rien**.
- **Anti-élévation** : seules la personne propriétaire et la coordination technique (droits `core:roles` / `core:team`, relus en base) créent, modifient ou suppriment un rôle et choisissent les rôles des autres ; un rôle ne contient que des droits connus que
  la personne qui le crée possède ; le rôle *Propriétaire* ne s'affecte jamais ; un identifiant de rôle forgé ou inconnu est refusé (rien n'est écrit en partie).
- **Anti-verrouillage** : une personne garde au moins un rôle ; un rôle en usage ne se supprime qu'en choisissant le rôle que recevront ses membres (la base le refuse
  aussi : `onDelete: Restrict`) ; la personne propriétaire est intouchable.
- **Ordre inchangé** : connecté → mot de passe temporaire → rôle ou droit → double vérification. Un mot de passe temporaire bloque tout, quels que soient les rôles.
- `ctx.can` d'un module ne répond « oui » que dans l'administration (panneau du module, ses actions, sections de l'éditeur d'entrée) ; il répond toujours « non »
  dans une page publique, une route, un overlay, une tâche, un service ou le MCP. Seule exception (cœur 0.2.4) : `asCaller`, ci-dessous.
- **Journal d'audit** : `role.create`, `role.update`, `role.delete`, `user.roles`, et `access.denied` (au plus une ligne par personne et par droit toutes les 10 minutes).
- Une personne connectée qui n'a **aucun** accès utile (par exemple un rôle personnalisé sans droit) arrive sur une page « Pas encore d'accès », hors du menu.

**Niveau historique `User.role`** : il est conservé et recalculé à chaque changement : le plus haut rôle prédéfini de la personne, sinon **« none »**
(elle n'a que des rôles personnalisés). Il reste la source du niveau : un changement fait par un ancien cœur est respecté au retour, jamais une élévation.

**Retour à la 0.1.28** (après une mise à jour annulée) : les tables `Role` et `UserRole` sont ignorées. Un compte « none » est **refusé partout** par l'ancien cœur
(son rang vaut 0) : il est **bloqué, jamais élevé**, jusqu'au retour en 0.2.0 ou jusqu'à ce que la personne propriétaire lui redonne le rôle Rédaction ou Administration.
Les rôles Propriétaire, Administration et Rédaction ne voient aucune différence.

## Exports et envois de fichiers de l'administration (0.2.0)

**Un export contient des données personnelles** (noms, courriels, messages) : il demande donc **un droit** et **laisse une trace**.

- **Téléchargement** (`adminDownloads`, `POST /api/admin/modules/[instance]/download/[nom]`) : jamais par une route de module (`/m/…` est public). Ordre des gardes : même site (en-tête `Origin`),
  connecté, mot de passe temporaire / double vérification, `<module>:open` ET le droit déclaré (relus en base à cette requête ; un module ne peut exiger que ses propres droits), puis seulement le corps.
  Pas de GET : un lien ou une image sur un autre site ne peut pas déclencher un export. Un refus est noté (`access.denied`).
- **Audit** : `module.<clé>.download.<nom>` au début et `….end` à la fin (octets et cause : `done`, `client`, `bytes`, `time`, `idle`, `error`), sans le contenu.
- **En-têtes** : `Content-Disposition: attachment`, nom de fichier assaini (pas de chemin, de guillemet, de retour à la ligne ni de caractère d'inversion du sens d'écriture ; extension imposée par le type, donc jamais `.exe` ni `.html`),
  `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `Content-Security-Policy: default-src 'none'; sandbox`.
- **Bornes** : 512 Mo, 10 minutes, 60 s de silence du générateur, 2 téléchargements simultanés par personne et 4 pour le site. Le flux est tiré à la demande (un client lent ne fait pas grossir la mémoire),
  coupé en erreur à la limite, et fermé si le navigateur coupe. Une erreur du module n'est jamais montrée à la personne (journal serveur seulement).
- **Fichier envoyé par un formulaire** (`kind: "file"`, `POST /api/admin/modules/[instance]/action/[action]`) : mêmes gardes que les `adminActions` avant toute lecture ; corps compté et coupé (5 Mo par fichier,
  2 fichiers), jamais lu en entier au-delà ; texte UTF-8 strict sans octet nul ; la limite de 1 Mo des actions serveur n'est **pas** relevée pour le reste du site.
  Les indications `$max_…` et `$accept_…` du formulaire ne peuvent que restreindre.
- **Tableurs** : un export CSV dont une cellule commence par `=`, `+`, `-` ou `@` peut exécuter une formule à l'ouverture. Le module doit préfixer ces cellules d'une apostrophe.
- Tests : `tests/core/admin-transfer.test.mjs` (autre origine, sans droit, non connecté, nom hostile, gros fichier, flux interrompu, générateur muet, téléchargements simultanés).

## Réglage « choix parmi » (`choice`, 0.2.0) : modèle de menace

- **Identifiant forgé** : le navigateur n'envoie qu'un identifiant ; le serveur revérifie à chaque enregistrement qu'il est une option ACTUELLE (instance qui offre le service et que le module peut appeler, ou élément rendu par `get` du module propriétaire). Une clé d'instance (renommable) n'est jamais acceptée comme identifiant.
- **Fournisseur lent ou muet** : chaque vérification a un délai dur (3 s par champ, 5 s par formulaire). Au-delà, l'enregistrement est **refusé** : une valeur non vérifiée n'est jamais stockée. La lecture répond « non vérifié » et ne remplace rien en silence.
- **Création à la volée** : seulement si le réglage déclare `allowCreate`, jamais pour un rôle, un connecteur, un module, une instance ou un compte. Le cœur appelle `create` du module **propriétaire de la donnée**, pour la personne connectée (même garde que l'enregistrement des réglages) : ce module vérifie SON droit avec `ctx.can` (préfixé par le cœur, un module ne peut pas tester le droit d'un autre) et refuse sinon. Hors administration, `ctx.can` vaut toujours « non ». Audit : `module.<instance>.choice.create`.
- **Droits de l'appelant (`asCaller`, 0.2.4) : modèle de menace.** Un service ne reçoit les droits de la personne connectée que pour **une action d'administration que cette personne vient de déclencher**, jamais pour une route publique, un overlay, une tâche de fond, un autre service, un panneau (le simple affichage d'une page n'écrit rien) ni un outil MCP : ces contextes n'ont aucune personne, `ctx.can` y reste faux et l'option est ignorée sans erreur. Il faut en plus (a) que le **consommateur** le demande à l'appel (`{ asCaller: true }` : rien n'est porté par défaut), (b) que le **fournisseur** ait listé la méthode dans `offers[].callerRights` (le propriétaire de la donnée choisit les rares écritures qui acceptent ce mode ; une lecture sensible comme un e-mail ou un export n'y est pas), et (c) que la personne ait réellement le droit **du fournisseur** (préfixé par le cœur, relu en base à cette requête ; le droit d'un autre module ne vaut rien ; un rôle sans le droit reçoit « denied »). Le fournisseur reste seul juge (`ctx.can`) et valide ses arguments comme pour tout appel. La personne n'est retenue que dans le contexte de **cette** exécution d'action (jamais partagée, jamais gardée entre deux requêtes). Un module malveillant ne peut donc faire, par une action que vous déclenchez, que ce que vous pourriez faire vous-même dans le module propriétaire ET que ce propriétaire a ouvert à ce mode. Audit : `module.<instance>.asCaller`, cible `service.méthode`.
- **Conversion de texte** (`fromText`) : remplacée seulement sur une correspondance exacte et unique ; l'audit `setting.fromText` ne recopie jamais la valeur.

## Métadonnées de page et routes à segment libre (0.2.14) : modèle de menace

Trois capacités nouvelles, toutes **facultatives** et **bornées** ; sans elles, un module se comporte exactement comme avant. La règle : un module peut **réduire** l'exposition de sa page ou **déclarer** des chemins de SA page ; il ne choisit jamais un en-tête, une directive ni une adresse hors de son périmètre.

- **`PageResult.robots`** : une seule valeur reconnue, `"noindex"`. Le cœur écrit lui-même `robots: { index: false, follow: false }` dans les métadonnées de la page (balise `<meta name="robots">`) ; le texte du module n'est jamais recopié. Une valeur inconnue est ignorée. Menace écartée : un module ne peut ni rendre une page plus visible, ni écrire un en-tête (`Content-Security-Policy`, `Set-Cookie`, `Location`…) par ce champ.
- **`PageResult.sitemap`** (avec `sitemapFromPage`) : chemins **sous le préfixe de l'instance** (jamais `/admin`, `/api`, `/m`, `/go`, `/uploads`, `/overlays`, ni le chemin d'une autre instance), segments `[A-Za-z0-9_-]{1,80}`, 5 niveaux et 50 chemins au plus, dédoublonnés, passés en minuscules ; tout le reste est écarté en silence. Ni adresse complète, ni requête, ni ancre : un module ne peut donc pas faire lister par le plan du site (ou par `llms.txt`, lu par des assistants IA) une adresse extérieure ou une page d'une autre instance. Le module n'est appelé pour cela **que** s'il l'a demandé, au plus une fois par minute et par instance (aucun coût ni effet de bord pour les autres, pas de visite comptée à la place d'une personne qui visite : la requête porte `for: "sitemap"`).
- **Route à segment libre** (`"go/:slug"`) : le segment doit passer `[A-Za-z0-9_-]{1,80}` AVANT que le module soit appelé (donc ni `.`, ni `%`, ni `/`, ni caractère de contrôle, ni `..`) ; la route de nom exact l'emporte toujours (un module ne peut pas détourner une de ses routes existantes) ; la clé littérale `:slug` n'est jamais appelée « à la lettre » ; la recherche utilise `hasOwnProperty` (pas de route héritée de `Object.prototype`). Le contexte reçoit le segment dans `ctx.params.slug` (objet figé) ; il reste une saisie du public, à valider par le module.
- **Ce qui n'a pas changé** : les chemins réservés restent réservés ; une route de module reste publique (GET et POST, `Origin` contrôlé pour les écritures) et ne connaît toujours aucune personne connectée ; aucun en-tête libre n'est offert aux modules.

## Scripts de page des modules (0.2.6)

Le site n'envoie aucune politique `Content-Security-Policy` globale (seulement `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options`). `Permissions-Policy` (cœur 0.2.12, moindre privilège) : caméra et micro restent fermés pour tout le monde, sans condition. La position est fermée aussi (`geolocation=()`, partout : administration, API, fichiers) et ne devient `geolocation=(self)` que sur les pages publiques traitées par le proxy, **si au moins un module installé déclare la permission `visitor.geolocation`** dans son `module.json` (`src/core/permissionsPolicy.ts`). Jamais un tiers, jamais une page intégrée d'un autre site, jamais un joker, et le navigateur la demande toujours à la personne qui visite : un module (la carte, « Près de moi ») ne doit l'appeler qu'après un clic explicite, ne rien garder et ne rien envoyer. L'état est gardé en mémoire (30 s), recalculé à chaque installation, mise à jour, réinstallation ou désinstallation, et **fermé par défaut** si la base ou le fichier est illisible, si le délai (500 ms) est dépassé ou si le `module.json` est invalide. Un module sans déclaration laisse l'en-tête fermé. Tests : `tests/core/permissions-policy.test.mjs` ; les scripts en ligne du cœur (données structurées JSON-LD) ne sont pas exécutables. Un module qui veut un script sur SA page (`PageResult.scripts`) n'écrit donc jamais de script en ligne : il nomme un fichier de son dossier `scripts/`, que le cœur sert lui-même sur la même origine (`/m/<clé>/page-script/<nom>`), en `defer` et avec une empreinte d'intégrité SHA-256. Cela reste valable le jour où le cœur ajoutera `script-src 'self'` sans `'unsafe-inline'` et sans nonce. Bornes : 3 scripts par page, 32 Ko, fichier ordinaire du dossier `scripts/` (pas de lien symbolique, pas de `..`), réponse `404` si l'instance n'est pas active ou n'a pas de page.

## Liens courts : pas de redirection ouverte, pas de fuite (0.2.6)

- **Destination** : seulement `http(s)` (`mailto:`, `javascript:`, `data:`, `file:` refusés), sans nom ni mot de passe dans l'adresse, 2 000 caractères au plus, jamais vers un autre lien court du site (boucle). Elle est **saisie par la personne connectée** : aucun paramètre de la requête d'une personne qui visite n'entre dans la réponse, donc aucune redirection ouverte. Elle est revérifiée à chaque passage. Le cœur ne visite jamais la destination (aucune requête sortante, donc pas de SSRF).
- **Noms** : `a-z`, `0-9`, `-`, `_` et `/`, jamais un chemin réservé (`admin`, `api`, `m`, `go`, `uploads`…), une langue ni le chemin d'une instance.
- **Aucune fuite d'existence** : un lien désactivé et un lien inexistant donnent la même réponse (404, même page, même repli). Seul un lien dont la date de fin est passée répond 410, **sans destination** ni autre information que son message ; la route `api/redirect-gone` répond 404 à tout lien qui n'est pas actif et terminé. 
- **Vie privée** : un nombre par lien et par jour ; ni cookie, ni adresse IP, ni provenance, ni navigateur gardés (le texte « agent » sert à écarter les robots, il n'est ni lu plus loin ni conservé). Voir [PRIVACY.md](PRIVACY.md).
- **Bornes** : aucune lecture ni écriture non bornée (2 000 liens, pages de 50, 500 compteurs en attente, paquets de 200, porte du proxy limitée à 1,5 s), aucun minuteur de fond, une panne de base ne bloque jamais une redirection.
- **Assistant uploads (core 0.18.0)**: an AI assistant can send a file only through an MCP action that declares `uploads: true`, granted by the owner (off by default). The bytes land in a staging folder outside `/uploads` (30 minutes, 3 open per access, 10 per site), are checked by sha256, by kind read from the bytes and by a container probe that walks the file to its last byte (a zip or a page glued behind a video is refused; codecs every browser plays; 30 s and 1920x1080 at most), then stored under a random name owned by the module instance. The one-time address carries a 256-bit secret compared by hash, answers the same 404 for every problem, only fills the staging slot and is never cached. Quotas: 30 files / 250 MB per 24 hours for all assistants, the access's hourly slots, the module quota. The owner's lift (10 to 60 minutes) and "start over" cover the daily quota and the hourly slot of `begin` only (core 0.28.2); byte caps, checks, open-upload caps and staging time never move. Journal: `file.upload` with the access name. See `src/core/services/assistantUploads.ts`.
- **Sons (cœur 0.10.0)** : les envois de son (mp3, ogg, wav, m4a, aac) suivent les règles des images et des vidéos : format lu dans les **octets** (`sniffAudio` : en-têtes et structure de base vérifiés, fichier tronqué refusé), jamais le nom ni le `Content-Type` ; nom aléatoire ; 10 Mo au plus ; servis avec le bon `Content-Type`, `X-Content-Type-Options: nosniff`, lecture par morceaux. Un son n'est jamais exécutable ni interprété comme page. Le son de fond du site public ne lit que `/uploads/…` du site (réglage vérifié par motif et existence du fichier) : pas de `media-src` tiers à ouvrir ; si une CSP est ajoutée un jour, `media-src 'self'` suffit. Détail : [BACKGROUND-SOUND.md](BACKGROUND-SOUND.md).
- **QR et export** : routes réservées à l'équipe connectée (401 sinon, 403 sans accès), `Cache-Control: private, no-store`, SVG avec `Content-Security-Policy: default-src 'none'`, texte alternatif échappé, CSV neutralisé contre les formules.
- **Assistants IA** : `redirects_list`, `redirects_stats` et `redirects_summary` sont des lectures ; `redirects_create`, `redirects_update` (écriture) et `redirects_delete` (destructif) ne sont **jamais accordés d'office**, un jeton en lecture ne peut pas les recevoir, et chaque écriture est consignée (`mcp:<jeton> redirect.create|update|delete`).

## Jaquettes de jeux : corrections de la personne propriétaire (module « Jaquettes de jeux », cœur 0.3.0)

Les jaquettes sont servies par le module officiel « Jaquettes de jeux » (mêmes règles, appliquées par le module : mêmes bornes, mêmes contrôles d'image, client réseau du cœur, droit `fix` pour écrire depuis un autre module). Depuis la 0.3.0 le cœur n'interroge plus RAWG du tout. Ce qu'il fait encore (`services/rawgRelay.ts`, `rawgMcp.ts` ; la reprise finale `rawgHandover.ts` est retirée depuis le plancher 0.6.18) :
- **No handover any more (core 0.7.0).** The automatic handover of the key and the bounded automatic install of the module are removed with the support floor 0.6.18: the core no longer sends the key anywhere and no longer installs a module by itself. The key is entered once in the module, by the owner.
- **Lecture seule, rien n'est effacé** : les réglages `rawg.key`, `rawg.fixes`, `rawg.toCheck` du cœur ne sont ni modifiés ni supprimés (retour arrière et sauvegardes d'avant possibles). La clé reste donc, comme avant, dans les réglages du cœur et dans leur sauvegarde (secret, masquée dans le résumé lisible) jusqu'à une purge optionnelle future ; elle n'apparaît dans aucun écran, journal ni réponse.
- **`ctx.api.rawg` (permission `rawg`, dépréciée)** : simple relais vers `game.cover` ; la réponse du module est relue avec méfiance (statuts connus, https seulement, longueurs bornées, 6 candidats, jamais d'exception, jamais la clé) ; sans la permission, comme sans clé.
- **Assistants IA** : les alias `rawg_covers_to_check` (lecture) et `rawg_cover_set` (écriture, **jamais accordée d'office**) ont le même schéma d'arguments que ceux du module, validé avant l'appel ; ils suivent l'interrupteur MCP de l'instance du module ; chaque écriture est consignée par le serveur MCP comme pour tout outil d'écriture.
- **Écran historique** `/admin/settings/rawg-covers` : redirection (Administration seulement), `titre`, `q` (400 caractères au plus) et `saved` (valeurs connues) sont seuls conservés ; l'écran de correction, ses contrôles d'image (`https://media.rawg.io/media/….(png|jpg|jpeg|webp)`, forme canonique, aucun paramètre ni détour), sa cadence limitée et son plafond de 1000 corrections sont ceux du module.

## Fichiers envoyés : revendiquer et supprimer (0.2.13)

Permission de module `files` (`ctx.api.files`). Modèle de menace : un module ne doit jamais pouvoir effacer un fichier qui n'est pas le sien (logo, image d'une entrée, fichier d'un autre module), ni sortir du dossier des envois.

- **Un fichier est au cœur tant qu'une personne n'a pas décidé autrement.** La route `/api/admin/upload` note chaque envoi (personne, heure, taille) ; la **revendication** exige : la permission `files`, une action d'administration en cours (jamais une page publique, une route, une tâche ni le MCP), que ce soit **la même personne** qui ait envoyé le fichier, moins de 30 minutes après l'envoi, un fichier sans propriétaire, présent sur le disque, et le plafond du module respecté (4 Go, 20 000 fichiers). Elle est atomique (une seule instance gagne).
- **Pas de rattrapage.** Un fichier sans ligne au registre (envoyé avant la 0.2.13, logo SVG, fichier écrit par le cœur lui-même) n'est **jamais** revendiquable : aucun module ne peut s'approprier un fichier existant.
- **Supprimer** : seule l'instance propriétaire. Le nom doit passer `UPLOAD_NAME_RE` (`<uuid>.<ext>`) ; le chemin est recalculé à partir du nom (jamais d'un texte reçu), donc ni `..`, ni encodage, ni autre dossier. Les dérivés en cache sont retrouvés par le préfixe du nom (`<uuid>-…`), dans leur seul dossier. L'ordre disque → dérivés → registre fait qu'un échec laisse un état réessayable.
- **Journal d'audit** : `file.claim`, `file.remove`, `file.erase`, sans contenu. **Sauvegarde** : le propriétaire des fichiers revendiqués est sauvegardé et restauré avec eux.
- **Retrait d'un module** : garder les données garde les fichiers ; « tout effacer » les supprime avec les données (jamais sans que l'administrateur l'ait choisi, et la confirmation le dit).
- **Pas de minuteur de fond** : le registre est nettoyé à la lecture (envois jamais revendiqués, après la fenêtre de 30 minutes) ; le fichier d'un envoi non revendiqué n'est jamais supprimé.
- **Limite connue** : la personne qui a envoyé un fichier pour un autre usage (couverture d'une entrée…) puis le confie à un module dans les 30 minutes autorise ce module à le supprimer ; c'est son choix explicite, et ce module est celui qu'elle vient d'utiliser.

## Dépannage en SSH (réservé à la personne qui gère le serveur)

Si la personne propriétaire est bloquée (trop d'essais, mot de passe perdu), la commande de secours se lance **sur le serveur**, depuis le dossier de l'application, avec l'utilisateur du service :

```bash
cd /var/www/curiosa
node scripts/auth-recover.mjs                          # état : ce qui est bloqué, et qui est propriétaire
node scripts/auth-recover.mjs unlock                   # tout débloquer
node scripts/auth-recover.mjs unlock 203.0.113.7       # une adresse IP
node scripts/auth-recover.mjs unlock vous@exemple.org  # l'e-mail de la personne propriétaire
node scripts/auth-recover.mjs reset-password vous@exemple.org   # nouveau mot de passe, affiché une seule fois
node scripts/auth-recover.mjs reset-2fa vous@exemple.org        # retire la double vérification et les clés d'accès (appareils et codes de secours perdus)
```

Elle ne touche **jamais** au compte d'une autre personne que la personne propriétaire (les autres comptes se gèrent depuis *Équipe*), lit le même `.env` que le service, ne demande aucune installation de plus, et note chaque action dans le journal d'audit (acteur « ssh »).

## Suivi des opérations longues (0.2.1)

- La route `GET /api/admin/operations/<id>` est en lecture seule. Le suivi d'une personne n'est lisible que par elle ou par une personne propriétaire ; un suivi inconnu, oublié ou interdit donne la même réponse (404), pour ne rien révéler. `core-update` (mise à jour du site) est réservé à la personne propriétaire.
- Le suivi ne contient jamais de secret, de jeton ni de chemin disque : étapes nommées, numéros, nom lisible d'un module, texte d'erreur nettoyé (`safeText`). Il est en mémoire du processus, borné (40 opérations, 10 minutes après la fin, 2 heures au plus pour une opération « en cours ») et sans minuteur de fond.
- Les droits des actions ne changent pas : le contrôle (`adminCtx("owner")`, `guardBackup`…) passe AVANT le suivi. Un second lancement avec la même clé rejoint l'opération en cours ; la clé d'une sauvegarde contient une empreinte salée du mot de passe, pour que personne ne reçoive le fichier chiffré d'un autre.
- L'identifiant d'une opération est choisi par le navigateur, mais le serveur le valide (16 à 64 caractères sûrs), refuse un identifiant déjà pris par quelqu'un d'autre et lie toujours l'opération à la personne authentifiée.

## Recherche dans le site (après la 0.6.2) : modèle de menace

- **Contenu non public.** L'index ne lit que des entrées publiées, datées d'avant maintenant, non expirées, d'instances dont la page publique existe ; jamais de brouillon (`status`), de publication programmée, d'instance sans page. Les éléments de modules viennent du sujet `feed.item`, déjà public par contrat (adresses `javascript:` et dates futures écartées).
- **Injection.** La saisie n'est jamais interprétée : pas d'expression régulière, pas de requête construite avec elle (la base n'est pas interrogée avec la saisie : le tri et le filtre se font en mémoire sur l'index), pas de HTML (React échappe titre, extrait et saisie ; la mise en évidence est une liste de segments). Longueur, nombre de mots, caractères de contrôle et paramètres répétés sont bornés avant tout travail.
- **Déni de service.** Coût borné par des plafonds (voir PLATFORM.md) : 4 000 fiches par langue, 200 résultats parcourables, 50 par page, 100 caractères et 6 mots par requête, 4 langues en mémoire, un seul calcul d'index à la fois, délai de 1,5 s pour les modules. Limite de débit par empreinte (30/min) et pour tout le site (600/min). L'adresse prise en compte est celle de `clientIp` (l'entrée ajoutée par notre proxy, jamais la première de `X-Forwarded-For`).
- **Fuite et traces.** Rien n'est écrit : ni base, ni fichier, ni cookie, ni journal du texte cherché. La page de résultats est `noindex` et jamais mise en cache partagée.
- **Chemin réservé.** `/search` ne peut pas être pris par une instance ou un lien court (`RESERVED_PATHS`), donc personne ne peut y poser une page qui ressemble à la recherche.

## Menu du site (cœur 0.6.1)

- Le navigateur n'est jamais cru sur parole : à l'enregistrement du menu, chaque référence (page du cœur, instance, entrée, raccourci) est vérifiée en base ; un lien libre est normalisé puis validé (`/chemin` ou `http(s)://`, `mailto:` ; `javascript:` et `//hôte` non résolu sont refusés). L'adresse est **revalidée à chaque affichage** (`safeHref`, `isSafeExternalUrl`) : un réglage altéré en base n'atteint pas la personne qui visite.
- La recherche du sélecteur est réservée à l'administration (`adminCtx("admin")`), bornée (requête de 80 caractères, 12 résultats, 1 500 lignes regardées au plus, paquets de 250, repère de reprise validé par expression régulière) et ne journalise que le nom d'une erreur. Elle ne fait aucune requête sortante.
- Un raccourci de lien au menu mène à `/<chemin>` sur le site ; sa cible externe n'est atteinte que par la redirection du cœur (aucune redirection ouverte).

## Pages d'overlay (0.5.0)

- **Qui** : composer les pages d'overlay demande le palier « Administration » ou au-dessus (coordination technique, personne propriétaire). Pas de droit dédié : c'est une fonction d'administration du site. Chaque page ET chaque action le vérifient, relisent la personne en base et notent le changement au journal d'audit, sans jamais écrire une adresse secrète.
- **L'adresse secrète** (`/overlays/page/<secret>`, 192 bits) n'est jamais stockée en clair : empreinte SHA-256 pour retrouver la page, copie chiffrée (AES-256-GCM, clé dérivée du secret du site) pour la recopier dans l'administration. Un secret inconnu, mal formé ou ancien donne le même 404 muet. « Changer l'adresse secrète » coupe l'ancienne aussitôt.
- **La page publique** n'a ni cookie ni suivi ni chargement tiers. Politique de sécurité : `default-src 'none'`, iframes limités aux adresses exactes des éléments de la page, script et style en ligne seulement avec un jeton à usage unique, `connect-src 'self'`. Chaque élément est un `iframe` en `sandbox="allow-scripts allow-same-origin"` : le module reste un code de confiance (comme pour `/overlays/<clé>`). Un module ne peut répondre qu'un chemin du site pour son élément, jamais une adresse externe.
- **Rien n'est lu sans borne** : 20 pages, 10 actives, 30 éléments par page, 20 options par élément ; l'interrogation de la page est une lecture indexée ; aucun minuteur ne tourne côté serveur (le mode test expire à la lecture).

## Private repositories: the access code (core 0.42.0, threat model)

What it protects: a read-only access code (GitHub fine-grained, one repository) pasted by the owner so that a skin or a custom module can be installed and updated from a private repository.

- **Storage**: sealed (AES-256-GCM, key derived from the site secret with HKDF-SHA256 and the purpose as context, ciphertext bound to its `host/owner/repo`) in the setting `git.secret.access`, one entry per repository; the backup carries only ciphertext and the site secret is not in it (a restore elsewhere asks for the code again).
- **Use**: only through the environment of the child process started by the single `git()` helper, as a header scoped to the exact repository address (github.com, no port). Never in argv, an address, `.git/config` (a module checkout stays on disk), a log, a journal line, an error, an MCP answer or a page. Errors are cleaned of the code; a refusal by the host (401, 403, 404) is one neutral message, so the existence of a private repository cannot be probed. The scoping is defence in depth only: real git re-sends its extra headers after a redirect, so every call that carries a code also sets `http.followRedirects=false` and allows https only. A repository that moved (a redirect) therefore reads "address or access code to check".
- **Every git call of a checkout** whose `origin` has a saved code carries it (a partial clone fetches missing files from its origin during `show` and `ls-tree`).
- **Who can store or remove it**: the right `core:modules.install` (owner, coordinator), from the admin pages. The assistant (MCP) has no tool that reads or sets it.
- **Who can read what it opens**: the content of a repository that has a saved code (manifest, README, visuals, and the copies kept in memory and on disk) is served only to a caller who holds the same right. A plain admin, the setup wizard and the assistant's catalogue tools get the same refusal as a wrong code, before git is started (`gateStored` in `readme.ts`).
- **Accepted only**: fine-grained codes (`github_pat_…`); a classic code (all repositories, read and write) is refused. The code is tried against the repository before it is stored. The check cannot tell whether the code is limited to one repository or read-only: the "?" bubble says to create it that way, and says the next point.
- **Residual risk**: code of an installed module runs in the site process. It can read the database, the site secret (and so unseal a saved code) and, on the same system user, the environment of a running git child. The bubble of the code field says so. Install only modules you trust, and use a read-only code limited to one repository.

## Assistants IA personnels (0.46.0)

Un assistant personnel appartient à une personne de l'équipe et ne peut faire que ce que cette personne peut faire, évalué à chaque requête (voir [PERSONAL-AI.md](PERSONAL-AI.md)). Éteint par défaut ; interrupteur général `mcp.personalPolicy`, droit `core:ai.personal`, surcharge par personne. Mise en pause à la coupure des sessions ou au changement de mot de passe, retiré à la suppression de la personne, jamais de pleins pouvoirs ni d'adresse secrète. **Ne revenez pas à un cœur plus ancien tant que des assistants personnels existent** : il ignorerait `ownerId`.

## OAuth for AI assistants (T-022, threat model)

OAuth 2.1 is another way for claude.ai, Claude Code and ChatGPT to obtain an access that **belongs to a person**, without an access code to copy. It comes in three parts behind one switch; **part 1 (this release) issues no token at all**: metadata, the switch, client registration, the allow-lists, the limits and the tables. The approval screen, `/api/oauth/authorize`, the tokens and the per-request check come in part 2.

**The switch.** `oauth.enabled`, OFF by default, in Admin › AI assistants › Settings › "Connection without an access code", **owner only**, password asked again to turn it on (turning it off is immediate). It is written only by `src/core/services/mcp/oauthSwitch.ts` (a test fails otherwise): no MCP tool, generic settings writer or module reaches it. OAuth also needs `mcp.enabled` on and a real https `SITE_URL` (no development value, IP literal, path or port other than 443). While off: every OAuth address answers **404**, and the 401 of `/api/mcp` is **exactly** the one of before (`WWW-Authenticate: Bearer`). A restore of a backup puts it back off and removes every OAuth access and application. Settings are cached: off is immediate from the admin, 15 seconds at most from another process.

**Addresses.** `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/api/mcp` (RFC 9728), `/.well-known/oauth-authorization-server` (RFC 8414), `/api/oauth/register` (RFC 7591), `/api/oauth/token`, `/api/oauth/revoke` (RFC 7009). They live under `/api` so that they never take the address of a page or a short link. **Every published address (issuer, resource, endpoints, and the `resource_metadata` of the 401 of `/api/mcp`) comes from `SITE_URL`, never from `Host`, `X-Forwarded-Host` or `publicOrigin`.** Every endpoint answers 404 when the request's `Host` is not the host of `SITE_URL` (the reverse proxy of install.sh forwards the visitor's `Host`). Metadata is cacheable 5 minutes with `Vary: Host`; other answers are `no-store`. Public clients only (`none`), PKCE `S256` only, `iss` in the answer (RFC 9207).

**Who a client is.** Never the name it gives itself. Redirect addresses are compared **character by character** against a list in the code: `https://claude.ai/api/mcp/auth_callback`, `https://chatgpt.com/connector_platform_oauth_redirect`, `https://chatgpt.com/connector/oauth/<id>` (1 to 64 of `A-Za-z0-9_-`), and for Claude Code `http://localhost|127.0.0.1|[::1]:<port>/callback` (only the port varies, RFC 8252 §7.3; `localhost` is kept against §8.3 because Claude Code sends it). The identity used comes from the entry that matched. Client metadata documents (CIMD) are accepted for **exact** `client_id` addresses only (today `https://chatgpt.com/oauth/client.json`; claude.ai's is still to be verified): anything else is refused with no network access. The allowed document is fetched with no redirect followed, 5 seconds, 10 KB, JSON only, its `client_id` equal to the address.

**Registration limits.** Body 8 KB, 1 to 5 redirect addresses of one identity, `client_name` cleaned (no markup, control or direction characters, 80 characters), only ever shown quoted; `logo_uri`, `client_uri`, `tos_uri`, `policy_uri`, `jwks_uri`, `software_statement` ignored. 60 registrations per hour per address (`clientIp`, `CURIOSA_TRUSTED_PROXIES`); at most 200 clients never approved, the oldest evicted at the cap; never approved = deleted after 24 hours; approved and idle 90 days with no live grant = deleted. `/token` and `/revoke`: 30 per minute per address. Limits are in memory, per process.

**An OAuth access is never a key.** One `ApiToken` row per grant (`kind` `oauth`, `grantId`, `clientId`) carrying owner, level, grants and pause like any access. Its `hash` is the SHA-256 of 32 random bytes thrown away at creation; `authenticateValue` refuses any row that is not `kind` `key`; `hash` is written at creation only (a test fails on any other write). Access tokens (`vio_`) live in their own table and will be accepted only as `Authorization: Bearer` on `/api/mcp`; refresh tokens (`vir_`) rotate, and a reused one revokes the whole family (RFC 9700, no grace window). `getTokenGrants` refuses an OAuth row while OAuth is off or its grant is revoked or past its end. Revoking the row revokes its grant and tokens. The name is identity + owner + short grant id, never looked up by name. `redact` masks `vio_`, `vir_`, `code=`, `code_verifier=`, `refresh_token=`.

**Journal.** On and off (the owner), a registration (identity and cleaned name), an eviction, a limit reached, a refused token request (one line per address and kind every 10 minutes), a revocation by the application, the reset. Never a body, code, verifier or token. Keep request bodies out of your proxy logs for `/api/oauth/*`.

**Going back to an older core.** There is no down-migration: an older core would ignore `kind`. Run first, from the application folder:

```bash
node scripts/oauth-revoke.mjs              # state: switch, OAuth accesses in use, applications
node scripts/oauth-revoke.mjs revoke-all   # OAuth off, non-key accesses revoked and their pending requests expired, OAuth tables emptied; keys untouched
```

## Who calls a service: caller identity (core 0.48.0, threat model)

A module that offers a service used to learn nothing about who called it, so it could not enforce "only the module that created this resource may change it". The core now gives every service method the calling module instance (see "Who calls a service" in [MODULES.md](MODULES.md)).

- **Set by the core, never by the caller.** `dependencies.ts` builds the identity (`callerOf`) from the instance it resolved in its own registry and hands it to the method as the third argument and as the read-only `ctx.caller`. Nothing in the arguments, the options of `call`, a returned value or the manifest feeds it. `{ kind: "core" }` is made only by the core entry point `callProvider`, which no module can reach.
- **Every path is accounted for.** Module to module (`call`, `callAll`, replicas, `choice` settings) is `{ kind: "module", id, instance, instanceId }`; the core's own calls (legacy `rawg` relay, backup conversion) are `{ kind: "core" }`. Tasks, hooks, migrations, MCP actions, admin actions and pages have no direct path to a service method: they call as their own module. A test fails if another file reads `def.services`, and if a call to the runner does not name its caller.
- **Forgery attempts that are tested.** Identity fields in the arguments, in the options and in a JSON body with a `__proto__` key; a polluted `Object.prototype` (the caller has no prototype and four own properties); a provider overwriting, deleting or editing `ctx.caller` (read-only, frozen); an object returned by a service and passed on as arguments; a relay (A to B to C: C sees B, never A).
- **Owner by stable id.** A provider should remember the owner of a resource as `instanceId`, not as the key: an instance deleted and created again with the same key does not inherit the resources of the old one.
- **Residual risk.** Module code runs inside the site process: a module that executes arbitrary code can read the database or patch the runtime, so this stops a module from claiming an identity **through the API**, not from a module the owner chose to trust and that is hostile. A provider that does not read the caller is as open as before. The identity is that of the immediate caller (X to A to B: B sees A): a provider that relays for another module decides what to trust, and never grants privileges to `kind: "core"`. Method names are untrusted too: only own functions of the provider's table with a plain name run (`serviceMethod`), so `constructor` or `__proto__` can never return the provider's `ctx`.

## Secrets of a module: sealed values (core 0.48.0, threat model)

A module used to keep a value such as the token of a bot in a `secret` setting or in `ctx.api.store`: both are readable text in the database, so a copy of the database, or a database backup that is not encrypted, shows them. `ctx.api.secrets` (permission `secrets`, see "Sealed secrets" in [MODULES.md](MODULES.md)) seals the value instead. Which part already existed: the **encrypted backup file** protects a backup, and the `secret` setting kind hides a value in the admin and from assistants; neither seals it in the database. The gap was free-form module data, and this closes it for the values a module chooses to put there. The `secret` setting kind itself is **unchanged** (still readable text in the database): a module should move what the owner types there to `ctx.api.secrets.set`.

- **How.** AES-256-GCM through `src/core/seal.ts` (the primitive of the private-repository access code), key from the site secret with HKDF and the purpose `module-secret-seal`, ciphertext bound to `<instance id>\n<name>`. Stored in the setting `instance.<id>.__secret.<name>`. The `__` prefix marks it as internal for the conversion code (never reported as an orphan, never swept).
- **Isolation.** The instance comes from the core's closure in `makeApi`, never from an argument; names are restricted to letters, digits, `_` and `-`, so no name can reach another key. A row copied under another instance or name does not open (`unreadable`, never a value). One module or instance never lists another's names.
- **Never shown.** No admin page, assistant tool (MCP), journal, audit line (names only: `module.secret.set` and `module.secret.remove`, actor `module:<instance key>`), readable backup summary, diagnostic or module list reads it; a test walks each of them and the archive, and another fails when any other source file reaches the `__secret` rows or the service.
- **Backup.** The backup contains the sealed text (it is a setting of the instance). The site secret is not in the backup, so on another server the value cannot be opened: `get` answers `null`, `state` answers `unreadable`, and the module asks the owner again, as for the access code of a private repository. On the same server a restore opens again.
- **Removal.** Deleting an instance or uninstalling without keeping data removes the rows with the instance settings. With "keep my data" the sealed rows are kept with the instance and come back with it when the module is installed again, until the owner erases the kept data.
- **Bounds.** 20 names per instance (checked again after writing, so two simultaneous new names cannot exceed it), 4096 characters per value, 20 writes and 600 reads a minute per instance (answered as refusals, never exceptions).
- **Residual risks.** (1) Module code runs inside the site process: it can read the database **and** the site secret, so a hostile module can open the sealed values of every instance (and reach much more). Sealing protects copies of the database and backups, not the running server, and not against a module you chose to install. (2) Whoever holds the site secret and a database copy can open everything: protect `AUTH_SECRET` / `data/auth-secret`. (3) A module that echoes the value into a setting, the store, a log, a page or an assistant answer undoes the protection: documented, not enforceable. (4) Changing the site secret makes every sealed value unreadable (the owner is asked again). (5) A module that is uninstalled with its data kept leaves sealed values on disk until the data is erased.

## Onboarding by invitation and password reset (next core version, threat model)

Before this change a person was added with a temporary password typed by whoever added them, and nobody could ask for a new password. The decision and the step-0 audit are in [ADR 0010](adr/0010-onboarding-by-invitation.md). Which part already existed: sign-in limits, 2FA, passkeys, `sessionVersion`, anti-elevation (`grantableLevels`, `canManageMember`), the audit journal and the mail sender. New: the links, their limits, the pause (suspend) of an account, and the checks below.

| Threat | Answer |
|---|---|
| A stored link is stolen from the database or a backup | Only `HMAC-SHA-256(auth secret, label + token)` is stored; one label per kind, so an invitation link is never a reset link. Backups exclude both tables; a restore withdraws every waiting link (`withdrawAllLinks`). |
| Guessing a link | 256 random bits; compared with `timingSafeEqual`; per-IP and per-token limits on the public pages. |
| The link leaks through logs, `Referer`, history or a cache | The token is in the URL fragment (`#t=`), never sent in a request line; the page removes it from the address bar and posts it in the body; `Referrer-Policy: no-referrer`, `Cache-Control: no-store`. |
| Replay, or two tabs at once | Spending is one conditional write in the same transaction as the account creation: at most one account. A second try gets the generic refusal. |
| Finding out which addresses have an account | One generic answer for unknown, used, expired, revoked, refused, suspended and owner links; the reset request always answers "accepted" and takes at least 400 ms; mail goes out in the background. |
| Mail bombing, or using the site as a mail relay | One pending invitation per address, 50 pending at most, separate hourly mail budgets for invitation, reset and notice mails (30 each, the site cap stays), limits per address and per IP on the reset request. |
| Privilege escalation through an invitation | The roles offered are those the inviter may grant. At acceptance the grant is checked again with the inviter as they are now: still there, not suspended, still holding the team right, still allowed to grant the role; a custom role that gained rights since the invitation is refused. Nobody can invite an owner. |
| A reset used to take over an account | The reset keeps 2FA and passkeys, cuts every session, pauses personal assistant accesses, writes an audit entry and notifies the address by mail. The owner has no public reset. An account that holds a reserved right (a coordinator, for example) has one **only with an authenticator or a passkey**: a stolen mailbox alone is never enough for such an account. Without a second factor it is reset by the owner or another coordinator (temporary password). The check is repeated at use. |
| A suspended person keeps working | A suspended account is refused by every sign-in path and loses its sessions at once. The owner is never suspended (nobody can); suspending an owner or coordinator account is also refused when no other active one would remain. |
| An assistant (MCP) invites someone or reads a link | No tool exists for it; a test fails if one is added. |
| A person with a temporary password in a chat history | The no-mail fallback shows a one-time link once, never a password. The temporary-password form remains under "More options" for the cases that need it. |

**Who can do what.** The short path (invite, resend, revoke, suspend, reactivate, change a role) needs the team right, which the technical coordinator has: the owner is not needed. Only the owner changes coordinator-level accounts; nobody changes the owner. Audit entries (`invite.*`, `user.suspend`, `user.reactivate`, `password.reset.*`) carry the acting level in `data.by`; tokens and links are never written to the journal.

**Recovery.** The owner's recovery is the server: `scripts/auth-recover.mjs reset-password` (see "Dépannage en SSH"). The public reset never makes a link for the owner, so a stolen mailbox is not a stolen site. A coordinator who has an authenticator or a passkey uses the reset link (when mail is configured); one without a second factor asks the owner or another coordinator for a temporary password, so a site is never locked out.

**Expiry.** Invitation: 72 hours by default, 24 hours or 7 days on request. Reset: 45 minutes.

**Review of the pull request (independent security review).** Done: reserved-right accounts need a second factor for the public reset; core mail has its own site-wide bucket; a fresh reset link is kept (no second mail) and requests that lead to nothing do not use the per-address or site caps; acceptance and creation decide inside one transaction (grant checked again right before the spend; cap and replacement together; replacing needs the right to revoke); the moment of a restore is stored and older links are refused, a failing cleanup is retried and reported; the limiter is a true LRU with site-wide keys apart and a timer sweep; the page forgets the token after a success.

**Residual risks.** (1) A link that leaks before use gives the account to whoever uses it first: send it by a channel you trust, check the state in the list, revoke in one click. (2) Whoever holds the auth secret can forge nothing (links are random, not signed) but changing the secret kills every waiting link. (3) Limits are in memory and per process: a restart resets them, several processes do not share them. (4) The mailbox of an invited person is trusted for the invitation, like in any invitation flow. (5) Mail content is not encrypted in transit beyond what the mail server offers.
