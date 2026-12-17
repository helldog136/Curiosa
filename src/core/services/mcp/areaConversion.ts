/**
 * (T-095 part 4) CONVERTING AN ACCESS OF THE OLD MODEL TO RIGHTS BY AREA, with the same rights. Pure logic (no database, no clock): `proposeAreas` computes what the
 * conversion would write, the preview shows it, and `convertToAreasAction` (assistants/actions.ts) writes it only if the same proposal is computed again on the server.
 *
 * The guarantee, checked here before anything is proposed (otherwise nothing is proposed and the reason says why):
 *  - for EVERY tool of the current catalogue, the rule of the access (`grantedInModel`: exception, else area) answers what the old rule (`isGranted`: box, else default)
 *    answered. This is checked on the rights of the access itself, under its ceiling and above the owner's ceiling, so it stays true whatever the owner's rights become;
 *  - `canUse` (with the owner's ceiling as seen now) answers the same for every tool: "N allowed before, N after";
 *  - an OLD core that reads the converted row (it ignores `categoryLevels` and reads `grants` + defaults) never allows a tool the access did not have (condition C3).
 *
 * How the proposal is made (§3.6 of the plan, decisions of the review):
 *  - E = the tools the access holds today (`isGranted`, per tool). For each area, the level is the HIGHEST level L such that every tool of the area that an area may open
 *    (`isThemeDelegable`, not waiting for the owner's agreement) and whose level is at most L is in E. L never goes above the highest level of a tool of the area that
 *    the access HOLDS (a level is never given on no evidence: an area where the access holds nothing stays "none", even when all its tools are of a higher level), and
 *    never above "read" for a read-only access.
 *  - The entries already in `grants` are KEPT (condition C3: a `false` is never deleted, the maintenance marker stays), except a `true` that the area level already gives
 *    (dropping it only narrows what an old core would read), and (part 8) a `false` on a tool listed whatever the rights (`ALWAYS_LISTED`), which no core ever read.
 *  - A tool whose answer under the area differs from E gets an exception with its old answer; a tool the module grants by default (`default: true`) that the access does not
 *    hold gets an explicit `false` even when no area opens it (an old core then still refuses it, C3).
 *  - Accesses whose rights do not go through the boxes are LEFT in the old model (condition C-453-2): full powers (`fullPowers`), a personal key with full powers
 *    (`keyPowers`), a legacy access (`coarse`), and an access without owner (it may only lose rights: areas would grant the modules of later).
 */
import { ALWAYS_LISTED, canUse, grantedByAreas, isGranted, type AccessToken, type Grants, type ToolAccessInfo } from "./access";
import { categoryOf, isThemeDelegable, levelCovers, levelOf, levelRank, MCP_CATEGORIES, TOOL_LEVELS, type AreaLevels, type McpCategory, type McpLevel } from "./categories";

/** A tool as the catalogue gives it (`listMcpToolCatalogue`): `instanceOptedOut` tools are counted in no total but are converted like the others. */
export type ConversionTool = ToolAccessInfo & { instanceOptedOut?: boolean };

/** Why an access is not converted. */
export type ConversionRefusal = "converted" | "fullPowers" | "keyPowers" | "coarse" | "noOwner" | "notSame";

export type AreaProposal = {
  ok: true;
  /** The levels to store (`ApiToken.categoryLevels`): only the areas above "none". */
  levels: AreaLevels;
  /** Every area that has at least one tool on this site, with its level (for the preview, in the fixed order of the areas). */
  areas: { area: McpCategory; level: McpLevel }[];
  /** The whole new `grants` (exceptions per tool, plus the entries kept for an old core). */
  grants: Grants;
  /** Exceptions on a tool of the catalogue, by name (sorted): always allowed, always refused. */
  allowedApart: string[];
  refusedApart: string[];
  /** Tools of the catalogue (not withdrawn) that `canUse` allows, before and after: always equal. */
  before: number;
  after: number;
  /** What the person saw: the server writes only if it computes the same value again. */
  fingerprint: string;
};
export type AreaProposalResult = AreaProposal | { ok: false; reason: ConversionRefusal };

/** The access as `canUse` reads it, plus nothing: `personal` absent = an access without owner. */
export type ConversionAccess = AccessToken;

/** Is this access left in the old model? (`undefined`: it can be converted) */
export function conversionRefusal(access: ConversionAccess): ConversionRefusal | undefined {
  if (access.categoryLevels !== undefined) return "converted";
  if (access.fullPowers === true) return "fullPowers";
  if (access.keyPowers === true) return "keyPowers";
  if (access.coarse === true) return "coarse";
  if (access.personal === undefined) return "noOwner";
  return undefined;
}

/** What an area alone (no exception) gives this tool. */
const byAreaAlone = (tool: ToolAccessInfo, access: ConversionAccess, levels: AreaLevels): boolean => grantedByAreas(tool, { scope: access.scope, grants: {}, categoryLevels: levels });

/** The level of each area, from the tools the access holds (see the top of the file). */
function levelsFor(access: ConversionAccess, catalogue: readonly ConversionTool[]): { levels: AreaLevels; areas: { area: McpCategory; level: McpLevel }[] } {
  const held = (t: ToolAccessInfo) => isGranted(t, access.grants);
  const openable = catalogue.filter((t) => t.ackPending !== true && t.areaPending !== true && isThemeDelegable(t));
  const levels: AreaLevels = {};
  const areas: { area: McpCategory; level: McpLevel }[] = [];
  for (const area of MCP_CATEGORIES) {
    const here = openable.filter((t) => categoryOf(t) === area);
    if (here.length === 0 && !catalogue.some((t) => categoryOf(t) === area)) continue;
    // The evidence: the highest level of a tool of this area that the access HOLDS. A level with no tool here ("every tool of that level is held", vacuously) is never given.
    const highest = here.filter(held).reduce((m, t) => Math.max(m, levelRank(levelOf(t))), 0);
    const cap = access.scope === "read" ? Math.min(highest, levelRank("read")) : highest;
    let level: McpLevel = "none";
    for (const candidate of TOOL_LEVELS) {
      if (levelRank(candidate) > cap) break;
      if (!here.filter((t) => levelCovers(candidate, levelOf(t))).every(held)) break;
      level = candidate;
    }
    if (level !== "none") levels[area] = level;
    areas.push({ area, level });
  }
  return { levels, areas };
}

/**
 * Same rights before and after, for every tool of the catalogue? Exported for the server action, which checks it again just before writing, and for the tests.
 * `converted` is the access with its new `categoryLevels` and `grants`.
 */
export function sameRights(access: ConversionAccess, converted: ConversionAccess, catalogue: readonly ConversionTool[]): boolean {
  if (converted.categoryLevels === undefined) return false;
  for (const tool of catalogue) {
    const before = isGranted(tool, access.grants);
    // The rule of the access, ceiling apart (true whatever the owner's rights become). (T-095 part 8) Not for a tool listed whatever the rights (`ALWAYS_LISTED`): no rule
    // ever decided it in the old model, `canUse` below compares what the access really gets.
    if (!ALWAYS_LISTED.has(tool.name) && grantedByAreas(tool, { scope: converted.scope, grants: converted.grants, categoryLevels: converted.categoryLevels }) !== before) return false;
    // What it can do now.
    if (canUse(tool, converted) !== canUse(tool, access)) return false;
    // An old core reading the row never allows more (C3).
    if (!ALWAYS_LISTED.has(tool.name) && isGranted(tool, converted.grants) && !before) return false;
  }
  return true;
}

/** Tools of the catalogue (not withdrawn) that the access may use, counted by name. */
export function allowedCount(access: ConversionAccess, catalogue: readonly ConversionTool[]): number {
  return new Set(catalogue.filter((t) => !t.instanceOptedOut && canUse(t, access)).map((t) => t.name)).size;
}

/** A short, stable text that changes when anything the preview shows or writes changes. */
export function fingerprintOf(parts: unknown): string {
  const text = JSON.stringify(parts);
  // FNV-1a, 32 bits, twice (two seeds): enough to notice a change, never a secret.
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return `${a.toString(36)}.${b.toString(36)}.${text.length.toString(36)}`;
}

const sortedGrants = (g: Grants): [string, boolean][] => Object.entries(g).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));

/** The conversion of an access of the old model, or why there is none. Pure. */
export function proposeAreas(access: ConversionAccess, catalogue: readonly ConversionTool[]): AreaProposalResult {
  const refusal = conversionRefusal(access);
  if (refusal) return { ok: false, reason: refusal };
  const { levels, areas } = levelsFor(access, catalogue);
  const byName = new Map<string, ConversionTool[]>();
  for (const t of catalogue) byName.set(t.name, [...(byName.get(t.name) ?? []), t]);

  const grants: Grants = { ...access.grants };
  // (T-095 part 8) A `false` on a tool listed whatever the rights (`ALWAYS_LISTED`) never had any effect in the old model, and an old core still ignores it; by area,
  // « Never » is kept and refuses the tool (access.ts `alwaysListedFor`). Dropping it keeps the rights the same and widens nothing an old core reads (C3).
  for (const name of ALWAYS_LISTED) if (grants[name] === false) delete grants[name];
  // A `true` the area already gives is not needed any more (dropping it never widens what an old core reads). A `false` always stays (C3).
  for (const [name, tools] of byName) if (grants[name] === true && tools.every((t) => byAreaAlone(t, access, levels))) delete grants[name];
  for (const [name, tools] of byName) {
    // (part 8) A tool listed whatever the rights needs no exception: it stays listed (and an old core lists it too).
    if (Object.hasOwn(grants, name) || ALWAYS_LISTED.has(name)) continue;
    const held = tools.map((t) => isGranted(t, access.grants));
    const byArea = tools.map((t) => byAreaAlone(t, access, levels));
    if (held.some((h, i) => h !== byArea[i])) grants[name] = held[0]!;
    // C3: a tool granted by default that the access does not hold is refused in so many words, so that an old core reading the row refuses it too.
    else if (!held[0] && tools.some((t) => t.default === true)) grants[name] = false;
  }

  const converted: ConversionAccess = { ...access, grants, categoryLevels: levels };
  if (!sameRights(access, converted, catalogue)) return { ok: false, reason: "notSame" };
  const inCatalogue = (name: string) => byName.has(name);
  const allowedApart = Object.keys(grants).filter((n) => inCatalogue(n) && grants[n] === true).sort();
  const refusedApart = Object.keys(grants).filter((n) => inCatalogue(n) && grants[n] === false).sort();
  const before = allowedCount(access, catalogue);
  const after = allowedCount(converted, catalogue);
  const fingerprint = fingerprintOf({
    scope: access.scope, from: sortedGrants(access.grants), levels: areas, to: sortedGrants(grants), before, after,
    tools: [...byName.keys()].sort().map((n) => [n, byName.get(n)!.map((t) => `${categoryOf(t)}:${levelOf(t)}:${isThemeDelegable(t) ? 1 : 0}:${t.ackPending || t.areaPending ? 1 : 0}`).join(",")]),
  });
  return { ok: true, levels, areas, grants, allowedApart, refusedApart, before, after, fingerprint };
}
