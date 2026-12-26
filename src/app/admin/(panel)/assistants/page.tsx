import { redirect } from "next/navigation";
import { adminCtx } from "@/core/admin";
import { isOwner } from "@/core/permissions";
import { CREDIT_URL } from "@/core/credit";
import { REQUEST_NOTICES, assistantsTabHref, newAccessHref, parseTab } from "@/core/services/mcp/assistantsLinks";
import { maintenanceSummary } from "@/core/maintenance/summary";
import { markSeen } from "@/core/maintenance/settings";
import { accessesWithFullPowers } from "@/core/services/mcp/fullPowers";
import { accessHref } from "@/core/services/mcp/assistantsLinks";
import { HelpTip } from "@/components/admin/HelpTip";
import { PendingButton } from "@/components/admin/PendingButton";
import { ui } from "@/components/admin/ui";
import { turnOffFullPowersAction } from "./fullPowersActions";
import { PageHeader } from "@/components/admin/Page";
import { AccessTab } from "./AccessTab";
import { OwnersTab } from "./OwnersTab";
import { accessesWithoutOwner } from "@/core/personalAi/owners";
import { AttentionCard } from "@/components/admin/AttentionCard";
import { AssistantTabs } from "./AssistantTabs";
import { HistoryTab } from "./HistoryTab";
import { RequestsTab } from "./RequestsTab";
import type { Metadata } from "next";
import { adminTitle } from "@/core/adminTitle";
import { declaredToolLabels, pendingAcks } from "@/core/modules/mcpRightAck";
import { CORE_ACK_MODULE, pendingFingerprint } from "@/core/services/mcp/rightAck";
import { moduleNames } from "@/core/modules/updateStatus";
import { ackCardReason } from "@/core/modules/reachText";
import { agreeToPendingAction } from "./actions";
import { ActionButton } from "@/components/admin/ActionButton";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return adminTitle(({ t }) => t("assistants.title"));
}

/**
 * Assistants IA : l'unique page pour laisser une IA lire ou gérer le site (remplace « API & MCP » et « Maintenance par IA »).
 * Trois vues : Réglages (commun à tous), Demandes à valider, Historique. Les assistants eux-mêmes (liste, ajout, retrait) sont dans l'Équipe ; la fiche de chacun
 * (droits par outil, approbations) reste ici, à /admin/assistants/<id>. Propriétaire et coordination technique seulement.
 * Les réglages techniques (adresse du serveur, liste des actions, consignes par outil) n'apparaissent qu'en mode avancé.
 */
export default async function AssistantsPage({ searchParams }: { searchParams: Promise<{ tab?: string; notice?: string; profile?: string }> }) {
  const { t, locale, config, advanced, user } = await adminCtx({ right: "core:mcp.tokens" });
  const query = await searchParams;
  const tab = parseTab(query.tab);
  // Ancien lien « ajouter un assistant d'entretien » : le formulaire est maintenant dans l'Équipe.
  if (tab === "access" && query.profile === "maintenance") redirect(newAccessHref(true));
  const notice = REQUEST_NOTICES.find((n) => n === query.notice);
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
  // Voir les demandes ou l'historique = avoir vu ce que les IA ont fait : la pastille du menu repart de zéro (les demandes en attente, elles, restent).
  if (tab !== "access" && tab !== "owners") await markSeen();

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
      {unowned.length > 0 && tab !== "owners" && (
        <AttentionCard tone="warn" title={t("owners.pending", { n: unowned.length })} testid="owners-pending"
          action={<a href={assistantsTabHref("owners")} className={ui.btn} data-testid="owners-pending-open">{t("owners.pendingOpen")}</a>} />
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
      <AssistantTabs t={t} current={tab} pending={pending} />
      {tab === "access" && <AccessTab t={t} locale={locale} advanced={advanced} owner={isOwner(user)} />}
      {tab === "owners" && <OwnersTab t={t} />}
      {tab === "requests" && <RequestsTab t={t} locale={locale} defaultLocale={config.defaultLocale} notice={notice} viewerId={user.id} owner={owner} />}
      {tab === "history" && <HistoryTab t={t} locale={locale} defaultLocale={config.defaultLocale} advanced={advanced} />}

      <p className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted">
        <a href={`${CREDIT_URL}/blob/HEAD/docs/MAINTENANCE-IA.md`} target="_blank" rel="noopener noreferrer" className={`${ui.touch} underline underline-offset-2 hover:text-accent`} data-testid="ai-guide-link">📄 {t("aim.guide")} ↗</a>
        <HelpTip always help={t("aim.guideHelp")} name={t("aim.guide")} />
      </p>
    </div>
  );
}
