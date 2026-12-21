"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { ActionStatus, useActionStatus } from "@/components/admin/ActionStatus";
import { isFrameworkSignal, statusFromAnswer } from "@/components/admin/actionStatus";
import { IconFade } from "@/components/admin/IconFade";
import { PendingButton } from "@/components/admin/PendingButton";
import { useProgressText } from "@/components/admin/ProgressLabels";
import { Badge } from "@/components/admin/Badge";
import { HelpTip } from "@/components/admin/HelpTip";
import { LiveSearch } from "@/components/admin/LiveSearch";
import { RowTable, type TableRow } from "@/components/admin/RowTable";
import { StatusPill } from "@/components/admin/StatusPill";
import { pulseElement, usePulse } from "@/components/admin/usePulse";
import { ui } from "@/components/admin/ui";
import type { BadgeTone } from "@/core/blocks";
import { AddSkinDialog } from "./AddSkinDialog";
import { useAL } from "./AppearanceLabels";
import type { PreviewPage } from "./PreviewDialog";
import { SkinRowActions } from "./SkinRowActions";
import { UpdateAllDialog } from "./UpdateAllDialog";
import { checkSkinsNowAction } from "./actions";
import { canUpdate, countByKind, offersOf, offersText, orderLines, stateOf, type PlanItem, type SkinKind, type SkinLine } from "./skinsModel";

export type SkinsModel = {
  lines: SkinLine[];
  rights: { install: boolean; choose: boolean };
  pages: PreviewPage[];
  /** The last complete check, written for the person ("19 Dec, 14:05"); empty: none yet. */
  lastCheck: string;
  /** Skins of the saved report that have no row in the table (inconsistent data): named on a line instead of counted or hidden. */
  unknown?: string[];
};

/** The type of a skin is a coloured chip AND a word (never the colour alone); the origin beside it stays grey: two different things. */
const KIND_TONE: Record<SkinKind, BadgeTone> = { site: "accent", overlay: "info" };


/** The name of a skin, its version and "In use". It pulses ONCE when the skin has just become the one in use or has just changed version (the new state arrived from the server). */
function SkinCell({ line }: { line: SkinLine }) {
  const al = useAL();
  const { ref, pulse } = usePulse<HTMLDivElement>();
  const before = useRef({ active: line.active, version: line.version });
  useEffect(() => {
    if ((line.active && !before.current.active) || line.version !== before.current.version) pulse();
    before.current = { active: line.active, version: line.version };
  }, [line.active, line.version, pulse]);
  return (
    <div ref={ref} data-pulse-skin={line.id} className="motion-pulse flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg sm:flex-nowrap">
      <span className="min-w-0 truncate font-medium" title={line.name}>{line.name}</span>
      <span className="shrink-0 text-muted">{line.version}</span>
      {line.active && <StatusPill tone="ok" testid="in-use">{al("appearance.inUse")}</StatusPill>}
    </div>
  );
}

/**
 * "Check now": "in progress" in the button from the first tap (R40), the answer beside it (R23). A small icon sits before the label and fades into a check mark for two
 * seconds when the check worked (opacity only, the label does not move); the written answer stays (the icon is decoration).
 */
function CheckNow({ onFound }: { onFound: (n: number) => void }) {
  const al = useAL();
  const p = useProgressText();
  const [pending, start] = useTransition();
  const line = useActionStatus();
  const [done, setDone] = useState(false);
  useEffect(() => { if (!done) return; const timer = setTimeout(() => setDone(false), 2000); return () => clearTimeout(timer); }, [done]);
  const run = () => {
    line.show(null); setDone(false);
    start(async () => {
      let answer: Awaited<ReturnType<typeof checkSkinsNowAction>>;
      try { answer = await checkSkinsNowAction(); } catch (error) { if (isFrameworkSignal(error)) throw error; answer = { error: p("network") }; }
      line.show(statusFromAnswer(answer, { done: p("done"), fixFields: p("fixFields") }));
      if (answer?.ok) { setDone(true); onFound(answer.found ?? 0); }
    });
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      <PendingButton type="button" variant="btn" pending={pending} pendingLabel={al("appearance.bar.checking")} onClick={run} testid="check-now"><IconFade state={done ? "b" : "a"} a="↻" b="✓" />{al("appearance.bar.checkNow")}</PendingButton>
      <ActionStatus status={line.status} testid="check-status" />
    </span>
  );
}

/**
 * The state bar: how many updates wait (with the skins and versions named), "Update all", "Check now" with its answer beside the button (R23) and the date of the last
 * check. Only for a person who may install (the report is hidden from the others, R35). When nothing waits there is a short green word, never a sentence that says all is well (R33).
 * The number and the names come from the SAME rows as the table (`offersOf`): the bar never counts what the table does not show.
 */
function SkinsBar({ offers, unknown, lastCheck, onAll, onFound }: { offers: PlanItem[]; unknown: string[]; lastCheck: string; onAll: () => void; onFound: (n: number) => void }) {
  const al = useAL();
  const count = offers.length;
  return (
    <div className="motion-pulse space-y-2 rounded-xl" data-testid="skins-bar" data-pulse-bar="">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {count > 0
          ? <StatusPill tone="warn" testid="bar-count">{al("appearance.bar.updates", { n: count })}</StatusPill>
          : lastCheck ? <StatusPill tone="ok" testid="bar-count">{al("appearance.bar.upToDate")}</StatusPill> : <StatusPill tone="neutral" testid="bar-count">{al("appearance.bar.never")}</StatusPill>}
        {count > 0 && <button type="button" className={`${ui.btnPrimary} min-h-11`} onClick={onAll} data-testid="update-all-open">{al("appearance.bar.updateAll")}</button>}
        <CheckNow onFound={onFound} />
        {lastCheck && <span className="text-sm text-muted" data-testid="last-check">{al("appearance.bar.lastCheck", { date: lastCheck })}</span>}
      </div>
      {count > 0 && <p className="text-sm" data-testid="bar-names">{offersText(offers)}</p>}
      {unknown.length > 0 && <p role="alert" className="text-sm text-danger-text" data-testid="bar-unknown">{al("appearance.bar.unknown", { names: unknown.join(", ") })}</p>}
    </div>
  );
}

/**
 * The Skins tab: the state bar and ONE table, "My skins", for the site skins AND the overlay skins (R30: same columns, one table). The site skin in use first, a live search from
 * the start, the type as a coloured AND written chip (with the origin in grey beside it), quick filters Site / Overlay with their numbers, the state only when it is an
 * exception, ONE button per row and the rest in "⋯". "Add a skin" is ONE button above the table. A skin appears here once, and nowhere else on the page.
 */
export function SkinsTab({ model, locale, addKind, initial }: { model: SkinsModel; locale: "fr" | "en"; /** The window "Add a skin" opens at once on this type (the link of the overlay pages). */ addKind?: SkinKind; /** The state the block starts in (render tests and screenshots). */ initial?: { updateAll?: boolean; addOpen?: boolean; addKind?: SkinKind } }) {
  const al = useAL();
  const lines = orderLines(model.lines);
  const offers = model.rights.install ? offersOf(model.lines) : [];
  const count = offers.length;
  const kinds = countByKind(model.lines);
  const [all, setAll] = useState(initial?.updateAll ?? false);
  const [request, setRequest] = useState<{ id: number; key: string; value: string } | null>(null);
  const removed = useActionStatus();
  const showUpdates = (n: number) => { if (n > 0) setRequest((r) => ({ id: (r?.id ?? 0) + 1, key: "view", value: "update" })); };

  // A skin that was not in the table before has just been added: its name pulses once.
  const known = useRef(new Set(model.lines.map((l) => l.id)));
  useEffect(() => {
    const fresh = model.lines.find((l) => !known.current.has(l.id));
    for (const l of model.lines) known.current.add(l.id);
    if (fresh) pulseElement(document.querySelector<HTMLElement>(`[data-pulse-skin="${CSS.escape(fresh.id)}"]`));
  }, [model.lines]);

  const showState = model.rights.install && lines.some((l) => stateOf(l));   // an empty column is noise (R33): it appears when at least one skin has something to say
  const rows: TableRow[] = lines.map((l) => {
    const state = model.rights.install ? stateOf(l) : null;
    const originLabel = al(`appearance.origin.${l.origin}`);
    const kindLabel = al(`appearance.type.${l.kind}`);
    const stateText = state ? al(state.key, state.vars) : "";
    return {
      key: l.id, testid: `skin-row-${l.id}`,
      search: [l.name, l.version, kindLabel, originLabel, stateText, l.active && al("appearance.inUse")],
      filters: { view: canUpdate(l) && model.rights.install ? `${l.kind} update` : l.kind },
      cells: {
        skin: <SkinCell line={l} />,
        type: (
          <span className="inline-flex flex-wrap items-center gap-1">
            <Badge tone={KIND_TONE[l.kind]} testid={`kind-${l.id}`}>{kindLabel}</Badge>
            <Badge tone="neutral">{originLabel}</Badge>
            {l.upload && model.rights.install && <HelpTip always help={`${al("appearance.file.update")} ${al("appearance.file.provenance", { date: l.upload.date, print: l.upload.print })}`} name={originLabel} />}
          </span>
        ),
        state: state ? <StatusPill tone={state.tone} title={!l.usable && l.problem ? l.problem : state.title}>{stateText}</StatusPill> : null,
      },
      actions: <SkinRowActions line={l} rights={model.rights} pages={model.pages} onRemoved={(text) => removed.show({ tone: "ok", text })} />,
    };
  });
  // ONE row of quick filters (R15, R30): all · Site · Overlay · Updates. A row answers several of them (a site skin with an update is "site" and "update").
  const options = [
    ...(kinds.overlay > 0 ? [{ value: "site", label: al("appearance.type.site"), count: kinds.site }, { value: "overlay", label: al("appearance.type.overlay"), count: kinds.overlay }] : []),
    ...(count > 0 ? [{ value: "update", label: al("appearance.filter.updates"), count }] : []),
  ];
  const filters = options.length > 0 ? [{ key: "view", label: al("appearance.filter.view"), allLabel: al("appearance.filter.all"), options }] : [];

  return (
    <div className="space-y-6" data-testid="skins-tab">
      {model.rights.install && <SkinsBar offers={offers} unknown={model.unknown ?? []} lastCheck={model.lastCheck} onAll={() => setAll(true)} onFound={showUpdates} />}
      <section id="choose-skin" aria-labelledby="mine-title" className="scroll-mt-4 space-y-3" data-testid="my-skins">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="mine-title" className="text-lg font-semibold">{al("appearance.mine.title")}</h2>
          {model.rights.install && <AddSkinDialog locale={locale} primary={count === 0} initialOpen={initial?.addOpen ?? !!addKind} initialKind={initial?.addKind ?? addKind} />}
        </div>
        <ActionStatus status={removed.status} testid="table-status" />
        <LiveSearch scope="skins" placeholder={al("appearance.manage.search")} noneLabel={al("search.none")} clearLabel={al("search.clear")} countLabel={al("search.count")}
          filters={filters} request={request} watch={model.lines.map((l) => `${l.id}:${l.version}:${l.update?.status}`).join("|")} />
        <RowTable scope="skins" actionsLabel={al("appearance.manage.actions")} testid="skins-table"
          columns={[{ key: "skin", label: al("appearance.manage.col.skin"), width: "w-[28%]" }, { key: "type", label: al("appearance.manage.col.type"), width: "w-[24%]" }, ...(showState ? [{ key: "state", label: al("appearance.col.state"), width: "w-[24%]", optional: true }] : [])]}
          rows={rows} />
      </section>
      {all && <UpdateAllDialog lines={model.lines} onClose={(updated) => { setAll(false); if (updated > 0) pulseElement(document.querySelector<HTMLElement>("[data-pulse-bar]")); }} />}
    </div>
  );
}
