"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { ActionForm, type ActionState } from "@/components/admin/ActionForm";
import { ActionStatus, useActionStatus } from "@/components/admin/ActionStatus";
import { STATUS_OK_MS, isFrameworkSignal, statusFromAnswer } from "@/components/admin/actionStatus";
import { PendingButton } from "@/components/admin/PendingButton";
import { useProgressText } from "@/components/admin/ProgressLabels";
import { EditForm, RemoveForm } from "@/components/admin/PrivateAccess";
import { ACCESS_LABEL_KEYS } from "@/components/admin/accessLabelKeys";
import { RowMenu } from "@/components/admin/RowMenu";
import { RowDialog as SharedRowDialog } from "@/components/admin/RowDialog";
import { overlaySkinSampleHref } from "@/core/adminLinks";
import { useAL } from "./AppearanceLabels";
import { BigCheckbox } from "./Controls";
import { PreviewWindow, type PreviewPage } from "./PreviewDialog";
import { chooseSkinAction, removeSkinAction, revertSkinAction, skinCreditsAction, undoSkinAction, updateSkinAction, updateSkinStepAction, type CreditsView } from "./actions";
import { VALIDATE_MAJOR_EVENT } from "./skinEvents";
import { isMajor, primaryOf, type SkinLine } from "./skinsModel";

export type Which = "major" | "access" | "revert" | "remove" | "credits" | "preview";

const MENU = "flex min-h-11 w-full items-center justify-start gap-2 px-4 text-left text-sm hover:bg-bg";
const MENU_DANGER = "mt-2 flex min-h-11 w-full items-center justify-start gap-2 border-t border-line px-4 text-left text-sm font-medium text-red-700 hover:bg-red-500/10";

function RowDialog(props: { open: boolean; title: string; onClose: () => void; children: React.ReactNode }) {
  const al = useAL();
  return <SharedRowDialog {...props} closeLabel={al("modal.close")} />;
}

/**
 * The actions of ONE skin: a single button ("Update" when a new version is on offer, else "Use"; nothing for the skin in use) and a "⋯" menu with the rest (preview,
 * customize, use, previous version, access to the repository, credits, remove). The answer of an action is written beside the buttons (R23): "in progress" in the button
 * from the first tap (R40), then a line that fades; the name of the skin pulses once on success. A removal, which takes the row away, is read in the bar above the table.
 * Each window opens right above the row; the row keeps its height.
 * "Undo" after a change of skin (R23, R3): a quiet button right beside the answer of that change, for as long as the answer stays (6 s). Later, the menu of the skin in
 * use carries "Go back to <the skin before>" (the consequence in its tooltip). Nothing is ever written at the top of the page for it.
 */
export function SkinRowActions({ line, rights, pages, onRemoved, initial }: { line: SkinLine; rights: { install: boolean; choose: boolean }; pages: PreviewPage[]; onRemoved?: (text: string) => void; /** The state the block starts in (render tests and screenshots): which window is open. */ initial?: { open?: Which } }) {
  const al = useAL();
  const p = useProgressText();
  const router = useRouter();
  const [open, setOpen] = useState<Which | null>(initial?.open ?? null);
  const [pending, start] = useTransition();
  const status = useActionStatus();
  const { show } = status;
  const close = useCallback(() => setOpen(null), []);
  const [undoable, setUndoable] = useState(false);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const offerUndo = useCallback(() => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setUndoable(true);
    undoTimer.current = setTimeout(() => setUndoable(false), STATUS_OK_MS);
  }, []);
  useEffect(() => () => { if (undoTimer.current) clearTimeout(undoTimer.current); }, []);
  const kind = primaryOf(line, rights);
  const hasAccess = !!line.repo && !!line.access && line.access.state !== "none";
  const reenter = hasAccess && line.access?.state === "reenter";
  const labels = Object.fromEntries(ACCESS_LABEL_KEYS.map((k) => [k, al(k)]));
  const tip = (u: NonNullable<SkinLine["undo"]>) => (u.kind === "choose" ? al("appearance.undo.tip", { name: u.name }) : al("appearance.undo.tipReset"));
  const choose = (w: Which) => (e: React.MouseEvent<HTMLElement>) => { e.currentTarget.closest("details")?.removeAttribute("open"); setOpen(w); };   // a menu entry closes the menu

  // "Update all" asks the row to open its validation window for a major update.
  useEffect(() => {
    const on = (e: Event) => { if ((e as CustomEvent<string>).detail === line.id) setOpen("major"); };
    window.addEventListener(VALIDATE_MAJOR_EVENT, on);
    return () => window.removeEventListener(VALIDATE_MAJOR_EVENT, on);
  }, [line.id]);

  const run = (job: () => Promise<{ ok?: string; error?: string } | null | undefined>) => {
    show(null); setUndoable(false);
    start(async () => {
      let answer: { ok?: string; error?: string } | null | undefined;
      try { answer = await job(); } catch (error) { if (isFrameworkSignal(error)) throw error; answer = { error: p("network") }; }
      show(statusFromAnswer(answer, { done: p("done"), fixFields: p("fixFields") }));
    });
  };
  const update = () => run(async () => {
    const r = await updateSkinStepAction(line.id);
    return r.ok ? { ok: al("appearance.updatedOk", { version: r.version }) } : { error: r.error };
  });
  const use = () => run(async () => {
    const fd = new FormData(); fd.set("id", line.id);
    const r = await chooseSkinAction(null, fd);
    if (r?.ok) offerUndo();
    return r?.ok ? { ok: al("appearance.row.chosen") } : r;
  });
  const undo = () => run(async () => {
    const fd = new FormData(); fd.set("what", "undo");
    return undoSkinAction(null, fd);
  });
  const majorDone = async (prev: ActionState, fd: FormData): Promise<ActionState> => {
    const r = await updateSkinAction(prev, fd);
    if (r?.ok) { setOpen(null); show({ tone: "ok", text: r.ok }); }
    return r;
  };
  const closeAfter = (done: string, fn: (p: ActionState, f: FormData) => Promise<ActionState>) => async (prev: ActionState, fd: FormData): Promise<ActionState> => {
    const r = await fn(prev, fd);
    if (r?.ok) { setOpen(null); if (done === "removed") onRemoved?.(r.ok); else show({ tone: "ok", text: r.ok }); }
    return r;
  };

  return (
    <div className="flex flex-wrap items-center justify-end gap-2 sm:flex-nowrap" data-actions={line.id}>
      <ActionStatus status={status.status} small className="min-w-24 max-w-56 text-right" testid="row-status" />
      {undoable && status.status?.tone === "ok" && <button type="button" onClick={undo} disabled={pending} data-testid="undo-now" className="inline-flex min-h-11 items-center px-1 text-sm text-muted underline underline-offset-2 hover:text-fg">{al("appearance.undo.button")}</button>}
      {kind === "update" && (
        <PendingButton type="button" variant="btn" pending={pending} pendingLabel={al("appearance.update.doing")} onClick={isMajor(line) ? () => setOpen("major") : update} className="whitespace-nowrap" testid="skin-primary" aria-label={`${al("appearance.update.do")} — ${line.name}`}>{al("appearance.update.do")}</PendingButton>
      )}
      {kind === "use" && (
        <PendingButton type="button" variant="btn" pending={pending} pendingLabel={al("appearance.using.short")} onClick={use} className="whitespace-nowrap" testid="skin-primary" aria-label={`${al("appearance.use")} — ${line.name}`}>{al("appearance.use.short")}</PendingButton>
      )}
      <RowMenu label={al("appearance.manage.menu", { name: line.name })}>
        {line.usable && line.kind === "site" && <button type="button" className={MENU} onClick={choose("preview")}>{al("appearance.preview.open")}</button>}
        {line.usable && line.kind === "overlay" && <a href={overlaySkinSampleHref(line.id)} target="_blank" rel="noopener" className={MENU} data-testid="overlay-preview">{al("appearance.preview.open")}</a>}
        {line.customizeHref && <Link href={line.customizeHref} className={MENU} data-testid="customize-link">{al("appearance.cz.open")}</Link>}
        {kind === "update" && line.kind === "site" && rights.choose && !line.active && line.usable && <button type="button" className={MENU} onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); use(); }}>{al("appearance.use")}</button>}
        {rights.choose && line.active && line.undo && (<>
          <button type="button" className={MENU} data-testid="undo-menu" title={tip(line.undo)} aria-describedby={`undo-tip-${line.id}`} onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); undo(); }}>
            {line.undo.kind === "choose" ? al("appearance.undo.menu", { name: line.undo.name }) : al("appearance.undo.menuReset")}
          </button>
          <span id={`undo-tip-${line.id}`} className="sr-only">{tip(line.undo)}</span>
        </>)}
        {rights.install && line.previousVersion && <button type="button" className={MENU} onClick={choose("revert")}>{al("appearance.revert", { version: line.previousVersion })}</button>}
        {rights.install && hasAccess && <button type="button" className={MENU} onClick={choose("access")}>{al("appearance.manage.access")}</button>}
        {line.origin !== "core" && <button type="button" className={MENU} onClick={choose("credits")}>{al("appearance.credits.menu")}</button>}
        {rights.install && line.origin !== "core" && <button type="button" className={MENU_DANGER} onClick={choose("remove")}>{al("appearance.remove.do")}</button>}
      </RowMenu>

      {line.kind === "site" && <PreviewWindow open={open === "preview"} onClose={close} skinId={line.id} skinName={line.name} bothModes={line.bothModes} pages={pages} canChoose={rights.choose} active={line.active} onChosen={() => { show({ tone: "ok", text: al("appearance.row.chosen") }); offerUndo(); }} />}
      {rights.install && (
        <RowDialog open={open === "major"} title={al("appearance.update.dialog", { name: line.name })} onClose={close}>
          <ActionForm action={majorDone} submitLabel={al("appearance.update.do")} pendingLabel={al("appearance.update.doing")} className="space-y-3">
            <input type="hidden" name="id" value={line.id} />
            <p className="text-sm">{line.version} → {line.update?.target}</p>
            <p role="note" className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">{al("appearance.update.major")}</p>
            <BigCheckbox name="acceptMajor" label={al("appearance.update.acceptMajor")} required />
          </ActionForm>
        </RowDialog>
      )}
      {rights.install && hasAccess && line.repo && line.access && (
        <RowDialog open={open === "access"} title={al("access.edit.title", { repo: line.access.repo ?? line.repo })} onClose={close}>
          {reenter && <p className="text-sm text-muted">{al("access.reenter.why")}</p>}
          <EditForm url={line.repo} state={line.access.state} labels={labels} onChanged={() => { setOpen(null); router.refresh(); }} />
          <div className="border-t border-line pt-3"><RemoveForm url={line.repo} repo={line.access.repo ?? line.repo} labels={labels} onChanged={() => { setOpen(null); router.refresh(); }} /></div>
        </RowDialog>
      )}
      {rights.install && line.previousVersion && (
        <RowDialog open={open === "revert"} title={al("appearance.revert", { version: line.previousVersion })} onClose={close}>
          <ActionForm action={closeAfter("reverted", revertSkinAction)} submitLabel={al("appearance.revert.do")} pendingLabel={al("appearance.reverting")} className="space-y-4">
            <input type="hidden" name="id" value={line.id} />
          </ActionForm>
        </RowDialog>
      )}
      {rights.install && (
        <RowDialog open={open === "remove"} title={al("appearance.remove.title")} onClose={close}>
          <ActionForm action={closeAfter("removed", removeSkinAction)} submitLabel={al("appearance.remove.do")} danger pendingLabel={al("appearance.remove.doing")} className="space-y-4">
            <input type="hidden" name="id" value={line.id} />
            <p className="text-sm">{al("appearance.remove.confirm", { name: line.name })}</p>
            {line.active && <p className="text-sm">{al("appearance.remove.active")}</p>}
            {line.pictures > 0 && <BigCheckbox name="erase" label={al("appearance.cz.removePictures", { count: line.pictures })} />}
          </ActionForm>
        </RowDialog>
      )}
      <RowDialog open={open === "credits"} title={al("appearance.credits.dialog", { name: line.name })} onClose={close}>
        <Credits id={line.id} />
      </RowDialog>
    </div>
  );
}

/** The fonts, images and patterns of a skin and their licenses: read when the window opens. */
function Credits({ id }: { id: string }) {
  const al = useAL();
  const [view, setView] = useState<CreditsView | null>(null);
  useEffect(() => { let live = true; void skinCreditsAction(id).then((r) => { if (live) setView(r); }, () => { if (live) setView({ ok: false, error: al("appearance.credits.failed") }); }); return () => { live = false; }; }, [id]);   // eslint-disable-line react-hooks/exhaustive-deps -- reads once per opening
  if (!view) return <p role="status" className="text-sm text-muted">{al("appearance.credits.loading")}</p>;
  if (!view.ok) return <p role="alert" className="text-sm text-red-700">{view.error}</p>;
  if (!view.credits.length) return <p className="text-sm" data-testid="credits-none">{al("appearance.credits.none")}</p>;
  return (
    <ul className="space-y-1 text-sm" data-testid="credits-list">
      {view.credits.map((c) => <li key={c.file}><span className="font-mono text-[13px]">{c.file}</span> · {c.license ?? "?"}{c.author ? ` · ${c.author}` : ""}{c.source ? <> · <span className="break-all text-muted">{c.source}</span></> : null}</li>)}
    </ul>
  );
}
