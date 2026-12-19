"use client";

import { useEffect, useState, useTransition } from "react";
import { ActionForm } from "@/components/admin/ActionForm";
import { LiveSearch } from "@/components/admin/LiveSearch";
import { PendingButton } from "@/components/admin/PendingButton";
import { EmptyState } from "@/components/admin/EmptyState";
import { RowMenu } from "@/components/admin/RowMenu";
import { StatusPill } from "@/components/admin/StatusPill";
import { searchText } from "@/core/adminkit/search";
import { ui } from "@/components/admin/ui";
import { useAL } from "./AppearanceLabels";
import { InspectPanel } from "./InspectPanel";
import { catalogueAddress, inspectSkinAction, installFromCatalogueAction, loadCatalogueAction, type CatalogueListView, type InspectView } from "./actions";

type Item = Extract<CatalogueListView, { ok: true }>["items"][number];

/**
 * The catalogue inside "Add a skin": ONE compact list (name, version, a line of text, the two actions), with a live search from the start, and WITHOUT the skins already
 * installed (they are in the table, once). Read when the window opens, so the page itself never waits for the network. "Install and use" is the one button of a row; the
 * rest (details, install without using) is in its "⋯" menu. A catalogue that does not answer is ONE line with "Try again".
 */
export function CataloguePanel({ locale, onInstalled, onAddress, initial }: { locale: "fr" | "en"; onInstalled: () => void; onAddress: () => void; /** The state the block starts in (render tests and screenshots): what the catalogue answered. */ initial?: CatalogueListView }) {
  const al = useAL();
  const [view, setView] = useState<CatalogueListView | null>(initial ?? null);
  const [busy, start] = useTransition();
  const load = () => start(async () => {
    try { setView(await loadCatalogueAction()); } catch { setView({ ok: false, error: al("skins.error.catalogue") }); }
  });
  useEffect(() => { if (!initial) load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps -- read once, when the window opens

  if (!view) return <p role="status" className={ui.help} data-testid="catalogue-loading">{al("appearance.catalogue.loading")}</p>;
  if (!view.ok) {
    return (
      <div className="flex flex-wrap items-center gap-3" data-testid="catalogue-error">
        <p role="status" className="min-w-0 flex-1 text-sm">{view.error}</p>
        <PendingButton type="button" variant="btn" pending={busy} pendingLabel={al("appearance.reading")} onClick={load}>{al("appearance.cat.retry")}</PendingButton>
      </div>
    );
  }
  if (view.items.length === 0) {
    return <EmptyState level={3} testid="catalogue-empty" title={al("appearance.cat.empty")} action={<button type="button" className={`${ui.btn} min-h-11`} onClick={onAddress}>{al("appearance.cat.byAddress")}</button>} />;
  }
  return (
    <div className="space-y-3" data-testid="catalogue">
      {view.saved && (
        <div className="flex flex-wrap items-center gap-3" data-testid="catalogue-saved">
          <p role="status" className="min-w-0 flex-1 text-sm">{al("appearance.cat.saved")}</p>
          <PendingButton type="button" variant="btn" pending={busy} pendingLabel={al("appearance.reading")} onClick={load}>{al("appearance.cat.retry")}</PendingButton>
        </div>
      )}
      <LiveSearch scope="catalogue" placeholder={al("appearance.cat.search")} noneLabel={al("search.none")} clearLabel={al("search.clear")} countLabel={al("search.count")} />
      <ul className="divide-y divide-line">
        {view.items.map((i) => <CatalogueRow key={i.id} item={i} locale={locale} onInstalled={onInstalled} />)}
      </ul>
    </div>
  );
}

function CatalogueRow({ item, locale, onInstalled }: { item: Item; locale: "fr" | "en"; onInstalled: () => void }) {
  const al = useAL();
  const [detail, setDetail] = useState<InspectView | null>(null);
  const [looking, look] = useTransition();
  const details = () => look(async () => {
    const url = await catalogueAddress(item.id);
    setDetail(url ? await inspectSkinAction(url) : { ok: false, error: al("skins.error.notfound") });
  });
  const installable = item.compatible && !item.needsNewerCore && item.origin === "official";
  return (
    <li data-live-item="catalogue" data-search={searchText([item.name, item.description, item.author, item.version])} data-catalogue-skin={item.id} className="space-y-2 py-3 [&[hidden]]:hidden!">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 items-center gap-2 font-medium"><span className="truncate" title={item.name}>{item.name}</span>{item.version && <span className="shrink-0 text-sm font-normal text-muted">{item.version}</span>}{item.origin === "extra" && <StatusPill tone="warn">{al("appearance.personalTag")}</StatusPill>}</p>
          <p className="truncate text-[13px] text-muted" title={item.description}>{item.description}</p>
        </div>
        <div className="flex items-center gap-2">
          {installable && (
            <ActionForm action={installFromCatalogueAction} submitLabel={al("appearance.installAndUse")} secondary pendingLabel={al("appearance.installing")} onSaved={onInstalled} className="contents">
              <input type="hidden" name="id" value={item.id} />
              <input type="hidden" name="activate" value="1" />
            </ActionForm>
          )}
          <RowMenu label={al("appearance.manage.menu", { name: item.name })}>
            <button type="button" className="flex min-h-11 w-full items-center px-4 text-left text-sm hover:bg-bg" disabled={looking} onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); details(); }}>{al("appearance.details.short")}</button>
            {installable && (
              <ActionForm action={installFromCatalogueAction} submitLabel={al("appearance.install")} secondary pendingLabel={al("appearance.installing")} onSaved={onInstalled} className="px-2 [&>button]:w-full">
                <input type="hidden" name="id" value={item.id} />
              </ActionForm>
            )}
          </RowMenu>
        </div>
      </div>
      {!item.compatible && <p role="alert" className="text-[13px] text-red-700">{al("skins.error.contract")}</p>}
      {item.needsNewerCore && <p role="alert" className="text-[13px] text-red-700">{al("skins.error.core", { version: item.needsNewerCore })}</p>}
      {detail && (detail.ok ? <InspectPanel data={detail} locale={locale} /> : <p role="alert" className="rounded-lg border border-red-500/50 bg-red-500/10 p-3 text-sm text-red-700">{detail.error}</p>)}
    </li>
  );
}
