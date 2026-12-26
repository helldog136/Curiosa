import type { Translator } from "@/core/i18n/dictionary";
import { listInstances } from "@/core/instances";
import { getInstanceLabeler } from "@/core/modules/labels";
import type { AreaProposal } from "@/core/services/mcp/areaConversion";
import { areaCount, newlyManaged, startingRowLevels, type AreaRow, type AreaTool, type CeilingReason } from "@/core/services/mcp/areaScreen";
import { categoryLabelKey, levelLabelKey, MCP_LEVELS, shortToolName, STARTING_POINTS, type StartingPoint } from "@/core/services/mcp/categories";
import { EXCEPTION_STATES, openAreas, type ChoiceBlock, type ExceptionArea, type NoEffect } from "@/core/services/mcp/toolExceptions";
import { toolLabel, type LabelledTool } from "@/core/services/mcp/toolLabels";
import type { AreaLevelsLabels, AreaRowView } from "@/components/admin/AreaLevelsEditor";
import type { ToolAreaView } from "@/components/admin/ToolExceptionsEditor";
import { HelpTip } from "@/components/admin/HelpTip";
import { StatusPill } from "@/components/admin/StatusPill";
import { CHOICE_TEXT, EFFECT_TEXT, START_TEXT } from "./areaLabels";
import { riskyApprovalText } from "./[id]/grantsLabels";

/**
 * (T-095 part 10) WHAT THE SCREENS BY AREA SHOW, built once for the page of an access (Assistants IA) and for the page of a person's own access (Account): the rows of
 * « By area » with their starting points and texts, the advanced editor action by action, and the preview of a conversion. The two pages differ only by what they pass:
 * who the ceiling is (« the person who holds the access » or « you »), where an agreement is given, and which action writes.
 */

type CatalogueTool = LabelledTool & { source: string; description?: string; instanceId?: string };

/** The words of the actions of this site: the short label (toolLabels.ts), what an action does (for the "?"), and the name of a module instance. */
export async function toolTexts(t: Translator, locale: string, defaultLocale: string, catalogue: readonly CatalogueTool[]) {
  const instances = await listInstances();
  const labeler = await getInstanceLabeler(locale, defaultLocale);
  const labelOfSource = (source: string) => { const i = instances.find((x) => x.key === source); return i ? labeler.label(i) : source; };
  // (C-459-1) The short label of an action, the title of its row everywhere.
  const actionLabel = (tool: LabelledTool) => toolLabel(tool, t, locale, defaultLocale);
  const entryByName = new Map(catalogue.map((x) => [x.name, x]));
  // The name of an action in plain words: its short label, never its code name nor its description.
  const toolWords = (tool: Pick<AreaTool, "name">) => actionLabel(entryByName.get(tool.name) ?? tool);
  // What an action does, for the "?": the sentence of the rights page in the admin language when the core has one, else the description its module gives it.
  const toolSentence = (tool: { name: string; description?: string; labelKey?: string; source?: string }) => {
    const kind = tool.labelKey ? shortToolName(tool.name) : !tool.name.includes("__") ? tool.name.replace(/^maintenance_/, "") : "";
    if (kind) { const key = `aim.tool.${kind}`; const words = t(key, { name: tool.source ? labelOfSource(tool.source) : "" }); if (words !== key) return words; }
    return tool.description ?? "";
  };
  const toolList = (names: string[]) => { const words = names.map((n) => toolWords({ name: n })); return (words.length > 30 ? `${words.slice(0, 30).join(", ")}…` : words.join(", ")) || "—"; };
  return { instances, labelOfSource, actionLabel, toolWords, toolSentence, toolList, entryByName };
}

/**
 * The starting points offered: a read-only access never prepares (« Assistant » and « Prepare » would give the same as « Read everything »). `among`: the choices of
 * the page (the person's own page offers « Read everything », « Prepare » and « Nothing »: the short path of §3.7).
 */
export const startChoicesFor = (scope: "read" | "write", among: readonly StartingPoint[] = STARTING_POINTS): StartingPoint[] => among.filter((s) => scope !== "read" || (s !== "prepare" && s !== "assistant"));
/** (T-095 part 10) The starting points of the person's own page. */
export const PERSONAL_STARTS: readonly StartingPoint[] = ["readAll", "prepare", "none"];

/**
 * The table « By area »: one view per row, the levels of each starting point (each clipped by the server's own rule), the starting point the stored levels match,
 * and the texts. `limitText`: why a list stops (read-only, the ceiling, no owner), said in the title of the list and in a "?".
 */
export function areaEditorView(t: Translator, rows: readonly AreaRow[], opts: { scope: "read" | "write"; approval: { strict: boolean; mode: "human" | "direct" }; limitText: Record<CeilingReason, string>; toolWords: (tool: Pick<AreaTool, "name">) => string; starts?: readonly StartingPoint[] }) {
  const rowViews: AreaRowView[] = rows.map((r) => {
    const counts = MCP_LEVELS.map((l) => { const c = areaCount(r, l); return { allowed: c.allowed, pending: c.pending }; });
    const fixed = areaCount(r, r.level);
    return {
      area: r.area, name: t(categoryLabelKey(r.area)), ...(r.area === "people" ? { tip: t("assistants.areas.screen.peopleTip") } : {}),
      level: r.level, max: r.max, ...(r.reason ? { limit: opts.limitText[r.reason], limitTip: r.reason !== "scope" } : {}),
      counts, total: fixed.total, exceptions: fixed.exceptions, manageNames: newlyManaged(r).map(opts.toolWords),
    };
  });
  const startChoices = startChoicesFor(opts.scope, opts.starts);
  const starts = Object.fromEntries(startChoices.map((s) => [s, startingRowLevels(s, rows)]));
  const initialStart = Object.entries(starts).find(([, l]) => rowViews.every((r) => l[r.area] === r.level))?.[0] ?? "";
  const labels: AreaLevelsLabels = {
    save: t("assistants.areas.screen.save"), start: t("assistants.areas.screen.start"),
    startOptions: startChoices.map((s) => ({ value: s, label: t(START_TEXT[s].label) })), startHelp: startChoices.map((s) => t(START_TEXT[s].tip)).join(" "),
    head: { area: t("aim.areaName"), level: t("assistants.areas.screen.level"), allowed: t("assistants.areas.screen.allowed") },
    levelHelp: opts.scope === "read" ? `${t("assistants.areas.screen.levelHelp")} ${opts.limitText.scope}` : t("assistants.areas.screen.levelHelp"),
    levels: MCP_LEVELS.map((l) => t(levelLabelKey(l))),
    count: t("assistants.areas.screen.count"), countTitle: t("assistants.areas.screen.countTitle"),
    exceptionsOne: t("assistants.areas.screen.exceptions.one"), exceptionsMany: t("assistants.areas.screen.exceptions"), exceptionsTitle: t("assistants.areas.exceptionsName"),
    pending: t("assistants.areas.screen.pending"), more: t("assistants.areas.screen.more"), preview: t("assistants.areas.screen.preview"),
    selectName: t("assistants.areas.screen.selectName"), manageQuestion: t("assistants.areas.screen.manageQuestion"),
    manageApproval: riskyApprovalText(t, opts.approval),
    manageConfirm: t("assistants.areas.screen.manageConfirm"), manageCancel: t("assistants.areas.screen.manageCancel"),
  };
  return { rowViews, starts, initialStart, labels };
}

/**
 * The advanced editor, action by action, grouped by area. `blockText` / `noEffectText`: why a choice is not offered, or why « Always » gives nothing (the person's page
 * says « you » where the page of an access says « the person who holds the access »).
 */
export function toolEditorView(t: Translator, toolAreas: readonly ExceptionArea[], opts: {
  advanced: boolean; entryByName: Map<string, CatalogueTool>; toolWords: (tool: Pick<AreaTool, "name">) => string; toolSentence: (tool: CatalogueTool) => string; labelOfSource: (source: string) => string;
  blockText: Record<ChoiceBlock, string>; noEffectText: Record<NoEffect, string>;
}) {
  const exceptionsText = (n: number) => (n === 0 ? "" : t(n === 1 ? "assistants.areas.screen.exceptions.one" : "assistants.areas.screen.exceptions", { n }));
  const open = openAreas(toolAreas);
  const toolViews: ToolAreaView[] = toolAreas.map((a) => {
    const words = (name: string) => opts.toolWords({ name });
    const seen = new Map<string, number>();
    for (const x of a.tools) seen.set(words(x.name), (seen.get(words(x.name)) ?? 0) + 1);
    const level = t(levelLabelKey(a.level));
    return {
      area: a.area, name: t(categoryLabelKey(a.area)), open: open.has(a.area),
      summary: [level, t("assistants.areas.screen.count", { n: a.tools.filter((x) => x.effect === "allowed").length, m: a.tools.length }), exceptionsText(a.tools.filter((x) => x.state !== "area").length)].filter(Boolean).join(" · "),
      tools: a.tools.map((x) => {
        const e = opts.entryByName.get(x.name)!;
        const plain = words(x.name);
        // Two instances of one module give two actions with the same words: the name of the instance tells them apart.
        const label = (seen.get(plain) ?? 0) > 1 && e.instanceId ? `${plain} · ${opts.labelOfSource(e.source)}` : plain;
        const code = shortToolName(x.name);
        const needed = t(levelLabelKey(x.level));
        const effectText = t(EFFECT_TEXT[x.effect]);
        const choices = EXCEPTION_STATES.map((s) => ({ value: s, label: t(CHOICE_TEXT[s].label), ...(x.blocked[s] ? { disabled: true } : {}) }));
        const reasons = [...new Set(EXCEPTION_STATES.map((s) => x.blocked[s]).filter((b) => b !== undefined).map((b) => t(opts.blockText[b])))];
        return {
          // (C-459-1) The label is the title; the "?" says what the action does, and its code name in advanced mode only.
          name: x.name, label, help: [opts.toolSentence(e), opts.advanced ? code : ""].filter(Boolean).join(" · ") || label,
          ...(x.level !== a.level ? { levelText: t("assistants.areas.tools.level", { level: needed }) } : {}), levelTitle: t("assistants.areas.tools.levelTitle", { level: needed }),
          stateName: `${effectText}. ${t("assistants.areas.tools.levelTitle", { level: needed })}`,
          state: x.state, choices, ...(reasons.length ? { blockedTip: reasons.join(" ") } : {}), effect: x.effect, effectText, ...(x.noEffect ? { noEffect: t(opts.noEffectText[x.noEffect]) } : {}), fingerprint: x.fingerprint,
          search: [label, code, opts.toolSentence(e), effectText, t(CHOICE_TEXT[x.state].label), needed].filter(Boolean).join(" "),
          filters: [x.state !== "area" ? "exception" : "", x.effect === "pending" ? "pending" : ""].filter(Boolean).join(" "),
        };
      }),
    };
  });
  const filterCounts = { exception: toolViews.reduce((n, a) => n + a.tools.filter((x) => x.filters.includes("exception")).length, 0), pending: toolViews.reduce((n, a) => n + a.tools.filter((x) => x.filters.includes("pending")).length, 0) };
  const filterOptions = (["exception", "pending"] as const).filter((k) => filterCounts[k] > 0).map((k) => ({ value: k, label: t(k === "exception" ? "assistants.areas.tools.filter.exception" : "assistants.areas.tools.filter.pending"), count: filterCounts[k] }));
  const editorLabels = { search: t("assistants.areas.tools.search"), none: t("search.none"), clear: t("search.clear"), count: t("search.count"), choiceName: t("assistants.areas.tools.choiceName"), failed: t("assistants.areas.tools.failed") };
  const filter = filterOptions.length ? { key: "tool", allLabel: t("assistants.areas.tools.filter.all"), options: filterOptions } : undefined;
  return { toolViews, filterCounts, filter, editorLabels };
}

/** What the window « Set by area » shows for a conversion that keeps the same rights: the counts, the level of each area, what areas add later, the exceptions. */
export function ConversionPreview({ t, conversion, toolList }: { t: Translator; conversion: AreaProposal; toolList: (names: string[]) => string }) {
  return (
    <>
      <p className="text-[15px]" data-testid="area-conversion-same"><StatusPill tone="ok">{t("assistants.areas.sameTitle")}</StatusPill> {t("assistants.areas.same", { before: conversion.before, after: conversion.after })}</p>
      <div>
        <h3 className="text-sm font-semibold">{t("assistants.areas.levels")}</h3>
        <ul className="mt-1 grid gap-x-6 gap-y-1 text-[15px] sm:grid-cols-2" data-testid="area-conversion-levels">
          {conversion.areas.map(({ area, level }) => (
            <li key={area} className="flex justify-between gap-3 border-b border-line py-1"><span className="min-w-0">{t(categoryLabelKey(area))}</span><span className={`shrink-0 whitespace-nowrap ${level === "none" ? "text-muted" : "font-medium"}`}>{t(levelLabelKey(level))}</span></li>
          ))}
        </ul>
      </div>
      <p className="text-[15px]" data-testid="area-conversion-future">{t("assistants.areas.future")} {t("assistants.areas.reserved")}</p>
      {conversion.allowedApart.length + conversion.refusedApart.length > 0 && (
        <p className="flex flex-wrap items-center gap-1 text-[15px]" data-testid="area-conversion-exceptions">
          {t("assistants.areas.exceptions", { n: conversion.allowedApart.length + conversion.refusedApart.length })}
          <HelpTip always name={t("assistants.areas.exceptionsName")} help={t("assistants.areas.exceptionsHelp", { allowed: toolList(conversion.allowedApart), refused: toolList(conversion.refusedApart) })} />
        </p>
      )}
    </>
  );
}
