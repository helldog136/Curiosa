/**
 * THEMES AND LEVELS OF ASSISTANT RIGHTS (T-095). Pure logic, no dependency outside this folder. Part 3 stores a level per theme on an access (`ApiToken.categoryLevels`,
 * read by `parseCategoryLevels`) and `canUse` (access.ts, `grantedByAreas`) reads it, ONLY for an access that has one: no access has one yet, so no right changes.
 *
 *  - A THEME (`McpCategory`) groups the tools of a site by what they are about: content, appearance, audience, live... Ten themes, fixed; `other` catches the rest.
 *  - A LEVEL (`McpLevel`) says how far an assistant may go in a theme. The levels are CUMULATIVE: each one includes the ones below it.
 *      0 none     nothing
 *      1 read     look (read-only tools that the module did not mark as sensitive)
 *      2 prepare  create and change without making anything public and without losing data (drafts, uploads, safe writes)
 *      3 publish  make something visible to the public (publish, unpublish, menu, home page, site identity, the active skin, fonts, colours)
 *      4 manage   delete, install, update, and read what the module marked as sensitive (`default: false` on a read)
 *  - `levelOf(tool)` is the level a tool needs, computed from what it declares (readOnly, default, destructive, request, publishing, uploads) and, for a core tool,
 *    from its row in coreTools.ts (`computedLevelOf`). A module can make one of its tools STRICTER with `mcp[].level` (part 2), never looser: the manifest refuses a
 *    declared level below the computed one, and `levelOf` keeps the higher of the two anyway.
 *  - `categoryOf(tool, module)` is the theme of a tool. Two rules come before anything a module or a row declares:
 *      * the closed list `PEOPLE_TOOLS` (tools that return or change data about people) is ALWAYS in `people`, whatever is declared (condition C2 of the review);
 *      * a core tool takes the `category` of its row in coreTools.ts.
 *    Then: the tool's own category, the module's category, the module's type (a content module or a content block: `content`; an overlay module: `live`), else `other`.
 *    Only the closed list forces `people` (part 2: the manifest refuses any other theme declared on a tool of the list). A right marked `sensitive` does NOT: such a
 *    tool is often an action (open a draw, create a reward), not a read of private data, and stays in its module's theme.
 *  - `isThemeDelegable(tool)` is false for a tool that NO theme may ever grant (condition C1): a tool tied to a right reserved to the owner (`CORE_RESERVED`), a right an
 *    assistant may never hold (`PERSONAL_FORBIDDEN_RIGHTS`), or a tool that full powers never grant (`neverUnderFullPowers`, `neverForPersonal`). Such a tool stays a
 *    one-by-one choice of the owner (an exception per tool), and its approval rules (ALWAYS_HUMAN...) are unchanged.
 *
 * Words shown to people: a theme is called an AREA (« Domaine » in French, key `aim.areaName`; never « thème », which names the colour theme); the locale keys
 * `aim.area.<category>` and `aim.areaLevel.<level>` hold the names (glossary: docs/TRANSLATING.md, GLOSSARY.md). The code keeps the words category and theme.
 */
import { neverForPersonal, neverUnderFullPowers, PERSONAL_FORBIDDEN_RIGHTS } from "./access";
import { CORE_TOOL_ROWS, type CoreToolRight } from "./coreTools";
import type { ToolRequirement } from "./ownerCeiling";

// ── Themes ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The themes, in the order a screen lists them. `other` stays last: it is the fallback. */
export const MCP_CATEGORIES = ["content", "appearance", "audience", "live", "partners", "shop", "people", "connections", "upkeep", "other"] as const;
export type McpCategory = (typeof MCP_CATEGORIES)[number];
const CATEGORY_SET: ReadonlySet<string> = new Set(MCP_CATEGORIES);
export const isMcpCategory = (v: unknown): v is McpCategory => typeof v === "string" && CATEGORY_SET.has(v);

/** The locale key of the word for the grouping itself (« Domaine » / « Area »). */
export const AREA_WORD_KEY = "aim.areaName";
/** The locale key of a theme's name (EN and FR in src/locales). */
export const categoryLabelKey = (c: McpCategory): string => `aim.area.${c}`;

// ── Levels ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The levels, from the lowest. Cumulative: a level allows every tool whose level is at or below it. */
export const MCP_LEVELS = ["none", "read", "prepare", "publish", "manage"] as const;
export type McpLevel = (typeof MCP_LEVELS)[number];
/** The level a tool can need (a tool never needs "none"). */
export type ToolLevel = Exclude<McpLevel, "none">;
const LEVEL_SET: ReadonlySet<string> = new Set(MCP_LEVELS);
export const isMcpLevel = (v: unknown): v is McpLevel => typeof v === "string" && LEVEL_SET.has(v);

/** 0 (none) to 4 (manage). */
export const levelRank = (l: McpLevel): number => MCP_LEVELS.indexOf(l);
/** Does `given` include `needed`? (the levels are cumulative) */
export const levelCovers = (given: McpLevel, needed: McpLevel): boolean => levelRank(given) >= levelRank(needed);

/** The locale key of a level's name (EN and FR in src/locales). */
export const levelLabelKey = (l: McpLevel): string => `aim.areaLevel.${l}`;

// ── The level of a tool ──────────────────────────────────────────────────────────────────────────────────────────────────

/** What `levelOf` reads from a tool (the fields of `McpTool` and of a manifest `mcp[]` entry). */
export type LevelInput = {
  name: string;
  readOnly: boolean;
  /** The module's default; `false` on a read-only tool means "sensitive read". Absent: as for `true`. */
  default?: boolean;
  destructive?: boolean;
  /** The tool creates a request the owner approves (maintenance level 3). */
  request?: boolean;
  /** The tool receives files (manifest `mcp[].uploads`): a write. */
  uploads?: boolean;
  /** The tool makes something visible to the public. Content engine tools are recognised by their name (see `PUBLISH_TOOL`). */
  publishes?: boolean;
  instanceId?: string;
  /** (part 2) The level the module declares (manifest `mcp[].level`). Only ever raises the computed level; an unknown value is ignored. */
  level?: string;
};

/** The publishing tools that the content engine builds for every content instance (content/mcp.ts). */
const PUBLISH_TOOL = /__(publish|unpublish|update_published_meta)$/;

/**
 * Requests (maintenance level 3) that change what the PUBLIC sees: level "publish". Every other request (install, update, uninstall, remove a skin, add an instance)
 * is level "manage". A new level 3 action is "manage" until it is listed here.
 */
export const PUBLIC_REQUESTS: ReadonlySet<string> = new Set([
  "navigation_set", "home_sections_set", "site_settings_set",
  "skin_activate", "skin_set_options", "skin_customize", "font_set",
  "entry_publish", "entry_unpublish",
]);

const CORE_ROW = new Map<string, CoreToolRight>(CORE_TOOL_ROWS.map((r) => [r.name, r]));
/** The row of a core tool (a tool of no instance), if it is one. */
const coreRowOf = (tool: { name: string; instanceId?: string }): CoreToolRight | undefined => (tool.instanceId ? undefined : CORE_ROW.get(tool.name));

/**
 * The level a tool needs as computed from what it declares, before any `level` its module declares (see `levelOf`). In this order (the first rule that applies wins):
 *  1. destructive → manage (always, whatever else it declares);
 *  2. a core tool kept out of every profile (`excluded` in coreTools.ts) → manage;
 *  3. read-only → read, or manage when the module marked the read as sensitive (`default: false`; not for a core tool, whose row decides);
 *  4. publishing (content engine publish tools, `publishes`) → publish;
 *  5. a request (or a core row with a level 3 action) → publish when it changes what the public sees (`PUBLIC_REQUESTS`), else manage;
 *  6. any other write (drafts, uploads, safe changes) → prepare.
 */
export function computedLevelOf(tool: LevelInput): ToolLevel {
  if (tool.destructive === true) return "manage";
  const row = coreRowOf(tool);
  if (row?.excluded) return "manage";
  // A core tool's `default` is not a module's judgment (core tools are granted through profiles): its row decides, through `excluded` above.
  if (tool.readOnly) return !row && tool.default === false ? "manage" : "read";
  if (tool.publishes === true || (tool.instanceId !== undefined && PUBLISH_TOOL.test(tool.name))) return "publish";
  const action = row?.level3;
  if (tool.request === true || action !== undefined) return action !== undefined && PUBLIC_REQUESTS.has(action) ? "publish" : "manage";
  return "prepare";
}

/** A level a module may declare on a tool (manifest `mcp[].level`): never "none". */
export const TOOL_LEVELS = ["read", "prepare", "publish", "manage"] as const satisfies readonly ToolLevel[];
export const isToolLevel = (v: unknown): v is ToolLevel => isMcpLevel(v) && v !== "none";

/**
 * The level a tool needs: the computed level (`computedLevelOf`), raised to the level its module declares (`level`) when that one is higher. A declared level never
 * lowers it: "a module can make a tool stricter, never looser" (the manifest refuses a lower one; this keeps the rule for anything that reaches here another way).
 */
export function levelOf(tool: LevelInput): ToolLevel {
  const computed = computedLevelOf(tool);
  return isToolLevel(tool.level) && levelRank(tool.level) > levelRank(computed) ? tool.level : computed;
}

// ── The theme of a tool ──────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * CLOSED LIST (condition C2): tools that return or change data about people (names, addresses, notes, who did what). They are in the theme `people` whatever a module or a
 * row declares, so that no other theme (and no starting point such as "read everything") ever opens them. Short names: the part after `<instance>__` for a module tool,
 * the full name for a core tool. A catalogue test fails if one of them ends up outside `people`. Adding a tool here only makes it stricter.
 * Two tools about people are NOT on this list because their names cite a platform, which the core code never does (module-coupling-guard): the list of the latest
 * channel events and the journal of a live's actions. Their modules put them in `people` themselves (the `category` key of their manifest), and the cross test with
 * the modules repository excludes exactly those two by name.
 */
export const PEOPLE_TOOLS: ReadonlySet<string> = new Set([
  // the site journal: names and addresses of people (core)
  "log_list",
  // the address book
  "contacts_list", "contact_get", "contact_get_private", "contact_categories", "contact_create", "contact_update", "contact_note", "contact_add_account", "contact_ensure_by_account", "contact_delete",
  // the people linked to a partnership file
  "partner_get", "partner_link_contact", "partner_unlink_contact",
  // supporters: who they are, their consent, filing them in the address book
  "supporters_list", "supporters_file_contacts", "supporters_forget",
  // who decided what in an audience room
  "audience_journal",
  // viewers' names: the actions viewers triggered at home, the people shown on the thank-you wall
  "ha_journal", "wall_people",
  // what visitors sent: commission requests, reviews, ideas
  "commissions_list", "testimonials_list", "idea_box_list",
  // a WRITE on the list (documented exception): deleting a review stays in the theme of the reviews it deletes (`testimonials_list`), not in the module's theme.
  // Its level is computed as for any write (destructive → manage); being on this list never makes a tool a read.
  "testimonials_delete",
  // who signed up for a draw, the questions visitors asked, their game suggestions, the guestbook
  "draw_status", "faq_asked_list", "game_suggestions_list", "guestbook_list",
]);

/** The short name of a tool: the part after `<instance>__` for a module tool, the name itself for a core tool. */
export const shortToolName = (name: string): string => (name.includes("__") ? name.split("__").slice(1).join("__") : name);

/** Is this tool on the closed list of `people`? */
export const isPeopleTool = (tool: { name: string }): boolean => PEOPLE_TOOLS.has(shortToolName(tool.name));

/** What `categoryOf` reads from a tool. `category`: the tool's own theme (manifest `mcp[].category`, part 2); an unknown value is ignored. */
export type CategoryInput = { name: string; instanceId?: string; category?: string };
/**
 * What `categoryOf` reads from the module of a tool (absent for a core tool). `mcpCategory`: the module's theme (manifest, part 2); an unknown value is ignored.
 * `content`: the manifest's content block (an object), or `true`.
 */
export type CategoryModule = { type?: string; content?: unknown; mcpCategory?: string };

/** The theme a module falls in when it declares none: a content module (type or content block) → content; an overlay module → live; else other. */
export function defaultCategoryOfModule(module: CategoryModule | undefined): McpCategory {
  if (!module) return "other";
  if (module.type === "content" || module.content === true || (typeof module.content === "object" && module.content !== null)) return "content";
  if (module.type === "overlay") return "live";
  return "other";
}

/** The theme of a tool (see the top of this file for the order). */
export function categoryOf(tool: CategoryInput, module?: CategoryModule): McpCategory {
  if (isPeopleTool(tool)) return "people";
  const row = coreRowOf(tool);
  if (row) return row.category;
  if (isMcpCategory(tool.category)) return tool.category;
  if (isMcpCategory(module?.mcpCategory)) return module.mcpCategory;
  return defaultCategoryOfModule(module);
}

// ── The theme of a tool declared by a module manifest (part 2) ───────────────────────────────────────────────────────────

/** What `moduleToolCategory` reads from a manifest `mcp[]` entry. */
export type ModuleToolDecl = { name: string; category?: string };
/** What `moduleToolCategory` reads from the manifest: its id, its theme, its type and content block. */
export type ModuleToolOwner = CategoryModule & { id: string };

/** Must this tool of a module be in `people`, whatever it or its module declares? Only when it is on the closed list `PEOPLE_TOOLS` (a `sensitive` right is not enough). */
export const isForcedPeople = (decl: { name: string }): boolean => PEOPLE_TOOLS.has(decl.name);

/**
 * The theme of a tool that a module manifest declares (`categoryOf` on the declaration: the closed list first, then the tool's `category`, the module's
 * `mcpCategory`, then the defaults by type). The module tool provider puts this value on the tool it serves, so `categoryOf(tool)` gives the same answer later.
 */
export function moduleToolCategory(decl: ModuleToolDecl, module: ModuleToolOwner): McpCategory {
  return categoryOf({ name: `${module.id}__${decl.name}`, instanceId: module.id, category: decl.category }, module);
}

/**
 * (T-095 part 5) The level in the areas of a tool that a module manifest declares, computed exactly as `levelOf` computes it on the tool the module provider serves
 * (same name suffix, an instance, the module's default as served, the declared `level`). Recorded in the owner's agreement (rightAck.ts `areaLevel`).
 */
export function moduleToolLevel(decl: { name: string; readOnly?: boolean; default?: boolean; destructive?: boolean; level?: string; request?: boolean; publishes?: boolean }, module: { id: string }): ToolLevel {
  const readOnly = decl.readOnly === true;
  // (T-095, the bridge) An admin button declares `request` and `publishes` (assistantActions.ts); a manifest `mcp[]` entry has neither, so its level is unchanged.
  return levelOf({ name: `${module.id}__${decl.name}`, instanceId: module.id, readOnly, default: decl.destructive ? false : (decl.default ?? readOnly), destructive: decl.destructive === true, ...(decl.request === true ? { request: true } : {}), ...(decl.publishes === true ? { publishes: true } : {}), ...(decl.level !== undefined ? { level: decl.level } : {}) });
}

// ── What no theme may ever grant (condition C1) ──────────────────────────────────────────────────────────────────────────

/**
 * The rights reserved to the owner (auth/rights.ts `CORE_RESERVED`), copied here because the MCP mechanism imports nothing of the auth code (like `Level` in ownerCeiling.ts).
 * A test compares the two lists.
 */
export const RESERVED_RIGHTS: readonly string[] = ["core:team", "core:roles", "core:backup", "core:updates", "core:modules.install", "core:mcp.tokens", "core:security"];
const RESERVED_SET: ReadonlySet<string> = new Set(RESERVED_RIGHTS);

/** What `isThemeDelegable` reads. `requires` absent on a core tool: the requirement of its row in coreTools.ts. */
export type DelegableInput = { name: string; instanceId?: string; requires?: ToolRequirement };

/**
 * May a theme ever grant this tool? False, without exception, for a tool tied to a reserved right (`CORE_RESERVED`), to a right an assistant may never hold
 * (`PERSONAL_FORBIDDEN_RIGHTS`), or that full powers never grant (`neverUnderFullPowers`, and the hard refusals of `neverForPersonal`). Such a tool is granted, if ever,
 * by an exception per tool only, and keeps every approval rule it has today.
 */
export function isThemeDelegable(tool: DelegableInput): boolean {
  const requires = tool.requires ?? coreRowOf(tool)?.requires;
  const right = requires?.right;
  if (typeof right === "string" && (RESERVED_SET.has(right) || PERSONAL_FORBIDDEN_RIGHTS.has(right))) return false;
  if (neverUnderFullPowers(tool)) return false;
  if (neverForPersonal({ name: tool.name, requires })) return false;
  return true;
}

// ── Starting points ──────────────────────────────────────────────────────────────────────────────────────────────────────

export type CategoryLevels = Record<McpCategory, McpLevel>;

// ── The levels stored on an access (part 3) ─────────────────────────────────────────────────────────────────────────────

/** The levels by area of an access in the NEW model (`ApiToken.categoryLevels`). An area that is missing is "none". */
export type AreaLevels = Partial<Record<McpCategory, McpLevel>>;

/**
 * Reads `ApiToken.categoryLevels`. Never throws.
 *  - `null` / `undefined`: the OLD model (`undefined` is returned): the rights are computed exactly as before.
 *  - anything else is the NEW model. FAIL CLOSED: a value that is not a JSON object gives `{}` (every area "none": nothing granted by area, never a fallback to the old
 *    defaults); an unknown area or a level that is not one of `MCP_LEVELS` is dropped on its own (that area stays "none"). The exceptions per tool (`grants`) still apply.
 */
export function parseCategoryLevels(raw: string | null | undefined): AreaLevels | undefined {
  if (raw === null || raw === undefined) return undefined;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return {}; }
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: AreaLevels = {};
  for (const [area, level] of Object.entries(v as Record<string, unknown>)) if (isMcpCategory(area) && isMcpLevel(level)) out[area] = level;
  return out;
}

/** The text stored in `ApiToken.categoryLevels`, areas in their fixed order. Strict: an unknown area or level throws (the writer has a bug; nothing is stored). */
export function serializeCategoryLevels(levels: AreaLevels): string {
  for (const [area, level] of Object.entries(levels)) {
    if (!isMcpCategory(area)) throw new Error(`unknown area: ${area}`);
    if (!isMcpLevel(level)) throw new Error(`unknown level for ${area}: ${String(level)}`);
  }
  return JSON.stringify(Object.fromEntries(MCP_CATEGORIES.filter((c) => Object.hasOwn(levels, c)).map((c) => [c, levels[c]])));
}

/** Every theme at the same level, except `people`, which a starting point never opens (condition C2: personal data is granted knowingly, theme by theme). */
function everyThemeBut(level: McpLevel, people: McpLevel = "none"): CategoryLevels {
  return Object.fromEntries(MCP_CATEGORIES.map((c) => [c, c === "people" ? people : level])) as CategoryLevels;
}

/** "Read everything": every theme at "read", except `people` (none). */
export const READ_ALL_START: Readonly<CategoryLevels> = Object.freeze(everyThemeBut("read"));

// ── Presets of the creation choices (part 7) ─────────────────────────────────────────────────────────────────────────────

/**
 * (T-095 part 7) THE PRESET TABLE: the creation choices that are expressed by area. A new access made from one of them gets these levels (`ApiToken.categoryLevels`),
 * clipped to what its owner may give, and `presets.ts` adds the refusals that keep it within what the same choice gave before (never wider).
 *  - `read`: the profile « Read only », the personal level « Read only » and its OAuth connection: every area at "read" except `people` (condition C2).
 *  - `assistant`: the profile « Assistant », the personal level « Read and prepare » and its OAuth connection: prepare the content (drafts, short links, images),
 *    publish-level changes of the appearance that the profile always had (menu, home page, site identity: requests that follow the approval setting), prepare the
 *    upkeep (module settings, content check); read the other areas; `people` none.
 *  - `maintenance`: the profile « Maintenance » (team page) and the personal level « Site upkeep »: read the upkeep, nothing else. The old marker stays in `grants` too
 *    (`MAINTENANCE_PROFILE`): it names the level on the person's screen and makes an old core read the row with the maintenance defaults.
 * Not in the table, created in the OLD model as before: the profile « Full setup » (`full`: its point is asking to install modules and skins, tools tied to a reserved
 * right that no area may open, condition C1), the team page's « Standard » access (it starts from the modules' defaults, which no preset reproduces without widening), and
 * anything with full powers. A tool tied to a reserved right (backups, updates, the catalogue, installs) is never opened by a preset, not even by an exception.
 */
export const AREA_PRESETS = ["read", "assistant", "maintenance"] as const;
export type AreaPreset = (typeof AREA_PRESETS)[number];
export const isAreaPreset = (v: unknown): v is AreaPreset => typeof v === "string" && (AREA_PRESETS as readonly string[]).includes(v);
export type AreaPresetRow = { scope: "read" | "write"; levels: Readonly<CategoryLevels>; maintenanceMarker: boolean };

const ASSISTANT_LEVELS: Readonly<CategoryLevels> = Object.freeze({ ...everyThemeBut("read"), content: "prepare", appearance: "publish", upkeep: "prepare" });
const MAINTENANCE_LEVELS: Readonly<CategoryLevels> = Object.freeze({ ...everyThemeBut("none"), upkeep: "read" });

export const PRESET_TABLE: Readonly<Record<AreaPreset, AreaPresetRow>> = Object.freeze({
  read: { scope: "read", levels: READ_ALL_START, maintenanceMarker: false },
  assistant: { scope: "write", levels: ASSISTANT_LEVELS, maintenanceMarker: false },
  maintenance: { scope: "write", levels: MAINTENANCE_LEVELS, maintenanceMarker: true },
});

/** The starting points of the screen by area (part 5): one choice fills every area at once. `people` stays "none" in each of them (condition C2). (part 7) `assistant`: the levels of the preset of the same name. */
export const STARTING_POINTS = ["readAll", "assistant", "prepare", "none"] as const;
export type StartingPoint = (typeof STARTING_POINTS)[number];
export const isStartingPoint = (v: unknown): v is StartingPoint => typeof v === "string" && (STARTING_POINTS as readonly string[]).includes(v);
export function startingLevels(start: StartingPoint): Readonly<CategoryLevels> {
  return start === "readAll" ? READ_ALL_START : start === "assistant" ? ASSISTANT_LEVELS : start === "prepare" ? everyThemeBut("prepare") : everyThemeBut("none");
}
