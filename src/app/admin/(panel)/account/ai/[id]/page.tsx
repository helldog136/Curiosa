import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { adminCtx } from "@/core/admin";
import { adminTitle } from "@/core/adminTitle";
import { ACCOUNT_HREF, myAccessHref } from "@/core/adminLinks";
import { listMcpToolCatalogue } from "@/core/platform";
import { approvalContext } from "@/core/maintenance/approval";
import { ownAreaScreen } from "@/core/personalAi/areas";
import { AreaLevelsEditor } from "@/components/admin/AreaLevelsEditor";
import { ToolExceptionsEditor } from "@/components/admin/ToolExceptionsEditor";
import { AreaConversionDialog } from "@/components/admin/AreaConversionDialog";
import { AttentionCard } from "@/components/admin/AttentionCard";
import { DialogLink } from "@/components/admin/EditDialog";
import { HelpTip } from "@/components/admin/HelpTip";
import { StatusPill } from "@/components/admin/StatusPill";
import { floatingLabels } from "@/components/admin/floating";
import { ui } from "@/components/admin/ui";
import { areaEditorView, ConversionPreview, PERSONAL_STARTS, toolEditorView, toolTexts } from "../../../assistants/areaViews";
import { KEPT_TEXT } from "../../../assistants/areaLabels";
import { fullPowersWhy, oldAccessActsAlone } from "../../oldAccess";
import { MY_BLOCK_TEXT, MY_LIMIT_TEXT, MY_NO_EFFECT_TEXT } from "../../myAreaLabels";
import { convertMyAccessAction, setMyAreaLevelsAction, setMyToolExceptionAction } from "../../actions";

export const dynamic = "force-dynamic";

/** The tab title names the access only for the person who owns it (anyone else gets the plain title: nothing about the access leaks). */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return adminTitle(async ({ t, user }) => {
    const screen = user ? await ownAreaScreen(user.id, id) : null;
    return screen ? t("myai.areas.tab", { name: screen.row.name }) : t("myai.title");
  });
}

/**
 * (T-095 part 10) ONE OF MY AI ACCESSES, by area (Account › My AI accesses › its name). The same screens as the page of an access (Assistants IA), built by the same
 * code (assistants/areaViews.tsx) and written by the same functions (core/mcpAreaWrites.ts), with one difference: the ceiling is THE SIGNED-IN PERSON. A level above
 * what they hold is shown disabled with the reason, « Always » is not offered for an action they do not hold, and the server clips again (personalAi/areas.ts).
 * Only the person who owns the access opens it: anyone else gets « not found », whatever their rights (an administrator changes an access on Assistants IA).
 * An access of the old model keeps its screen on the account page; this page only offers its conversion when it keeps exactly the same rights.
 */
export default async function MyAccessAreasPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ convert?: string; tools?: string }> }) {
  const { t, locale, config, advanced, user } = await adminCtx("member");
  const { id } = await params;
  const query = await searchParams;
  const screen = await ownAreaScreen(user.id, id);
  if (!screen) notFound();
  const { row, owner } = screen;
  const href = myAccessHref(row.id);
  const catalogue = await listMcpToolCatalogue();
  const words = await toolTexts(t, locale, config.defaultLocale, catalogue);
  const readOnly = row.scope !== "write";
  const actsAlone = await oldAccessActsAlone(user.id, row.id);

  const header = (
    <div>
      <a href={`${ACCOUNT_HREF}#my-accesses`} className="inline-flex min-h-11 items-center text-sm text-muted hover:text-accent" data-testid="my-access-back">← {t("myai.title")}</a>
      <h1 className={`mt-1 break-words ${ui.pageTitle}`}>{row.name}</h1>
      <p className={ui.pageIntro} data-testid="my-access-intro">{t("myai.areas.intro")}</p>
      {(readOnly || row.pausedAt || !owner.active || actsAlone || (screen.kind === "areas" && screen.fullPowers)) && (
        <p className="mt-2 flex flex-wrap items-center gap-2" data-testid="my-access-states">
          {readOnly && <StatusPill tone="info" title={t("assistants.detail.readOnly")}>{t("mcp.scope.read")}</StatusPill>}
          {!owner.active ? <StatusPill tone="warn" title={t("myai.state.inertWhy")} testid="my-access-inert">{t("myai.state.inert")}</StatusPill> : row.pausedAt && <StatusPill tone="warn" testid="my-access-paused">{t("myai.state.paused")}</StatusPill>}
          {screen.kind === "areas" && screen.fullPowers && <StatusPill tone="danger" title={fullPowersWhy(t, actsAlone)} testid="my-access-fullpowers">{t("myai.fullpowers.pill")}</StatusPill>}
          {actsAlone && <StatusPill tone="warn" title={t("myai.old.actsWhy")} testid="my-access-acts-alone">{t("assistants.approval.act")}</StatusPill>}
        </p>
      )}
    </div>
  );

  // An access of the old model: its screen stays the account page (level menu). Only a conversion that keeps the same rights is offered here, as on Assistants IA.
  if (screen.kind === "old") {
    const conversion = screen.conversion;
    const convertible = owner.active && conversion.ok;
    return (
      <div className="space-y-6">
        {header}
        {convertible ? (
          <AttentionCard tone="info" title={t("assistants.areas.card.title")} reason={t("assistants.areas.card.reason")} testid="area-conversion-card"
            action={<span className="flex flex-wrap items-center gap-2"><DialogLink href={`${href}?convert=1`} className={ui.btn}>{t("assistants.areas.card.open")}</DialogLink><HelpTip always name={t("assistants.areas.card.title")} help={`${t("assistants.areas.future")} ${t("assistants.areas.reserved")}`} /></span>} />
        ) : !conversion.ok && (
          <p className="text-[15px]" data-testid="area-conversion-kept">{t(KEPT_TEXT[conversion.reason])}</p>
        )}
        {query.convert === "1" && convertible && conversion.ok && (
          <AreaConversionDialog title={t("assistants.areas.dialog.title", { name: row.name })} closeLabel={t("modal.close")} cancelLabel={t("editDialog.cancel")} closeHref={href}
            guard={{ message: t("editDialog.message"), discard: t("editDialog.discard"), keep: t("editDialog.keep") }} submitLabel={t("assistants.areas.convert")}
            action={convertMyAccessAction.bind(null, row.id)} fingerprint={conversion.fingerprint}>
            <ConversionPreview t={t} conversion={conversion} toolList={words.toolList} />
          </AreaConversionDialog>
        )}
      </div>
    );
  }

  // By area. Nothing to change while the person may no longer have an access, or while the access holds full powers (the levels would do nothing): the states above say why.
  const editable = owner.active && !screen.fullPowers;
  const approval = await approvalContext(row.id);
  const limitText = { scope: t(MY_LIMIT_TEXT.scope), owner: t(MY_LIMIT_TEXT.owner), noOwner: t(MY_LIMIT_TEXT.noOwner) };
  const editor = areaEditorView(t, screen.rows, { scope: readOnly ? "read" : "write", approval, limitText, toolWords: words.toolWords, starts: PERSONAL_STARTS });
  // The editor action by action: in advanced mode, or opened by the « n exceptions » link (`?tools=exception`), the same way as on Assistants IA.
  const toolsFilter = query.tools === "exception" || query.tools === "pending" ? query.tools : undefined;
  const tools = editable && (advanced || toolsFilter) ? toolEditorView(t, screen.tools, { advanced, entryByName: words.entryByName, toolWords: words.toolWords, toolSentence: words.toolSentence, labelOfSource: words.labelOfSource, blockText: MY_BLOCK_TEXT, noEffectText: MY_NO_EFFECT_TEXT }) : null;
  return (
    <div className="space-y-6">
      {header}
      {editable && editor.rowViews.length > 0 && (
        <section className={`${ui.card} space-y-3`} aria-labelledby="areas-title" data-testid="access-areas">
          <h2 id="areas-title" className="text-lg font-semibold">{t("assistants.areas.screen.title")}</h2>
          <AreaLevelsEditor rows={editor.rowViews} starts={editor.starts} initialStart={editor.initialStart} action={setMyAreaLevelsAction.bind(null, row.id, screen.fingerprint)} floating={floatingLabels(t)}
            exceptionsHref={`${href}?tools=exception#tool-exceptions`} labels={editor.labels} />
        </section>
      )}
      {tools && (
        <section id="tool-exceptions" className={`${ui.card} scroll-mt-4 space-y-3`} aria-labelledby="tool-exceptions-title" data-testid="tool-exceptions">
          <h2 id="tool-exceptions-title" className="flex items-center gap-1 text-lg font-semibold">{t("assistants.areas.tools.title")}<HelpTip always name={t("assistants.areas.tools.title")} help={t("assistants.areas.tools.help")} /></h2>
          <ToolExceptionsEditor areas={tools.toolViews} save={setMyToolExceptionAction.bind(null, row.id)} initialFilter={toolsFilter && tools.filterCounts[toolsFilter] > 0 ? toolsFilter : undefined}
            {...(tools.filter ? { filter: tools.filter } : {})} labels={tools.editorLabels} />
        </section>
      )}
    </div>
  );
}
