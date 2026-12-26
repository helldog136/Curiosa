"use client";

import { MANAGER_IGNORE } from "./managerHints";
import { useId, useState, useTransition } from "react";
import { HelpTip } from "./HelpTip";
import { ModalWindow } from "./ModalWindow";
import { PendingButton } from "./PendingButton";
import { TRACK, TRACK_OFF, TRACK_ON, TrackCue } from "./Switch";
import { ui } from "./ui";

/** Texts of the switch and of its confirmation window, already translated by the server. */
export type ActAloneLabels = { label: string; help: string; title: string; body: string; password: string; submit: string; cancel: string; close: string; failed: string };
export type ActAloneResult = { on?: boolean; ok?: string; error?: string; errors?: { password?: string } };

/**
 * THE SITE SWITCH "Let personal accesses act without asking" (owner only, off by default; the page decides who sees it and the server action checks the owner again).
 * Turning it OFF is one click and takes effect at once. Turning it ON opens a window that says exactly what changes (everything the site settings tool, the menu
 * and the home page tools change; never the list of what already needs no approval) and asks for the owner's password again: the switch only moves once the server agreed. The state is told by the position,
 * the colour and the shape of the switch (R37), with no sentence beside it.
 */
export function ActAloneSwitch({ initial, labels, change }: { initial: boolean; labels: ActAloneLabels; change: (on: boolean, password?: string) => Promise<ActAloneResult> }) {
  const [on, setOn] = useState(initial);
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const id = useId();

  function toggle() {
    if (pending) return;
    setNote(null);
    if (!on) { setOpen(true); return; }
    start(async () => {
      try {
        const r = await change(false);
        if (r.error) setNote({ tone: "error", text: r.error }); else { setOn(false); if (r.ok) setNote({ tone: "ok", text: r.ok }); }
      } catch { setNote({ tone: "error", text: labels.failed }); }
    });
  }
  const close = () => { setOpen(false); setPassword(""); setProblem(null); };
  function confirm() {
    if (pending || !password) return;
    setProblem(null);
    start(async () => {
      try {
        const r = await change(true, password);
        if (r.errors?.password) { setProblem(r.errors.password); requestAnimationFrame(() => document.getElementById(`${id}-pw`)?.focus()); return; }
        if (r.error) { setProblem(r.error); return; }
        setOn(true);
        close();
        if (r.ok) setNote({ tone: "ok", text: r.ok });
      } catch { setProblem(labels.failed); }
    });
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3" data-testid="act-alone">
      <button type="button" role="switch" aria-checked={on} aria-label={labels.label} aria-haspopup={on ? undefined : "dialog"} aria-busy={pending || undefined} onClick={toggle} data-testid="act-alone-switch"
        className="group inline-flex min-h-11 items-center gap-3 rounded-xl px-1 text-left disabled:cursor-not-allowed aria-busy:cursor-progress">
        <span aria-hidden="true" className={`${TRACK} ${on ? TRACK_ON : TRACK_OFF}`}><TrackCue on={on} /></span>
        <span className="text-[15px] font-medium">{labels.label}</span>
      </button>
      <HelpTip help={labels.help} name={labels.label} always />
      <span role={note?.tone === "error" ? "alert" : "status"} className={`text-sm ${note?.tone === "error" ? "font-medium text-red-700" : "text-emerald-700"}`}>{note ? `${note.tone === "ok" ? "✓" : "⚠"} ${note.text}` : ""}</span>
      {open && (
        <ModalWindow size="form" wrapTitle title={labels.title} closeLabel={labels.close} testid="act-alone-window" onClose={close}
          footer={
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end sm:gap-3">
              <button type="button" onClick={close} data-testid="act-alone-cancel" className="inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-sm text-muted underline-offset-2 hover:text-fg hover:underline">{labels.cancel}</button>
              <PendingButton type="submit" form={`${id}-form`} variant="primary" pending={pending} disabled={!password} testid="act-alone-confirm">{labels.submit}</PendingButton>
            </div>
          }>
          <form id={`${id}-form`} onSubmit={(e) => { e.preventDefault(); confirm(); }} autoComplete="off" {...MANAGER_IGNORE} className="space-y-4">
            <p role="alert" className="whitespace-pre-line rounded-xl border border-danger/40 bg-danger/5 p-3 text-sm font-medium leading-5 text-danger sm:p-4 sm:leading-normal" data-testid="act-alone-body">{labels.body}</p>
            <div>
              <label htmlFor={`${id}-pw`} className={ui.label}>{labels.password}</label>
              <input id={`${id}-pw`} type="password" value={password} onChange={(e) => { setPassword(e.target.value); setProblem(null); }} autoComplete="current-password" required
                aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${id}-err` : undefined} data-testid="act-alone-password" className={ui.input} />
              {problem && <p id={`${id}-err`} role="alert" className="mt-1 text-sm text-danger" data-testid="act-alone-error">{problem}</p>}
            </div>
          </form>
        </ModalWindow>
      )}
    </div>
  );
}
