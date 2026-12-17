import type { Translator } from "@/core/i18n/dictionary";
import { categoryLabelKey, isMcpCategory, isToolLevel, levelLabelKey, levelRank, MCP_CATEGORIES } from "@/core/services/mcp/categories";
import type { DeclaredTool } from "@/core/services/mcp/rightAck";
import { toolLabel } from "@/core/services/mcp/toolLabels";
import type { ReachGroup } from "./mcpReach";

/**
 * (T-095 part 8) The words of the module sheet for what the assistants would get (mcpReach.ts computes the numbers): one sentence per group, under the heading
 * « Ce que ce module ajoute » (so an install line does not repeat it, R14); an update line says what the version does:
 *   « 3 actions au domaine En direct (Préparer), accordées à 2 assistants après votre accord. »
 *   « Cette version modifie 1 action, désormais au domaine En direct (Préparer), accordée à 1 assistant après votre accord. »
 * `after` assistants once the owner agrees; « après votre accord » when none gets them before; « dont 1 sans attendre votre accord » when some do.
 */
export function reachLine(g: ReachGroup, mode: "install" | "update", t: Translator): string {
  const head = t(mode === "install" ? "fiche.reach.install" : g.change === "add" ? "fiche.reach.add" : "fiche.reach.change", { n: g.n, area: t(categoryLabelKey(g.area)), level: t(levelLabelKey(g.level)) });
  const who = (m: number) => (m === 0 ? t("fiche.reach.nobody") : t("fiche.reach.who", { n: m }));
  const to = t("fiche.reach.to", { n: g.n, who: who(g.after) });
  const tail = g.after === 0 || g.now === g.after ? "" : g.now === 0 ? ` ${t("fiche.reach.afterAck")}` : `, ${t("fiche.reach.partly", { who: who(g.now) })}`;
  return `${head}, ${to}${tail}.`;
}

/** The text of the « ? » next to a line: where the area comes from, that installing is not an agreement, and the actions by their short label (toolLabels.ts, never the code name). */
export function reachHelp(g: ReachGroup, t: Translator, locale: string, defaultLocale: string): string {
  return [t("fiche.reach.help"), t("fiche.reach.helpAck"), t("fiche.reach.helpCount", { names: g.labelled.map((l) => toolLabel(l, t, locale, defaultLocale)).join(", ") })].join(" ");
}

/**
 * (T-095 part 8) The reason line of the agreement card (« Accorder les nouvelles actions »): one part per module, with its count by area and level.
 *   « Sondages : 2 actions au domaine Public (Préparer), 1 action au domaine Public (Lire) · Blog : 3 actions au domaine Contenu (Publier) »
 * Modules in the order of the pending list (by id), areas in their fixed order, then the level. `names`: the module names in the site language.
 */
export function ackCardReason(pending: readonly DeclaredTool[], names: ReadonlyMap<string, string>, t: Translator): string {
  const byModule = new Map<string, Map<string, { area: string; level: string; n: number }>>();
  for (const d of pending) {
    const groups = byModule.get(d.moduleId) ?? byModule.set(d.moduleId, new Map()).get(d.moduleId)!;
    const key = `${d.area}|${d.areaLevel}`;
    (groups.get(key) ?? groups.set(key, { area: d.area, level: d.areaLevel, n: 0 }).get(key)!).n++;
  }
  const areaRank = (a: string) => (isMcpCategory(a) ? MCP_CATEGORIES.indexOf(a) : MCP_CATEGORIES.length);
  return [...byModule].map(([id, groups]) => t("assistants.ack.module", {
    module: names.get(id) ?? id,
    list: [...groups.values()]
      .sort((a, b) => areaRank(a.area) - areaRank(b.area) || (isToolLevel(a.level) && isToolLevel(b.level) ? levelRank(a.level) - levelRank(b.level) : 0))
      .map((g) => t("assistants.ack.group", { n: g.n, area: isMcpCategory(g.area) ? t(categoryLabelKey(g.area)) : g.area, level: isToolLevel(g.level) ? t(levelLabelKey(g.level)) : g.level }))
      .join(", "),
  })).join(" · ");
}

