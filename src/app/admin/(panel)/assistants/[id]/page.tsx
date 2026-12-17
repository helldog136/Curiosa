import { ActionButton } from "@/components/admin/ActionButton";
import { notFound } from "next/navigation";
import { adminCtx } from "@/core/admin";
import { isOwner } from "@/core/permissions";
import { prisma } from "@/core/db";
import { listInstances } from "@/core/instances";
import { getInstanceLabeler } from "@/core/modules/labels";
import { listMcpToolCatalogue } from "@/core/platform";
import { getActiveInstances } from "@/core/modules/registry";
import { siteUrl } from "@/core/config";
import { canUse, grantedInModel, MAINTENANCE_PROFILE, parseGrants, withinCeiling } from "@/core/services/mcp/access";
import { proposeAreas } from "@/core/services/mcp/areaConversion";
import { categoryLabelKey, levelLabelKey, MCP_LEVELS, shortToolName, STARTING_POINTS } from "@/core/services/mcp/categories";
import { toolLabel, type LabelledTool } from "@/core/services/mcp/toolLabels";
import { areaCount, areaRows, newlyManaged, screenFingerprint, startingRowLevels, type AreaTool } from "@/core/services/mcp/areaScreen";
import { AreaLevelsEditor, type AreaRowView } from "@/components/admin/AreaLevelsEditor";
import { ToolExceptionsEditor, type ToolAreaView } from "@/components/admin/ToolExceptionsEditor";
import { EXCEPTION_STATES, exceptionAreas, openAreas } from "@/core/services/mcp/toolExceptions";
import { floatingLabels } from "@/components/admin/floating";
import { AttentionCard } from "@/components/admin/AttentionCard";
import { DialogLink } from "@/components/admin/EditDialog";
import { AreaConversionDialog } from "@/components/admin/AreaConversionDialog";
import { abilities } from "@/core/services/mcp/accessView";
import { assistantHistoryHref } from "@/core/services/mcp/teamView";
import { TEAM_HREF } from "@/core/services/mcp/assistantsLinks";
import { getApprovalMode } from "@/core/maintenance/settings";
import { MAINTENANCE_TOOLS } from "@/core/maintenance/tools";
import { areasOf, getTokenGrants, isUrlAccessEnabled } from "@/core/services/mcp/tokens";
import { getPersonalPolicy } from "@/core/personalAi/policy";
import { hasFullPowers } from "@/core/services/mcp/fullPowers";
import { FullPowersWindow } from "@/components/admin/FullPowersWindow";
import { HelpTip } from "@/components/admin/HelpTip";
import { ConfirmButton } from "@/components/admin/ConfirmButton";
import { ApprovalChoice } from "@/components/admin/ApprovalChoice";
import { GrantsEditor } from "@/components/admin/GrantsEditor";
import type { GrantSection, GrantTool } from "@/components/admin/grantsModel";
import { approvalLabels, grantsLabels, personalApprovalLabels } from "./grantsLabels";
import { placementOf } from "@/core/services/mcp/profiles";
import { SETUP_TOOLS } from "@/core/services/mcp/profileTexts";
import { Callout, DangerZone } from "@/components/admin/Page";
import { ui } from "@/components/admin/ui";
import { StatusPill } from "@/components/admin/StatusPill";
import { accessHref } from "@/core/services/mcp/assistantsLinks";
import { applyGrantsAction, convertToAreasAction, resetGrantsAction, revokeTokenAction, setAreaLevelsAction, setToolExceptionAction, setUrlAccessAction } from "../actions";
import { setFullPowersAction, turnOffFullPowersAction } from "../fullPowersActions";
import { fullPowersLabels } from "../fullPowersLabels";
import { BLOCK_TEXT, CHOICE_TEXT, EFFECT_TEXT, KEPT_TEXT, NO_EFFECT_TEXT, START_TEXT } from "../areaLabels";
import { resetLimitsAction, saveLimitsAction, setApprovalAction } from "../requestsActions";
import { remainingSlots } from "@/core/maintenance/slots";
import { ActionForm } from "@/components/admin/ActionForm";
import { NumberField } from "@/components/admin/NumberField";
import { PendingButton } from "@/components/admin/PendingButton";
import { MODE_HREF } from "@/core/adminLinks";
import type { Metadata } from "next";
import { adminTitle } from "@/core/adminTitle";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return adminTitle(async () => (await prisma.apiToken.findUnique({ where: { id } }))?.name ?? "", { need: { right: "core:mcp.tokens" } });
}

/** Un accès : ce qu'il peut faire, comment les actions à risque sont validées, et (en mode avancé) chaque action de chaque module. Modifiable en direct. */
export default async function AccessPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ convert?: string; tools?: string }> }) {
  const { t, locale, config, advanced, user } = await adminCtx({ right: "core:mcp.tokens" });
  const { id } = await params;
  const query = await searchParams;
  const wantsConversion = query.convert === "1";
  // (T-095 part 6) `?tools=exception` (the « n exceptions » link of the screen by area) or `?tools=pending` opens the editor action by action with that filter, in either mode.
  const toolsFilter = query.tools === "exception" || query.tools === "pending" ? query.tools : undefined;
  const row = await prisma.apiToken.findUnique({ where: { id } });
  // A personal AI (0.46.0) is managed by its owner, never from the sheet of an independent access.
  if (!row) notFound();
  const revoked = !!row.revokedAt;
  const writes = row.scope === "write";
  const fullPowers = !revoked && writes && (await hasFullPowers(id));
  // (T-095 part 4) `areasOf`: an access converted to rights by area is drawn with ITS rule (exception, else area); nothing changes for the old model.
  const token = { scope: writes ? ("write" as const) : ("read" as const), grants: parseGrants(row.grants), fullPowers, ...areasOf(row) };
  const byArea = token.categoryLevels !== undefined;
  const owner = isOwner(user);
  const urlOn = !revoked && (await isUrlAccessEnabled(id));
  const approval = await getApprovalMode(id);
  // A newer personal access acts without asking only if the site policy allows it: otherwise the choice is not offered (it would do nothing).
  // (T-038) Also when the access is an OAuth connection (it always asks) or holds full powers (forced to ask first): the choice would do nothing there.
  const askOnly = !!row.ownerId && !row.coarseCeiling && (!(await getPersonalPolicy()).allowDirect || row.kind !== "key");
  // (T-038) The owner may give full powers to a personal KEY (not to an OAuth connection): with the owner's password.
  const personalKey = !!row.ownerId && !row.coarseCeiling && row.kind === "key";
  const ownedNow = !!row.ownerId;
  const slots = await remainingSlots(id);
  const levelOf = new Map(MAINTENANCE_TOOLS.map((m) => [m.name, m.level]));

  const catalogue = await listMcpToolCatalogue();
  // (T-095 part 4) The conversion to rights by area, computed exactly as the server action computes it (same access object, same catalogue): the card and its preview
  // are drawn only when the access can be converted with the same rights; nothing at all otherwise (R33). The window, opened by its address, says why it cannot.
  const asNow = !revoked && !byArea ? await getTokenGrants(id) : null;
  const conversion = asNow ? proposeAreas(asNow, catalogue) : null;
  const active = await getActiveInstances();
  const instances = await listInstances();
  const labeler = await getInstanceLabeler(locale, config.defaultLocale);

  // Regroupement par source : la plateforme, puis chaque instance de module. En mode simple, seul l'entretien du site se règle ici (le détail, module par module, est réservé au mode avancé).
  const groups = new Map<string, typeof catalogue>();
  for (const tool of catalogue) groups.set(tool.source, [...(groups.get(tool.source) ?? []), tool]);
  const usable = catalogue.filter((x) => !x.instanceOptedOut && canUse(x, token));
  const can = abilities(usable.map((x) => ({ readOnly: x.readOnly, destructive: x.destructive, source: x.source })));
  // Publishing is a right of its own, per content list: in simple mode it gets a section in plain words (in advanced mode each list shows its own tools).
  const publishing = catalogue.filter((x) => !x.instanceOptedOut && !!x.instanceId && /__(publish|unpublish|update_published_meta)$/.test(x.name));
  const setup = catalogue.filter((x) => SETUP_TOOLS.includes(x.name));
  const shown: [string, typeof catalogue][] = [...groups.entries()].filter(([source]) => advanced || source === "maintenance");
  if (!advanced && publishing.length) shown.push(["publishing", publishing]);
  if (!advanced && setup.length) shown.push(["setup", setup]);
  const labelOfSource = (source: string) => { const i = instances.find((x) => x.key === source); return i ? labeler.label(i) : source; };
  // (C-459-1) The short label of an action, the title of its row everywhere on this page (toolLabels.ts).
  const actionLabel = (tool: LabelledTool) => toolLabel(tool, t, locale, config.defaultLocale);
  const entryByName = new Map(catalogue.map((x) => [x.name, x]));

  // How the risky actions of this access are approved: in the section of the risky actions, or on its own next to the editor by area (T-095 part 6).
  const approvalBlock = (
    <div className="space-y-3 rounded-xl border border-line bg-bg p-4 text-sm" data-testid="maintenance-approval">
      {revoked || askOnly || personalKey ? <p className="text-muted" data-testid={personalKey ? "personal-approval-state" : undefined}>{personalKey ? t(approval === "direct" && !askOnly ? "aim.approval.personalAct" : "aim.approval.personalAsk") : `${askOnly || approval === "human" ? t("aim.approval.askHelp") : t("aim.approval.actHelp")} ${t("aim.approval.installNote")}`}</p> : <ApprovalChoice current={approval} onChange={setApprovalAction.bind(null, id)} labels={personalKey ? personalApprovalLabels(t, row.name) : approvalLabels(t, row.name)} />}
      {advanced && token.grants[MAINTENANCE_PROFILE] === true && <p className="text-muted">{t("mcp.profile.maintenance")}</p>}
    </div>
  );
  // The rights page works on sections: the maintenance tools by level (the third one is "Risky actions", with its approval choice), then, in advanced mode, one per module.
  const sections: GrantSection[] = [];
  for (const [source, tools] of shown) {
    const inst = instances.find((i) => i.key === source);
    const mod = active.find((a) => a.instance.key === source)?.mod;
    const isMaintenance = source === "maintenance";
    const isPublishing = source === "publishing";
    const isSetup = source === "setup";
    const title = isPublishing ? `📣 ${t("aim.publish.group")}` : isSetup ? `🖼️ ${t("aim.setup.group")}` : isMaintenance ? `🛠️ ${t("aim.group")}` : source === "core" ? t("mcp.platform") : `${mod?.manifest.icon ?? "🧩"} ${inst ? labeler.label(inst) : source}`;
    const toGrantTool = (tool: (typeof tools)[number]): GrantTool => {
      const ceilingBlocks = !withinCeiling(tool, token.scope);
      const short = tool.name.includes("__") ? tool.name.split("__")[1]! : tool.name;
      const plain = SETUP_TOOLS.includes(tool.name) ? t(`aim.tool.${tool.name}`) : isMaintenance ? t(`aim.tool.${short.replace(/^maintenance_/, "")}`) : isPublishing ? t(`aim.tool.${short}`, { name: labelOfSource(tool.source) }) : "";
      const placement = placementOf(tool);
      // (C-459-1) The short label is the title of the row; the sentence of what it does stays in the "?", with the code name in advanced mode only.
      const label = isPublishing ? `${actionLabel(tool)} · ${labelOfSource(tool.source)}` : actionLabel(tool);
      return {
        name: tool.name, label, code: advanced ? short : undefined,
        help: (isMaintenance || isPublishing || isSetup || SETUP_TOOLS.includes(tool.name) ? plain : "") || (advanced ? tool.description : undefined),
        kind: tool.destructive ? "destructive" : tool.readOnly ? "read" : "write",
        kindLabel: tool.destructive ? t("mcp.destructive") : tool.readOnly ? t("mcp.action.read") : t("mcp.action.write"),
        initial: !ceilingBlocks && grantedInModel(tool, token), blocked: ceilingBlocks, locked: revoked || tool.instanceOptedOut,
        confirm: tool.destructive ? t(advanced ? "mcp.confirmDestructive" : "assistants.confirmDestructive", { action: label }) : undefined,
        rank: placement === "read" || placement === "assistant" || placement === "full" ? placement : null,
      };
    };
    const reset = source !== "core" && !isPublishing && !isSetup && !revoked && !byArea ? (
      <div className="flex flex-wrap gap-2">
        <ActionButton action={resetGrantsAction.bind(null, id, source, "defaults")}>{t("mcp.resetDefaults")}</ActionButton>
        <ActionButton action={resetGrantsAction.bind(null, id, source, "none")}>{t("mcp.disableAll")}</ActionButton>
      </div>
    ) : null;
    const optedOut = tools[0]?.instanceOptedOut ? <p className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-2 text-sm">{t("mcp.instanceOptedOut")}</p> : null;
    if (!isMaintenance) {
      sections.push({ id: source, group: "", title, ...(isPublishing ? { help: t("aim.publish.help") } : isSetup ? { help: t("aim.setup.help") } : {}), tools: tools.map(toGrantTool), header: <>{reset}{optedOut}</> });
      continue;
    }
    for (const level of [1, 2, 3] as const) {
      const here = tools.filter((x) => levelOf.get(x.name) === level);
      if (!here.length) continue;
      sections.push({
        id: `maintenance-${level}`, group: title, title: t(`aim.level.${level}`), help: t(`aim.level.${level}.help`), risky: level === 3, tools: here.map(toGrantTool),
        header: level === 3 ? approvalBlock : level === 1 ? <>{reset}{optedOut}</> : undefined,
      });
    }
  }
  // (T-095 part 5) The screen by area of an access in the new model, computed exactly as the server action computes it again (same access, same catalogue).
  const screenAccess = byArea && !revoked && !fullPowers ? await getTokenGrants(id) : null;
  const screen = screenAccess && screenAccess.categoryLevels !== undefined ? (() => {
    const access = { ...screenAccess, categoryLevels: screenAccess.categoryLevels! };
    const rows = areaRows(access, catalogue);
    return { rows, fingerprint: screenFingerprint(access, rows), access };
  })() : null;
  // (T-095 part 6) In advanced mode (or when a link asks for it), an access in the new model is set action by action BY AREA, with a choice in three states,
  // instead of the editor by module instance: computed exactly as `setToolExceptionAction` computes it again (same access, same catalogue).
  const toolAreas = screen && (advanced || toolsFilter) ? exceptionAreas(screen.access, catalogue) : null;
  // The name of an action in plain words (C-459-1): its short label (toolLabels.ts), never its code name nor its description.
  const toolWords = (tool: Pick<AreaTool, "name">) => actionLabel(entryByName.get(tool.name) ?? tool);
  // What an action does, for the "?": the sentence of the rights page in the admin language when the core has one, else the description its module gives it.
  const toolSentence = (tool: { name: string; description?: string; labelKey?: string; source?: string }) => {
    const kind = tool.labelKey ? shortToolName(tool.name) : !tool.name.includes("__") ? tool.name.replace(/^maintenance_/, "") : "";
    if (kind) { const key = `aim.tool.${kind}`; const words = t(key, { name: tool.source ? labelOfSource(tool.source) : "" }); if (words !== key) return words; }
    return tool.description ?? "";
  };
  const limitText = { scope: t("assistants.areas.screen.limit.scope"), owner: t("assistants.areas.screen.limit.owner"), noOwner: t("assistants.areas.screen.limit.noOwner") };
  const rowViews: AreaRowView[] = (screen?.rows ?? []).map((r) => {
    const counts = MCP_LEVELS.map((l) => { const c = areaCount(r, l); return { allowed: c.allowed, pending: c.pending }; });
    const fixed = areaCount(r, r.level);
    return {
      area: r.area, name: t(categoryLabelKey(r.area)), ...(r.area === "people" ? { tip: t("assistants.areas.screen.peopleTip") } : {}),
      level: r.level, max: r.max, ...(r.reason ? { limit: limitText[r.reason], limitTip: r.reason !== "scope" } : {}),
      counts, total: fixed.total, exceptions: fixed.exceptions, manageNames: newlyManaged(r).map(toolWords),
    };
  });
  // A read-only access never prepares: its starting points are « Read everything » and « Nothing » (« Assistant » and « Prepare » would give the same as the first one).
  const startChoices = STARTING_POINTS.filter((s) => token.scope !== "read" || (s !== "prepare" && s !== "assistant"));
  const starts = screen ? Object.fromEntries(startChoices.map((s) => [s, startingRowLevels(s, screen.rows)])) : {};
  const initialStart = Object.entries(starts).find(([, l]) => rowViews.every((r) => l[r.area] === r.level))?.[0] ?? "";
  const exceptionsText = (n: number) => (n === 0 ? "" : t(n === 1 ? "assistants.areas.screen.exceptions.one" : "assistants.areas.screen.exceptions", { n }));
  const toolViews: ToolAreaView[] = (() => {
    if (!toolAreas) return [];
    const open = openAreas(toolAreas);
    const entryOf = new Map(catalogue.map((x) => [x.name, x]));
    return toolAreas.map((a) => {
      const words = (name: string) => toolWords({ name });
      const seen = new Map<string, number>();
      for (const x of a.tools) seen.set(words(x.name), (seen.get(words(x.name)) ?? 0) + 1);
      const level = t(levelLabelKey(a.level));
      return {
        area: a.area, name: t(categoryLabelKey(a.area)), open: open.has(a.area),
        summary: [level, t("assistants.areas.screen.count", { n: a.tools.filter((x) => x.effect === "allowed").length, m: a.tools.length }), exceptionsText(a.tools.filter((x) => x.state !== "area").length)].filter(Boolean).join(" · "),
        tools: a.tools.map((x) => {
          const e = entryOf.get(x.name)!;
          const plain = words(x.name);
          // Two instances of one module give two actions with the same words: the name of the instance tells them apart.
          const label = (seen.get(plain) ?? 0) > 1 && e.instanceId ? `${plain} · ${labelOfSource(e.source)}` : plain;
          const code = shortToolName(x.name);
          const needed = t(levelLabelKey(x.level));
          const effectText = t(EFFECT_TEXT[x.effect]);
          const choices = EXCEPTION_STATES.map((s) => ({ value: s, label: t(CHOICE_TEXT[s].label), ...(x.blocked[s] ? { disabled: true } : {}) }));
          const reasons = [...new Set(EXCEPTION_STATES.map((s) => x.blocked[s]).filter((b) => b !== undefined).map((b) => t(BLOCK_TEXT[b])))];
          return {
            // (C-459-1) The label is the title; the "?" says what the action does, and its code name in advanced mode only.
            name: x.name, label, help: [toolSentence(e), advanced ? code : ""].filter(Boolean).join(" · ") || label,
            ...(x.level !== a.level ? { levelText: t("assistants.areas.tools.level", { level: needed }) } : {}), levelTitle: t("assistants.areas.tools.levelTitle", { level: needed }),
            stateName: `${effectText}. ${t("assistants.areas.tools.levelTitle", { level: needed })}`,
            state: x.state, choices, ...(reasons.length ? { blockedTip: reasons.join(" ") } : {}), effect: x.effect, effectText, ...(x.noEffect ? { noEffect: t(NO_EFFECT_TEXT[x.noEffect]) } : {}), fingerprint: x.fingerprint,
            search: [label, code, toolSentence(e), effectText, t(CHOICE_TEXT[x.state].label), needed].filter(Boolean).join(" "),
            filters: [x.state !== "area" ? "exception" : "", x.effect === "pending" ? "pending" : ""].filter(Boolean).join(" "),
          };
        }),
      };
    });
  })();
  const filterCounts = { exception: toolViews.reduce((n, a) => n + a.tools.filter((x) => x.filters.includes("exception")).length, 0), pending: toolViews.reduce((n, a) => n + a.tools.filter((x) => x.filters.includes("pending")).length, 0) };
  const toolFilterOptions = (["exception", "pending"] as const).filter((k) => filterCounts[k] > 0).map((k) => ({ value: k, label: t(k === "exception" ? "assistants.areas.tools.filter.exception" : "assistants.areas.tools.filter.pending"), count: filterCounts[k] }));
  const toolList = (names: string[]) => { const words = names.map((n) => toolWords({ name: n })); return (words.length > 30 ? `${words.slice(0, 30).join(", ")}…` : words.join(", ")) || "—"; };
  return (
    <div className="space-y-6">
      <div>
        <a href={TEAM_HREF} className="inline-flex min-h-11 items-center text-sm text-muted hover:text-accent" data-testid="assistant-back">← {t("nav.users")}</a>
        <h1 className={`mt-1 break-words ${ui.pageTitle}`}>{row.name} {advanced && <span className="font-mono text-base text-muted">{row.prefix}…</span>}</h1>
        {advanced && (
          <p className="mt-1 text-sm text-muted">
            {t(`mcp.scope.${token.scope}`)} · {t("mcp.allowedCount", { n: usable.length, total: catalogue.filter((x) => !x.instanceOptedOut).length })}
          </p>
        )}
        {revoked && <p className="mt-2 rounded-lg border border-red-500/50 bg-red-500/10 p-3 text-sm" role="status" data-testid="access-revoked">{t("assistants.detail.revoked")}</p>}
        <p className="mt-2 max-w-2xl text-[15px] leading-6" data-testid="assistants-can">{can.map((a) => t(`assistants.can.${a}`)).join(" ")}{"\u00a0"}<HelpTip always help={t(advanced ? "mcp.accessIntro" : "assistants.detail.intro")} name={row.name} /></p>
        {!revoked && <p className="mt-2 text-sm"><a href={assistantHistoryHref(row.name)} className="text-accent underline underline-offset-2" data-testid="assistant-history">{t("team.ai.history")}</a></p>}
        {token.scope === "read" && <p className="mt-2" data-testid="assistant-read-only"><StatusPill tone="info" title={t(advanced ? "mcp.readCeiling" : "assistants.detail.readOnly")}>{t("mcp.scope.read")}</StatusPill></p>}
      </div>

      {conversion?.ok && (
        <AttentionCard tone="info" title={t("assistants.areas.card.title")} reason={t("assistants.areas.card.reason")} testid="area-conversion-card"
          action={<span className="flex flex-wrap items-center gap-2"><DialogLink href={`${accessHref(id)}?convert=1`} className={ui.btn}>{t("assistants.areas.card.open")}</DialogLink><HelpTip always name={t("assistants.areas.card.title")} help={`${t("assistants.areas.future")} ${t("assistants.areas.reserved")}`} /></span>} />
      )}

      {wantsConversion && conversion && (
        <AreaConversionDialog title={t("assistants.areas.dialog.title", { name: row.name })} closeLabel={t("modal.close")} cancelLabel={t("editDialog.cancel")} closeHref={accessHref(id)}
          guard={{ message: t("editDialog.message"), discard: t("editDialog.discard"), keep: t("editDialog.keep") }} submitLabel={t("assistants.areas.convert")}
          {...(conversion.ok ? { action: convertToAreasAction.bind(null, id), fingerprint: conversion.fingerprint } : {})}>
          {conversion.ok ? (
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
          ) : (
            <p className="text-[15px]" data-testid="area-conversion-kept">{t(KEPT_TEXT[conversion.reason])}</p>
          )}
        </AreaConversionDialog>
      )}

      {!revoked && (urlOn || !ownedNow) && (
        <section className={`${ui.card} space-y-3`} aria-label={t("mcp.url.title")} data-testid="mcp-url-access">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold"><span className="inline-flex items-center gap-1.5">{t("mcp.url.title")}<HelpTip always help={advanced ? t("mcp.url.help", { siteUrl }) : t("assistants.url.help")} name={t("mcp.url.title")} /></span> <StatusPill tone={urlOn ? "warn" : "neutral"}>{urlOn ? t("mcp.url.stateOn") : t("mcp.url.stateOff")}</StatusPill></h2>
            <form action={setUrlAccessAction.bind(null, id, !urlOn)}>
              {urlOn ? <PendingButton>{t("mcp.url.disable")}</PendingButton> : !ownedNow && <ConfirmButton danger={false} message={t(advanced ? "mcp.url.enableConfirm" : "assistants.url.enableConfirm")}>{t("mcp.url.enable")}</ConfirmButton>}
            </form>
          </div>
          {urlOn && <p className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">{t(advanced ? "mcp.guide.secretWarn" : "assistants.guide.warn")}</p>}
        </section>
      )}

      {!revoked && ((fullPowers || (owner && row.ownerId && row.coarseCeiling)) || (owner && personalKey)) && (
        <section className={`${ui.card} space-y-3`} aria-labelledby="fullpowers-title" data-testid="fullpowers-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="fullpowers-title" className="flex flex-wrap items-center gap-2 text-lg font-semibold">
              {t("fullpowers.title")}
              <HelpTip name={t("fullpowers.title")} help={t(writes ? "fullpowers.help" : "fullpowers.readOnly")} always />
              {fullPowers && <StatusPill tone="danger" testid="fullpowers-chip">{t("fullpowers.stateOn")}</StatusPill>}
            </h2>
            {owner && writes && (fullPowers
              ? <form action={turnOffFullPowersAction.bind(null, id)}><PendingButton testid="fullpowers-off">{t("fullpowers.turnOff")}</PendingButton></form>
              : <FullPowersWindow name={row.name} labels={fullPowersLabels(t, row.name, { password: personalKey })} grant={setFullPowersAction.bind(null, id, true)} />)}
          </div>
          {fullPowers && <p className="text-[15px]" data-testid="fullpowers-all">{t(personalKey ? "fullpowers.allGrantedPersonal" : "fullpowers.allGranted")}</p>}
        </section>
      )}

      {/* The rights editor (where the choice normally sits) is hidden under full powers: the choice is drawn here (an independent or legacy access) or its state is told (a personal key: only the person it belongs to chooses, on their own screen), so that both can be held together. */}
      {fullPowers && !revoked && !askOnly && (
        <section className={ui.card} data-testid="maintenance-approval-fullpowers">
          {personalKey
            ? <p className="text-muted" data-testid="personal-approval-state">{t(approval === "direct" ? "aim.approval.personalAct" : "aim.approval.personalAsk")}</p>
            : <ApprovalChoice current={approval} onChange={setApprovalAction.bind(null, id)} labels={personalApprovalLabels(t, row.name)} />}
        </section>
      )}

      {screen && rowViews.length > 0 && (
        <section className={`${ui.card} space-y-3`} aria-labelledby="areas-title" data-testid="access-areas">
          <h2 id="areas-title" className="text-lg font-semibold">{t("assistants.areas.screen.title")}</h2>
          <AreaLevelsEditor rows={rowViews} starts={starts} initialStart={initialStart} action={setAreaLevelsAction.bind(null, id, screen.fingerprint)} floating={floatingLabels(t)}
            exceptionsHref={`${accessHref(id)}?tools=exception#tool-exceptions`}
            labels={{
              save: t("assistants.areas.screen.save"), start: t("assistants.areas.screen.start"),
              startOptions: startChoices.map((s) => ({ value: s, label: t(START_TEXT[s].label) })), startHelp: startChoices.map((s) => t(START_TEXT[s].tip)).join(" "),
              head: { area: t("aim.areaName"), level: t("assistants.areas.screen.level"), allowed: t("assistants.areas.screen.allowed") },
              levelHelp: token.scope === "read" ? `${t("assistants.areas.screen.levelHelp")} ${limitText.scope}` : t("assistants.areas.screen.levelHelp"),
              levels: MCP_LEVELS.map((l) => t(levelLabelKey(l))),
              count: t("assistants.areas.screen.count"), countTitle: t("assistants.areas.screen.countTitle"),
              exceptionsOne: t("assistants.areas.screen.exceptions.one"), exceptionsMany: t("assistants.areas.screen.exceptions"), exceptionsTitle: t("assistants.areas.exceptionsName"),
              pending: t("assistants.areas.screen.pending"), more: t("assistants.areas.screen.more"), preview: t("assistants.areas.screen.preview"),
              selectName: t("assistants.areas.screen.selectName"), manageQuestion: t("assistants.areas.screen.manageQuestion"),
              manageApproval: t(approval === "human" ? "grants.risky.approval.human" : "grants.risky.approval.direct"),
              manageConfirm: t("assistants.areas.screen.manageConfirm"), manageCancel: t("assistants.areas.screen.manageCancel"),
            }} />
        </section>
      )}

      {toolAreas && !fullPowers && (
        <section id="tool-exceptions" className={`${ui.card} scroll-mt-4 space-y-3`} aria-labelledby="tool-exceptions-title" data-testid="tool-exceptions">
          <h2 id="tool-exceptions-title" className="flex items-center gap-1 text-lg font-semibold">{t("assistants.areas.tools.title")}<HelpTip always name={t("assistants.areas.tools.title")} help={t("assistants.areas.tools.help")} /></h2>
          <ToolExceptionsEditor areas={toolViews} save={setToolExceptionAction.bind(null, id)} initialFilter={toolsFilter && filterCounts[toolsFilter] > 0 ? toolsFilter : undefined}
            {...(toolFilterOptions.length ? { filter: { key: "tool", allLabel: t("assistants.areas.tools.filter.all"), options: toolFilterOptions } } : {})}
            labels={{ search: t("assistants.areas.tools.search"), none: t("search.none"), clear: t("search.clear"), count: t("search.count"), choiceName: t("assistants.areas.tools.choiceName"), failed: t("assistants.areas.tools.failed") }} />
        </section>
      )}
      {toolAreas && !fullPowers && !revoked && (
        <section className={`${ui.card} space-y-3`} aria-labelledby="tool-approval-title" data-testid="tool-exceptions-approval">
          <h2 id="tool-approval-title" className="text-lg font-semibold">{t("aim.level.3")}</h2>
          {approvalBlock}
        </section>
      )}

      {!fullPowers && !toolAreas && <span id="grants-editor" aria-hidden="true" />}
      {!fullPowers && !toolAreas && <GrantsEditor sections={sections} labels={grantsLabels(t)} save={applyGrantsAction.bind(null, id)} profiles={!byArea}
        riskyApproval={t(approval === "human" ? "grants.risky.approval.human" : "grants.risky.approval.direct")} />}

      {!revoked && (
        <section className={`${ui.card} space-y-3`} aria-labelledby="limits-title" data-testid="access-limits">
          <h2 id="limits-title" className="flex items-center gap-1 text-lg font-semibold">{t("aim.limits.title")}<HelpTip always help={t("aim.limits.help")} name={t("aim.limits.title")} /></h2>
          <ul className="space-y-1 text-[15px]" role="status">
            {(["risky", "content"] as const).map((cls) => (
              <li key={cls} data-testid={`limit-${cls}`}>
                <span className="font-medium">{t(`aim.limits.${cls}`)}</span>{" "}
                {t("aim.limits.status", { used: slots[cls].used, limit: slots[cls].limit })}
                {slots[cls].nextSlotInMinutes !== null && <> {t("aim.limits.next", { n: slots[cls].nextSlotInMinutes })}</>}
              </li>
            ))}
          </ul>
          <ActionButton action={resetLimitsAction.bind(null, id)} confirm={t("aim.limits.resetConfirm", { name: row.name })}>{t("aim.limits.reset")}</ActionButton>
          {advanced && (
            <ActionForm action={saveLimitsAction.bind(null, id)} submitLabel={t("aim.limits.save")} secondary className="max-w-md space-y-3 border-t border-line pt-3">
              <NumberField label={t("aim.limits.riskyLabel")} name="risky" defaultValue={slots.risky.limit} min={1} max={60} unit={t("aim.limits.perHour")} hint={t("aim.limits.riskyHint")} invalidText={t("aim.limits.error", { min: 1, max: 60, example: 12 })} />
              <NumberField label={t("aim.limits.contentLabel")} name="content" defaultValue={slots.content.limit} min={10} max={1000} unit={t("aim.limits.perHour")} hint={t("aim.limits.contentHint")} invalidText={t("aim.limits.error", { min: 10, max: 1000, example: 120 })} />
            </ActionForm>
          )}
        </section>
      )}

      {!advanced && groups.size > 1 && <Callout tone="info" testid="assistants-more-advanced">{t("assistants.detail.moreInAdvanced")} <a href={MODE_HREF} className="underline">{t("assistants.detail.modeLink")}</a></Callout>}

      {!revoked && advanced && !byArea && (
        <div className="border-t border-line pt-4">
          <ActionButton action={resetGrantsAction.bind(null, id, null, "defaults")}>{t("mcp.resetAll")}</ActionButton>
        </div>
      )}

      {!revoked && (
        <DangerZone title={t("assistants.revoke")} help={t("assistants.detail.revokeHelp")}>
          <form action={revokeTokenAction.bind(null, id)}><ConfirmButton message={t("assistants.revokeConfirm", { name: row.name })}>{t("assistants.revoke")}</ConfirmButton></form>
        </DangerZone>
      )}
    </div>
  );
}
