import { notFound } from "next/navigation";
import { adminCtx } from "@/core/admin";
import { hasRole } from "@/core/auth/access";
import { getInstanceByKey } from "@/core/instances";
import { localeName } from "@/core/i18n/locales";
import { getActiveInstances } from "@/core/modules/registry";
import { InstanceTabs } from "@/components/admin/InstanceTabs";
import { getInstanceLabeler } from "@/core/modules/labels";
import { cleanQuery, listAdminEntries, parseAdminState } from "@/core/content/adminList";
import { parsePageParam } from "@/core/content/pagination";
import { entryState, type EntryState } from "@/core/content/state";
import { entryStateCounts } from "@/core/content/dashboardCounts";
import { ui } from "@/components/admin/ui";
import { EmptyState } from "@/components/admin/EmptyState";
import { HelpTip } from "@/components/admin/HelpTip";
import { StatusPill } from "@/components/admin/StatusPill";
import { EntrySwitchCell } from "@/components/admin/EntrySwitchCell";
import { loadEntrySwitches } from "@/core/modules/entrySwitchesLoad";
import { switchName } from "@/core/modules/entrySwitches";
import type { BadgeTone } from "@/core/blocks";
import { LiveSearch, NoResults } from "@/components/admin/LiveSearch";
import { FilterChips } from "@/components/admin/FilterChips";
import { Pagination } from "@/components/site/Pagination";
import { ENTRIES_HREF, entriesHref, entryHref, entryNewHref, entryTemplatesHref, instanceHref } from "@/core/adminLinks";
import type { Metadata } from "next";
import { adminTitle } from "@/core/adminTitle";

const TONE: Record<EntryState, BadgeTone> = { draft: "warn", scheduled: "info", expired: "warn", published: "ok" };

export async function generateMetadata({ searchParams }: { searchParams: Promise<{ c?: string }> }): Promise<Metadata> {
  const { c } = await searchParams;
  return adminTitle(async ({ locale, config }) => {
    const collection = c ? await getInstanceByKey(c) : undefined;
    return collection ? (await getInstanceLabeler(locale, config.defaultLocale)).label(collection) : "";
  }, { need: "editor" });
}

export default async function EntriesPage({ searchParams }: { searchParams: Promise<{ c?: string; page?: string | string[]; q?: string | string[]; state?: string | string[] }> }) {
  const { t, locale, config, user } = await adminCtx("editor");
  const { c, page: pageRaw, q: qRaw, state: stateRaw } = await searchParams;
  const collection = c ? await getInstanceByKey(c) : undefined;
  if (!collection) notFound();

  // Même ordre que sur le site : ce qu'on voit ici en premier est ce que le visiteur voit en premier. 50 par page ; recherche et état se font dans la requête.
  const q = cleanQuery(typeof qRaw === "string" ? qRaw : "");
  const state = parseAdminState(stateRaw);
  const stateFilter = state;
  const param = parsePageParam(pageRaw);
  const list = await listAdminEntries({ instance: collection, defaultLocale: config.defaultLocale, page: param.kind === "page" ? param.page : 1, q, state });
  const { sort } = list;
  const counts = await entryStateCounts(collection.id);
  const chips = (["all", "published", "draft", "scheduled", "expired"] as const).filter((st) => st === "all" || st === "published" || st === "draft" || counts[st] > 0 || st === state);
  const chipHref = (st: string) => entriesHref(collection.key, { ...(q ? { q } : {}), ...(st !== "all" ? { state: st } : {}) });
  const entries = list.rows.map((e) => ({ e, main: e.translations.find((tr) => tr.locale === config.defaultLocale) ?? e.translations[0] }));
  const filtered = q !== "" || state !== "all";
  const base = entriesHref(collection.key, { ...(q ? { q } : {}), ...(state !== "all" ? { state } : {}) });
  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const newHref = entryNewHref(collection.key);
  const canConfigure = hasRole(user, "admin");
  const active = (await getActiveInstances()).find((a) => a.instance.id === collection.id);
  // Modèles déclarés par le module (`content.templates`) : un lien « Partir d'un modèle », jamais une obligation.
  const templatesHref = (active?.mod.manifest.content?.templates ?? []).length ? entryTemplatesHref(collection.key) : null;
  const name = (await getInstanceLabeler(locale, config.defaultLocale)).label(collection);
  // (0.66.0) Switch columns other modules add to this list (one `read` per column for the rows shown; only for a person who holds the right the module declares).
  const switches = await loadEntrySwitches(collection, list.rows, locale, config.defaultLocale, user);

  return (
    <div className="space-y-6">
      <InstanceTabs t={t} id={collection.id} keyName={collection.key} name={name}
        icon={active?.mod.manifest.icon ?? "🧩"} active="entries" content canConfigure={canConfigure} />

      {list.total === 0 && !filtered ? (
        // R18: one sentence and one button; the templates are a way in, never an obligation.
        <EmptyState title={t("entries.emptyTitle")} action={<a href={newHref} className={ui.btnPrimary}>{t("entries.createFirst")}</a>}
          example={templatesHref ? <a href={templatesHref} className={ui.btn} data-testid="entries-templates-link">{t("entries.templates.open")}</a> : undefined} testid="entries-empty" />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
              {list.pages > 1 ? t("entries.rangeCount", { from: (list.page - 1) * list.perPage + 1, to: (list.page - 1) * list.perPage + entries.length, n: list.total }) : t("entries.count", { n: list.total })}
              <HelpTip help={t("entries.orderedBy", { sort: t(`sort.${sort}`) })} name={t("entries.count", { n: list.total })} always />
              {canConfigure && <a href={instanceHref(collection.id)} className="inline-flex min-h-11 items-center underline hover:text-accent">{t("entries.changeOrder")}</a>}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {templatesHref && <a href={templatesHref} className={ui.btn} data-testid="entries-templates-link">{t("entries.templates.open")}</a>}
              <a href={newHref} className={ui.btnPrimary}>{t("entries.new")}</a>
            </div>
          </div>
          {list.titleSortCapped && <p className={`${ui.card} border-amber-500/40 text-sm`} role="status" data-testid="title-sort-capped">{t("entries.titleSortCapped")}</p>}
          {/* One line (visual audit I8): the state filters and the live search side by side; the chosen filter is neutral, not the colour of the main button. */}
          <LiveSearch mode="server" scope="entries" action={ENTRIES_HREF} keep={{ c: collection.key, ...(state !== "all" ? { state } : {}) }} initialQuery={q}
            serverCount={filtered ? t("search.count", { shown: list.total, total: counts.all }) : undefined} placeholder={t("entries.searchPlaceholder")} noneLabel={t("search.none")} clearLabel={t("search.clear")} busyLabel={t("search.busy")}
            lead={<FilterChips label={t("entries.stateLabel")} testid="entries-state-chips" chips={chips.map((st) => ({ key: st, href: chipHref(st), label: t(`entries.chip.${st}`), count: counts[st], current: state === st }))} />} />
          {entries.length === 0 && <NoResults message={t("entries.noMatch")} clearLabel={t("search.clear")} href={entriesHref(collection.key, state !== "all" ? { state } : {})} />}
          {entries.length > 0 && (
            // (visual audit I8) Every row has the SAME height and the same places: from 36 rem of room (the width of the list, not of the screen) one line: title, state, languages,
            // switches, Edit; below, two or three fixed lines: title and Edit, then state and languages, then the switches. The long title is cut with "…" (its link carries the whole title).
            <div className="@container space-y-2">
              {switches.length > 0 && (
                // One heading per switch column, written once (R14), above the switches: same fixed widths and same right edge as the rows (from 36 rem; below, each row
                // names its switches itself because the headings cannot sit above them).
                <div className="hidden justify-end gap-x-4 px-[calc(1.5rem+1px)] text-xs text-muted @xl:flex" data-testid="entry-switch-heads">
                  {switches.map((s) => <span key={`${s.instanceId}-${s.switchId}`} className="inline-flex w-28 items-center justify-center gap-1">{s.label}<HelpTip help={s.help} name={s.label} always /></span>)}
                  <span className="w-24" aria-hidden="true" />
                </div>
              )}
              <ul className={`${ui.card} divide-y divide-line !p-0`} data-testid="entries-list">
                {entries.map(({ e, main }) => {
                  const state = entryState(e);
                  const note =
                    state === "scheduled" && e.publishedAt ? t("entries.scheduledFor", { date: fmt.format(e.publishedAt) })
                    : state === "expired" && e.expiresAt ? t("entries.expiredOn", { date: fmt.format(e.expiresAt) })
                    : state === "published" && e.expiresAt ? t("entries.expiresOn", { date: fmt.format(e.expiresAt) })
                    : null;
                  return (
                    <li key={e.id} data-testid="entry-row"
                      className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 ${switches.length > 0 ? "grid-rows-[1.5rem_1rem_2rem_2.75rem]" : "grid-rows-[1.5rem_1rem_2.75rem]"} @xl:flex @xl:h-[4.5rem] @xl:gap-x-4 @xl:px-6 @xl:py-0`}>
                      {/* Below 36 rem the title takes the whole first line (cut with "…"), the date and the languages the second, the state and Edit the third (the switches get a fourth line, with Edit). */}
                      <div className="contents @xl:block @xl:min-w-0 @xl:flex-1">
                        <a href={entryHref(e.id)} className="col-span-2 row-start-1 block truncate font-medium hover:text-accent" title={main?.title || undefined}>
                          {e.featured && <span title={t("field.featured")} aria-label={t("field.featured")}>★ </span>}{main?.title ?? "—"}
                        </a>
                        <p className="col-start-1 row-start-2 min-w-0 truncate text-xs text-muted @xl:mt-0.5">{t("entries.updatedOn", { date: fmt.format(e.updatedAt) })}</p>
                      </div>
                      {/* Only what sets the row apart (R14): "Published" is the norm, and the active state filter already says it. */}
                      <div className="col-start-1 row-start-3 flex min-w-0 items-center gap-2 @xl:w-44 @xl:flex-none @xl:flex-col @xl:items-start @xl:justify-center @xl:gap-0.5" data-testid="entry-status-zone">
                        {state !== "published" && state !== stateFilter && <StatusPill tone={TONE[state]} testid="entry-state">{t(`entries.state.${state}`)}</StatusPill>}
                        {note && <span className="line-clamp-2 min-w-0 text-xs leading-4 text-muted" title={note}>{note}</span>}
                      </div>
                      {config.locales.length > 1 && (
                        <div className="col-start-2 row-start-2 flex shrink-0 items-center justify-end gap-1" style={{ minWidth: `${config.locales.length * 2.4}rem` }} data-testid="entry-locales">
                          {e.translations.map((tr) => (
                            <a key={tr.locale} href={entryHref(e.id, { locale: tr.locale })} title={localeName(tr.locale)} className="rounded bg-bg px-1.5 py-0.5 text-xs uppercase hover:text-accent">{tr.locale}</a>
                          ))}
                        </div>
                      )}
                      {switches.length > 0 && (
                        // The same group on every row (own line below 36 rem, fixed columns above): equal rows, and each switch sits under its heading.
                        <div className="col-start-1 row-start-4 flex items-center gap-x-4 overflow-x-auto @xl:flex-none @xl:overflow-visible" data-testid="entry-switch-group">
                          {switches.map((s) => (
                            <div key={`${s.instanceId}-${s.switchId}`} className="flex shrink-0 items-center gap-2 @xl:w-28 @xl:justify-center">
                              <span className="text-xs text-muted @xl:hidden" title={s.label}>{s.label}</span>
                              <EntrySwitchCell instanceId={s.instanceId} switchId={s.switchId} entryId={e.id} on={s.states[e.id] === true}
                                name={switchName(t("entries.switch.name"), main?.title ?? "", s.label)} onText={t("entries.switch.on")} offText={t("entries.switch.off")} failedText={t("entries.switch.failed")} />
                            </div>
                          ))}
                        </div>
                      )}
                      <a href={entryHref(e.id)} className={`${ui.btn} col-start-2 w-24 shrink-0 self-center ${switches.length > 0 ? "row-start-4" : "row-start-3"}`}>{t("entries.edit")}</a>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          <Pagination page={list.page} pages={list.pages} base={base} t={t} label={t("entries.pagesLabel")} />
        </>
      )}
    </div>
  );
}
