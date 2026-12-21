"use client";

import { useMemo, useRef, useState } from "react";
import { ModalWindow } from "@/components/admin/ModalWindow";
import { PendingButton } from "@/components/admin/PendingButton";
import { Badge } from "@/components/admin/Badge";
import { StatusPill } from "@/components/admin/StatusPill";
import { Spinner } from "@/components/admin/ActionKit";
import { ui } from "@/components/admin/ui";
import { useAL } from "./AppearanceLabels";
import { updateSkinStepAction } from "./actions";
import { askToValidateMajor } from "./skinEvents";
import { planUpdateAll, type PlanItem, type SkinLine } from "./skinsModel";

type Step = "wait" | "work" | { ok: string } | { error: string };

/**
 * "Update all": a window that shows what will happen BEFORE it happens (R24): the skins that go together with their versions (from → to), and the major updates, which are
 * never included and are listed "to validate one by one" (each with its button). Then one line per skin: waiting, in progress, done, or why it was not updated. The skins are
 * updated one after the other with the same function as the "Update" button (`skins.update`); a failure changes nothing for that skin and never stops the next ones.
 */
export function UpdateAllDialog({ lines, onClose, initial }: { lines: readonly SkinLine[]; onClose: (updated: number) => void; initial?: { steps?: Record<string, Step>; phase?: "preview" | "running" | "done" } }) {
  const al = useAL();
  // The plan is frozen when the window opens: the rows change under it while the updates run.
  const plan = useMemo(() => planUpdateAll(lines), []);   // eslint-disable-line react-hooks/exhaustive-deps -- frozen on purpose
  const [phase, setPhase] = useState<"preview" | "running" | "done">(initial?.phase ?? "preview");
  const [steps, setSteps] = useState<Record<string, Step>>(initial?.steps ?? {});
  const updated = useRef(0);
  const set = (id: string, step: Step) => setSteps((s) => ({ ...s, [id]: step }));

  const go = async () => {
    setPhase("running");
    setSteps(Object.fromEntries(plan.auto.map((i) => [i.id, "wait" as Step])));
    for (const item of plan.auto) {
      set(item.id, "work");
      try {
        const r = await updateSkinStepAction(item.id);
        if (r.ok) { updated.current++; set(item.id, { ok: r.version }); } else set(item.id, { error: r.error });
      } catch { set(item.id, { error: al("appearance.all.network") }); }
    }
    setPhase("done");
  };
  const failed = Object.values(steps).filter((s) => typeof s === "object" && "error" in s).length;
  const finished = Object.values(steps).filter((s) => typeof s === "object" && "ok" in s).length;
  const doneCount = finished + failed;

  const footer = phase === "done"
    ? <button type="button" className={`${ui.btnPrimary} min-h-11`} onClick={() => onClose(updated.current)}>{al("modal.close")}</button>
    : plan.auto.length > 0
      ? <PendingButton type="button" variant="primary" pending={phase === "running"} pendingLabel={al("appearance.all.progress", { done: doneCount, total: plan.auto.length })} onClick={go} testid="update-all-go">{al("appearance.update.do")}</PendingButton>
      : undefined;
  const summary = phase === "done" ? (failed ? al("appearance.all.summary", { ok: finished, ko: failed }) : al("appearance.all.summaryOk", { ok: finished })) : "";

  const row = (i: PlanItem, tail: React.ReactNode) => (
    <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5" data-testid={`update-row-${i.id}`}>
      <span className="min-w-0 basis-full truncate font-medium sm:flex-1 sm:basis-0" title={i.name}>{i.name}</span>
      <Badge tone={i.kind === "overlay" ? "info" : "accent"}>{al(`appearance.type.${i.kind}`)}</Badge>
      <span className="shrink-0 text-sm text-muted">{i.from} → {i.to}</span>
      <span className="flex min-h-6 shrink-0 items-center text-sm">{tail}</span>
    </li>
  );
  const tailOf = (s: Step | undefined) => {
    if (s === undefined) return null;
    if (s === "wait") return <span className="text-muted">{al("appearance.all.wait")}</span>;
    if (s === "work") return <span className="inline-flex items-center gap-1.5"><Spinner />{al("appearance.update.doing")}</span>;
    if ("ok" in s) return <span className="font-medium text-ok-text"><span aria-hidden="true">✓ </span>{al("appearance.all.done")}</span>;
    return <span className="font-medium text-danger-text"><span aria-hidden="true">⚠ </span>{al("appearance.all.failed")} {s.error}</span>;
  };

  return (
    <ModalWindow size="form" title={al("appearance.bar.updateAll")} closeLabel={al("modal.close")} testid="update-all" footer={footer}
      onClose={() => { if (phase !== "running") onClose(updated.current); }}>
      <div className="flex flex-col gap-5">
        {plan.auto.length > 0 && (
          <section className="space-y-1" aria-labelledby="all-auto">
            {plan.manual.length > 0 && <h3 id="all-auto" className="text-sm font-semibold">{al("appearance.all.auto")}</h3>}
            <ul className="divide-y divide-line" aria-live="polite" data-testid="update-all-list">{plan.auto.map((i) => row(i, tailOf(steps[i.id])))}</ul>
          </section>
        )}
        {plan.manual.length > 0 && (
          <section className="space-y-1" aria-labelledby="all-manual">
            <h3 id="all-manual" className="text-sm font-semibold">{al("appearance.all.manual")}</h3>
            <ul className="divide-y divide-line" data-testid="update-all-manual">
              {plan.manual.map((i) => row(i, (
                <span className="inline-flex items-center gap-2">
                  <StatusPill tone="warn">{al("appearance.state.majorShort")}</StatusPill>
                  <button type="button" className={`${ui.btn} min-h-11`} disabled={phase === "running"} onClick={() => { onClose(updated.current); askToValidateMajor(i.id); }}>{al("appearance.all.validate")}</button>
                </span>
              )))}
            </ul>
          </section>
        )}
        <p role="status" aria-live="polite" className="text-sm font-medium empty:hidden" data-testid="update-all-summary">{summary}</p>
      </div>
    </ModalWindow>
  );
}
