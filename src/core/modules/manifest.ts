import { z } from "zod";
import { MODULE_API_VERSION } from "../config";
import { COLOR_TOKENS } from "../color";
import { groupIssues } from "./groups";
import { MULTI_VALUE_RE, siteDefaultRef } from "./settingValues";
import { checkDateTime, parsePeriod } from "../adminkit/values";
import { PLATFORM_PATTERN, parsePlatformInfo } from "./platform";
import { parseMenuPath } from "./menuPath";
import { MENU_ICON_KEYS } from "../adminSidebar";
import { socialSpecSchema } from "../socialSpec";
import { shortLinkIssues, shortLinkSchema } from "./shortLink";
import { computedLevelOf, isForcedPeople, isMcpCategory, levelRank, MCP_CATEGORIES, TOOL_LEVELS } from "../services/mcp/categories";
import { actionRight, HISTORY, MAX_MODULE_RIGHTS, OPEN, RIGHT_ID_RE } from "../auth/rights";
import { dashboardIssues, dashboardSchema } from "../dashboard/spec";
import { EVENT_KEY_MAX, EVENT_KEY_RE, FIELD_KEY_RE, JOURNAL_LIMITS, LEVELS, logEventIssues } from "../journal/events";
import { SERVICE_RE } from "./serviceVersions";
import { NO_CREATE_REFERS, REFERS_TO } from "./choiceValues";
import { MAX_TAB_ENTRIES, TAB_ID_RE, TAB_LABEL_MAX, tabIssues } from "./tabs";
import { placeIssues } from "./places";
import { moduleSkinIssues, moduleSkinSchema } from "./skinDecl";
import { overlayElementIssues, overlayElementsSchema } from "../overlays/decl";
import { overlayContextIssues, overlayContextsSchema } from "../overlays/contextDecl";
import { previewIssues, previewsSchema } from "./previews";
import { MAX_IMAGE_HOSTS, isDeclarableImageHost } from "../adminkit/image";
import { LANG_CODE_RE } from "../i18n/audit.mjs";
import { toolLabelProblem } from "../services/mcp/toolLabels";
import { bridgeDeclIssues } from "./assistantActions";
import { MAX_ADDRESS_DECLS, returnAddressIssues, returnAddressSchema, siteAddressUseSchema } from "./addressDecl";

const localized = z.union([z.string().max(500), z.record(z.string(), z.string().max(500))]);
const methodName = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/);
/** Source des options d'un réglage `choice` (cœur 0.2.0 ; un cœur plus ancien refuse `type: "choice"` : d'où `minCore: "0.2.0"`). */
const choiceSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("providers"), service: z.string().regex(SERVICE_RE), min: z.number().int().min(1).max(1000).optional() }),
  z.object({ kind: z.literal("service"), service: z.string().regex(SERVICE_RE), list: methodName, get: methodName, create: methodName.optional() }),
]);

export const settingField = z.object({
  key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/),
  label: localized,
  type: z.enum(["text", "textarea", "url", "link", "number", "boolean", "select", "color", "secret", "image", "video", "audio", "choice", "multichoice", "period", "datetime", "duration"]),
  help: localized.optional(),
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  options: z.array(z.object({ value: z.string(), label: localized })).max(50).optional(),
  /** (0.2.14) `multichoice` : valeurs cochées au départ, nombre minimal / maximal de cases cochées. Un cœur ancien refuse `type: "multichoice"` (d'où `minCore: "0.2.14"`). */
  defaultValues: z.array(z.string().regex(MULTI_VALUE_RE)).max(50).optional(),
  minChoices: z.number().int().min(0).max(50).optional(),
  maxChoices: z.number().int().min(1).max(50).optional(),
  /** (0.6.0) Bornes et pas d'un `number` ou d'une `duration` (secondes), unité d'un `number`, exemple, réglage rare, affichage en boutons : un cœur ancien les ignore (mais refuse les types `period`, `datetime`, `duration`). */
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  step: z.number().finite().positive().optional(),
  unit: localized.optional(),
  example: localized.optional(),
  rare: z.boolean().optional(),
  /** (cœur 0.6.4) `period` : accepte un début seul ou une fin seule. Désactivé par défaut : un module qui ne le demande pas ne reçoit jamais de période ouverte. */
  openEnded: z.boolean().optional(),
  display: z.enum(["segmented"]).optional(),
  translatable: z.boolean().optional(),
  advanced: z.boolean().optional(),
  /** Réglage facultatif : le laisser vide ne met pas l'extension « à configurer » (sinon, un texte, une adresse ou un secret vide sans valeur par défaut est à remplir). */
  optional: z.boolean().optional(),
  /** « appearance » : réglage d'apparence du module (couleurs, textures…), regroupé à part dans l'admin. */
  group: z.enum(["appearance"]).optional(),
  /** `choice` (0.2.0) : d'où viennent les options (obligatoire pour ce type, interdit ailleurs). */
  source: choiceSource.optional(),
  /** `choice` de source `service` avec `create` : création à la volée par le module propriétaire de la donnée. */
  allowCreate: z.boolean().optional(),
  /** `choice` qui remplace un ancien réglage texte de même clé. */
  fromText: z.boolean().optional(),
  /** Ce que désigne le réglage (règle de kit) ; un cœur ancien ignore la clé. */
  refersTo: z.enum(REFERS_TO).optional(),
  /** (0.2.2) Onglet de la page d'admin où s'affiche ce réglage : « settings » (défaut), « sources », « general » ou l'id d'un onglet de `tabs`. Un cœur ancien ignore la clé. */
  tab: z.string().regex(TAB_ID_RE).optional(),
}).superRefine((f, ctx) => {
  // Réglage « choix parmi » : une source, ni défaut ni traduction (la valeur est un identifiant), création seulement par le service propriétaire.
  if (f.type === "choice") {
    if (!f.source) ctx.addIssue({ code: "custom", message: "a choice setting needs a source ({ kind: \"providers\" | \"service\", … })" });
    if (f.default !== undefined) ctx.addIssue({ code: "custom", message: "a choice setting cannot have a default (with a single option, the core uses it without storing it)" });
    if (f.translatable) ctx.addIssue({ code: "custom", message: "a choice setting cannot be translatable" });
    if (f.allowCreate) {
      if (f.source?.kind !== "service" || !f.source.create) ctx.addIssue({ code: "custom", message: "allowCreate needs a source of kind \"service\" with a create method" });
      if (f.refersTo && (NO_CREATE_REFERS as readonly string[]).includes(f.refersTo)) ctx.addIssue({ code: "custom", message: `allowCreate is not allowed for a setting that refers to a ${f.refersTo}` });
    }
  } else {
    for (const k of ["source", "allowCreate", "fromText"] as const) if (f[k] !== undefined) ctx.addIssue({ code: "custom", message: `${k} is only for a choice setting` });
  }
  // Réglage « plusieurs choix » (0.2.14) : des cases à cocher parmi des options fixes ; rien de plus que ce que le formulaire sait valider (pas de défaut texte, pas de traduction).
  if (f.type === "multichoice") {
    const values = (f.options ?? []).map((o) => o.value);
    if (values.length < 2) ctx.addIssue({ code: "custom", message: "a multichoice setting needs at least 2 options (for a single yes/no, use a boolean setting)" });
    if (values.some((v) => !MULTI_VALUE_RE.test(v))) ctx.addIssue({ code: "custom", message: "multichoice option values may only contain letters, digits, dots, dashes and underscores (60 characters at most)" });
    if (new Set(values).size < values.length) ctx.addIssue({ code: "custom", message: "multichoice option values must be unique" });
    if (f.default !== undefined) ctx.addIssue({ code: "custom", message: "a multichoice setting has no `default`: use `defaultValues` (the boxes ticked at the start)" });
    if (f.translatable) ctx.addIssue({ code: "custom", message: "a multichoice setting cannot be translatable" });
    const max = f.maxChoices ?? values.length;
    if (f.maxChoices !== undefined && f.maxChoices > values.length) ctx.addIssue({ code: "custom", message: "maxChoices cannot exceed the number of options" });
    if ((f.minChoices ?? 0) > max) ctx.addIssue({ code: "custom", message: "minChoices cannot exceed maxChoices" });
    const start = f.defaultValues ?? [];
    if (start.some((v) => !values.includes(v))) ctx.addIssue({ code: "custom", message: "defaultValues must be values of the options" });
    if (new Set(start).size < start.length) ctx.addIssue({ code: "custom", message: "defaultValues has a duplicate" });
    if (start.length > max) ctx.addIssue({ code: "custom", message: "defaultValues has more values than maxChoices" });
  } else {
    for (const k of ["defaultValues", "minChoices", "maxChoices"] as const) if (f[k] !== undefined) ctx.addIssue({ code: "custom", message: `${k} is only for a multichoice setting` });
  }
  // Contrôles de la 0.6.0 : chacun n'a de sens que pour son type.
  if (f.type !== "number" && f.type !== "duration") for (const k of ["min", "max", "step"] as const) if (f[k] !== undefined) ctx.addIssue({ code: "custom", message: `${k} is only for a number or duration setting` });
  if (f.type !== "number" && f.unit !== undefined) ctx.addIssue({ code: "custom", message: "unit is only for a number setting (a duration chooses its own unit)" });
  if (f.min !== undefined && f.max !== undefined && f.min > f.max) ctx.addIssue({ code: "custom", message: "min cannot exceed max" });
  if (f.type === "duration") {
    if (f.step !== undefined) ctx.addIssue({ code: "custom", message: "a duration has no step (it is a whole number of seconds)" });
    for (const k of ["min", "max"] as const) if (f[k] !== undefined && (!Number.isInteger(f[k]) || (f[k] as number) < 0)) ctx.addIssue({ code: "custom", message: `${k} of a duration is a whole number of seconds, 0 or more` });
  }
  if (f.openEnded !== undefined && f.type !== "period") ctx.addIssue({ code: "custom", message: "openEnded is only for a period setting" });
  if (f.type === "period" || f.type === "datetime" || f.type === "duration") {
    if (f.translatable) ctx.addIssue({ code: "custom", message: `a ${f.type} setting cannot be translatable` });
    if (f.default !== undefined) {
      const ok = f.type === "period" ? typeof f.default === "string" && parsePeriod(f.default, { openEnded: f.openEnded === true }).ok : f.type === "datetime" ? typeof f.default === "string" && checkDateTime(f.default) : typeof f.default === "number" && Number.isInteger(f.default) && f.default >= 0;
      if (!ok) ctx.addIssue({ code: "custom", message: `the default of a ${f.type} setting must be ${f.type === "period" ? "like \"11-01/11-30\" (every year) or \"2026-11-01/2026-11-30\"" + (f.openEnded ? " (or \"2026-12-01/\" and \"/2026-12-24\" with openEnded)" : "") : f.type === "datetime" ? "like \"2026-11-30T18:30\"" : "a whole number of seconds"}` });
    }
  }
  if (f.display === "segmented") {
    const n = (f.options ?? []).length;
    if (f.type !== "select") ctx.addIssue({ code: "custom", message: "display \"segmented\" is only for a select setting" });
    else if (n < 2 || n > 4) ctx.addIssue({ code: "custom", message: "display \"segmented\" needs 2 to 4 options (use the default list beyond that)" });
  }
  if (f.rare && f.advanced) ctx.addIssue({ code: "custom", message: "a setting is either advanced (hidden in the simple admin) or rare (folded under « More options »), not both" });
  // Une couleur peut suivre le thème du site : default "theme:<jeton>". Rien d'autre n'est permis comme référence.
  if (typeof f.default === "string" && f.default.startsWith("theme:")) {
    if (f.type !== "color") ctx.addIssue({ code: "custom", message: "only a color setting can default to a theme token" });
    else if (!(COLOR_TOKENS as readonly string[]).includes(f.default.slice(6))) ctx.addIssue({ code: "custom", message: `unknown theme token "${f.default.slice(6)}"` });
  }
  // Un texte peut suivre le site : default "site:name" ou "site:tagline" (seulement pour text / textarea).
  if (typeof f.default === "string" && f.default.startsWith("site:")) {
    if (f.type !== "text" && f.type !== "textarea") ctx.addIssue({ code: "custom", message: "only a text or textarea setting can default to a site value" });
    else if (!siteDefaultRef(f.default)) ctx.addIssue({ code: "custom", message: `unknown site value "${f.default.slice(5)}" (use site:name or site:tagline)` });
  }
});

const topicField = z.object({
  key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,30}$/),
  type: z.enum(["string", "url", "number", "boolean", "string[]", "datetime"]),
  required: z.boolean().optional(),
});
const topicId = z.string().regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){0,3}$/);
const serviceVersion = z.number().int().min(1).max(1000);

const jsonSchemaLite = z.object({
  type: z.literal("object"),
  properties: z
    .record(
      z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/),
      z.object({
        type: z.enum(["string", "number", "integer", "boolean", "array"]),
        description: z.string().max(500).optional(),
        enum: z.array(z.string()).max(50).optional(),
        maxLength: z.number().int().max(20000).optional(),
        minimum: z.number().optional(),
        maximum: z.number().optional(),
        items: z.object({ type: z.literal("string") }).optional(),
      }),
    )
    .optional(),
  required: z.array(z.string()).optional(),
});

/**
 * (cœur après 0.6.2) MODÈLES d'entrée d'un module à contenu : « Partir d'un modèle » dans la liste des entrées, et pages d'exemple proposées par l'assistant d'installation
 * (selon le profil choisi). Un modèle crée toujours un BROUILLON à modifier ; textes en français ET en anglais. Un cœur plus ancien ignore la clé (le bouton n'apparaît pas) :
 * aucun `minCore` à déclarer.
 */
const entryTemplate = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
  name: z.union([z.string().max(60), z.record(z.string(), z.string().max(60))]),
  description: z.union([z.string().max(120), z.record(z.string(), z.string().max(120))]).optional(),
  title: z.union([z.string().max(120), z.record(z.string(), z.string().max(120))]),
  summary: z.union([z.string().max(300), z.record(z.string(), z.string().max(300))]).optional(),
  body: z.union([z.string().max(6000), z.record(z.string(), z.string().max(6000))]).optional(),
});

const content = z.object({
  display: z.enum(["cards", "list", "links", "codes"]),
  clickAction: z.enum(["detail", "external"]),
  features: z.array(z.enum(["cover", "icon", "summary", "body", "url", "code", "expiresAt", "featured", "tags", "skin"])).max(10),
  fieldSchema: z
    .array(z.object({ key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,30}$/), label: z.string().max(100), type: z.enum(["text", "url", "number", "boolean", "ref"]), topic: topicId.optional() }))
    .max(20)
    .optional(),
  allowGoLinks: z.boolean().optional(),
  fallbackToDefault: z.boolean().optional(),
  basePath: z.string().regex(/^[a-z0-9-]*$/).optional(),
  showInNav: z.boolean().optional(),
  search: z.boolean().optional(),
  templates: z.array(entryTemplate).max(8).optional(),
});

/** Nom d'onglet : court (limite dure ; le kit conseille moins), en français ET en anglais de préférence. */
/** (T-095 part 2) An area of assistant rights (`mcpCategory`, `mcp[].category`): one of the ten fixed ids. */
const mcpArea = z.string().refine(isMcpCategory, { message: `unknown area: use one of ${MCP_CATEGORIES.join(", ")}` });
/**
 * (C-459-1) The short label of an action for the screens of assistant rights (toolLabels.ts): `{ "en": "…", "fr": "…" }` (a plain string is English only), each text
 * 40 characters at most, without a colon or an underscore. The action name itself is refused below.
 */
const mcpLabelText = z.string().superRefine((v, ctx) => { const why = toolLabelProblem(v); if (why) ctx.addIssue({ code: "custom", message: `the label "${v}" ${why}` }); });
const mcpLabel = z.union([mcpLabelText, z.record(z.string().regex(LANG_CODE_RE), mcpLabelText).refine((r) => { const n = Object.keys(r).length; return n >= 1 && n <= 30; }, "a label needs 1 to 30 languages")]);

const tabLabel = z.union([
  z.string().trim().min(1).max(TAB_LABEL_MAX),
  z.record(z.string().regex(/^[a-z]{2}(-[A-Za-z]{2,4})?$/), z.string().trim().min(1).max(TAB_LABEL_MAX)).refine((r) => { const n = Object.keys(r).length; return n >= 1 && n <= 12; }, "a tab label needs 1 to 12 languages"),
]);

export const manifestSchema = z.object({
  apiVersion: z.number().int(),
  id: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
  name: localized,
  version: z.string().regex(/^\d+\.\d+\.\d+([-+][\w.]+)?$/),
  /**
   * Version MINIMALE du cœur qui fait fonctionner ce module (« 0.1.10 », rien d'autre : pas de pré-version). Absent = aucune exigence. Vérifié à l'installation
   * et à la mise à jour (jamais à l'exécution : un module déjà installé n'est pas désactivé pour cela). Voir compat.ts. (Pas `requires` : ce nom désigne déjà les services.)
   */
  minCore: z.string().regex(/^\d+\.\d+\.\d+$/, "minCore must be a plain version like 0.1.10 (X.Y.Z, numbers only)").optional(),
  description: localized.optional(),
  author: z.string().max(200).optional(),
  homepage: z.string().url().optional(),
  /** Ce que le module collecte comme données personnelles et pourquoi : repris tel quel dans la page de confidentialité du site (voir core/privacy.ts). */
  privacy: localized.optional(),
  license: z.string().max(60).optional(),
  main: z
    .string()
    .regex(/^[\w./-]+\.(mjs|js)$/)
    .refine((p) => !p.includes("..") && !p.startsWith("/"), "main must stay inside the module")
    .optional(),
  icon: z.string().max(8).optional(),
  type: z.enum(["content", "social", "overlay", "widget", "integration", "utility"]).optional(),
  /**
   * Plateforme concernée (« twitch », « discord », « youtube »…), facultative : l'admin regroupe sous une même plateforme les instances qui la partagent (Intégrations, liste des modules).
   * Purement visuel, aucune dépendance. Absent = aucune plateforme. Un ancien cœur ignore ce champ. Voir platform.ts.
   */
  platform: z.string().regex(PLATFORM_PATTERN, "platform must be a lowercase identifier like twitch or discord (a-z, 0-9 and dashes, 31 characters at most, starting with a letter)").optional(),
  /**
   * (core 0.54.0) What the module says about its own platform: `{ label, icon }`, both optional (the label shown on its card and in the menu group, 40 characters at most; an emoji, 8 at most).
   * Wins over the core's table, which stays the fallback. A malformed block is ignored (display only); an older core ignores the key. Only meaningful with `platform`. See platform.ts.
   */
  platformInfo: z.unknown().transform((v) => parsePlatformInfo(v)).optional(),
  /**
   * (cœur 0.6.1) Réseau social : comment reconnaître l'adresse de son profil (sites acceptés, modèle d'adresse, exemple, formes courtes). Le catalogue le recopie : le cœur reconnaît
   * « instagram.com/monpseudo » AVANT d'installer le module. Un bloc abîmé est ignoré (jamais une erreur de manifeste) ; un ancien cœur ignore le champ. Voir socialRecognize.ts.
   * (core after 0.65.0) EXCEPT for a module without `main` that provides `social.link`: the core builds its button from this block (socialLink.ts), so a missing or damaged block is refused (see the end of the superRefine).
   */
  social: socialSpecSchema.optional().catch(undefined),
  /**
   * (cœur 0.6.1) Adresse courte que le module DEMANDE au cœur (« /discord ») : le cœur la crée seulement si le nom est libre, ne touche jamais un lien créé par la personne,
   * la garde à jour et la retire avec l'option ou l'instance. Un cœur plus ancien ignore la clé. Voir modules/shortLink.ts et managedRedirects.ts.
   */
  shortLink: shortLinkSchema.optional(),
  /**
   * (cœur après 0.6.1) Adresses de RETOUR (OAuth…) que la personne a enregistrées chez un service tiers, et endroits HORS du site où elle a tapé l'adresse du site : la page « Adresse du site »
   * de l'administration les met dans la liste de contrôle d'un changement de domaine (ancienne et nouvelle adresse à copier). Lecture seule : le cœur ne contacte jamais le service tiers.
   * AJOUT SANS DANGER : un cœur plus ancien ignore les clés, aucun `minCore` n'est à déclarer. Voir modules/addressDecl.ts.
   */
  returnAddresses: z.array(returnAddressSchema).max(MAX_ADDRESS_DECLS).optional(),
  siteAddressUses: z.array(siteAddressUseSchema).max(MAX_ADDRESS_DECLS).optional(),
  instances: z.enum(["single", "multiple"]).default("multiple"),
  consumes: z.array(z.object({ topic: topicId, label: localized, schema: z.array(topicField).max(20).optional(), tags: z.boolean().optional() })).max(10).default([]),
  provides: z.array(z.object({ topic: topicId, label: localized.optional() })).max(10).default([]),
  /**
   * DÉPENDANCES ENTRE MODULES. Un module `offers` un SERVICE (un nom, comme `contact.store`) que d'autres peuvent appeler ; un module qui
   * `requires` un service ne peut être activé que si un module qui l'offre est actif (installé et activé
   * automatiquement). On dépend d'un service, jamais d'un module précis : n'importe quel module qui l'offre convient.
   */
  offers: z.array(z.object({ service: topicId, label: localized.optional(), /** Version de l'interface du service (entier ≥ 1, défaut 1) : à augmenter quand le service gagne une capacité. */ version: serviceVersion.optional(), /** Méthodes qui ne font que lire : elles ne sont pas répliquées sur les fournisseurs secondaires. */ readOnly: z.array(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/)).max(20).optional(), /** « Chaque instance de ce module répond pour elle-même » (ex. une chaîne par instance) : pas de maître à choisir, `ctx.api.services.callAll` les interroge toutes. Défaut : false. */ each: z.boolean().optional(), /** Méthodes (écritures) qui acceptent les droits de la personne connectée quand un autre module les appelle depuis une de SES actions d'administration avec `{ asCaller: true }` (cœur 0.2.4 ; un cœur plus ancien ignore la clé et le fournisseur répond « denied »). Le fournisseur vérifie lui-même le droit (`ctx.can`). */ callerRights: z.array(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/)).max(10).optional() })).max(10).optional(),
  requires: z.array(z.object({ service: topicId, label: localized.optional(), /** Version minimale du service exigée (entier ≥ 1, défaut 1). */ min: serviceVersion.optional(), /** Besoin FACULTATIF (cœur 0.2.0) : le module fonctionne sans, en mieux avec ; jamais installé d'office, n'empêche ni l'installation ni la désinstallation du fournisseur. Un cœur ancien ignore la clé (besoin dur). */ optional: z.boolean().optional() })).max(10).optional(),
  /**
   * SECTIONS AJOUTÉES À L'ÉDITEUR D'ENTRÉE D'UN AUTRE MODULE (voir entryPanels.ts). `for` désigne les entrées concernées SANS nommer un module précis : un sujet
   * (`topic` : toute instance dont le module le fournit via `provides`) ou, à défaut, un module (`module`). La section n'apparaît que si ce module est installé et actif.
   */
  entryPanels: z.array(z.object({
    id: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/),
    for: z.object({ topic: topicId.optional(), module: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/).optional() }).refine((f) => Number(!!f.topic) + Number(!!f.module) === 1, "for needs exactly one of topic or module"),
    title: localized,
    help: localized.optional(),
  })).max(5).optional(),
  /**
   * (cœur 0.66.0) COLONNES À INTERRUPTEUR AJOUTÉES À LA LISTE DES ENTRÉES D'UN AUTRE MODULE (voir entrySwitches.ts) : un interrupteur par ligne (« Premium »). `for` désigne les entrées comme
   * `entryPanels` (un sujet fourni, ou un module). `right` : un droit LOCAL de ce module (`rights`, ou `open` / `history`) ; sans lui, la colonne n'est pas dessinée. Un cœur plus ancien ignore la clé.
   */
  entrySwitches: z.array(z.object({
    id: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/),
    for: z.object({ topic: topicId.optional(), module: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/).optional() }).refine((f) => Number(!!f.topic) + Number(!!f.module) === 1, "for needs exactly one of topic or module"),
    label: localized,
    help: localized.optional(),
    right: z.string().max(80),
  })).max(5).optional(),
  mcp: z.array(z.object({ name: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/), description: z.string().max(1000), readOnly: z.boolean().optional(), default: z.boolean().optional(), destructive: z.boolean().optional(), uploads: z.boolean().optional(), right: z.string().max(80).optional(), input: jsonSchemaLite.optional(), /** (T-095 part 2) The tool's own area, when it differs from the module's `mcpCategory`. An older core ignores the key. */ category: mcpArea.optional(), /** (T-095 part 2) Makes the tool STRICTER than its computed level, never looser (checked below). An older core ignores the key. */ level: z.enum(TOOL_LEVELS, { message: `level must be one of ${TOOL_LEVELS.join(", ")}` }).optional(), /** (C-459-1) The short label of the action for the person (see `mcpLabel`). An older core ignores the key. */ label: mcpLabel.optional() }).refine((a) => !a.destructive || a.default !== true, "a destructive action cannot be enabled by default").refine((a) => !a.uploads || (!a.readOnly && a.default !== true), "an action that receives uploads (uploads: true) writes: it cannot be read-only nor enabled by default").refine((a) => !(a.readOnly && a.destructive), "a read-only action cannot be destructive").refine((a) => a.label === undefined || (typeof a.label === "string" ? [a.label] : Object.values(a.label)).every((v) => v.trim().toLowerCase() !== a.name.toLowerCase()), { message: "a label cannot be the action name itself: write it in plain words", path: ["label"] })).max(60).optional(),
  /**
   * (T-095, the bridge) Admin actions offered to assistants, ONE BY ONE: nothing in `adminActions` is ever offered without its entry here (assistantActions.ts).
   * Each entry becomes the tool `<instance key>__<name>`, as strict as the button (same right, same code path, same journal), never on by default. `destructive` and
   * `request` are required (say it honestly: a request waits for the owner's approval), the label needs English and French. Refused: a field of kind file, audio,
   * image, gallery, shares or secret, and a name that speaks of logging in, consent, keys or connecting an account. An older core ignores the key.
   */
  assistantActions: z.array(z.object({
    action: methodName,
    name: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
    label: z.record(z.string().regex(LANG_CODE_RE), mcpLabelText).refine((r) => typeof r.en === "string" && typeof r.fr === "string" && Object.keys(r).length <= 30, "a label needs at least English and French (\"en\" and \"fr\")"),
    description: z.string().trim().min(1).max(1000),
    destructive: z.boolean({ message: "destructive is required (true or false): say whether the action deletes something" }),
    request: z.boolean({ message: "request is required (true or false): true when the owner must approve each call" }),
    publishes: z.boolean().optional(),
    right: z.string().max(80).optional(),
    category: mcpArea.optional(),
    level: z.enum(TOOL_LEVELS, { message: `level must be one of ${TOOL_LEVELS.join(", ")}` }).optional(),
    fields: z.array(z.object({
      name: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/),
      kind: z.string().max(20).optional(),
      label: localized.optional(),
      help: localized.optional(),
      required: z.boolean().optional(),
      options: z.array(z.object({ value: z.string().max(200), label: localized.optional() })).max(50).optional(),
      min: z.number().optional(), max: z.number().optional(), step: z.number().optional(),
      maxLength: z.number().int().min(1).max(20000).optional(),
      openEnded: z.boolean().optional(), optionalTime: z.boolean().optional(),
    })).max(20).optional(),
  }).refine((a) => Object.values(a.label).every((v) => v.trim().toLowerCase() !== a.name.toLowerCase()), { message: "a label cannot be the action name itself: write it in plain words", path: ["label"] })).max(40).optional(),
  /**
   * (core after 0.6.6) Per-language overlay for the few texts that older cores read as a plain English string: `{ "fr": { "mcp.<tool>": "..." } }` translates the
   * description of an MCP tool. Every other text is already `{ "en": "...", "fr": "..." }`. Additive: an older core ignores the key (the English string is used).
   * See docs/MODULES.md, "Languages", and docs/TRANSLATING.md.
   */
  i18n: z.record(z.string().regex(LANG_CODE_RE), z.record(z.string().regex(/^mcp\.[a-z][a-z0-9_]{1,39}$/), z.string().trim().min(1).max(1000))).refine((r) => Object.keys(r).length <= 30, "at most 30 languages").optional(),
  content: content.optional(),
  page: z.boolean().optional(),
  /** (cœur 0.6.1) « Je suggère d'être au menu du site » : la page de l'instance est proposée à la personne dans « Pages qui ne sont pas dans le menu », jamais ajoutée d'office. Défaut : `content.showInNav`, sinon non. Un cœur ancien ignore la clé. */
  suggestInMenu: z.boolean().optional(),
  basePath: z.string().regex(/^[a-z0-9-]*$/).optional(),
  /** (0.2.12) Clé d'un réglage BOOLÉEN du module : tant qu'il est faux, la page de l'instance est éteinte (404) et absente du plan du site, de llms.txt et du menu. Un cœur ancien ignore la clé : `minCore: "0.2.12"`. */
  pageSetting: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/).optional(),
  /** (0.2.14) Le module liste des chemins de sa page dans `PageResult.sitemap` : le cœur lit alors la page de l'instance pour le plan du site et llms.txt. Sans cette clé, le cœur ne lit JAMAIS la page pour cela. Un cœur ancien ignore la clé. */
  sitemapFromPage: z.boolean().optional(),
  /** (0.2.14) Rangement dans l'administration : « content » (Contenu), « community » (Communauté), « connections » (Réseaux et connexions) ou « overlays » (permis seulement à un module qui sert une source navigateur). Prime sur la déduction du cœur ; absent = la règle habituelle. Un cœur ancien ignore la clé : `minCore: "0.2.14"`. */
  family: z.enum(["content", "community", "connections", "overlays"]).optional(),
  /** (core 0.7.0, no `minCore` to declare) Where the module sits in the admin sidebar and in the Extensions list: "content", "community", "tools" or "connections". Wins over `family` and over the type rule; changes nothing else (not the pinning default). A separate key, not a new `family` value, so that an older core ignores it instead of refusing the manifest. Absent: the usual rule. */
  menuGroup: z.enum(["content", "community", "tools", "connections"]).optional(),
  /**
   * (T-095 part 2) The AREA of the module's assistant tools (one of `MCP_CATEGORIES`): what an owner grants when they give an assistant a level in an area. A tool may
   * declare its own (`mcp[].category`). Absent: a content module (type or content block) is in content, an overlay module in live, any other in other. An older core
   * ignores the key.
   */
  mcpCategory: mcpArea.optional(),
  /** (core 0.13.0, no `minCore` to declare) Where the module's entry sits in the admin sidebar: a dot-separated path of groups, 1 to 3 segments ("Networks.Twitch"). Words in English or French, or ids, in any case and with or without accents: the core resolves them to one canonical group. A module with a path is in the menu by default. An older core ignores the key. */
  adminMenu: z.string().min(1).max(120).refine((v) => parseMenuPath(v) !== null, { message: "adminMenu: 1 to 3 segments separated by dots, none empty, not starting with Site, Administration or Account" }).optional(),
  /** Line icon of the entry in the admin sidebar, from the core set (`MENU_ICONS` in core/adminSidebar.ts). Absent: the icon of its section. An older core ignores the key. */
  menuIcon: z.enum(MENU_ICON_KEYS).optional(),
  /** (core 0.13.0) Position of the entry inside its group (0 to 999, default 100): the lower comes first; at equal value connectors come first, then alphabetical. */
  adminMenuOrder: z.number().int().min(0).max(999).optional(),
  /** (core 0.13.0) Titles of the groups of the path, by canonical id, for a group the core does not know: `{ "shop": { "en": "Shop", "fr": "Boutique" } }`. */
  adminMenuLabels: z.record(z.string().regex(/^[a-z0-9][a-z0-9-]{0,23}$/), z.object({ en: z.string().min(1).max(40).optional(), fr: z.string().min(1).max(40).optional() })).refine((o) => Object.keys(o).length <= 6, { message: "adminMenuLabels: 6 groups at most" }).optional(),
  sections: z
    .array(z.object({ id: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/), label: localized, options: z.array(settingField).max(10).optional(), size: z.enum(["small", "medium", "large", "full"]).optional() }))
    .max(20)
    .default([]),
  settings: z.array(settingField).max(60).default([]),
  /**
   * (0.2.2) Onglets de la page d'admin d'une instance (voir core/modules/tabs.ts). Absent : les quatre onglets par défaut (Utiliser · Réglages · Sources · Général).
   * Une entrée AJOUTE un onglet (`{ id, label }`), RENOMME un onglet par défaut (`{ id: "use", label }`) ou en RETIRE un (`{ id: "use", hidden: true }` : son contenu
   * rejoint un autre onglet, rien n'est perdu). Un cœur ancien ignore la clé : déclarez `minCore: "0.2.2"`.
   */
  tabs: z.array(z.object({ id: z.string().regex(TAB_ID_RE), label: tabLabel.optional(), hidden: z.literal(true).optional(), panel: z.literal(true).optional(),
    /** (core 0.31.0) Place of this tab's content (short form, see places.ts). A core older than 0.31.0 REFUSES this key (the tab object is strict): declare `minCore: "0.31.0"`, or use `places[].fromTab` for dual mode. */
    place: z.string().max(64).optional() }).strict()).max(MAX_TAB_ENTRIES).optional(),
  /** (core 0.31.0) Place of the "use" panel and the "settings" tab (short form): `"community.games"`. An older core ignores the key. See docs/PLACES.md. */
  place: z.string().max(64).optional(),
  /** (core 0.31.0) Full form: sections placed one by one (settings, a tab's panel with `fromTab`, or code with `blocks: true`). An older core ignores the key. */
  places: z.array(z.object({
    id: z.string().max(24),
    place: z.string().max(64),
    order: z.number().int().optional(),
    level: z.enum(["basic", "advanced"]).optional(),
    title: z.object({ en: z.string().max(200), fr: z.string().max(200) }).optional(),
    summary: z.object({ en: z.string().max(200), fr: z.string().max(200) }).optional(),
    seeAlso: z.array(z.string().max(200)).max(10).optional(),
    settings: z.array(z.string().max(41)).max(60).optional(),
    fromTab: z.string().max(24).optional(),
    blocks: z.literal(true).optional(),
    advancedOnly: z.boolean().optional(),
    define: z.object({
      group: z.object({ title: z.object({ en: z.string().max(200), fr: z.string().max(200) }), icon: z.string().max(16).optional() }).strict().optional(),
      page: z.object({ title: z.object({ en: z.string().max(200), fr: z.string().max(200) }), intro: z.object({ en: z.string().max(400), fr: z.string().max(400) }).optional() }).strict().optional(),
      tab: z.object({ title: z.object({ en: z.string().max(200), fr: z.string().max(200) }) }).strict().optional(),
      weight: z.number().int().optional(),
    }).strict().optional(),
  }).strict()).max(24).optional(),
  /** Réglages facultatifs regroupés derrière un bouton « Ajouter… » (voir `groupIssues` pour les règles). */
  optionalGroups: z
    .array(z.object({
      id: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/),
      label: localized,
      addLabel: localized,
      removeLabel: localized.optional(),
      fields: z.array(z.string()).min(1).max(20),
      required: z.array(z.string()).max(20).optional(),
    }))
    .max(6)
    .optional(),
  /**
   * GRAINES : modules dans lesquels une MIGRATION DE DONNÉES de ce module pourra créer UNE instance (`ctx.seedInstance`), une seule fois, avec des réglages initiaux.
   * Déclaration explicite (affichée à l'administrateur) ; le cœur exige en plus que le module cible soit relié à celui-ci : il offre un service que celui-ci `requires`, ou il fournit
   * un sujet que celui-ci `consumes` (lien souple : aucune dépendance, le module semeur fonctionne sans la cible). Voir seeding.ts.
   */
  seeds: z.array(z.object({ module: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/), reason: localized })).max(3).optional(),
  /** Version de la STRUCTURE des données du module (stockage, réglages). À augmenter quand elle change : voir `migrations`. */
  dataVersion: z.number().int().min(1).max(10000).optional(),
  /**
   * (0.2.0) Plus petite version des données que cette version du module sait encore convertir. Une instance plus ancienne est mise à l'écart
   * (« passez d'abord par une version intermédiaire ») au lieu d'être déclarée à jour. ≤ dataVersion. Un cœur ancien ignore la clé.
   */
  dataFloor: z.number().int().min(1).max(10000).optional(),
  /**
   * (0.2.0) Réglages qu'une version précédente déclarait et que le module reprend lui-même (`ctx.legacy`). JAMAIS affichés, même en mode avancé ;
   * `secret` : la valeur ne doit jamais sortir de la mémoire. Une clé ici n'est pas dans `settings`. Un cœur ancien ignore la clé.
   */
  legacySettings: z.array(z.object({ key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/), secret: z.boolean().optional() })).max(20).optional(),
  /** (0.2.0) Collections du stockage qu'une version précédente remplissait et que le module vide après reprise : comptées par le rapport d'entretien, jamais lues par le cœur. */
  legacyCollections: z.array(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,60}$/)).max(10).optional(),
  /**
   * (cœur 0.6.5) Parmi `legacyCollections`, celles que le module PROMET INERTES : une copie de sécurité qu'il ne lit plus, n'écrit plus et ne relira jamais (ex. Partenariats : `legacyContacts`).
   * Seules celles-ci peuvent être supprimées, par la personne propriétaire, en mode avancé, depuis la page Entretien. Ne déclarez JAMAIS ici une collection que le module lit encore
   * (état de la reprise, compteur, marqueur : `meta`). Clé séparée, et non une forme objet de `legacyCollections`, pour qu'un cœur plus ancien (qui attend une liste de textes) l'ignore sans refuser le manifeste.
   */
  inertLegacyCollections: z.array(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,60}$/)).max(10).optional(),
  onboarding: z
    .object({
      home: z.object({ section: z.string(), count: z.number().int().min(1).max(50).optional() }).optional(),
      sample: z.object({ title: localized, summary: localized.optional(), body: localized.optional() }).optional(),
      collectsLinks: z.boolean().optional(),
    })
    .optional(),
  defaultEnabled: z.boolean().optional(),
  /**
   * (cœur 0.6.0) Types d'ÉVÉNEMENTS que le module écrit au journal du cœur avec `ctx.api.log.write` : clé (« command.run »), libellé français ET anglais avec des {champs},
   * niveau par défaut, `frequent` (événement très fréquent : gardé 7 jours et 200 lignes au plus) et CHAMPS autorisés (5 au plus, 200 caractères chacun ; jamais de secret ni de texte du public).
   * Tout champ non déclaré est écarté ; un module sans déclaration n'écrit que des lignes génériques sans données. Un cœur plus ancien ignore la clé. Voir docs/CREATE-A-MODULE.md.
   */
  logEvents: z.array(z.object({
    key: z.string().max(EVENT_KEY_MAX).regex(EVENT_KEY_RE),
    label: z.record(z.string().regex(/^[a-z]{2}(-[A-Za-z]{2,4})?$/), z.string().trim().min(1).max(JOURNAL_LIMITS.labelChars)),
    level: z.enum(LEVELS).optional(),
    frequent: z.boolean().optional(),
    fields: z.array(z.object({ key: z.string().regex(FIELD_KEY_RE), type: z.enum(["text", "number", "boolean"]).optional() }).strict()).max(JOURNAL_LIMITS.maxFields).optional(),
  }).strict()).max(JOURNAL_LIMITS.maxEvents).optional(),
  /**
   * (cœur après 0.6.1) Ce que le module propose au TABLEAU DE BORD : `tasks` (ce qui attend une action, avec un nombre), `quickActions` (boutons « Créer… ») et `cards` (cartes d'information de types fermés :
   * un chiffre, ou 5 lignes au plus). Le module écrit les textes (français ET anglais), les liens d'administration et le droit requis ; le nombre et le contenu des cartes viennent de
   * `dashboard.tasks.<id>` et `dashboard.cards.<id>` dans le code. Tout est borné et vérifié par le cœur, jamais de HTML ni de script. Un cœur plus ancien ignore la clé et un module qui la déclare
   * marche comme avant : aucun `minCore` n'est exigé. Voir core/dashboard/spec.ts et docs/CREATE-A-MODULE.md (« Tableau de bord »).
   */
  dashboard: dashboardSchema.optional(),
  permissions: z.array(z.enum(["slots", "routes", "storage", "filters", "sections", "pages", "topics", "overlay", "mcp", "admin", "mail", "rawg", "privacy", "visitor.geolocation", "files", "instances.setup", "secrets"])).default([]),
  /**
   * (0.4.0) Pièces d'APPARENCE que les skins peuvent restyler, et jetons de style propres au module (préfixe `--sk-m-<module>-`). Apparence seulement : jamais de contenu ni de
   * masquage (docs/SKINS.md §0, §8). Un cœur plus ancien ignore la clé : un module qui la déclare indique `minCore: "0.4.0"`.
   */
  skin: moduleSkinSchema.optional(),
  /**
   * (0.5.0) Éléments que le module propose aux PAGES D'OVERLAY (section « Overlays » de l'administration) : identifiant, libellé et description FR/EN, comportement
   * (`scale` par défaut, `ratio`, `fluid`), taille naturelle ou hauteur de référence, plage de ratios, taille minimale, options. Voir docs/OVERLAY-ELEMENTS.md.
   * Sans cette clé, aucun élément. Un cœur plus ancien ignore la clé : le module indique `minCore: "0.5.0"` (exigé ici).
   */
  overlayElements: overlayElementsSchema.optional(),
  /**
   * (core 0.8.0) Named CONTEXT values the module can provide to overlay pages (the current game…): the core maps a value to an overlay skin. Generic: the core never names a module.
   * See docs/OVERLAY-SKINS.md. An older core ignores the key: the module declares `minCore: "0.8.0"` (required here).
   */
  overlayContexts: overlayContextsSchema.optional(),
  /**
   * (cœur 0.6.1) VISUELS du module : 6 captures au plus (`{ file: "previews/commandes.webp", caption, alt, type: "public" | "admin" | "overlay" }`, légende et texte alternatif en français ET en anglais)
   * qui montrent dans la fiche de l'extension ce que le module ajoute. Images WebP ou PNG de 150 Ko au plus, lues par le cœur (jamais chargées par le navigateur depuis un site tiers). Voir docs/CREATE-A-MODULE.md.
   * AJOUT SANS DANGER : un cœur plus ancien ignore la clé et affiche la fiche comme avant, donc aucun `minCore` n'est à déclarer pour elle.
   */
  previews: previewsSchema.optional(),
  /**
   * (cœur 0.6.5) HÔTES D'IMAGES que le module peut afficher en vignette dans les tableaux de son administration (cellule `{ text, image: { src, alt } }`) : des noms d'hôte exacts
   * (« media.rawg.io »), 5 au plus, sans joker, sans adresse numérique ni nom interne. Sans cette clé, seules les pages du site (`/uploads/…`) sont permises. Toute autre adresse est écartée
   * côté serveur. AJOUT SANS DANGER : un cœur plus ancien ignore la clé (et la vignette) et affiche le texte de la cellule ; aucun `minCore` n'est à déclarer pour elle.
   */
  imageHosts: z.array(z.string().refine(isDeclarableImageHost, "an image host is a plain lowercase host name like media.example.org (no port, wildcard, IP address or internal name)")).max(MAX_IMAGE_HOSTS).optional()
    .refine((hosts) => !hosts || new Set(hosts).size === hosts.length, "imageHosts lists the same host twice"),
  /**
   * Droits du module (0.2.0), proposés dans les rôles de la page Équipe. Identifiant LOCAL (« email.view ») : le cœur le préfixe par l'identifiant du module
   * (« <module>:email.view »), un module ne peut donc pas déclarer le droit d'un autre. `open` (ouvrir la page d'admin du module) est implicite.
   * `default` : ce que reçoivent les rôles prédéfinis (administrateur : oui sauf `admin: false` ; éditeur : non sauf `editor: true`). Un cœur ancien ignore cette clé.
   */
  rights: z.array(z.object({
    id: z.string().regex(RIGHT_ID_RE, "right id must be lowercase segments like email.view (no colon: the core adds the module prefix)").refine((id) => id !== OPEN, "open is implicit: do not declare it").refine((id) => id !== HISTORY, "history is implicit (the History tab of every module): do not declare it"),
    label: localized,
    help: localized.optional(),
    sensitive: z.boolean().optional(),
    default: z.object({ admin: z.boolean().optional(), editor: z.boolean().optional() }).optional(),
  })).max(MAX_MODULE_RIGHTS).optional(),
}).superRefine((m, ctx) => {
  if (m.skin) for (const issue of moduleSkinIssues(m.id, m.skin)) ctx.addIssue({ code: "custom", path: ["skin", ...issue.path], message: issue.message });
  for (const issue of overlayContextIssues(m.overlayContexts, m.minCore)) ctx.addIssue({ code: "custom", path: ["overlayContexts", ...issue.path], message: issue.message });
  for (const issue of overlayElementIssues(m.overlayElements, m.minCore)) ctx.addIssue({ code: "custom", path: ["overlayElements", ...issue.path], message: issue.message });
  if (m.pageSetting !== undefined) {
    const field = m.settings.find((f) => f.key === m.pageSetting);
    if (!field) ctx.addIssue({ code: "custom", path: ["pageSetting"], message: `pageSetting "${m.pageSetting}" must be the key of a setting of this module` });
    else if (field.type !== "boolean") ctx.addIssue({ code: "custom", path: ["pageSetting"], message: `pageSetting "${m.pageSetting}" must be a boolean setting (checkbox)` });
    if (!hasPage(m)) ctx.addIssue({ code: "custom", path: ["pageSetting"], message: "pageSetting needs a module with a public page (page: true)" });
  }
  const tools = new Set((m.mcp ?? []).map((t) => t.name));
  // (core 0.18.0) An assistant upload is kept by the module (ctx.api.files.upload): it needs the "files" permission, like files.claim.
  if ((m.mcp ?? []).some((t) => t.uploads) && !m.permissions.includes("files")) ctx.addIssue({ code: "custom", path: ["mcp"], message: "an action with uploads: true needs the \"files\" permission" });
  for (const [lang, table] of Object.entries(m.i18n ?? {})) for (const key of Object.keys(table)) if (!tools.has(key.slice(4))) ctx.addIssue({ code: "custom", path: ["i18n", lang, key], message: `"${key}" does not match any tool of "mcp"` });
  if (m.sitemapFromPage && !hasPage(m)) ctx.addIssue({ code: "custom", path: ["sitemapFromPage"], message: "sitemapFromPage needs a module with a public page (page: true)" });
  for (const issue of previewIssues(m.previews)) ctx.addIssue({ code: "custom", path: ["previews", ...issue.path], message: issue.message });
  // A module that gives the `social.link` topic WITHOUT code gets its button from the core, which reads the `social` block (socialLink.ts). A block that is missing or damaged (it is read
  // with `.catch(undefined)`, so it would vanish silently) would leave a module that shows nothing: refuse the manifest instead, with the way out.
  if (!m.main && m.provides.some((p) => p.topic === "social.link") && !m.social) ctx.addIssue({ code: "custom", path: ["social"], message: "a module that provides \"social.link\" without a \"main\" file needs a valid \"social\" block (the core builds the button from it): add the block, or add a \"main\" file that exports \"social.link\"" });
  for (const message of shortLinkIssues(m.shortLink, m.settings, { provides: m.provides.map((p) => p.topic) })) ctx.addIssue({ code: "custom", path: ["shortLink"], message });
  for (const message of returnAddressIssues(m.returnAddresses)) ctx.addIssue({ code: "custom", path: ["returnAddresses"], message });
  for (const message of dashboardIssues(m.dashboard, (m.rights ?? []).map((r) => r.id))) ctx.addIssue({ code: "custom", path: ["dashboard"], message });
  for (const message of logEventIssues(m.logEvents)) ctx.addIssue({ code: "custom", path: ["logEvents"], message });
  if (new Set((m.rights ?? []).map((r) => r.id)).size < (m.rights ?? []).length) ctx.addIssue({ code: "custom", path: ["rights"], message: "duplicate right id" });
  // The local rights of this module that `mcp[].right`, `assistantActions[].right` and `entrySwitches[].right` may name.
  const declaredRights = new Set([OPEN, HISTORY, ...(m.rights ?? []).map((r) => r.id)]);
  // (core 0.66.0) `entrySwitches[].right`: a right of THIS module (declared in `rights`, or `open` / `history`), never another module's; ids are unique.
  for (const [i, sw] of (m.entrySwitches ?? []).entries()) {
    const full = actionRight(m.id, sw.right);
    if (!full || !declaredRights.has(full.slice(m.id.length + 1))) ctx.addIssue({ code: "custom", path: ["entrySwitches", i, "right"], message: `"${sw.right}" must be a right of this module: one declared in "rights", or "open" / "history" (never a right of another module)` });
    if ((m.entrySwitches ?? []).findIndex((o) => o.id === sw.id) !== i) ctx.addIssue({ code: "custom", path: ["entrySwitches", i, "id"], message: `"${sw.id}" is listed twice` });
  }
  // (core 0.46.0) `mcp[].right`: the right a personal AI's owner must hold. A LOCAL id (or `<this module>:<id>`) of this module: its own `rights`, or the implicit `open` / `history`. Never another module's.
  for (const [i, tool] of (m.mcp ?? []).entries()) {
    if (tool.right === undefined) continue;
    const full = actionRight(m.id, tool.right);
    if (!full || !declaredRights.has(full.slice(m.id.length + 1))) ctx.addIssue({ code: "custom", path: ["mcp", i, "right"], message: `"${tool.right}" must be a right of this module: one declared in "rights", or "open" / "history" (never a right of another module)` });
  }
  // (T-095 part 2) Areas and levels of assistant rights. A module can make a tool STRICTER, never looser: a declared level below the computed one is refused (a
  // destructive tool is always manage, a read the module keeps off by default is manage). Data about people come first: a tool on the core's closed list of people
  // tools (PEOPLE_TOOLS) is always in the area "people"; declaring another area on it is refused (an inherited `mcpCategory` is overridden by the core instead,
  // see categoryOf). A right marked sensitive does not force the area.
  for (const [i, tool] of (m.mcp ?? []).entries()) {
    if (tool.level !== undefined) {
      const computed = computedLevelOf({ name: `${m.id}__${tool.name}`, instanceId: m.id, readOnly: tool.readOnly === true, default: tool.default, destructive: tool.destructive, uploads: tool.uploads });
      if (levelRank(tool.level) < levelRank(computed)) ctx.addIssue({ code: "custom", path: ["mcp", i, "level"], message: `level "${tool.level}" is below the level this tool needs ("${computed}"): a module can make a tool stricter, never looser` });
    }
    if (tool.category !== undefined && tool.category !== "people" && isForcedPeople(tool)) {
      ctx.addIssue({ code: "custom", path: ["mcp", i, "category"], message: `category "${tool.category}" is refused: it is on the core's list of tools about people, so it is always in the area "people" (remove the key or write "people")` });
    }
  }
  // (T-095, the bridge) Admin actions offered to assistants: the refusals of assistantActions.ts, one tool name per module, the right of this module, a level never looser.
  const bridged = m.assistantActions ?? [];
  for (const [i, a] of bridged.entries()) {
    for (const issue of bridgeDeclIssues(a)) ctx.addIssue({ code: "custom", path: ["assistantActions", i, ...issue.path], message: issue.message });
    if (tools.has(a.name)) ctx.addIssue({ code: "custom", path: ["assistantActions", i, "name"], message: `"${a.name}" is already a tool of "mcp": choose another name` });
    if (bridged.findIndex((b) => b.name === a.name) !== i) ctx.addIssue({ code: "custom", path: ["assistantActions", i, "name"], message: `"${a.name}" is listed twice` });
    if (bridged.findIndex((b) => b.action === a.action) !== i) ctx.addIssue({ code: "custom", path: ["assistantActions", i, "action"], message: `"${a.action}" is listed twice` });
    if (a.right !== undefined) {
      const full = actionRight(m.id, a.right);
      if (!full || !declaredRights.has(full.slice(m.id.length + 1))) ctx.addIssue({ code: "custom", path: ["assistantActions", i, "right"], message: `"${a.right}" must be the right the action declares in the code: one declared in "rights", or "open" / "history" (never a right of another module)` });
    }
    const computed = computedLevelOf({ name: `${m.id}__${a.name}`, instanceId: m.id, readOnly: false, default: false, destructive: a.destructive, request: a.request, publishes: a.publishes });
    if (a.level !== undefined && levelRank(a.level) < levelRank(computed)) ctx.addIssue({ code: "custom", path: ["assistantActions", i, "level"], message: `level "${a.level}" is below the level this action needs ("${computed}"): a module can make it stricter, never looser` });
    if (a.category !== undefined && a.category !== "people" && isForcedPeople(a)) ctx.addIssue({ code: "custom", path: ["assistantActions", i, "category"], message: `category "${a.category}" is refused: it is on the core's list of tools about people, so it is always in the area "people" (remove the key or write "people")` });
  }
  for (const [i, seed] of (m.seeds ?? []).entries()) {
    if (seed.module === m.id) ctx.addIssue({ code: "custom", path: ["seeds", i, "module"], message: "a module cannot seed itself" });
    if (!m.requires?.length && !m.consumes.length) ctx.addIssue({ code: "custom", path: ["seeds", i, "module"], message: "seeds needs a matching `requires` or `consumes` (the target must offer a service this module requires, or provide a topic this module consumes)" });
  }
  if (new Set((m.seeds ?? []).map((x) => x.module)).size < (m.seeds ?? []).length) ctx.addIssue({ code: "custom", path: ["seeds"], message: "duplicate seed target" });
  for (const message of groupIssues(m.optionalGroups ?? [], m.settings)) ctx.addIssue({ code: "custom", path: ["optionalGroups"], message });
  // Héritage (0.2.0) : une clé reprise n'est pas un réglage affiché ; plancher ≤ version des données.
  const declared = new Set(m.settings.map((f) => f.key));
  const legacy = m.legacySettings ?? [];
  for (const [i, l] of legacy.entries()) if (declared.has(l.key)) ctx.addIssue({ code: "custom", path: ["legacySettings", i, "key"], message: `"${l.key}" is both a setting and a legacy setting` });
  if (new Set(legacy.map((l) => l.key)).size < legacy.length) ctx.addIssue({ code: "custom", path: ["legacySettings"], message: "duplicate legacy setting" });
  for (const [i, c] of (m.inertLegacyCollections ?? []).entries()) if (!(m.legacyCollections ?? []).includes(c)) ctx.addIssue({ code: "custom", path: ["inertLegacyCollections", i], message: `"${c}" must also be listed in legacyCollections` });
  if (new Set(m.inertLegacyCollections ?? []).size < (m.inertLegacyCollections ?? []).length) ctx.addIssue({ code: "custom", path: ["inertLegacyCollections"], message: "duplicate inert collection" });
  if (m.dataFloor !== undefined && m.dataFloor > (m.dataVersion ?? 1)) ctx.addIssue({ code: "custom", path: ["dataFloor"], message: "dataFloor must be ≤ dataVersion" });
  // Un `choice` interroge le service AU NOM de l'instance : le service doit être déclaré dans `requires` (sinon le cœur ne peut pas l'appeler).
  const required = new Set((m.requires ?? []).map((r) => r.service));
  for (const [i, f] of m.settings.entries()) {
    if (f.type === "choice" && f.source && !required.has(f.source.service)) ctx.addIssue({ code: "custom", path: ["settings", i, "source", "service"], message: `the choice source "${f.source.service}" must be declared in requires` });
  }
  for (const message of tabIssues(m.tabs, m.settings, m.optionalGroups ?? [])) ctx.addIssue({ code: "custom", path: ["tabs"], message });
  // (core 0.31.0) Places: grammar, reserved groups, limits, spoofing checks (places.ts).
  for (const message of placeIssues(m)) ctx.addIssue({ code: "custom", path: ["places"], message });
  for (const [i, sec] of m.sections.entries()) {
    for (const [j, o] of (sec.options ?? []).entries()) if (o.tab !== undefined) ctx.addIssue({ code: "custom", path: ["sections", i, "options", j, "tab"], message: "tab is only for instance settings, not for section options" });
    for (const [j, o] of (sec.options ?? []).entries()) if ((o.type === "choice" || o.type === "multichoice")) ctx.addIssue({ code: "custom", path: ["sections", i, "options", j, "type"], message: `a ${o.type} is only for instance settings, not for section options` });
  }
});

export type ParsedManifest = z.infer<typeof manifestSchema>;

/** Catégorie effective d'un module. */
export function effectiveType(m: Pick<ParsedManifest, "type" | "content">): NonNullable<ParsedManifest["type"]> {
  return m.type ?? (m.content ? "content" : "widget");
}

/**
 * Les clés de réglages que le CŒUR lit lui-même d'après le manifeste : le code du module ne les cite jamais.
 * `pageSetting` (page allumée par une case), `shortLink.enabled` / `shortLink.name` / `shortLink.target.setting` (adresse courte demandée), `profile` (core 0.66.0 : l'adresse du compte d'un
 * réseau social, lue par le cœur pour le bouton `social.link` d'un module qui porte un bloc `social`, modules/socialLink.ts). Le test « chaque réglage est
 * lu par le code du module » (tests/core/legacy-labels.test.mjs) s'en sert : un réglage consommé par le cœur n'est pas un champ mort.
 */
export function settingKeysReadByCore(m: Pick<ParsedManifest, "pageSetting" | "shortLink"> & Partial<Pick<ParsedManifest, "provides" | "social">>): string[] {
  const out: string[] = [];
  if (m.social && (m.provides ?? []).some((p) => p.topic === "social.link")) out.push("profile");
  if (m.pageSetting !== undefined) out.push(m.pageSetting);
  if (m.shortLink) {
    out.push(m.shortLink.enabled);
    if (m.shortLink.name !== undefined) out.push(m.shortLink.name);
    if (typeof m.shortLink.target === "object") out.push(m.shortLink.target.setting);
  }
  return out;
}

/** Une instance de ce module a-t-elle une page publique ? */
export function hasPage(m: Pick<ParsedManifest, "page" | "content" | "type">): boolean {
  return m.page ?? (!!m.content && m.type !== "overlay");
}

export function parseManifest(raw: unknown): { ok: true; manifest: ParsedManifest } | { ok: false; error: string } {
  const result = manifestSchema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    return { ok: false, error: `module.json: ${issue?.path.join(".") || "root"} — ${issue?.message ?? "invalid"}` };
  }
  if (result.data.apiVersion !== MODULE_API_VERSION) {
    return {
      ok: false,
      error: `module.json: apiVersion ${result.data.apiVersion} is not supported (core speaks ${MODULE_API_VERSION})`,
    };
  }
  return { ok: true, manifest: result.data };
}
