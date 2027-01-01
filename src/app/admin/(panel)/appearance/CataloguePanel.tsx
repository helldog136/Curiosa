"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { ActionForm } from "@/components/admin/ActionForm";
import { ActionStatus, useActionStatus } from "@/components/admin/ActionStatus";
import { isFrameworkSignal, statusFromAnswer } from "@/components/admin/actionStatus";
import { HelpTip } from "@/components/admin/HelpTip";
import { LiveSearch } from "@/components/admin/LiveSearch";
import { PendingButton } from "@/components/admin/PendingButton";
import { EmptyState } from "@/components/admin/EmptyState";
import { useProgressText } from "@/components/admin/ProgressLabels";
import { CatalogueThumb } from "@/components/admin/OverlaySkin";
import { StatusPill } from "@/components/admin/StatusPill";
import { usePulse } from "@/components/admin/usePulse";
import { overlaySkinPreviewHref } from "@/core/adminLinks";
import { searchText } from "@/core/adminkit/search";
import { ui } from "@/components/admin/ui";
import { useAL } from "./AppearanceLabels";
import { InspectPanel } from "./InspectPanel";
import { chooseSkinAction, inspectCatalogueAction, installFromCatalogueAction, loadCatalogueAction, type CatalogueListView, type InspectView } from "./actions";
import type { SkinKind } from "./skinsModel";

type Item = Extract<CatalogueListView, { ok: true }>["items"][number];

/**
 * The catalogue inside "Add a skin", for ONE type (site or overlay): a list of rows (name, version, a line of text cut with "…"), a live search from the start, and WITHOUT the
 * skins already installed (they are in the table, once). A row OPENS in place (click on the row): pictures, licence and credits, and ONE button, "Install". Once installed the same
 * row says "Use" (a site skin) or "Installed" (an overlay skin) and pulses once. Read when the window opens, so the page itself never waits for the network. A catalogue that does
 * not answer is ONE line with "Try again".
 */
export function CataloguePanel({ locale, kind = "site", onInstalled, onAddress, initial }: { locale: "fr" | "en"; kind?: SkinKind; onInstalled?: () => void; onAddress: () => void; /** The state the block starts in (render tests and screenshots): what the catalogue answered. */ initial?: CatalogueListView }) {
  const al = useAL();
  const [view, setView] = useState<CatalogueListView | null>(initial ?? null);
  const [busy, start] = useTransition();
  const load = () => start(async () => {
    try { setView(await loadCatalogueAction(kind)); } catch { setView({ ok: false, error: al("skins.error.catalogue") }); }
  });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; if (initial) return; }
    setView(null);
    load();
  }, [kind]);   // eslint-disable-line react-hooks/exhaustive-deps -- read when the window opens and again when the type changes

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
      <LiveSearch scope="catalogue" placeholder={al("appearance.cat.search")} noneLabel={al("search.none")} clearLabel={al("search.clear")} />
      <ul className="divide-y divide-line">
        {view.items.map((i) => <CatalogueRow key={i.id} item={i} kind={kind} locale={locale} onInstalled={() => onInstalled?.()} />)}
      </ul>
    </div>
  );
}

export function CatalogueRow({ item, kind, locale, onInstalled, initial }: { item: Item; kind: SkinKind; locale: "fr" | "en"; onInstalled: () => void; /** Render tests and screenshots: the row starts open, with what was read, or already installed. */ initial?: { open?: boolean; detail?: InspectView; installed?: boolean; chosen?: boolean } }) {
  const al = useAL();
  const p = useProgressText();
  const panel = useId();
  const [open, setOpen] = useState(initial?.open ?? false);
  const [detail, setDetail] = useState<InspectView | null>(initial?.detail ?? null);
  const [looking, look] = useTransition();
  const [installed, setInstalled] = useState(initial?.installed ?? false);
  const [chosen, setChosen] = useState(initial?.chosen ?? false);
  const [using, use] = useTransition();
  const status = useActionStatus();
  const { ref, pulse } = usePulse<HTMLLIElement>();
  const installable = item.compatible && !item.needsNewerCore && (item.origin === "official" || item.origin === "source");

  const read = () => look(async () => {
    try { setDetail(await inspectCatalogueAction(item.id, kind)); } catch { setDetail({ ok: false, error: al("skins.error.notfound") }); }
  });
  const toggle = () => { const next = !open; setOpen(next); if (next && !detail && !looking) read(); };
  const afterInstall = () => { setInstalled(true); setOpen(false); status.show(null); onInstalled(); requestAnimationFrame(pulse); };
  const useIt = () => use(async () => {
    status.show(null);
    let answer: { ok?: string; error?: string } | null | undefined;
    try { const fd = new FormData(); fd.set("id", item.id); answer = await chooseSkinAction(null, fd); } catch (error) { if (isFrameworkSignal(error)) throw error; answer = { error: p("network") }; }
    if (answer?.ok) { setChosen(true); requestAnimationFrame(pulse); } else status.show(statusFromAnswer(answer, { done: p("done"), fixFields: p("fixFields") }));
  });

  return (
    <li ref={ref} data-live-item="catalogue" data-search={searchText([item.name, item.description, item.author, item.version])} data-catalogue-skin={item.id} className="motion-pulse space-y-2 py-1 [&[hidden]]:hidden!">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button type="button" aria-expanded={open} aria-controls={panel} onClick={toggle} data-testid="catalogue-toggle"
          className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg py-2 text-left hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
          <span aria-hidden="true" className={`shrink-0 text-muted transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`}>›</span>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-2 font-medium"><span className="truncate" title={item.name}>{item.name}</span>{item.version && <span className="shrink-0 text-sm font-normal text-muted">{item.version}</span>}{item.origin === "extra" && <StatusPill tone="warn">{al("appearance.personalTag")}</StatusPill>}{item.origin === "source" && <StatusPill tone="info">{al("appearance.sourceTag")}</StatusPill>}</span>
            <span className={`block text-[13px] text-muted ${open ? "" : "truncate"}`} title={open ? undefined : item.description}>{item.description}</span>
          </span>
        </button>
        {installed && kind === "site" && !chosen && <PendingButton type="button" variant="btn" pending={using} pendingLabel={al("appearance.using.short")} onClick={useIt} testid="catalogue-use" aria-label={`${al("appearance.use")} — ${item.name}`}>{al("appearance.use.short")}</PendingButton>}
        {installed && kind === "site" && chosen && <StatusPill tone="ok" testid="catalogue-chosen">{al("appearance.inUse")}</StatusPill>}
        {installed && kind === "overlay" && <StatusPill tone="ok" testid="catalogue-installed">{al("appearance.cat.installed")}</StatusPill>}
        <ActionStatus status={status.status} small testid="catalogue-status" />
      </div>
      {!item.compatible && <p role="alert" className="text-[13px] text-red-700">{al("skins.error.contract")}</p>}
      {item.needsNewerCore && <p role="alert" className="text-[13px] text-red-700">{al("skins.error.core", { version: item.needsNewerCore })}</p>}
      <div id={panel} hidden={!open} className="space-y-3 pb-3 pl-6" data-testid="catalogue-detail">
        {open && looking && !detail && <p role="status" className={ui.help}>{al("appearance.reading")}</p>}
        {open && kind === "overlay" && <CatalogueThumb still={overlaySkinPreviewHref(item.id)} animated={overlaySkinPreviewHref(item.id, true)} hasAnimation={!!item.previewAnim} alt={al("appearance.cat.previewOf", { name: item.name })} />}
        {detail && (detail.ok ? <InspectPanel data={detail} locale={locale} compact noPreviews={kind === "overlay"} /> : <p role="alert" className="rounded-lg border border-red-500/50 bg-red-500/10 p-3 text-sm text-red-700">{detail.error}</p>)}
        {installable && !installed && (
          <div className="flex items-center gap-1">
            <ActionForm action={installFromCatalogueAction} submitLabel={al("appearance.install")} pendingLabel={al("appearance.installing")} onSaved={afterInstall} className="space-y-0">
              <input type="hidden" name="id" value={item.id} />
            </ActionForm>
            <HelpTip always help={al("appearance.permissions")} name={al("appearance.install")} />
          </div>
        )}
      </div>
    </li>
  );
}
