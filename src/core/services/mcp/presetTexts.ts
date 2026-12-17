import { categoryLabelKey, levelLabelKey, MCP_CATEGORIES, type AreaLevels, type McpCategory } from "./categories";
import { presetSummaryGroups } from "./presets";

/** A translator (the shape of `Translator` in core/i18n, not imported: a core service depends on nothing outside its folder). */
type Translator = (key: string, vars?: Record<string, string | number>) => string;

/** The name of the bubble that says what a new access can do (« Ce que cet accès peut faire »). */
export const PRESET_TITLE_KEY = "aim.preset.title";
/** The same, followed by the summary, for a « ? » whose name is something else (a level of a menu): « Ce que cet accès peut faire : {summary} ». */
export const PRESET_TIP_KEY = "aim.preset.tip";

/**
 * (T-095 part 7) « What this access can do », in words: one short sentence per level, highest first (« Prepare: Content, Site upkeep. »). When more than three areas
 * have no access, they are not listed one by one (« None: the other areas. »), except Private data, which is always named when it is closed (condition C2).
 * `areas`: the areas of this site (absent: all of them).
 */
export function presetSummary(t: Translator, levels: AreaLevels, areas: readonly McpCategory[] = MCP_CATEGORIES): string {
  return presetSummaryGroups(levels, areas).map(({ level, areas: here }) => {
    const names = level === "none" && here.length > 3 && here.length < areas.length
      ? [...(here.includes("people") ? [t(categoryLabelKey("people"))] : []), t("aim.preset.others")]
      : here.map((a) => t(categoryLabelKey(a)));
    return t("aim.preset.line", { level: t(levelLabelKey(level)), areas: names.join(", ") });
  }).join(" ");
}
