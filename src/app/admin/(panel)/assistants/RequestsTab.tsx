import { siteOwnerName, upkeepAccesses, type UpkeepAccess } from "@/core/personalAi/approvalView";
import { accessHref, newAccessHref } from "@/core/services/mcp/assistantsLinks";
import { isMailConfigured } from "@/core/services/mail";
import { listRequests } from "@/core/maintenance/requests";
import { getNotifyMode } from "@/core/maintenance/settings";
import { moduleNames } from "@/core/modules/updateStatus";
import type { Translator } from "@/core/i18n/dictionary";
import { ConfirmButton } from "@/components/admin/ConfirmButton";
import { Callout, EmptyState, Panel } from "@/components/admin/Page";
import { HelpTip } from "@/components/admin/HelpTip";
import { ui } from "@/components/admin/ui";
import { approveRequestAction, denyRequestAction, saveNotifyAction } from "./requestsActions";
import { describeRequest, requestValues, VALUE_FOLD } from "./requestsShared";
import { PendingButton } from "@/components/admin/PendingButton";
import { Segmented } from "@/components/admin/Segmented";
import { LiveSearch } from "@/components/admin/LiveSearch";
import { StatusPill } from "@/components/admin/StatusPill";
import { searchText } from "@/core/adminkit/search";
import { ACT_ALONE_ANCHOR, ActAloneOff, ApprovalSetting } from "./ApprovalSetting";
import { ActAloneSwitch } from "@/components/admin/ActAloneSwitch";
import { getPersonalPolicy } from "@/core/personalAi/policy";
import { setActAloneAction } from "./fullPowersActions";

/**
 * Onglet « Demandes à valider » : ce que vos IA veulent faire et qui attend votre accord, puis les réglages de cette validation
 * (qui décide pour chaque assistant d'entretien, comment être prévenu). Propriétaire seulement (la page l'exige).
 */
export async function RequestsTab({ t, locale, defaultLocale, notice, viewerId, owner = false }: { t: Translator; /** The signed-in person: an access of theirs shows its choice, anyone else's shows its state. */ viewerId: string; locale: string; defaultLocale: string; notice?: string; /** The signed-in person is the OWNER of the site: only then is the site switch drawn (R35: nobody sees a control they cannot use). */ owner?: boolean }) {
  const [requests, names, notify, mailOk, accesses, policy] = await Promise.all([
    listRequests(), moduleNames(locale, defaultLocale), getNotifyMode(), isMailConfigured(), upkeepAccesses(viewerId), getPersonalPolicy(),
  ]);
  const actAlone = policy.allowDirect;
  // The site switch only matters for a strict personal key.
  const switchedOff = !actAlone && (owner || accesses.some((a) => a.approval.switchedOff));
  const name = (id: string) => names.get(id) ?? id;
  const when = (ms: number) => new Date(ms).toLocaleString(locale);
  const pending = requests.filter((r) => r.status === "pending");

  // The state of an access that this viewer does not set here, with who chooses in the "?" (nothing to add for one's own key while the switch is off: the line above says it).
  const stateWord = (a: UpkeepAccess) => t(a.approval.mode === "direct" ? "assistants.approval.act" : "assistants.approval.ask");
  const stateHelp = (a: UpkeepAccess) => a.approval.oauth ? t("myai.approval.err.oauth")
    : !a.approval.strict ? t("aim.approval.askHelp")
    : [a.approval.mode === "direct" && t("aim.approval.personalAct"), a.ownerId !== viewerId && a.ownerName && t("assistants.approval.ownerChooses", { name: a.ownerName })].filter(Boolean).join(" ");

  return (
    <div className="space-y-8" data-testid="assistants-requests">
      {notice && <Callout tone="warn" role="status" testid="ai-notice">{t(`aim.notice.${notice}`)}</Callout>}

      <Panel title={t("aim.pending.title")} help={t("aim.pending.help")} testid="ai-requests">
        {pending.length === 0 ? (
          <p className="flex items-center gap-1.5 text-sm text-muted" data-testid="ai-requests-none">{t("aim.pending.none")}<HelpTip help={t("aim.pending.noneHelp")} name={t("aim.pending.title")} always /></p>
        ) : (
          <div className="space-y-3">
          <LiveSearch scope="requests" placeholder={t("assistants.requests.search")} noneLabel={t("search.none")} clearLabel={t("search.clear")} />
          <ul className="space-y-4">
            {pending.map((r) => (
              <li key={r.id} className="space-y-3 rounded-xl border border-line-strong border-l-4 border-l-warn-text bg-surface p-4" data-testid="ai-request" data-live-item="requests" data-search={searchText([describeRequest(r, t, name), r.tokenName])}>
                <p className="text-lg font-semibold leading-snug">{describeRequest(r, t, name)}</p>
                {/* (T-095, the bridge) What a module's button will receive: every value in full; a long text folds under « See all », nothing is cut. */}
                {requestValues(r).length > 0 && (
                  <dl className="space-y-2 rounded-lg border border-line p-3 text-sm" data-testid="ai-request-values" aria-label={t("aim.req.values")}>
                    {requestValues(r).map((v) => (
                      <div key={v.name} className="min-w-0">
                        <dt className="font-medium">{v.name}</dt>
                        <dd className="min-w-0 whitespace-pre-wrap break-words">
                          {v.value.length <= VALUE_FOLD ? (v.value || <span className="text-muted">{t("aim.req.value.empty")}</span>) : (
                            <details className="group">
                              <summary className="cursor-pointer list-none">
                                <span className="group-open:hidden">{v.value.slice(0, VALUE_FOLD)}… </span>
                                <span className="inline-flex min-h-11 items-center font-medium text-accent underline">
                                  <span className="group-open:hidden">{t("aim.req.value.more", { n: v.value.length })}</span>
                                  <span className="hidden group-open:inline">{t("aim.req.value.less")}</span>
                                </span>
                              </summary>
                              <span data-testid="ai-request-value-full">{v.value}</span>
                            </details>
                          )}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
                <p className="text-sm leading-6">{t(`aim.risk.${r.action}`)}</p>
                <p className="text-sm text-muted">{t("aim.from", { token: r.tokenName, date: when(r.createdAt) })} · {t("aim.expires", { date: when(r.expiresAt) })}</p>
                <div className="flex flex-wrap gap-2">
                  <form action={approveRequestAction.bind(null, r.id)}><ConfirmButton danger={false} primary message={t("aim.approveConfirm", { what: describeRequest(r, t, name) })}>✓ {t("aim.approve")}</ConfirmButton></form>
                  <form action={denyRequestAction.bind(null, r.id)}><ConfirmButton danger={false} message={t("aim.denyConfirm")}>{t("aim.deny")}</ConfirmButton></form>
                </div>
              </li>
            ))}
          </ul>
          </div>
        )}
      </Panel>

      <Panel title={t("assistants.approval.title")} help={t("assistants.approval.help")} testid="ai-tokens">
        {owner && (
          <div id={ACT_ALONE_ANCHOR} className="scroll-mt-4">
            <ActAloneSwitch initial={actAlone} change={setActAloneAction}
              labels={{ label: t("actalone.label"), help: t("actalone.help"), title: t("actalone.dialog.title"), body: t("actalone.dialog.body"), password: t("actalone.dialog.password"), submit: t("actalone.dialog.submit"), cancel: t("actalone.dialog.cancel"), close: t("actalone.dialog.close"), failed: t("grants.failed") }} />
          </div>
        )}
        {switchedOff && <ActAloneOff t={t} owner={owner} ownerName={owner ? null : await siteOwnerName()} here />}
        {accesses.length === 0 ? (
          <EmptyState icon="🛠️" title={t("assistants.approval.none")} action={<a href={newAccessHref(true)} className={ui.btnPrimary}>{t("assistants.approval.create")}</a>} />
        ) : (
          <div className="space-y-3">
            <LiveSearch scope="approval" placeholder={t("assistants.approval.search")} noneLabel={t("search.none")} clearLabel={t("search.clear")} />
            <ul className="divide-y divide-line" aria-label={t("assistants.approval.title")}>
              {accesses.map((a) => (
                <li key={a.id} className="space-y-3 py-4 first:pt-0 last:pb-0" data-live-item="approval" data-search={searchText([a.name, a.ownerName, a.approval.control === "read" && stateWord(a)])} data-testid="ai-token-row" data-control={a.approval.control}>
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="break-words font-medium">{a.name}</p>
                      <p className="break-words text-sm text-muted" data-testid="ai-token-owner">{a.ownerName ?? t("owners.state.none")}</p>
                    </div>
                    <a href={accessHref(a.id)} className={ui.btn}>{t("assistants.manage")}<span className="sr-only"> {a.name}</span></a>
                  </div>
                  {(a.approval.control === "read" || !a.risky || a.state !== "active") && (
                    <p className="flex flex-wrap items-center gap-1.5">
                      {a.approval.control === "read" && <StatusPill tone={a.approval.mode === "direct" ? "warn" : "neutral"} testid="ai-token-mode">{stateWord(a)}</StatusPill>}
                      {a.approval.control === "read" && <HelpTip always name={`${stateWord(a)}, ${a.name}`} help={stateHelp(a)} />}
                      {a.state !== "active" && <StatusPill tone="warn" title={a.state === "stopped" ? t("owners.state.stoppedWhy") : undefined} testid="ai-token-stopped">{t(`owners.state.${a.state}`)}</StatusPill>}
                      {!a.risky && <StatusPill tone="info" title={t("assistants.approval.noRisk")}>{t("assistants.approval.noRiskPill")}</StatusPill>}
                    </p>
                  )}
                  <ApprovalSetting t={t} id={a.id} name={a.name} view={a.approval} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </Panel>

      <Panel title={t("aim.notify.title")} help={t("aim.notify.help")} testid="ai-notify">
        <form action={saveNotifyAction} className="space-y-3">
          <Segmented label={t("aim.notify.where")} name="notify" defaultValue={notify} help={t("aim.notify.emailHelp")} options={(["admin", "email"] as const).map((m) => ({ value: m, label: t(`aim.notify.${m}`) }))} />
          {notify === "email" && !mailOk && <Callout tone="warn">{t("aim.notify.mailMissing")}</Callout>}
          <PendingButton pendingLabel={t("progress.saving")}>{t("aim.notify.save")}</PendingButton>
        </form>
      </Panel>
    </div>
  );
}
