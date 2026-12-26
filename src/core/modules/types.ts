import type { LogEventDecl } from "../journal/events";
import { pickText } from "../i18n/audit.mjs";
import type { Theme } from "../color";
import type { ThemeBackground } from "../skins/pageBackground";
import type { Block, PanelBlock, Slot } from "../blocks";
import type { StorePage, StoreRecord } from "../services/store";
import type { NetHealthItem, NetRequest, NetResult } from "../services/net";
import type { TabDecl } from "./tabs";
import type { ReturnAddressDecl, SiteAddressUseDecl } from "./addressDecl";

// Les modules typent leurs blocs avec ce ré-export : ils n'importent rien d'autre du cœur.
export type { Block, Slot };
export type { NetHealthItem, NetRequest, NetResult };

export type LocalizedString = string | Record<string, string>;

/**
 * Source des options d'un réglage `choice` (cœur 0.2.0) :
 *   - `providers` : les instances actives qui offrent `service` (déclaré dans `requires`), version ≥ `min` ; la valeur stockée est l'id d'INSTANCE (jamais sa clé) ;
 *   - `service` : les éléments rendus par les méthodes `list` / `get` (et `create`, facultative) du service `service` du module propriétaire de la donnée.
 */
export type ChoiceSource =
  | { kind: "providers"; service: string; min?: number }
  | { kind: "service"; service: string; list: string; get: string; create?: string };
/** Ce que désigne un réglage (règle de kit « un réglage qui désigne un existant n'est jamais du texte libre ») ; `external` : un profil hors du site (pseudo, identifiant de chaîne…). */
export type RefersTo = "category" | "contact" | "organisation" | "channel" | "connector" | "instance"
  | "module" | "calendar" | "game" | "page" | "user" | "role" | "theme" | "external";
/** Un élément proposé par `list` (source `service`) : `id` stable, `label` lisible, `aliases` (autres noms reconnus par `fromText`), `hint` (précision affichée en petit). */
export type ChoiceItem = { id: string; label: string; aliases?: string[]; hint?: string };
/**
 * Résolution d'un réglage `choice` à l'exécution (`ctx.resolveChoice`) :
 *   chosen      la valeur enregistrée existe (ou a été fusionnée : on suit le nouvel id) ;
 *   only        rien d'enregistré et exactement UNE option : on l'utilise sans l'écrire (une 2e option fera réapparaître le sélecteur) ;
 *   none        rien d'enregistré, aucune option ;  ambiguous  rien d'enregistré, plusieurs options ;
 *   missing     l'élément enregistré n'existe plus ; s'il reste UNE seule option, `id` / `label` la donnent (le module peut l'utiliser) ;
 *   unverified  le fournisseur n'a pas répondu à temps (ou l'instance choisie est momentanément à l'écart) : ne rien décider.
 */
export type ChoiceResolution =
  | { status: "chosen" | "only"; id: string; label: string }
  | { status: "missing"; id?: string; label?: string }
  | { status: "none" | "ambiguous" | "unverified" };

export type SettingField = {
  key: string;
  label: LocalizedString;
  type: "text" | "textarea" | "url" | "link" | "number" | "boolean" | "select" | "color" | "secret" | "image" | "video" | "audio" | "choice" | "multichoice"
    /**
     * (cœur 0.6.0, `minCore: "0.6.0"`) Un seul contrôle compact par notion : `period` (« Du 1er novembre au 30 novembre, chaque année » : deux dates, un interrupteur
     * « chaque année » et une phrase d'aperçu), `datetime` (date et heure en un champ), `duration` (un nombre et une unité : secondes, minutes, heures, jours).
     * Valeurs enregistrées : `period` = `"11-01/11-30"` (chaque année) ou `"2026-11-01/2026-11-30"` ; `datetime` = `"2026-11-30T18:30"` (heure du site) ;
     * `duration` = un nombre entier de SECONDES. Un cœur plus ancien refuse ces types.
     */
    | "period" | "datetime" | "duration";
  /** (0.6.0) `number` et `duration` : bornes (une durée en secondes) et pas ; le champ n'accepte que cela et l'erreur dit les bornes avec un exemple. */
  min?: number;
  max?: number;
  step?: number;
  /** (0.6.0) `number` : l'unité affichée à droite du champ (« secondes », « % », « caractères »). */
  unit?: LocalizedString;
  /** (0.6.0) Un exemple concret affiché sous un champ libre : « Par exemple : insta, ig » (le cœur écrit « Par exemple : » lui-même, écrivez seulement la valeur). */
  example?: LocalizedString;
  /** (0.6.0) Réglage rare : rangé sous « Plus d'options » (replié, avec un résumé de ce qui y est réglé, ouvert d'office si une valeur y est déjà). Contrairement à `advanced`, il reste visible en mode simple. */
  rare?: boolean;
  /**
   * (cœur 0.6.4) `period` : accepte une période OUVERTE, avec un début seul (« À partir du 1er décembre 2026 », valeur `"2026-12-01/"`) ou une fin seule
   * (« Jusqu'au 24 décembre 2026 », valeur `"/2026-12-24"`), en plus des deux formes habituelles. Absent ou `false` (défaut) : la valeur reste toujours `MM-JJ/MM-JJ` ou
   * `AAAA-MM-JJ/AAAA-MM-JJ`, ce que lisent les modules d'avant. Une période ouverte est toujours « une seule fois ». Un cœur plus ancien ignore la clé : déclarez
   * `minCore` à la version qui l'apporte.
   */
  openEnded?: boolean;
  /** (0.6.0) `select` de 2 à 4 options : `"segmented"` les montre en boutons côte à côte au lieu d'une liste. */
  display?: "segmented";
  /** Obligatoire pour `choice` : d'où viennent les options. */
  source?: ChoiceSource;
  /** `choice` de source `service` avec `create` : propose « Créer « X » » (le module propriétaire crée, avec SES droits). Défaut false. */
  allowCreate?: boolean;
  /** `choice` qui remplace un ancien réglage texte (même clé) : une valeur texte égale à UNE étiquette (ou alias) est remplacée par son id. */
  fromText?: boolean;
  /** Ce que désigne ce réglage (voir `RefersTo`). */
  refersTo?: RefersTo;
  help?: LocalizedString;
  /** Valeur par défaut. Pour `text` / `textarea` : `"site:name"` (nom du site) ou `"site:tagline"` (accroche), dans la langue du champ. */
  default?: string | number | boolean;
  options?: { value: string; label: LocalizedString }[];
  /** (0.2.14) `multichoice` : valeurs cochées au départ (parmi `options`). Jamais `default` pour ce type. */
  defaultValues?: string[];
  /** (0.2.14) `multichoice` : nombre minimal / maximal de cases cochées (le cœur refuse l'enregistrement sinon, sous le champ). Défaut : 0 et toutes les options. */
  minChoices?: number;
  maxChoices?: number;
  /** Une valeur par langue du site (sinon une seule valeur globale). */
  translatable?: boolean;
  /** Réglage technique : masqué dans la version simplifiée de l'admin (sa valeur par défaut s'applique). */
  advanced?: boolean;
  /** Réglage facultatif : vide, il ne met pas l'extension « à configurer ». */
  optional?: boolean;
  /** « appearance » : réglage d'apparence, regroupé à part dans l'admin. Une couleur peut avoir pour défaut `"theme:accent"` (ou accent2, bg, fg, surface, muted, line, accentFg) : elle suit alors le thème du site. */
  group?: "appearance";
  /** (0.2.2) Onglet de la page d'admin : « settings » (défaut), « sources », « general » ou l'id d'un onglet déclaré dans `tabs` (voir tabs.ts). */
  tab?: string;
};

/**
 * Groupe de réglages FACULTATIF : tant qu'aucun de ses champs n'a de valeur, l'admin ne montre qu'un bouton « Ajouter… » ;
 * une fois ouvert, les champs `required` doivent être remplis pour enregistrer, et « Retirer » efface toutes les valeurs du groupe.
 */
export type OptionalGroupDecl = {
  id: string;
  label: LocalizedString;
  /** Texte du bouton qui ouvre le groupe (« Ajouter un bouton »). */
  addLabel: LocalizedString;
  /** Texte du bouton qui referme le groupe et efface ses valeurs (défaut : « Retirer »). */
  removeLabel?: LocalizedString;
  /** Clés des réglages du groupe (le groupe s'affiche à la place du premier d'entre eux). */
  fields: string[];
  /** Sous-ensemble de `fields` à remplir obligatoirement dès que le groupe est ouvert. */
  required?: string[];
};

/** Un module qui déclare `content` gère des entrées (articles, liens, codes…) via l'éditeur du cœur. */
export type ContentConfig = {
  display: "cards" | "list" | "links" | "codes";
  clickAction: "detail" | "external";
  features: string[];
  fieldSchema?: { key: string; label: string; type: "text" | "url" | "number" | "boolean" | "ref"; topic?: string }[];
  allowGoLinks?: boolean;
  fallbackToDefault?: boolean;
  /** Chemin public proposé à la création d'une instance. */
  basePath?: string;
  /** Suggère que la page de l'instance figure au menu du site. C'est une SUGGESTION (le cœur ne l'ajoute jamais d'office) : voir `suggestInMenu`. */
  showInNav?: boolean;
  /** (cœur après 0.6.17) Champ « Rechercher » au-dessus de la liste publique : valeur par défaut des instances qui n'ont pas fait leur choix. Absent : activé pour l'affichage `list`, désactivé pour les autres. */
  search?: boolean;
  /** (cœur après 0.6.2) Modèles d'entrée : « Partir d'un modèle » dans la liste, pages d'exemple de l'assistant. Toujours créés en brouillon. Voir `entryTemplate` (manifest.ts). */
  templates?: EntryTemplateDecl[];
};

export type EntryTemplateDecl = {
  id: string;
  name: LocalizedString;
  description?: LocalizedString;
  title: LocalizedString;
  summary?: LocalizedString;
  body?: LocalizedString;
};

/** Taille naturelle d'un morceau de l'accueil : la page s'écoule, ces tailles disent seulement la place qu'il aime prendre. */
export const SECTION_SIZES = ["small", "medium", "large", "full"] as const;
export type SectionSize = (typeof SECTION_SIZES)[number];

export type SectionDecl = {
  id: string;
  label: LocalizedString;
  /** Options réglées à chaque placement de la section sur l'accueil. */
  options?: SettingField[];
  /** Taille naturelle recommandée sur l'accueil (l'administrateur peut la changer). Absent = pleine largeur. */
  size?: SectionSize;
};

/** Catégorie d'un module : décide où il apparaît dans l'admin et comment ses instances sont exposées. */
export const MODULE_TYPES = ["content", "social", "overlay", "widget", "integration", "utility"] as const;
export type ModuleType = (typeof MODULE_TYPES)[number];

/**
 * Champ d'un sujet : le consommateur déclare ce qu'il sait digérer. `any` (sujets du cœur seulement, absent du manifeste) laisse passer la valeur
 * telle quelle : le consommateur la vérifie lui-même et ignore ce qui ne va pas, sans écarter l'élément entier.
 */
export type TopicField = { key: string; type: "string" | "url" | "number" | "boolean" | "string[]" | "datetime" | "any"; required?: boolean };

/** Information qu'un module sait recevoir. Il en publie le format ; les autres modules s'y conforment. */
export type ConsumeDecl = {
  topic: string;
  label: LocalizedString;
  /** Format attendu. Absent pour les sujets du cœur (core.entry). */
  schema?: TopicField[];
  /** L'admin peut restreindre les sources par étiquette. */
  tags?: boolean;
};

/** Demande de semis : voir `ctx.seedInstance`. */
export type SeedRequest = {
  /** Surnom d'admin de l'instance créée (rendu unique parmi les instances du module cible : « Agenda », « Agenda 2 »…). */
  nickname: string;
  /** Noms publics par langue ; absent = le surnom, dans chaque langue du site. */
  names?: Record<string, string>;
  /** Réglages initiaux, validés par le manifeste du module cible (secrets compris). Réglage traduisible : une chaîne (toutes les langues) ou une valeur par langue. */
  settings: Record<string, string | number | boolean | Record<string, string>>;
  /** Identifiant stable de CETTE graine (« ical-url ») : une graine déjà semée, même si l'instance a été supprimée depuis, n'est jamais semée de nouveau. */
  seedKey: string;
};
export type SeedResult = { created: boolean; instanceKey: string };

export type ProvideDecl = { topic: string; label?: LocalizedString };

/**
 * Une section que ce module ajoute à l'éditeur d'entrée d'un AUTRE module. `for` : les entrées concernées, par sujet (`topic`, recommandé : toute instance dont le module
 * le fournit via `provides`) ou par module (`module`). Le module hôte ne sait rien de cette section ; elle n'apparaît que si ce module est installé et actif.
 */
export type EntryPanelDecl = { id: string; for: { topic?: string; module?: string }; title: LocalizedString; help?: LocalizedString };

/**
 * (core 0.66.0) A column this module adds to the LIST of entries of ANOTHER module (the Content page): one switch per row. `for` picks the entries like `entryPanels` does
 * (a provided topic, or a module). `right`: a LOCAL right of this module (declared in `rights`, or `open` / `history`); the column is drawn only for a person who holds it.
 * The host module knows nothing about it; it appears only while this module is installed and active.
 */
export type EntrySwitchDecl = { id: string; for: { topic?: string; module?: string }; label: LocalizedString; help?: LocalizedString; right: string };

export type ModuleManifest = {
  apiVersion: number;
  id: string;
  name: LocalizedString;
  version: string;
  /** Version minimale du cœur (« 0.1.10 »), vérifiée à l'installation et à la mise à jour ; absent = aucune exigence. Voir compat.ts. */
  minCore?: string;
  description?: LocalizedString;
  author?: string;
  homepage?: string;
  license?: string;
  /** Fichier ES module du module, relatif à la racine du dépôt. Absent = module sans code. */
  main?: string;
  /** Icône (emoji) du module dans l'admin. */
  icon?: string;
  /** Catégorie. Défaut : "content" si `content` est déclaré, sinon "widget". */
  type?: ModuleType;
  /** Plateforme concernée (« twitch », « discord »…) : regroupe à l'écran les instances d'une même plateforme. Facultatif, purement visuel. Voir platform.ts. */
  platform?: string;
  /** "multiple" : autant d'instances que l'on veut (ex. plusieurs blogs). "single" : une seule. */
  instances: "single" | "multiple";
  content?: ContentConfig;
  /** Une instance de ce module a une page publique (montée sur un chemin). Défaut : oui si `content`. */
  page?: boolean;
  /** Suggère que la page de l'instance figure au menu du site (jamais imposé : la personne décide). Défaut : `content.showInNav`, sinon non. */
  suggestInMenu?: boolean;
  /** Chemin public proposé à la création d'une instance d'un module à page (défaut : la clé de l'instance). */
  basePath?: string;
  /** (0.2.12) Clé d'un réglage booléen : tant qu'il est faux, la page de l'instance est éteinte et n'apparaît nulle part (voir modules/publicPage.ts). */
  pageSetting?: string;
  /** (0.2.14) Le module liste des chemins de sa page dans `PageResult.sitemap` : le cœur lit alors la page de l'instance pour bâtir le plan du site et llms.txt (jamais autrement). */
  sitemapFromPage?: boolean;
  /** (0.2.14) Rangement dans l'administration, déclaré par le module : prime sur la déduction du cœur (voir menuPlacement.ts). Absent = la règle habituelle. */
  family?: "content" | "community" | "connections" | "overlays";
  /** (core 0.7.0) Sidebar section; see manifest.ts. */
  menuGroup?: "content" | "community" | "tools" | "connections";
  /** (core 0.13.0) Menu path of the entry: "Networks.Twitch" (see menuPath.ts). */
  adminMenu?: string;
  /** (core 0.13.0) Order inside the group, 0 to 999 (default 100). */
  adminMenuOrder?: number;
  /** (core 0.13.0) Titles of groups the core does not know, by canonical id. */
  adminMenuLabels?: Record<string, { en?: string; fr?: string }>;
  /**
   * (cœur après 0.6.1) Adresses de retour (OAuth…) enregistrées chez un service tiers : `{ path: "/m/{instance}/oauth/callback", label, where? }`. La page « Adresse du site » de l'administration
   * les met dans la liste de contrôle d'un changement de domaine, avec l'ancienne et la nouvelle adresse à copier. Un cœur plus ancien ignore la clé. Voir modules/addressDecl.ts.
   */
  returnAddresses?: ReturnAddressDecl[];
  /** (cœur après 0.6.1) Endroits hors du site où la personne a tapé l'adresse du site (`{ label, where }`) : rappelés dans la liste de contrôle d'un changement de domaine. Un cœur plus ancien ignore la clé. */
  siteAddressUses?: SiteAddressUseDecl[];
  /** Morceaux que les instances proposent à la page d'accueil. */
  sections: SectionDecl[];
  /** Informations que ce module digère (ses instances s'abonnent à des sources dans l'admin). */
  consumes?: ConsumeDecl[];
  /** Informations que ce module expose aux consommateurs (`exports.<sujet>` dans son code). */
  provides?: ProvideDecl[];
  /** Réglages propres à chaque instance. */
  settings: SettingField[];
  /** Modules dans lesquels une migration de données de ce module peut semer UNE instance (`ctx.seedInstance`). Le module cible doit offrir un service que celui-ci `requires`. */
  seeds?: SeedDecl[];
  /** (0.2.0) Plus petite version des données que ce module sait encore convertir (≤ `dataVersion`) : en dessous, l'instance est mise à l'écart. */
  dataFloor?: number;
  /** (0.2.0) Réglages d'une version précédente, repris par le module (`ctx.legacy`) : jamais affichés. `secret` : jamais hors de la mémoire. */
  legacySettings?: { key: string; secret?: boolean }[];
  /** (0.2.0) Collections du stockage d'une version précédente, vidées par le module après reprise (comptées par le rapport d'entretien). */
  legacyCollections?: string[];
  /** (cœur 0.6.5) Parmi `legacyCollections`, les copies de sécurité INERTES (jamais relues par le module) que la personne propriétaire peut supprimer, en mode avancé. */
  inertLegacyCollections?: string[];
  /** Groupes de réglages facultatifs (un bouton « Ajouter… » les ouvre). */
  optionalGroups?: OptionalGroupDecl[];
  /** (0.2.2) Onglets de la page d'admin : ajout, nouveau nom ou retrait d'un onglet par défaut (voir tabs.ts). Absent : Utiliser · Réglages · Sources · Général. */
  tabs?: TabDecl[];
  /** Sections ajoutées à l'éditeur d'entrée d'un autre module (`entryPanels` dans le code). */
  entryPanels?: EntryPanelDecl[];
  /** (core 0.66.0) Switch columns added to the entry list of another module (`entrySwitches` in the code). */
  entrySwitches?: EntrySwitchDecl[];
  /** Actions proposées à l'API MCP du cœur (désactivable). */
  mcp?: McpDecl[];
  /** (cœur 0.6.0) Types d'événements que le module écrit au journal du cœur (`ctx.api.log.write`) : clé, libellé fr/en, champs autorisés. Voir core/journal/events.ts. */
  logEvents?: LogEventDecl[];
  /** Ce qui se passe si l'utilisateur choisit ce module pendant l'assistant de première installation. Le cœur n'a aucune connaissance d'un module en particulier : tout est déclaré ici. */
  onboarding?: {
    /** Section placée sur l'accueil à la création (`count` = nombre d'entrées pour « latest »). */
    home?: { section: string; count?: number };
    /** Entrée d'exemple créée à la première installation, pour que le site ne soit pas vide. */
    sample?: { title: LocalizedString; summary?: LocalizedString; body?: LocalizedString };
    /** L'assistant demande à l'utilisateur ses liens (Twitch, YouTube…) et les range dans ce module. */
    collectsLinks?: boolean;
  };
  /** Modules activés dès le départ (défaut : oui). */
  defaultEnabled?: boolean;
  /** Déclaratif et informatif : affiché à l'administrateur avant activation. */
  permissions: ("slots" | "routes" | "storage" | "filters" | "sections" | "pages" | "topics" | "overlay" | "mcp" | "admin" | "mail" | "rawg" | "privacy" | "visitor.geolocation" | "files" | "instances.setup" | "secrets")[];
};

export type EntrySummary = {
  id: string;
  title: string;
  cover: string | null;
  icon: string | null;
  tags: string[];
  /** Valeurs des champs personnalisés de l'instance (les champs « ref » contiennent l'identifiant référencé). */
  fields: Record<string, unknown>;
  slug: string;
  summary: string;
  /** Contenu complet en Markdown. */
  body: string;
  url: string | null;
  code: string | null;
  path: string;
  publishedAt: Date | null;
};

/** Un élément reçu d'un fournisseur : champs du schéma du consommateur + sa provenance. */
export type TopicItem = Record<string, unknown> & { source: { instance: string; module: string; name: string } };

/** Identité visuelle du site, lue depuis les réglages du cœur (voir src/core/brand.ts). Lecture seule. */
export type ModuleBrand = {
  name: string;
  tagline: string;
  about: string;
  /** Le visuel de marque principal (symbole, sinon logo horizontal). */
  logo: string | null;
  /** Tous les logos du jeu : `wide` (horizontal), `square` (icône), `wideDark` et `squareDark` (pour fond sombre). */
  logos: { kind: "wide" | "square" | "wideDark" | "squareDark"; src: string }[];
  contactEmail: string;
  colors: { key: string; name: string; hex: string; role: string }[];
  font: { key: string; name: string; stack: string };
  defaultLocale: string;
  locales: string[];
};

/** Résultat de `ctx.api.privacy.declarations()` : un élément par module actif (100 au plus, triés par identifiant). */
export type PrivacyDeclarations = {
  modules: {
    module: string;
    name: string;
    /** Les instances actives de ce module (10 au plus). */
    instances: { key: string; name: string }[];
    /** Vrai si le module déclare quelque chose (`text` n'est alors pas vide). */
    declares: boolean;
    /** La déclaration par langue (500 caractères au plus par langue, 20 langues au plus) ; vide si rien n'est déclaré. */
    text: Record<string, string>;
  }[];
  /** Vrai s'il y avait plus de 100 modules actifs. */
  truncated: boolean;
};

/** Ce qu'un module écrit au journal central (`ctx.api.log.write`). L'acteur n'en fait JAMAIS partie : le cœur le déduit. */
export type LogEntryInput = {
  /** Clé d'un événement déclaré dans `logEvents` (« command.run »). Une clé non déclarée donne une ligne générique, sans données. */
  action: string;
  /** Ce sur quoi porte l'action (un nom, 200 caractères au plus) ; jamais de secret ni de texte du public. */
  target?: string;
  /** « info » (défaut, ou celui de l'événement), « warn » ou « error ». */
  level?: "info" | "warn" | "error";
  /** Les champs déclarés pour cet événement ; tout autre champ est écarté. */
  data?: Record<string, string | number | boolean>;
};

/** Résultat de `ctx.api.adminTheme()` (voir src/core/adminTheme.ts). */
export type ModuleAdminTheme = {
  css: string;
  scheme: "light" | "dark" | "auto";
  wordmark: { html: string; css: string };
};

export type ModuleApi = {
  /**
   * (core 0.26.0; no permission) Where the overlay page elements of THIS instance are placed: `placement(element?)` gives `{ placed, onActivePage, pages: [{ name, active }] }`
   * (visible elements only, 20 pages at most, never an address). For an honest "placed on an active overlay page" step in your own list of what is left to do.
   * An older core has no `ctx.api.overlays`: write `await ctx.api.overlays?.placement?.("alerts")` and show nothing without it.
   */
  overlays?: { placement(element?: string): Promise<{ placed: boolean; onActivePage: boolean; pages: { name: string; active: boolean }[] }> };
  /**
   * Journal central du site (cœur 0.6.0 ; aucune permission). Ne lève jamais : une ligne refusée (clé invalide) renvoie `false`. Le cœur déduit QUI agit
   * (la personne connectée, un assistant IA, le module lui-même ou le système), injecte le module et l'instance, écarte tout champ non déclaré et purge à l'écriture
   * (90 jours, 500 lignes par module). Un cœur plus ancien n'a pas `ctx.api.log` : écrire `ctx.api.log?.write(…)`.
   */
  log: {
    write(entry: LogEntryInput): Promise<boolean>;
  };
  topics: {
    /**
     * Récupère les informations des sources auxquelles CETTE instance est abonnée
     * (réglé dans l'admin). Le sujet doit être déclaré dans `consumes`.
     * `from` / `to` (facultatifs) : période demandée, en `Date` ou chaîne ISO 8601 ; `from <= to`, 400 jours au plus ; sinon l'appel LÈVE une erreur.
     * Les fournisseurs les reçoivent en `Date` dans `exports`, et peuvent les ignorer.
     */
    collect(topic: string, opts?: { limit?: number; from?: Date | string; to?: Date | string }): Promise<TopicItem[]>;
    /**
     * Comme `collect`, page par page : `limit` (200 au plus par page) et `cursor` (celui du `next` précédent, opaque, à ne pas fabriquer).
     * `next: null` = fini. Seul `core.entry` est vraiment lu par curseur ; les autres sujets n'ont qu'une page. Un curseur illisible lève une erreur.
     */
    collectPage(topic: string, opts?: { limit?: number; cursor?: string; from?: Date | string; to?: Date | string }): Promise<{ items: TopicItem[]; next: string | null }>;
  };
  siteUrl: string;
  entries: {
    /** Entrées publiées d'une instance (par défaut : la sienne). */
    list(opts?: { instance?: string; locale?: string; limit?: number }): Promise<EntrySummary[]>;
  };
  site(locale?: string): Promise<{ name: string; tagline: string; logo: string | null }>;
  /** Identité visuelle (nom, présentation, logo, palette, police) : exactement ce que le site utilise. */
  brand(locale?: string): Promise<ModuleBrand>;
  /**
   * Apparence de l'ADMINISTRATION pour les pages secrètes d'un module (télécommande, dock OBS…) (cœur après 0.6.6 ; aucune permission). Ne lève jamais, ne lit rien du site.
   * `css` : variables `--cur-*` seulement (jamais d'adresse ni de police externe), à poser dans un `<style nonce>` ; `scheme` : le mode obtenu ; `wordmark` : le nom « Curiosa »
   * (`html` + `css`) à utiliser tel quel. Un cœur plus ancien n'a pas `ctx.api.adminTheme` : écrire `ctx.api.adminTheme?.(…)` et garder ses couleurs de repli.
   * `festive` (core after 0.61.0, optional): "christmas" gives the accent values of the admin's December decoration; absent or unknown, the usual accents (an older core ignores it).
   */
  adminTheme(opts?: { scheme?: "light" | "dark" | "auto"; festive?: "christmas" | null }): ModuleAdminTheme;
  /**
   * (core after 0.67.0, read only, no permission) The fonts of the core's LIBRARY, with the public addresses the core already serves (`/fonts/<family>-<weight>-<subset>.<hash>.woff2`):
   * a module can load one with `FontFace` + `document.fonts.add`. Never a font a person uploaded, never a family outside the library. An older core has no `ctx.api.fonts`:
   * write `ctx.api.fonts?.library()` and fall back to the system fonts. See docs/POLICES.md.
   */
  fonts: { library(): { id: string; family: string; weights: number[]; files: { weight: number; subset: string; url: string }[] }[] };
  instances: {
    /** `id` et `adminPath` (« /admin/instances/<id> ») : pour renvoyer l'administrateur vers les réglages d'une instance d'un autre module. */
    list(opts?: { locale?: string; module?: string }): Promise<{ id: string; key: string; module: string; basePath: string | null; name: string; adminPath: string }[]>;
    /**
     * (core 0.15.0, permission "instances.setup"; without it: `[]`) Installed modules that offer a service you declare in `requires` and have NO instance yet (so they provide
     * nothing): what `setUp` can fix. Read only, never throws.
     */
    pending?(opts?: { locale?: string }): Promise<{ module: string; name: string; services: string[] }[]>;
    /**
     * (core 0.15.0, permission "instances.setup") Creates the default instance of one of the modules `pending` lists, like the "Set up" button of the extensions page. Only from an
     * `adminAction` clicked by an administrator (`no-person` / `denied` elsewhere), only for an installed module that offers a service you declare, only when it has no instance
     * (`present` otherwise). Logged as `instance.setup`. It never installs or updates code. `reason`: `no-permission`, `no-person`, `denied`, `undeclared`, `not-installed`, `failed`.
     */
    setUp?(moduleId: string): Promise<{ ok: true; state: "created" | "restored" | "present" } | { ok: false; reason: "no-permission" | "no-person" | "denied" | "undeclared" | "not-installed" | "failed" }>;
  };
  /**
   * Ce que les modules actifs déclarent collecter (`privacy` de leur manifeste), en lecture seule (cœur 0.2.6 ; permission « privacy »).
   * Sans la permission : `{ modules: [], truncated: false }`. Ne lève jamais. Texte et noms seulement, jamais un réglage ni une donnée.
   */
  privacy: {
    declarations(): Promise<PrivacyDeclarations>;
  };
  /**
   * Limiter of FAILED attempts (a wrong code, a wrong answer), no permission. The tiers are the sign-in ones (docs/SECURITE.md, "Essais ratés"): 5 failures in a row
   * block the key for 1 hour, then 3, 5, 8, 13, 21, 34, 55 and 89 hours; never permanent. `scope` (1 to 40 letters, digits, `.`, `_`, `-`) is private to your module; `key`
   * (500 characters at most; omitted or empty = one global counter) may be a code, a fingerprint from `ctx.api.visitor.fingerprint`, anything: only a keyed hash is stored.
   * Call `check` before looking at the attempt, `fail` when it was wrong, `succeed` when it was right (resets). A bad `scope` or `key` throws a TypeError (a bug in the module).
   */
  rateLimit: {
    check(scope: string, key?: string): Promise<{ allowed: boolean; retryAfterSec: number }>;
    fail(scope: string, key?: string): Promise<{ allowed: boolean; retryAfterSec: number; blocked: boolean }>;
    succeed(scope: string, key?: string): Promise<void>;
  };
  /**
   * Le visiteur d'une requête, SANS jamais voir son adresse (cœur 0.2.6, aucune permission). À utiliser pour une limite de débit au lieu de lire
   * `X-Forwarded-For` (dont le début est inventé par le visiteur).
   */
  visitor: {
    /**
     * Une empreinte courte (22 caractères) du visiteur de `request` (la requête d'une `route`, ou ses `Headers`) : HMAC avec un sel au hasard en mémoire,
     * renouvelé chaque jour ; propre à votre module et à `scope` (64 caractères au plus, par exemple le nom de la limite). Le cœur lit l'adresse selon la règle
     * de docs/SECURITE.md (l'entrée ajoutée par SON proxy, pas la première ; IPv6 par réseau /64). Gardez les compteurs en mémoire bornée et jamais l'adresse.
     * Derrière aucun proxy, tous les visiteurs ont la même empreinte (« local »).
     */
    fingerprint(request: Request | Headers, scope?: string): string;
  };
  /**
   * Liens courts du site (cœur après 0.5.0, aucune permission). `measured(url)` renvoie l'adresse à mettre dans votre bouton : si la personne qui gère le site a activé « Compter les clics
   * sur mes liens » ET qu'il a un lien court ACTIF (non terminé) pour cette destination, le chemin de ce lien court (`/ig`) ; sinon `url` telle quelle. Ne lève jamais, ne lit rien du visiteur.
   * `{ absolute: true }` : l'adresse complète du lien court (pour un e-mail ou un flux). Seules les adresses http(s) vers un autre site sont concernées.
   */
  links: {
    measured(url: string, opts?: { absolute?: boolean }): Promise<string>;
  };
  /** Données structurées (schema.org) pour les moteurs de recherche et les assistants IA. */
  seo: {
    /**
     * Prépare un JSON-LD à renvoyer dans l'emplacement `layout.head` : `{ type: "head", tags: [ctx.api.seo.jsonLd({ "@type": "Event", … })] }`.
     * Le cœur ajoute `@context`, borne la taille et échappe `</script>`. Renvoie `null` si la donnée est inutilisable (pas de `@type`, trop grosse).
     */
    jsonLd(data: Record<string, unknown>): { tag: "script"; jsonLd: Record<string, unknown> } | null;
  };
  /** (core 0.57.0, `minCore` 0.57.0) The rule of the `shares` field, for the action that receives its value. See docs/MODULES.md, "Shares field". */
  shares: {
    /**
     * `ids`: the ids of the items now (in order); `raw`: the text received in `values[name]` (or the split saved earlier). Returns `{ id: whole number }`, 0 to 100 each, 100 in total:
     * absent or invalid = equal shares, an id no longer in `ids` is dropped and its share goes to the others in proportion, a new id arrives at `floor(100 / (n + 1))` taken from the others in proportion.
     * Pure; never throws.
     */
    normalize(ids: readonly string[], raw?: unknown): Record<string, number>;
  };
  /**
   * (core after 0.65.0, `minCore` with that version; no permission) Reads a pasted profile address with the `social` block of YOUR manifest: the same function as the core's own
   * `social.link` button (a network module gets that button from the core when it has no export of its own). Returns `{ url, handle, tag }` (`handle` and `tag` are `null` when the address
   * names no account), or `null` when the text is empty, malformed, from another site or when your manifest has no valid `social` block. Pure; never throws. See docs/MODULES.md, "Social networks".
   */
  social: {
    profile(value: string): { url: string; handle: string | null; tag: string | null } | null;
  };
  /** Génère un QR code (SVG, fond transparent) pour un texte ou une URL. */
  qr(text: string): Promise<string>;
  /**
   * Rend une image PNG (`Response`) depuis une arborescence de boîtes `{ type: "div" | "span" | "p" | "b" | "img", props: { style, children, src } }`
   * (flexbox, styles en ligne). Une `img` n'accepte qu'un chemin du site ou une adresse https publique. Lève une erreur si la description est invalide.
   */
  png(spec: { width: number; height: number; tree: unknown }): Promise<Response>;
  /** Envoi d'e-mails au nom du site (nécessite la permission « mail »). Ne lève jamais : renvoie `{ ok, reason }`. */
  mail: {
    /** Le site a-t-il un serveur d'e-mail configuré ? */
    configured(): Promise<boolean>;
    /** `to` : « owner » (le contact du site) ou une adresse. Texte brut ; l'expéditeur est celui du site. */
    send(message: { to: "owner" | string; subject: string; text: string; replyTo?: string }): Promise<{ ok: true } | { ok: false; reason: "not_configured" | "no_recipient" | "invalid" | "rate_limited" | "failed" }>;
  };
  /**
   * (core 0.48.0, permission "secrets", `"minCore": "0.48.0"`) A sealed place for the values this instance must not leave readable in the database, such as the token of a bot.
   * The value is encrypted with the site secret (AES-256-GCM, bound to this instance and the name); only THIS instance reads it, with `get`. No admin page, assistant tool,
   * journal, audit line, readable backup summary or module list shows it (the audit log gets the name only). The backup keeps the sealed text only: restored on another server it cannot
   * be opened, `get` answers null and `state` answers "unreadable", so ask the owner for the value again. Removing the instance or the module erases it. Nothing throws; without the permission
   * every call is a refusal (`set` answers `no-permission`, `get` null, `has` false, `state` "absent", `remove` false, `names` `[]`).
   * Bounds: a name of 1 to 48 characters (letters, digits, `_`, `-`; starts with a letter), a value of 1 to 4096 characters, 20 names, 20 writes and 600 reads per minute and instance.
   * Never copy the value into a setting, the store, a log, a page, an answer of a service or an assistant tool: that would undo the protection.
   */
  secrets: {
    /** Seals and stores `value` under `name` (replaces it). `invalid-name` / `invalid-value` (empty, not a string, too long), `too-many` (20 names), `rate-limited`, `failed`. */
    set(name: string, value: string): Promise<{ ok: true } | { ok: false; reason: "no-permission" | "invalid-name" | "invalid-value" | "too-many" | "rate-limited" | "failed" }>;
    /** The value, or null when there is none, it cannot be opened on this server, the name is invalid, the permission is missing or the rate limit is reached. */
    get(name: string): Promise<string | null>;
    /** True only when a value is stored AND can be opened here. */
    has(name: string): Promise<boolean>;
    /** "set", "absent", or "unreadable" (stored but sealed by another server: ask for it again). */
    state(name: string): Promise<"set" | "unreadable" | "absent" | "rate-limited">;
    /** Deletes it; true when something was deleted. */
    remove(name: string): Promise<boolean>;
    /** The names stored for this instance (never values), 20 at most, sorted. */
    names(): Promise<string[]>;
  };
  /**
   * Fichiers que ce module garde et supprime (cœur 0.2.13 ; permission « files », `minCore: "0.2.13"`). Un fichier envoyé par /api/admin/upload appartient au cœur, sauf si
   * ce module le REVENDIQUE : seul ce propriétaire peut alors le supprimer (original et dérivés en cache). Aucune de ces fonctions ne lève ; sans la permission, elles
   * répondent `no-permission` (usage : zéros). Les fichiers envoyés avant la 0.2.13 ne sont pas revendiquables.
   * Les adresses sont celles que le cœur a rendues à l'envoi (`/uploads/<uuid>.<ext>`), avec ou sans cadrage (`?c=…`) ; tout autre texte est refusé (`invalid`).
   */
  files: {
    /**
     * Revendique un fichier qu'une personne vient d'envoyer. À appeler dans une `adminAction`, par la personne qui l'a envoyé, dans les 30 minutes (sinon `no-person`,
     * `not-uploader` ou `expired`). Jamais le fichier d'un autre module ni un fichier déjà revendiqué par un autre (`taken`) ; `unknown` : pas un envoi récent du cœur ;
     * `missing` : plus sur le disque ; `quota` : plafond du module atteint (4 Go ou 20 000 fichiers). Idempotent : redemander un fichier déjà à soi réussit (`already: true`).
     */
    claim(url: string): Promise<{ ok: true; url: string; bytes: number; already: boolean } | { ok: false; reason: "no-permission" | "no-person" | "invalid" | "unknown" | "not-uploader" | "expired" | "missing" | "taken" | "quota" }>;
    /**
     * Supprime un fichier revendiqué par cette instance : l'original sur le disque, ses dérivés en cache, puis son enregistrement (le journal d'audit en garde la trace).
     * Idempotent : un fichier déjà supprimé, jamais revendiqué ou inconnu donne `{ ok: true, removed: false }`. Le fichier d'une autre instance ou d'un autre module : `not-yours`.
     */
    remove(url: string): Promise<{ ok: true; removed: boolean } | { ok: false; reason: "no-permission" | "invalid" | "not-yours" | "failed" }>;
    /** Ce fichier est-il revendiqué par cette instance ? (Pour proposer « supprimer aussi le fichier » seulement quand c'est possible.) */
    owns(url: string): Promise<boolean>;
    /** Espace pris par les fichiers revendiqués par ce module (toutes ses instances) et plafonds. Sans la permission : zéros. */
    usage(): Promise<{ files: number; bytes: number; limitFiles: number; limitBytes: number }>;
    /**
     * (core 0.18.0) A file an AI ASSISTANT sends, in an MCP action that declares `"uploads": true` (anywhere else: `not-allowed`). Nothing is ever thrown; a refusal
     * carries `message`, an English sentence for the assistant (what is wrong, what to do), that the action may return as is. The finished file is ALREADY owned by
     * this instance (no claim): `remove`/`owns` work on it. See core/services/assistantUploads.ts.
     */
    upload?: {
      begin(input: { bytes: number; sha256: string; accept?: ("image" | "video" | "audio")[]; label?: string }): Promise<AssistantUploadBegin | AssistantUploadProblem>;
      chunk(input: { upload: string; index: number; data: string }): Promise<{ ok: true; received: number; total: number; complete: boolean } | AssistantUploadProblem>;
      finish(input: { upload: string }): Promise<AssistantUploadDone | AssistantUploadProblem>;
      cancel(input: { upload: string }): Promise<{ ok: true } | AssistantUploadProblem>;
    };
  };
  /**
   * DÉPRÉCIÉ depuis la 0.3.0 : préférez le service `game.cover` (`ctx.api.services.call("game.cover", "cover", { title })`, besoin facultatif). Simple relais vers le module « Jaquettes de jeux »
   * pour les modules d'avant (nécessite la permission « rawg »), sans repli : sans le module, `no-key`. Ne lève jamais ; la clé n'est jamais transmise.
   */
  rawg: {
    /** Une clé RAWG est-elle réglée (et ce module a-t-il la permission) ? */
    configured(): Promise<boolean>;
    /**
     * Jaquette du jeu `title` : `found` (url https), `none` (aucun résultat, ou « aucune jaquette » choisi par la personne propriétaire), `no-key`, `refused` (RAWG refuse la clé), `unreachable`.
     * Champs facultatifs (cœur 0.2.10, avec `found` seulement) : `name` (le jeu trouvé), `id` (son numéro RAWG), `ambiguous` (vrai si le titre est douteux : la personne propriétaire peut
     * le corriger dans l'admin). Une correction de la personne propriétaire est appliquée avant tout le reste.
     */
    cover(title: string): Promise<{ status: "found" | "none" | "no-key" | "refused" | "unreachable"; url: string | null; name?: string; id?: number; ambiguous?: boolean }>;
    /**
     * Les jeux que RAWG propose pour `title` (cœur 0.2.10) : 6 au plus, jaquette présente, du plus ressemblant au moins ressemblant. Pour afficher « Ce n'est pas le bon jeu ? »
     * (la correction se fait dans l'admin). Mêmes statuts que `cover`, mêmes garanties : ne lève jamais.
     */
    candidates(title: string): Promise<{ status: "found" | "none" | "no-key" | "refused" | "unreachable"; candidates: { id: number; name: string; year: number | null; platforms: string[]; url: string }[] }>;
  };
  /**
   * Client réseau NEUTRE et BORNÉ du cœur (aucune permission à déclarer). À préférer à `fetch` pour toute API externe : délai dur (8 s par défaut,
   * 20 s au plus ; dans une page publique, jamais plus que le temps restant de la page), https seulement, pause automatique après un 429 ou un quota
   * épuisé (les demandes suivantes reçoivent `rate` / `quota` SANS appel réseau jusqu'à `retryAt`), disjoncteur par hôte, déduplication des GET
   * identiques en cours (`shared: true`), file bornée (au-delà : `busy` immédiatement), une seule reprise au plus. Ne lève jamais.
   * Une réponse HTTP reçue donne `ok: true` avec son `status` (à vous de le juger), avec `json` si le corps est du JSON lisible, sinon `text`.
   */
  net: {
    request(req: NetRequest): Promise<NetResult>;
    /** État des hôtes contactés depuis le démarrage : `ok`, `slow`, `rate` / `quota` (jusqu'à `retryAt`), `down`. */
    health(): Promise<NetHealthItem[]>;
    /** Temps restant (ms) de la page publique en cours, ou null hors page publique (tâche, route, administration). */
    budgetMs(): number | null;
  };
  /**
   * Stockage privé de l'instance (messages reçus, compteurs…). Plafonds : `list` 100 par défaut, 10 000 au plus (au-delà, utilisez `page`) ;
   * `page` / `listByKey` 100 par défaut, 1 000 au plus ; `addMany` 5 000 lignes au plus par appel ; `key` 200 caractères au plus.
   */
  store: {
    add(collection: string, data: Record<string, unknown>, opts?: { key?: string | null }): Promise<string>;
    get(id: string): Promise<StoreRecord | null>;
    /** `key` absent = inchangée ; `key: null` l'efface. */
    update(id: string, data: Record<string, unknown>, opts?: { key?: string | null }): Promise<boolean>;
    list(collection: string, opts?: { limit?: number }): Promise<StoreRecord[]>;
    /** Lecture par pages (curseur opaque `(createdAt, id)` : ni doublon ni trou, même si des lignes arrivent entre deux pages). `next` = null à la dernière page. */
    page(collection: string, opts?: { limit?: number; cursor?: string | null; order?: "desc" | "asc"; key?: string }): Promise<StorePage>;
    /** L'enregistrement le plus ancien portant cette clé (la clé n'est pas unique). */
    getByKey(collection: string, key: string): Promise<StoreRecord | null>;
    listByKey(collection: string, key: string, opts?: { limit?: number; cursor?: string | null }): Promise<StorePage>;
    /** Ajoute jusqu'à 5 000 lignes en une transaction (tout ou rien) ; renvoie les identifiants dans l'ordre. */
    addMany(collection: string, rows: { data: Record<string, unknown>; key?: string | null }[]): Promise<string[]>;
    /** Compteur propre à l'instance, augmenté par le cœur quand ses données sont remplacées de l'extérieur (restauration, annulation de migration, reprise de données gardées). Sert à invalider un index gardé en mémoire. */
    generation(): Promise<number>;
    remove(id: string): Promise<void>;
    count(collection: string): Promise<number>;
    /** Atomic insert-if-absent of the document `id` of `collection`: `true` for the single caller that created it (version 1), `false` otherwise; never overwrites. */
    addIfAbsent(collection: string, id: string, value: Record<string, unknown>): Promise<boolean>;
    /** The document made by `addIfAbsent`, with its current version; `null` if absent. */
    getWithVersion(collection: string, id: string): Promise<{ id: string; createdAt: Date; value: Record<string, unknown>; version: number } | null>;
    /** Atomic compare-and-set on the version: `{ ok: true, version }`, or `{ ok: false, reason: "conflict", version }` (reread and retry), or `{ ok: false, reason: "not-found" }`. */
    updateIf(collection: string, id: string, expectedVersion: number, value: Record<string, unknown>): Promise<{ ok: true; version: number } | { ok: false; reason: "conflict"; version: number } | { ok: false; reason: "not-found" }>;
  };
  /** Appel d'un service offert par un autre module (voir `requires` / `offers`). Ne lève jamais. */
  services: {
    /** Y a-t-il un fournisseur actif de ce service ? */
    available(service: string): Promise<boolean>;
    /**
     * Les fournisseurs de ce service que ce module peut appeler (déclarés dans `requires`, facultatifs compris, version ≥ `min`), par ordre de création, 50 au plus.
     * `id` : identifiant STABLE de l'instance (à passer à `call(…, { provider })`) ; `name` : libellé lisible ; `master` : celui que `call` vise sans `provider`.
     * Service non déclaré ou sans fournisseur : `[]`. Cœur 0.2.0 (absent avant : tester `typeof ctx.api.services.providers === "function"`).
     */
    providers(service: string): Promise<{ id: string; key: string; name: string; module: string; version: number; each: boolean; master: boolean }[]>;
    /**
     * Appelle `method` du service sur le fournisseur qui répond (le maître ; pour un service `each`, la première instance par ordre de création). Le service doit être déclaré dans `requires` du manifeste.
     * `opts.provider` (cœur 0.2.0, `minCore: "0.2.0"` obligatoire) : l'`id` d'une instance de `providers(service)` ; seule elle répond (sans réplique, sauf si c'est le maître).
     * Fournisseur disparu, mis à l'écart ou étranger : `{ ok: false, reason: "unavailable" }`.
     * `opts.asCaller` (cœur 0.2.4, `minCore: "0.2.4"` pour compter dessus) : le fournisseur reçoit `ctx.can` pour LA PERSONNE qui vient de cliquer, et décide de SON droit. Ne marche que (1) dans une `adminAction`
     * (jamais dans un panneau, une route, une tâche, un service ou le MCP : `ctx.can` y reste faux), (2) pour une méthode que le fournisseur a listée dans `offers[].callerRights`, (3) pour une personne qui a ce droit.
     * Sinon : appel ordinaire, donc le fournisseur répond « denied ». Chaque appel qui porte ses droits est consigné au journal d'audit.
     */
    call(service: string, method: string, args?: unknown, opts?: { provider?: string; asCaller?: boolean }): Promise<{ ok: true; value: unknown } | { ok: false; reason: "undeclared" | "unavailable" | "no_method" | "failed" }>;
    /**
     * Appelle `method` sur TOUTES les instances actives d'un service offert avec `each: true` (chaque instance répond pour elle-même : plusieurs chaînes,
     * plusieurs comptes…), par ordre de création. Une entrée par instance ; `instance` = sa clé, `name` = son surnom lisible. Un fournisseur qui échoue
     * donne `{ ok: false, error }` (code court, jamais le message du fournisseur) sans gêner les autres. Service non-each : UNE entrée, la réponse du
     * maître (comme `call`). Service non déclaré dans `requires` ou sans fournisseur actif : `[]`. Ne lève jamais.
     */
    callAll(service: string, method: string, args?: unknown): Promise<Array<{ instance: string; name?: string; ok: true; value: unknown } | { instance: string; name?: string; ok: false; error: string }>>;
  };
};

/**
 * (core 0.48.0, `"minCore": "0.48.0"`) WHO CALLS a service method, as the CORE saw it. Delivered to the method as its third argument and as `ctx.caller`; an older method that only
 * takes `(ctx, args)` is unaffected. It is set by the core from its own registry: it is never read from the arguments, so the calling module cannot choose it.
 *   - `{ kind: "module", id, instance, instanceId }`: another module's instance called `ctx.api.services.call` or `callAll`, from ANY of its contexts (page, route, admin action, task,
 *     hook, migration, MCP action...). `id` = the module id, `instanceId` = the STABLE id of the instance (store this to remember an owner: a deleted and re-created instance gets a
 *     new one), `instance` = its key (readable, for logs and messages).
 *   - `{ kind: "core" }`: the core itself called the method (the legacy `ctx.api.rawg` relay and the backup conversion). No module is behind it.
 * There is no other way to reach a service method: the assistant (MCP) only reaches a module's own `mcp` actions, and a person only reaches `adminActions`.
 */
export type ServiceCaller =
  | Readonly<{ kind: "module"; id: string; instance: string; instanceId: string }>
  | Readonly<{ kind: "core" }>;

export type ModuleContext = {
  moduleId: string;
  /** (core 0.48.0) ONLY inside a method of `services`: who called it (see `ServiceCaller`). Read-only; `undefined` in every other context and on an older core. */
  readonly caller?: ServiceCaller;
  /** L'instance pour laquelle le module s'exécute : un module tourne une fois par instance. */
  instance: { id: string; key: string; basePath: string | null; name: string };
  /** Langue du visiteur (ou de l'admin, dans le panneau d'admin). */
  locale: string;
  /** (0.2.14) Dans une route `":slug"` : `{ slug }`, déjà vérifié (`[A-Za-z0-9_-]{1,80}`). `{}` ailleurs. Absent sur un cœur plus ancien. */
  params?: Readonly<{ slug?: string }>;
  defaultLocale: string;
  locales: string[];
  /**
   * (cœur 0.6.4) Le fuseau horaire du SITE, un nom IANA valide (« Europe/Brussels », « UTC ») : celui du réglage `site.timezone`, sinon celui du serveur (le même
   * repli que partout dans le cœur : liens courts, tableau de bord), « UTC » si la plateforme ne le dit pas. Jamais vide, jamais un nom que `Intl.DateTimeFormat` refuse.
   * C'est dans ce fuseau que « aujourd'hui » change pour le site : comparez-y les dates d'un réglage `period` ou `datetime`. Absent sur un cœur plus ancien : testez sa
   * présence (`typeof ctx.timezone === "string"`) et gardez votre repli d'avant.
   */
  timezone?: string;
  /** Réglage de l'instance, résolu pour la langue courante, avec sa valeur par défaut. */
  setting<T = string>(key: string): T | undefined;
  /**
   * Présent UNIQUEMENT pendant une migration de données (`migrations[N]`) ; refuse tout module non déclaré dans `seeds`. Crée UNE instance d'un module cible déclaré
   * (réglages initiaux validés par son manifeste, secrets compris), une seule fois par `seedKey`, sans jamais écraser une instance existante.
   * Renvoie `{ created, instanceKey }` (`created: false` : déjà semée plus tôt). Lève une erreur si la graine est refusée : la migration échoue alors
   * entièrement (instance mise à l'écart, « Réessayer »), et tout ce qu'elle a créé est défait.
   */
  seedInstance?(targetModuleId: string, request: SeedRequest): Promise<SeedResult>;
  /**
   * Présent UNIQUEMENT pendant une migration de données : efface un réglage de CETTE instance (déclaré dans `settings` du manifeste du module, dans toutes les
   * langues). Refusé tant qu'aucun `seedInstance` n'a abouti dans cette migration ; si la migration échoue, le réglage est remis comme avant.
   */
  clearSetting?(key: string): Promise<void>;
  /**
   * (0.2.0) Réglages hérités déclarés dans `legacySettings` du manifeste, pour CETTE instance : `keys()` les liste, `get` lit une valeur (null si absente ou vide),
   * `clear` l'efface (dans toutes les langues) une fois la reprise confirmée. Une clé non déclarée lève une erreur. Une valeur lue ne doit transiter qu'en mémoire :
   * jamais dans un journal, un message d'erreur, une réponse de service ni un bloc. Absent sur un cœur plus ancien.
   */
  legacy?: { keys(): string[]; get(key: string): Promise<string | number | boolean | null>; clear(key: string): Promise<void> };
  /**
   * Le thème réglé dans l'admin (couleurs dérivées, police) : exactement ce que le site utilise. Pour que l'apparence d'un module suive le site.
   * `background` (lecture seule, sans droit, absent sur un cœur plus ancien) : le fond du site, `layers` (le fond `.cbg` : réglage de la personne, sinon départ du skin) puis `skin`
   * (le `pageBackground` du skin actif). Ordre de peinture : couleur `bg`, `layers`, `skin` par-dessus. Jamais de CSS, jamais un aperçu. Voir docs/MODULES.md.
   */
  theme: Theme & { background?: ThemeBackground };
  /**
   * Visite en cours. `lastVisit` = date du passage précédent du visiteur, tenue par le cœur dans un cookie (le 1er janvier 1970 s'il est inconnu).
   * Sert à savoir ce qui est nouveau pour lui, cf. `news`.
   */
  visit: { lastVisit: Date };
  /** Traduction depuis locales/<langue>.json du module (repli : langue par défaut puis clé). */
  t(key: string, vars?: Record<string, string | number>): string;
  api: ModuleApi;
  /**
   * (core 0.19.0) Compositions of alerts (text placed on a picture): the engine for an overlay page (`composeScript()`, `composeCss()`), the checker
   * (`checkComposition`), the filling of texts (`resolveComposition`) and `copyPlacement`. Pure functions. Absent on an older core: test it and keep showing the
   * media alone. See docs/MODULES.md, "Compositions". (core 0.24.0) Also the helpers of overlay ELEMENTS: `tokens(query)` (the common-style tokens as one
   * `:root` rule), `tvFactor(query)` and `tvTokens(query)` (the TV type scale). See docs/OVERLAY-ELEMENTS.md. (core 0.30.0) And the ANIMATION kit: `animateScript()`
   * (the engine that draws gauges, levels and counters in the style of the page's skin), `animateOptions()`, `checkAnimateState(state)`, `animateKitPage(opts)`.
   * See docs/OVERLAY-ANIMATIONS.md.
   */
  overlay?: import("@/core/overlays/moduleKit").OverlayKit;
  /**
   * (core 0.38.0, no permission) The matching rule of the live search, for a list the module paginates itself (`table` with `searchable: "server"`): `fold(text)`, `query(raw)` (the
   * `q` of the address, trimmed and bounded) and `matches(parts, raw)` (accents and case ignored, every word found). See docs/MODULES.md, "Server search". An older core has no
   * `ctx.search`: test `typeof ctx.search?.matches === "function"` (and ask `minCore: "0.38.0"` when your list depends on it).
   */
  search?: import("./searchKit").SearchKit;
  /**
   * (0.2.0) La personne qui regarde l'administration a-t-elle ce droit du module (identifiant LOCAL : « email.view », préfixé « <module>: » par le cœur) ?
   * Vrai seulement dans un contexte d'administration d'un humain (`adminPanel`, `adminActions`, `entryPanels`) ; toujours faux ailleurs (page publique,
   * route, overlay OBS, tâche, service, MCP). Toujours présent depuis la 0.2.0 : un module à `minCore` ≥ 0.2.0 l'appelle directement, sans garde.
   */
  can(rightId: string): boolean;
  /**
   * (core 0.66.0, `minCore: "0.66.0"`) The person who looks at the administration: `{ id, name }` in an administration context of a human (`adminPanel`, `adminActions`, `entryPanels`,
   * `entrySwitches`), `null` everywhere else (public page, route, overlay, task, assistant, and the provider of a service called `asCaller`, which learns what the person may do, never who they are). Only these two fields: never the e-mail, the role or the rights (use
   * `ctx.can` for rights). `id` is stable (it is the `id` of the `core.user` topic) and is what a module keeps to say that a thing belongs to a person.
   */
  viewer: { readonly id: string; readonly name: string } | null;
  /**
   * (0.2.0) Résout un réglage `choice` de cette instance (voir `ChoiceResolution`). Ne lève jamais ; borné (3 s). Pour un `choice` de source `providers` :
   * `ctx.api.services.call(service, méthode, args, { provider: r.id })` quand le statut est `chosen` ou `only` (ou `missing` avec un `id`).
   * Absent sur un cœur plus ancien (qui refuse d'ailleurs un manifeste avec `choice` : `minCore: "0.2.0"`).
   */
  resolveChoice?(key: string): Promise<ChoiceResolution>;
};

export type SlotContext = ModuleContext & {
  /** Présent pour page.* et entry.* : l'instance dont on affiche la page (pas forcément celle du module). */
  page?: { key: string; basePath: string | null };
  /** Présent pour entry.* */
  entry?: { id: string; title: string; slug: string };
};

export type RouteHandler = (request: Request, ctx: ModuleContext) => Response | Promise<Response>;

export type TopicQuery = { locale: string; limit: number; tags: string[]; from?: Date; to?: Date };

/** Rendu d'un overlay (source navigateur OBS) : page nue, fond transparent, sous /overlays/<clé>. */
export type OverlayResult = { html: string; css?: string; script?: string; title?: string };

/**
 * (0.5.0) Ce que le cœur demande à un module pour un ÉLÉMENT de page d'overlay (déclaré dans `overlayElements` du manifeste). Le module répond par l'ADRESSE de son élément,
 * calculée côté serveur avec ses propres secrets : aucun secret de module n'apparaît dans l'administration. Voir docs/OVERLAY-ELEMENTS.md.
 * - `width` / `height` : taille de la fenêtre dans laquelle l'élément s'affichera (taille naturelle pour « scale », fenêtre virtuelle pour « ratio », taille réelle pour « fluid »).
 * - `style` : le style commun de la page (`--ov-*`), ou null si l'élément ne le suit pas (`followsStyle: false`).
 * - `options` : valeurs des options déclarées, déjà contrôlées par le cœur ; le module les valide encore et IGNORE ce qu'il ne connaît pas (un événement supprimé, par exemple).
 */
export type OverlayElementRequest = {
  element: string;
  fit: "scale" | "ratio" | "fluid";
  width: number;
  height: number;
  style: { text: "light" | "dark"; surface: "transparent" | "soft"; corners: "round" | "square" } | null;
  options: Record<string, string | number | boolean>;
  lang: string;
};
/** Adresse de l'élément : un chemin du site (`/overlays/<clé>?k=…`, `/m/<clé>/element?…`), jamais une adresse externe. Le cœur y ajoute les paramètres `ov-*` et `opt-*` (réservés). */
export type OverlayElementAddress = { url: string };

export type PageResult = {
  title?: string;
  description?: string;
  blocks: Block[];
  /** Affiche la page d'erreur 404. */
  notFound?: boolean;
  /**
   * Scripts de CETTE page seulement (cœur 0.2.6) : noms de fichiers du dossier `scripts/` du module (`"faq.js"`), 3 au plus, 32 Ko chacun. Le cœur les sert lui-même,
   * en `defer`, avec une empreinte d'intégrité, jamais en ligne. Un nom invalide ou un fichier absent est ignoré.
   */
  scripts?: string[];
  /**
   * (0.2.14) `"noindex"` : le cœur pose lui-même `<meta name="robots" content="noindex, nofollow">` sur CETTE page (page d'avertissement, d'attente, de confirmation…). Toute autre valeur
   * est ignorée : un module ne peut que RÉDUIRE l'exposition de sa page, jamais écrire un en-tête ni une directive. Un cœur plus ancien ignore la clé (`minCore: "0.2.14"`).
   */
  robots?: "noindex";
  /**
   * (0.2.14) Chemins de CETTE instance à ajouter au plan du site (`/sitemap.xml`) et à `llms.txt`, lus sur la page de l'instance (segments vides) seulement pour un module qui
   * déclare `"sitemapFromPage": true` dans module.json. Chemins complets du site, sous l'adresse de l'instance (`/${ctx.instance.basePath}/mentions`) : 50 au plus, 5 niveaux au plus,
   * segments `[A-Za-z0-9_-]{1,80}`. Les autres sont écartés sans bruit. Les règles de `hasPublicPage` s'appliquent (page éteinte : rien n'est listé).
   */
  sitemap?: string[];
};

/** Un fichier texte ajouté à la sauvegarde ; `path` est relatif au dossier de l'instance (`modules/<instance>/<path>`). */
export type BackupFile = { path: string; content: string };

/** (core 0.8.0) One value of an overlay context: a stable `id` (what rules store) and a readable `name`. */
export type OverlayContextValue = { id: string; name: string };
/**
 * (core 0.8.0) What a module provides for a context declared in `overlayContexts`. `current` answers the value now (or null: nothing known, offline…);
 * `values` lists the values known so far, for the picker of the rules table (`search` may be empty; return at most `limit`). Both run SERVER side with the module's secrets.
 */
export type OverlayContextProvider = {
  current: (ctx: ModuleContext) => OverlayContextValue | null | undefined | Promise<OverlayContextValue | null | undefined>;
  values?: (ctx: ModuleContext, query: { search: string; limit: number }) => OverlayContextValue[] | Promise<OverlayContextValue[]>;
};

export type ModuleDefinition = {
  /** Contribue des blocs à un emplacement du site (une fois par instance active). */
  slots?: Partial<Record<Slot, (ctx: SlotContext) => Block[] | null | undefined | Promise<Block[] | null | undefined>>>;
  /** Morceaux placés sur la page d'accueil. `options` = réglages du placement. Les modules à contenu ont déjà la section "latest". */
  sections?: Record<string, (ctx: ModuleContext, options: Record<string, unknown>) => Block[] | null | undefined | Promise<Block[] | null | undefined>>;
  /**
   * Y a-t-il du nouveau dans cette instance depuis la dernière visite (`ctx.visit.lastVisit`) ? Le cœur affiche alors une pastille sur son lien
   * du menu. Absent = règle du cœur : des entrées publiées depuis cette date. Libre au module de compter autre chose (un message, un score…).
   * Un visiteur inconnu (1970) n'a rien manqué : le cœur n'affiche alors aucune pastille.
   */
  news?: (ctx: ModuleContext) => boolean | Promise<boolean>;
  /**
   * Pastille du menu d'admin : nombre d'éléments qui attendent l'équipe dans cette instance (messages à lire, fiches à vérifier…). 0 = pas de pastille.
   * Appelée à chaque affichage de l'admin : restez rapide. Une erreur n'affiche simplement pas de pastille.
   */
  adminBadge?: (ctx: ModuleContext) => number | Promise<number>;
  /** Page publique de l'instance, montée sur son chemin. `segments` = ce qui suit le chemin. Absent = rendu par défaut du cœur (liste + entrées) pour les modules à contenu. */
  page?: (ctx: ModuleContext, request: { segments: string[]; /** (0.2.14) `"sitemap"` : le cœur lit la page pour le plan du site (module qui déclare `sitemapFromPage`) : ne comptez pas une visite. */ for?: "sitemap" }) => PageResult | null | Promise<PageResult | null>;
  /** Overlay : rendu de la page /overlays/<clé de l'instance> (modules de type "overlay"). */
  overlay?: (ctx: ModuleContext, request: { query: URLSearchParams }) => OverlayResult | Promise<OverlayResult>;
  /**
   * (0.5.0) Éléments proposés aux pages d'overlay, par identifiant déclaré dans `overlayElements` du manifeste (`minCore: "0.5.0"`). La fonction reçoit la taille, le style commun et les
   * options (voir `OverlayElementRequest`) et répond par l'adresse de l'élément (voir `OverlayElementAddress`), ou null s'il n'est pas disponible. Un élément supporte PLUSIEURS
   * lecteurs en même temps (le même élément peut figurer dans plusieurs pages) : chaque lecteur a son propre repère dans le flux d'événements. Un cœur plus ancien ignore la clé.
   */
  overlayElements?: Record<string, (ctx: ModuleContext, request: OverlayElementRequest) => OverlayElementAddress | null | Promise<OverlayElementAddress | null>>;
  /** (core 0.8.0) Context values offered to overlay pages, by id declared in `overlayContexts` of the manifest (`minCore: "0.8.0"`). See `OverlayContextProvider`. */
  overlayContexts?: Record<string, OverlayContextProvider>;
  /** Informations exposées aux consommateurs, par sujet déclaré dans `provides`. Exécuté pour chaque instance fournisseuse. */
  exports?: Record<string, (ctx: ModuleContext, query: TopicQuery) => Record<string, unknown>[] | Promise<Record<string, unknown>[]>>;
  /** Routes exposées sous /m/<clé d'instance>/<route> (GET et POST). */
  routes?: Record<string, RouteHandler>;
  // (0.2.14) Une clé qui finit par `:slug` (`"go/:slug"`, ou `":slug"`) accepte EN PLUS un dernier segment libre `[A-Za-z0-9_-]{1,80}`, reçu dans `ctx.params.slug`. La route de nom exact l'emporte toujours.
  /** Transforme le corps markdown d'une entrée avant son rendu (ex. shortcodes). */
  filters?: { entryBody?: (body: string, ctx: SlotContext) => string | Promise<string> };
  /**
   * Contenu du panneau d'admin de l'instance : onglet « Utiliser » par défaut. `query` = paramètres de l'URL d'admin.
   * (0.2.5) Un bloc peut viser un autre onglet avec `tab` (voir `PanelBlock`) : il s'affiche AU-DESSUS des réglages de cet onglet.
   */
  adminPanel?: (ctx: ModuleContext, request: { query: Record<string, string> }) => PanelBlock[] | Promise<PanelBlock[]>;
  /**
   * (cœur après 0.6.1) Ce que le module montre au TABLEAU DE BORD, par identifiant déclaré dans `dashboard` du manifeste. `tasks.<id>(ctx)` renvoie un nombre (ce qui attend une action ; 0 = rien à montrer) ;
   * `cards.<id>(ctx)` renvoie `{ value, detail? }` pour une carte `counter`, ou `{ rows: [{ title, detail?, href? }] }` (5 lignes au plus) pour une carte `list`. Le cœur appelle ces fonctions
   * À L'AFFICHAGE seulement (jamais en tâche de fond), avec 1,5 seconde au plus par appel, et une réponse est gardée 20 secondes : restez rapide et lisez une donnée déjà calculée (un compteur de stockage,
   * un nombre de lignes), jamais un service externe. Une erreur ou un délai dépassé masque seulement ce module. Le contexte ne dépend pas de la personne : le cœur filtre par droits.
   */
  dashboard?: {
    tasks?: Record<string, (ctx: ModuleContext) => number | Promise<number>>;
    cards?: Record<string, (ctx: ModuleContext) => unknown | Promise<unknown>>;
  };
  /** Actions déclenchées par les blocs `adminForm` et les boutons de ligne des `table` du panneau d'admin. */
  /**
   * Forme fonction : réservée aux administrateurs (comme avant). Forme objet (0.2.0) : `{ right: "phone.edit", run }` : le cœur vérifie `<module>:open`
   * ET ce droit (préfixé par le cœur) AVANT d'appeler `run` ; une personne d'un rôle personnalisé qui a ces droits peut alors l'exécuter.
   */
  adminActions?: Record<string, AdminActionHandler | AdminActionSpec>;
  /**
   * (0.2.0) Téléchargements d'ADMINISTRATION (un export de fiches, un journal…), par nom ; un bloc `{ type: "download", name }` du panneau d'admin les propose.
   * Le fichier est produit PAR MORCEAUX par `generate` (un générateur asynchrone : jamais construit en entier en mémoire ; lisez le stockage par `store.page`)
   * et servi par une route du CŒUR, réservée aux personnes connectées qui ont le droit (`right` : identifiant local d'un droit déclaré dans `rights` ;
   * absent = administrateurs) et notée au journal d'audit. N'exposez JAMAIS un export privé par `routes` : ces routes sont publiques.
   * Limites du cœur : 512 Mo et 10 minutes au plus, 2 téléchargements en même temps par personne ; un générateur qui ne produit plus rien pendant 60 s est coupé.
   * `params` : les valeurs du bloc, renvoyées par le navigateur : à valider comme toute entrée. Un cœur plus ancien ignore cette clé (exigez `minCore` 0.2.0).
   */
  adminDownloads?: Record<string, AdminDownloadSpec>;
  /**
   * Sections ajoutées à l'éditeur d'entrée d'un autre module, par `id` (déclarées dans `entryPanels` du manifeste). `render` renvoie les blocs de la section pour CETTE entrée ;
   * `actions` : ce que ses blocs `adminForm` et boutons de ligne déclenchent (enregistrées sans quitter la page). Mêmes rôles que l'éditeur d'entrée (éditeur et plus).
   * Les données restent chez le module qui fournit la section (sa clé : `entry.id`) ; le module hôte n'en sait rien.
   */
  entryPanels?: Record<string, EntryPanel>;
  /**
   * (core 0.66.0) Code of the switch columns declared in `entrySwitches` of the manifest, by `id`. `read(ctx, entries)` is called ONCE per page of the list, with the entries shown,
   * and answers `{ [entry.id]: boolean }`; `toggle(ctx, entry, on)` is called for one entry, with the state wanted (never "invert"), after the core re-read the entry and checked
   * the right declared in the manifest. Both run for the person who looks at the list (`ctx.can` works). The data stays with this module; the host module knows nothing.
   */
  entrySwitches?: Record<string, EntrySwitch>;
  /**
   * (core 0.31.0) Code of the place sections declared with `places[].blocks: true`, by section id. `render` returns the blocks of the section (the core adds the
   * declared settings itself); their forms and row buttons run the module's `adminActions`, as on its own page. Rendering `[]` hides the section when it has no setting.
   */
  placeSections?: Record<string, PlaceSectionCode>;
  /** Implémentation des actions MCP déclarées dans `mcp` du manifeste. */
  mcp?: Record<string, McpHandler>;
  /**
   * Migrations de données. `migrations[N](ctx)` fait passer les données d'UNE instance de la version N-1 à la version N
   * (`dataVersion` du manifeste). Le cœur les exécute, dans l'ordre, après une mise à jour du module et après une restauration
   * de sauvegarde, pour chaque instance qui est en retard. Voir src/core/modules/dataMigrations.ts.
   */
  migrations?: Record<number, (ctx: ModuleContext) => void | Promise<void>>;
  /**
   * Sauvegarde. Le cœur sauvegarde déjà, pour tout module, ses réglages, son stockage (`ctx.api.store`) et les entrées de ses
   * instances. `readable` ajoute à la sauvegarde des fichiers LISIBLES SANS LE FRAMEWORK (CSV, Markdown, texte…) pour les
   * données que le module juge importantes : si le framework disparaît, l'utilisateur les relit avec n'importe quel éditeur.
   */
  backup?: {
    readable?(ctx: ModuleContext): BackupFile[] | Promise<BackupFile[]>;
  };
  /**
   * Tâches planifiées. Le cœur les exécute en arrière-plan (un passage par minute) pour chaque instance ACTIVE : jamais deux fois en même temps,
   * une erreur n'arrête ni les autres tâches ni le serveur, le dernier résultat est mémorisé. Voir src/core/services/scheduler.ts.
   */
  tasks?: Record<string, ModuleTask>;
  /**
   * Services offerts aux autres modules (déclarés dans `offers` du manifeste) : `services["contact.store"].add(ctx, args)`. `ctx` est celui de
   * l'instance qui FOURNIT le service. Un module qui `requires` ce service l'appelle par `ctx.api.services.call(…)`.
   */
  services?: Record<string, Record<string, (ctx: ModuleContext, args: unknown, caller: ServiceCaller) => unknown | Promise<unknown>>>;
  hooks?: {
    onInstanceCreate?(ctx: ModuleContext): void | Promise<void>;
    onInstanceDelete?(ctx: ModuleContext): void | Promise<void>;
  };
};

/** L'entrée dont on édite la fiche, telle que le cœur la décrit à un module qui ajoute une section à l'éditeur (jamais lue du navigateur : le cœur la relit à chaque appel). */
export type EntryPanelTarget = {
  id: string;
  title: string;
  slug: string;
  /** Adresse publique de l'entrée (« /sponsors/mon-sponsor »). */
  path: string;
  /** Clé de l'instance qui contient l'entrée. */
  instance: string;
  /** L'entrée est-elle publiée ? (brouillon, programmée ou expirée : non) */
  published: boolean;
};
/** Qui regarde la fiche : mode avancé et rôle (« owner », « admin » ou « editor » ; une personne d'un rôle personnalisé qui modifie les contenus vaut « editor »). Pour un droit précis, utilisez `ctx.can`. */
export type EntryPanelView = { advanced: boolean; role: "owner" | "admin" | "editor" };
/** (core 0.31.0) A place section rendered by the module's code (see `placeSections`). `query`: the address parameters of the place page. */
export type PlaceSectionView = { advanced: boolean; query: Record<string, string> };
export type PlaceSectionCode = { render(ctx: ModuleContext, view: PlaceSectionView): Block[] | Promise<Block[]> };
export type EntryPanelActionHandler = (ctx: ModuleContext, entry: EntryPanelTarget, values: Record<string, string>) => AdminActionResult | Promise<AdminActionResult>;
/** (core 0.66.0) The code of one switch column (see `entrySwitches`). */
export type EntrySwitch = {
  read(ctx: ModuleContext, entries: EntryPanelTarget[]): Record<string, boolean> | Promise<Record<string, boolean>>;
  toggle(ctx: ModuleContext, entry: EntryPanelTarget, on: boolean): AdminActionResult | Promise<AdminActionResult>;
};
export type EntryPanel = {
  /**
   * `view.advanced` : la personne a choisi le mode avancé (options de technicien seulement dans ce cas). `view.role` : son rôle (un éditeur n'ouvre pas les pages d'administration
   * des modules : ne lui proposez pas de lien vers elles). Rendre `[]` masque la section.
   */
  render(ctx: ModuleContext, entry: EntryPanelTarget, view: EntryPanelView): Block[] | Promise<Block[]>;
  actions?: Record<string, EntryPanelActionHandler>;
};

export type ModuleTask = {
  /** Intervalle minimal entre deux exécutions (≥ 1 minute ; le cœur ne passe qu'une fois par minute). */
  everyMinutes: number;
  run(ctx: ModuleContext): void | Promise<void>;
};

/** Sous-ensemble de JSON Schema accepté pour décrire les arguments d'une action MCP. */
export type JsonSchemaLite = {
  type: "object";
  properties?: Record<string, {
    type: "string" | "number" | "integer" | "boolean" | "array"; description?: string; enum?: string[]; maxLength?: number; minimum?: number; maximum?: number;
    /** Array of short strings, or (core tools) of flat objects whose properties are strings: `{ type: "object", properties: { url: { type: "string" } }, required: ["url"] }`. */
    items?: { type: "string" } | { type: "object"; properties: Record<string, { type: "string"; description?: string; maxLength?: number }>; required?: string[] };
    /** Array only: most elements (default 100). */
    maxItems?: number;
  }>;
  required?: string[];
};

/** Action exposée par le module à l'API MCP du cœur (voir docs/MODULES.md). */
export type McpDecl = {
  name: string;
  description: string;
  /** Lecture seule (défaut : non). Les jetons « lecture » n'ont accès qu'aux actions en lecture seule. */
  readOnly?: boolean;
  /**
   * Accordée par défaut aux nouveaux jetons ? Un module peut implémenter plus d'actions qu'il n'en active
   * d'office : l'administrateur accorde les autres à la main, jeton par jeton, action par action.
   * Défaut : oui pour une lecture seule, NON pour une action qui écrit.
   */
  default?: boolean;
  /** Action irréversible (suppression…) : signalée comme telle, confirmation avant de l'accorder. Doit être `default: false`. */
  destructive?: boolean;
  /**
   * (core 0.18.0) The action receives a file from the assistant through `ctx.api.files.upload` (begin, chunk, finish, cancel). Needs the `files` permission; never
   * read-only, never on by default (the owner grants it). An older core ignores the key: `ctx.api.files.upload` is then absent. See docs/MODULES.md, "Files an assistant sends".
   */
  uploads?: boolean;
  /**
   * (core 0.46.0) What a PERSONAL AI (an AI that belongs to a user) needs from its owner to see and call this action: a LOCAL right id of this module (see `rights`, or the
   * implicit `open`), for example `"phone.edit"`. A personal AI is limited to what its owner can do, so an action WITHOUT `right` is hidden from personal AIs until the module
   * declares one (independent accesses are not concerned). A right of another module, or an unknown id, gives an action nobody can call that way. An older core ignores the key.
   */
  right?: string;
  input?: JsonSchemaLite;
};

/** `actor` : le jeton MCP qui appelle (à reporter dans les champs « modifié par » des données). */
export type McpHandler = (ctx: ModuleContext, args: Record<string, unknown>, actor: { name: string }) => unknown | Promise<unknown>;
/** `grid` : réponse d'une action de génération du bloc `gridEditor` (`generateAction`) — un tracé proposé, jamais enregistré par le cœur. */
export type AdminActionResult = { ok?: string; error?: string; /** Erreurs PAR CHAMP (nom du champ → message) : chacune s'affiche juste sous son champ (conseillé, voir docs/MODULES.md « forms.fieldErrors »). `error` reste le bandeau pour ce qui ne concerne aucun champ. */ errors?: Record<string, string>; redirect?: string; grid?: { width: number; height: number; cells: string } };
export type AdminActionHandler = (ctx: ModuleContext, values: Record<string, string>) => AdminActionResult | Promise<AdminActionResult>;
/** Action d'admin protégée par un droit du module (identifiant local, ou « <ce module>:<id> » ; le droit d'un autre module est toujours refusé). */
export type AdminActionSpec = { right: string; run: AdminActionHandler };

/** Un téléchargement d'administration (voir `ModuleDefinition.adminDownloads`). */
export type AdminDownloadSpec = {
  /** Droit du module (identifiant local, ou « <ce module>:<id> ») ; absent = administrateurs. Le droit d'un autre module est toujours refusé. */
  right?: string;
  /** Nom du fichier proposé (le cœur l'assainit et force l'extension du type). */
  filename(ctx: ModuleContext, params: Record<string, string>): string;
  contentType: "text/csv" | "application/json" | "text/plain";
  /** Le contenu, morceau par morceau (texte UTF-8). */
  generate(ctx: ModuleContext, params: Record<string, string>): AsyncIterable<string>;
};

/** Aide de typage : `export default defineModule({...})`. */
export function defineModule(def: ModuleDefinition): ModuleDefinition {
  return def;
}

/**
 * The text of a module value for a person: requested language -> site main language -> English. Nothing else (never the "first" language of the object, never French
 * by default). A plain string is returned as written. Empty when no language of the chain exists: the caller shows its own neutral fallback (the identifier).
 */
export function localized(value: LocalizedString | undefined, locale: string, defaultLocale: string): string {
  return pickText(value, locale, defaultLocale);
}

/** Autorisation de semer : le module cible, et pourquoi (affiché à l'administrateur). */
export type SeedDecl = { module: string; reason: LocalizedString };

/** (core 0.18.0) Assistant uploads, see `ctx.api.files.upload`. */
export type AssistantUploadProblem = { ok: false; reason: "not-allowed" | "invalid" | "busy" | "unknown" | "expired" | "incomplete" | "hash" | "type" | "size" | "probe" | "quota" | "failed"; message: string };
export type AssistantUploadBegin = { ok: true; upload: string; putUrl: string; partBytes: number; chunkBytes: number; chunks: number; expiresAt: string; maxBytes: number };
export type AssistantUploadDone = { ok: true; url: string; kind: "image" | "video" | "audio"; type: string; bytes: number; label: string; width: number | null; height: number | null; durationSeconds: number | null; codec: string | null; /** (core 0.18.0) transparent video or GIF; null when not read */ alpha: boolean | null; already: boolean };
