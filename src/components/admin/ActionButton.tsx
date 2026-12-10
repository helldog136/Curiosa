"use client";

import { useTransition, type FormEvent } from "react";
import { askConfirm } from "./confirmDialog";
import { PendingButton, type PendingButtonProps } from "./PendingButton";
import { ActionStatus, useActionStatus, useStatusScope } from "./ActionStatus";
import { isFrameworkSignal, statusFromAnswer, type ActionAnswer } from "./actionStatus";
import { useProgressText } from "./ProgressLabels";

/**
 * A single button that runs a server action and SAYS how it went, right where it was clicked (R23, T-073): "in progress" in the button while it works, then the
 * answer of the action in the status line next to it (or in the line of the enclosing block, such as the "⋯" menu of a row: see `ActionStatusScope`).
 * The action returns `ActionState` (`{ ok }` or `{ error }` with the way out); an action that cannot be reached gives the plain "cannot reach the site" sentence.
 * The confirmation, when there is one, is the box in the page (never `window.confirm`).
 */
export function ActionButton({ action, children, variant = "btn", pendingLabel, confirm, confirmLabel, dangerConfirm = false, testid, className = "" }: {
  /** A bound server action: `(prev, formData) => Promise<ActionState>`. */
  action: (prev: null, formData: FormData) => Promise<ActionAnswer>;
  children: React.ReactNode;
  variant?: PendingButtonProps["variant"];
  pendingLabel?: string;
  /** Asks this question first (box in the page). */
  confirm?: string;
  confirmLabel?: string;
  /** The button that confirms the box is red (for what erases). */
  dangerConfirm?: boolean;
  testid?: string;
  className?: string;
}) {
  const p = useProgressText();
  const [pending, start] = useTransition();
  const own = useActionStatus();
  const scope = useStatusScope();
  const show = scope?.show ?? own.show;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const data = new FormData(e.currentTarget);
    if (confirm && !(await askConfirm(confirm, { confirmLabel, danger: dangerConfirm, focusCancel: dangerConfirm }))) return;
    show(null);
    start(async () => {
      let answer: ActionAnswer;
      // The answer is written by the block's line even when this button is gone from the page after the change (it is not read from this button's state).
      try { answer = await action(null, data); } catch (error) { if (isFrameworkSignal(error)) throw error; answer = { error: p("network") }; }
      show(statusFromAnswer(answer, { done: p("done"), fixFields: p("fixFields") }));
    });
  }

  return (
    <form onSubmit={onSubmit} className={scope ? undefined : "inline-flex flex-wrap items-center gap-x-3 gap-y-1"}>
      <PendingButton pending={pending} variant={variant} pendingLabel={pendingLabel} testid={testid} className={className}>{children}</PendingButton>
      {!scope && <ActionStatus status={own.status} />}
    </form>
  );
}
