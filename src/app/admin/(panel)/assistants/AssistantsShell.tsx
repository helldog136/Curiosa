import type { AdminCtx } from "@/core/admin";
import { isOwner } from "@/core/permissions";
import { CREDIT_URL } from "@/core/credit";
import { accessHref, assistantsTabHref, type AssistantTab } from "@/core/services/mcp/assistantsLinks";
import { maintenanceSummary } from "@/core/maintenance/summary";
import { accessesWithFullPowers } from "@/core/services/mcp/fullPowers";
import { accessesWithoutOwner } from "@/core/personalAi/owners";
import { declaredToolLabels, pendingAcks } from "@/core/modules/mcpRightAck";
import { CORE_ACK_MODULE, pendingFingerprint } from "@/core/services/mcp/rightAck";
import { moduleNames } from "@/core/modules/updateStatus";
import { ackCardReason } from "@/core/modules/reachText";
import { ActionButton } from "@/components/admin/ActionButton";
import { AttentionCard } from "@/components/admin/AttentionCard";
import { HelpTip } from "@/components/admin/HelpTip";
import { PageHeader } from "@/components/admin/Page";
import { PendingButton } from "@/components/admin/PendingButton";
import { ui } from "@/components/admin/ui";
import { agreeToPendingAction } from "./actions";
import { AssistantTabs } from "./AssistantTabs";
import { turnOffFullPowersAction } from "./fullPowersActions";
import { MasterSwitch } from "./MasterSwitch";

/**
 * What the four views of « AI assistants » share: the title, the banners that wait for a decision, the master switch, the tabs and the guide. Each view is a page with its own
 * address and ITS OWN GATE (`adminCtx({ right: "core:mcp.tokens" })`): this frame draws, it does not protect. The page of one access (rights, approval) is at /admin/assistants/<id>.
 */
export async function AssistantsShell({ ctx: { t, locale, config, advanced, user }, current, children }: { ctx: AdminCtx; current: AssistantTab; children: React.ReactNode }) {
  const [{ pending }, fullPowers, unowned, toAgree] = await Promise.all([maintenanceSummary(), accessesWithFullPowers(), accessesWithoutOwner(), pendingAcks()]);
  // (T-095) Module actions whose declared right waits for the owner's agreement: one card with one button, nothing at all when none waits (R33).
  const agreeNames = toAgree.length > 0 ? await moduleNames(locale, config.defaultLocale).catch(() => new Map<string, string>()) : new Map<string, string>();
  // (T-095) A guarded core tool is named as the rights page names the core's own tools.
  if (toAgree.some((d) => d.core)) agreeNames.set(CORE_ACK_MODULE, t("mcp.platform"));
  // (T-095 part 8) Per module: how many actions, in which area, at which level (reachText.ts).
  const agreeReason = ackCardReason(toAgree, agreeNames, t);
  // (C-459-1) Each action by its short label, with its module (never its code name).
  const agreeLabels = toAgree.length > 0 ? await declaredToolLabels(toAgree, t, locale, config.defaultLocale) : [];
  const agreeTools = toAgree.map((d, i) => `${agreeLabels[i]} · ${agreeNames.get(d.moduleId) ?? d.moduleId}`);
  const owner = isOwner(user);
  return (
    <div className="space-y-8">
      <PageHeader
        title={<>{t("assistants.title")}{advanced && <span className="ml-3 text-lg font-normal text-muted" data-testid="assistants-subtitle">{t("assistants.subtitle")}</span>}</>}
        intro={t("assistants.intro")}
      />
      {fullPowers.length > 0 && (
        <AttentionCard tone="danger" alert title={t("fullpowers.chip")} testid="fullpowers-banner"
          action={(
            <ul className="flex flex-wrap items-center gap-x-5 gap-y-2">
              {fullPowers.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-2" data-testid="fullpowers-banner-item">
                  <a href={accessHref(a.id)} className="font-medium underline underline-offset-2">{a.name}</a>
                  {owner && <form action={turnOffFullPowersAction.bind(null, a.id)}><PendingButton testid="fullpowers-banner-off">{t("fullpowers.turnOff")}<span className="sr-only"> {a.name}</span></PendingButton></form>}
                </li>
              ))}
            </ul>
          )} />
      )}
      {/* Only when something waits for input (R33): at least one access never had an owner. It keeps working as before. */}
      {unowned.length > 0 && current !== "list" && (
        <AttentionCard tone="warn" title={t("owners.pending", { n: unowned.length })} testid="owners-pending"
          action={<a href={assistantsTabHref("list", { state: "none" })} className={ui.btn} data-testid="owners-pending-open">{t("owners.pendingOpen")}</a>} />
      )}
      {toAgree.length > 0 && (
        <AttentionCard tone="warn" title={t("assistants.ack.title", { n: toAgree.length })} reason={agreeReason} testid="ack-pending"
          action={(
            <span className="flex max-w-sm flex-wrap items-center gap-2">
              <ActionButton action={agreeToPendingAction.bind(null, pendingFingerprint(toAgree))} testid="ack-pending-grant">{t("assistants.ack.grant")}</ActionButton>
              <HelpTip always name={t("assistants.ack.name")} help={t("assistants.ack.help", { tools: agreeTools.join(", ") })} />
            </span>
          )} />
      )}
      <MasterSwitch t={t} />
      <AssistantTabs t={t} current={current} pending={pending} />
      {/* The list names itself (its table has the title); elsewhere the tab names the view, so the heading is for screen readers only (R33.7). */}
      {current !== "list" && <h2 className="sr-only">{t(`assistants.tab.${current}`)}</h2>}
      {children}

      <p className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted">
        <a href={`${CREDIT_URL}/blob/HEAD/docs/MAINTENANCE-IA.md`} target="_blank" rel="noopener noreferrer" className={`${ui.touch} underline underline-offset-2 hover:text-accent`} data-testid="ai-guide-link">📄 {t("aim.guide")} ↗</a>
        <HelpTip always help={t("aim.guideHelp")} name={t("aim.guide")} />
      </p>
    </div>
  );
}
