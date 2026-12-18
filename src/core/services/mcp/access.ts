/**
 * Droits d'un jeton MCP sur les actions. Logique pure (aucune dépendance) : c'est ELLE qui décide, à
 * chaque requête, si un jeton voit et peut appeler une action.
 *
 *   droit effectif = plafond du jeton  ET  (accès accordé au jeton  OU  défaut du module)
 *
 * (T-095 part 3) For an access whose `categoryLevels` is set (the NEW model, `grantedByAreas`), the second half becomes: the exception for the tool if there is one,
 * else the level given to the tool's area. An access without it (every access today) keeps the rule above, unchanged.
 *
 * - le plafond : un jeton « lecture » n'écrit jamais, quoi qu'on lui accorde ;
 * - l'accès : surcharge explicite posée par l'administrateur (`grants[outil] = true|false`) ;
 * - à défaut de surcharge : le défaut déclaré par le module (`default`). Une action destructrice n'a
 *   jamais `default: true` : elle n'est active que si un administrateur l'a accordée à ce jeton.
 */
import { ownerCeilingAllows, type OwnerState, type ToolRequirement } from "./ownerCeiling";
// (T-095 part 3) The vocabulary of areas. categories.ts imports this file too (for `neverUnderFullPowers`...): the cycle is safe because neither file uses the other at load time, only inside functions.
import { categoryOf, isThemeDelegable, levelCovers, levelOf, type AreaLevels, type McpLevel } from "./categories";

export type ToolAccessInfo = {
  name: string; readOnly: boolean; default: boolean;
  /** (0.46.0) What a personal AI needs from its owner for this tool (ownerCeiling.ts). Absent: classified by name for a core tool, hidden from personal AIs otherwise. */
  requires?: ToolRequirement; instanceId?: string; moduleId?: string;
  /** (T-095, rightAck.ts) The module declared a right the owner has not agreed to yet: the owner ceiling treats the tool exactly as if no right were declared. */
  ackPending?: boolean;
  /** (T-095, rightAck.ts) The declared right is newer than the baseline of the site: a legacy access keeps the admin fallback as well. Set by the module providers only. */
  rightIsNew?: boolean;
  /** (T-095 part 5, rightAck.ts) The tool moved to another area, or its level in the areas changed, since the owner agreed to it: no area grants it until the owner agrees again. Set by the module providers only. */
  areaPending?: boolean;
  /** Défaut pour un jeton « maintenance » (voir MAINTENANCE_PROFILE) : seuls les outils de maintenance peuvent l'avoir à vrai. Absent = faux. */
  profileDefault?: boolean;
  /** (T-095 part 3) What the level of the tool is computed from (categories.ts `levelOf`), read only for an access in the NEW model (`categoryLevels`). */
  destructive?: boolean; request?: boolean; level?: string;
  /** (T-095 part 3) The area of a module tool (set by the providers); a core tool takes the one of its row. Read only for an access in the NEW model. */
  category?: string;
  /**
   * (T-095, the bridge) A module's admin button offered to assistants (modules/adminBridge.ts): it runs for the PERSON who owns the access, so an access without an
   * owner never gets it, and it stays closed to every access, legacy ones included, while the owner has not agreed to it (`ackPending`).
   */
  ownerOnly?: boolean;
};
export type Grants = Record<string, boolean>;
export type Scope = "read" | "write";

/**
 * Jeton « maintenance » : un marqueur dans ses accès (pas une colonne, donc pas de migration). Un tel jeton n'a QUE les outils de maintenance :
 * les actions des modules y sont désactivées par défaut (même celles qui le sont d'ordinaire), y compris celles qu'un module installerait plus tard.
 * L'administrateur peut toujours en accorder une, explicitement.
 */
export const MAINTENANCE_PROFILE = "@profile:maintenance";

/** Parse sans jamais lever : un champ corrompu donne « aucune surcharge ». */
export function parseGrants(raw: string | null | undefined): Grants {
  try {
    const v = JSON.parse(raw ?? "{}");
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter(([, on]) => typeof on === "boolean")) as Grants;
  } catch {
    return {};
  }
}

export function withinCeiling(tool: Pick<ToolAccessInfo, "readOnly">, scope: Scope): boolean {
  return scope === "write" || tool.readOnly;
}

/** Ce que vaut une action pour ce jeton quand l'administrateur n'a rien précisé : le défaut du module, ou celui du profil « maintenance ». */
export function defaultFor(tool: ToolAccessInfo, grants: Grants): boolean {
  return grants[MAINTENANCE_PROFILE] === true ? tool.profileDefault === true : tool.default;
}

export function isGranted(tool: ToolAccessInfo, grants: Grants): boolean {
  return grants[tool.name] ?? defaultFor(tool, grants);
}

/**
 * FULL POWERS (core 0.35.0, fullPowers.ts). One switch per access, set ONLY by the owner in the admin (never by a tool, never by an access):
 * the access then holds every right of the CURRENT catalogue, computed on each request, so a tool added by an update or a new module is granted at once.
 * What stays outside, because it protects the core itself: see `neverUnderFullPowers`. The ceiling stays (a read-only access is never raised), the approval
 * setting, the hourly limits and the upload limits are separate checks that this file does not touch.
 */
export type AccessToken = {
  scope: Scope; grants: Grants; fullPowers?: boolean;
  /** (0.46.0) Present ONLY for a personal AI (an access that belongs to a user): the owner as seen now. Absent = an independent access, whose behaviour is unchanged. */
  personal?: OwnerState;
  /** (0.47.0) The access existed before every access had an owner: undeclared module tools use the coarse fallback (ownerCeiling.ts). */
  coarse?: boolean;
  /** (T-022 part 2) An access connected through OAuth (a row of kind "oauth"): `neverForPersonal` applies to it. Absent for every key. */
  oauth?: boolean;
  /** (T-038) A personal KEY (never an OAuth connection) whose owner gave it full powers: every right the person's ceiling allows, minus `neverForPersonal`. Absent for every other access. */
  keyPowers?: boolean;
  /**
   * (T-095 part 3) The level given to each AREA (`ApiToken.categoryLevels`, parsed by `parseCategoryLevels`). ABSENT = the OLD model: the rights are computed exactly as
   * before. Present = the NEW model (`grantedInModel`): `grants` holds exceptions per tool, an area missing from the object is "none". A stored value that cannot be read
   * arrives here as `{}` (every area "none"): it grants nothing by area, never the old defaults.
   */
  categoryLevels?: AreaLevels;
};

/**
 * Tools that no switch grants, by name (the short name for a module tool, `<instance>__<tool>`). They would let an access manage accesses, rights or
 * full powers, or reach a secret. No such tool exists today (a test fails if one appears under one of these words and is not listed in `FULL_POWERS_KEPT_OUT`):
 * the rule is here so that a tool added later with such a purpose is NOT granted automatically and stays a one-by-one choice of the owner.
 * `maintenance_my_access` only reads what this access can do: it is not management.
 */
const NEVER_UNDER_FULL_POWERS = /(^|_)(token|tokens|secret|secrets|credential|credentials|password|passwords|oauth|grant|grants|rights|permission|permissions|fullpowers|full_powers|access_create|access_revoke|access_set|approval)(_|$)/;
/** Reads of the own access that the word list above would catch by mistake. */
const MANAGEMENT_LOOKALIKES = new Set(["maintenance_my_access", "maintenance_available_operations", "maintenance_request_status"]);
export const neverUnderFullPowers = (tool: Pick<ToolAccessInfo, "name">): boolean => {
  if (MANAGEMENT_LOOKALIKES.has(tool.name)) return false;
  const short = tool.name.includes("__") ? tool.name.split("__").slice(1).join("__") : tool.name;
  return NEVER_UNDER_FULL_POWERS.test(short.replace(/^maintenance_/, ""));
};

/**
 * (T-022, condition C6, restricted by the decision "option A") A HARD REFUSAL for an access connected through OAuth, whatever is ticked: a tool that would restore a
 * backup, manage accesses or rights, or touch the switches that guard assistants (`oauth.*`, `mcp.enabled`). No such tool exists today (a test lists every known tool and
 * proves that none is refused by this rule). Keys (personal or not) keep EXACTLY their behaviour: the same rule for every personal access is left to a later decision of
 * the owner of the project (docs/SECURITE.md). Two locks: the NAME (the words of `neverUnderFullPowers`, plus restore and the switches) and the RIGHT the tool declares.
 */
const NEVER_FOR_PERSONAL = /(^|_)(restore|restores|backup_restore|mcp_enabled|mcp_switch|assistants_switch)(_|$)/;
export const PERSONAL_FORBIDDEN_RIGHTS: ReadonlySet<string> = new Set(["core:mcp.tokens", "core:team", "core:roles", "core:security"]);
export const neverForPersonal = (tool: Pick<ToolAccessInfo, "name" | "requires">): boolean => {
  if (MANAGEMENT_LOOKALIKES.has(tool.name)) return false;
  if (neverUnderFullPowers(tool)) return true;
  const short = tool.name.includes("__") ? tool.name.split("__").slice(1).join("__") : tool.name;
  if (NEVER_FOR_PERSONAL.test(short.replace(/^maintenance_/, ""))) return true;
  return typeof tool.requires?.right === "string" && PERSONAL_FORBIDDEN_RIGHTS.has(tool.requires.right);
};

/** Does full powers grant this tool? The ceiling still applies, and so does the exclusion list. */
export function grantedByFullPowers(tool: ToolAccessInfo, token: AccessToken): boolean {
  return token.fullPowers === true && withinCeiling(tool, token.scope) && !neverUnderFullPowers(tool);
}

/**
 * Read-only tools that every valid access is shown and may call, whatever its rights: they only describe the access and what it could be given (no write, no secret, no approval).
 * For an access of the OLD model, revoking one by hand (`grants[name] = false`) changes nothing. The ceiling of a personal AI does not apply either (they need nothing from the owner: `none`).
 * (T-095 part 8) For an access set by AREA, « Never » (`grants[name] === false`, chosen in the advanced editor) is the owner's explicit choice and is kept: the tool is
 * refused, like any other tool set to « Never » (`alwaysListedFor`). « Follows the area » and « Always » keep it listed whatever the levels.
 */
export const ALWAYS_LISTED: ReadonlySet<string> = new Set(["maintenance_my_access", "maintenance_available_operations"]);
/** Is this tool listed whatever the rights of this access? (`ALWAYS_LISTED`, read only, and not set to « Never » on an access set by area.) */
export const alwaysListedFor = (tool: Pick<ToolAccessInfo, "name" | "readOnly">, token: Pick<AccessToken, "grants" | "categoryLevels">): boolean =>
  ALWAYS_LISTED.has(tool.name) && tool.readOnly && !(token.categoryLevels !== undefined && token.grants[tool.name] === false);

/**
 * (T-095 part 3) The NEW model, for an access with `categoryLevels` (§3.5 of the plan), once every check that comes before it has passed (OAuth refusals, the owner's
 * ceiling, full powers, and the scope for a writing tool):
 *  1. an exception for this tool (`grants[tool]`, true or false) decides, whatever the areas say;
 *  2. otherwise the level given to the tool's area must cover the tool's level (levels are cumulative), with `scope: "read"` capping every area at "read";
 *     and an area NEVER opens a tool that no area may delegate (`isThemeDelegable`: a right reserved to the owner or forbidden to assistants, a tool full powers never
 *     grant; condition C1, no exception for upkeep), nor a tool whose declared right waits for the owner's agreement (`ackPending`, rightAck.ts), nor a tool that
 *     moved to another area or changed level in the areas since the owner agreed (`areaPending`, rightAck.ts: only this step reads the area, so only this step closes for a move);
 *  3. otherwise refused. The module's `default` and the maintenance profile's `profileDefault` are NOT read here (the default only feeds `levelOf`).
 * Approval (maintenance/approval.ts) is a separate check: a tool an area opens still waits for a person exactly as before.
 */
export function grantedByAreas(tool: ToolAccessInfo, token: Pick<AccessToken, "scope" | "grants"> & { categoryLevels: AreaLevels }): boolean {
  if (Object.hasOwn(token.grants, tool.name)) return token.grants[tool.name] === true;
  if (tool.ackPending === true || tool.areaPending === true || !isThemeDelegable(tool)) return false;
  const area = categoryOf(tool);
  const given: McpLevel = (Object.hasOwn(token.categoryLevels, area) ? token.categoryLevels[area] : undefined) ?? "none";
  const capped: McpLevel = token.scope === "read" && levelCovers(given, "read") ? "read" : given;
  return levelCovers(capped, levelOf(tool));
}

/** What the access grants this tool on top of its ceiling: the old rule (`isGranted`) when it has no levels by area, the new one (`grantedByAreas`) when it has. */
export function grantedInModel(tool: ToolAccessInfo, token: Pick<AccessToken, "scope" | "grants" | "categoryLevels">): boolean {
  const levels = token.categoryLevels;
  return levels === undefined ? isGranted(tool, token.grants) : grantedByAreas(tool, { scope: token.scope, grants: token.grants, categoryLevels: levels });
}

/** Le jeton peut-il voir et appeler cette action ? */
export function canUse(tool: ToolAccessInfo, token: AccessToken): boolean {
  if (alwaysListedFor(tool, token)) return true;
  // (T-095, the bridge) An admin button runs as a person: no owner, no tool; and nothing opens it before the owner's agreement, not even the legacy fallback.
  if (tool.ownerOnly === true && (token.personal === undefined || tool.ackPending === true)) return false;
  if (token.oauth === true && neverForPersonal(tool)) return false;
  if (token.personal !== undefined) {
    // A personal AI: the owner's CURRENT rights are a ceiling on top of the ordinary rules, and full powers apply to a legacy access (`coarse`) and, since T-038, to a personal key that the owner gave them (`keyPowers`): in both cases the ceiling comes first.
    if (!ownerCeilingAllows(tool, token.personal, { coarse: token.coarse })) return false;
    // A legacy (`coarse`) access: its full powers work exactly as they always did.
    if (token.coarse === true && grantedByFullPowers(tool, token)) return true;
    // (T-038) A personal KEY that the owner gave full powers (`keyPowers`, set only by tokens.ts for a strict, active, writing key; never an OAuth connection). The owner's ceiling above came
    // first; what an assistant must never reach (`neverForPersonal`, which includes the full powers exclusions) is left out. The flag `fullPowers` alone still changes nothing here.
    if (token.keyPowers === true && token.coarse !== true && token.oauth !== true && withinCeiling(tool, token.scope) && !neverForPersonal(tool)) return true;
    return withinCeiling(tool, token.scope) && grantedInModel(tool, token);
  }
  return grantedByFullPowers(tool, token) || (withinCeiling(tool, token.scope) && grantedInModel(tool, token));
}

/** An action worth a journal line of its own under full powers: it deletes, asks for a change of the site's code, or publishes. */
export function dangerousUnderFullPowers(tool: { name: string; readOnly: boolean; destructive?: boolean; request?: boolean; instanceId?: string }): boolean {
  if (tool.readOnly) return false;
  return tool.destructive === true || tool.request === true || (!!tool.instanceId && /__(publish|unpublish|update_published_meta)$/.test(tool.name));
}

/** Nouvelle table de surcharges après avoir accordé/retiré une action (une surcharge égale au défaut est supprimée). */
export function setGrant(grants: Grants, tool: ToolAccessInfo, enabled: boolean): Grants {
  const next = { ...grants };
  if (enabled === defaultFor(tool, grants)) delete next[tool.name];
  else next[tool.name] = enabled;
  return next;
}
