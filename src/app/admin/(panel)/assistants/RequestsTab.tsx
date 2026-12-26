import { assistantsTabHref } from "@/core/services/mcp/assistantsLinks";
import { isMailConfigured } from "@/core/services/mail";
import { listRequests } from "@/core/maintenance/requests";
import { getNotifyMode } from "@/core/maintenance/settings";
import { moduleNames } from "@/core/modules/updateStatus";
import type { Translator } from "@/core/i18n/dictionary";
import { ConfirmButton } from "@/components/admin/ConfirmButton";
import { Callout, Panel } from "@/components/admin/Page";
import { HelpTip } from "@/components/admin/HelpTip";
import { ui } from "@/components/admin/ui";
import { approveRequestAction, denyRequestAction, saveNotifyAction } from "./requestsActions";
import { describeRequest, requestValues, VALUE_FOLD } from "./requestsShared";
import { PendingButton } from "@/components/admin/PendingButton";
import { Segmented } from "@/components/admin/Segmented";
import { LiveSearch } from "@/components/admin/LiveSearch";
import { searchText } from "@/core/adminkit/search";
import { ACT_ALONE_ANCHOR } from "./ApprovalSetting";

/**
 * "Requests to approve" view: what the assistants want to do and that waits for an agreement, then how to be told about it. Who decides for each assistant is in the list.
 * Holders of `core:mcp.tokens` only (the page asks for it).
 */
export async function RequestsTab({ t, locale, defaultLocale, notice }: { t: Translator; locale: string; defaultLocale: string; notice?: string }) {
  const [requests, names, notify, mailOk] = await Promise.all([
    listRequests(), moduleNames(locale, defaultLocale), getNotifyMode(), isMailConfigured(),
  ]);
  const name = (id: string) => names.get(id) ?? id;
  const when = (ms: number) => new Date(ms).toLocaleString(locale);
  const pending = requests.filter((r) => r.status === "pending");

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

      {/* The choice is made on the page of each assistant, reached from the list. The id is the one of old links (`?tab=requests#act-alone`): the browser keeps the fragment. */}
      <p id={ACT_ALONE_ANCHOR} className="scroll-mt-4 text-sm"><a href={assistantsTabHref("list")} className={`${ui.touch} text-accent underline underline-offset-2`} data-testid="requests-to-list">{t("assistants.requests.who")}</a></p>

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
