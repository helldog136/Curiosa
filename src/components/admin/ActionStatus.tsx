"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { statusLifetime, STATUS_OK_MS, type ActionStatusValue } from "./actionStatus";

/**
 * ACTION STATUS (R23, T-073): the answer of an admin action, written next to the button that was clicked, never in a corner of the screen.
 *   - `ActionStatus`      the line itself: a `role="status"` region (`aria-live="polite"`) that is ALWAYS in the page, empty at rest, so a screen reader announces
 *                         what is written in it later (a region added at the same time as its text is often not read). A shape goes before the words (✓ or ⚠):
 *                         the colour is never the only sign (R28). No reassurance, no "all is well" sentence (R32, R33): only what the action answered.
 *   - `useActionStatus`   its state: a success fades after a few seconds (the page already shows the result), a problem stays until the next action.
 *   - `ActionStatusScope` lets the buttons inside a block (the "⋯" menu of a row) write in ONE line of that block: the line stays when the button that was clicked
 *                         goes away (an "Unlock" entry disappears once the account is unlocked). It goes with its block: when the whole row is removed
 *                         (an account deleted), the row's disappearance is the answer and only a refusal is written.
 * Problems are announced by the same POLITE region (not `role="alert"`): the answer comes right after the click, nothing else is announced in between.
 */
export function ActionStatus({ status, small = false, className = "", testid = "action-status" }: { status: ActionStatusValue; /** Smaller text (a row of a list). */ small?: boolean; className?: string; testid?: string }) {
  // Empty, the line is a bare inline element (no class): no box, no margin, nothing to see, but it is in the page and in the accessibility tree.
  return (
    <span role="status" aria-live="polite" aria-atomic="true" data-testid={testid} data-tone={status?.tone}
      className={status ? `${small ? "text-xs" : "text-sm"} ${status.tone === "error" ? "font-medium text-danger-text" : "text-ok-text"} ${className}` : undefined}>
      {status ? <><span aria-hidden="true">{status.tone === "error" ? "⚠ " : "✓ "}</span>{status.text}</> : null}
    </span>
  );
}

/** The state of a status line. `okMs`: how long a success stays (`null`: until the next action). */
export function useActionStatus(okMs: number | null = STATUS_OK_MS) {
  const [status, setStatus] = useState<ActionStatusValue>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((value: ActionStatusValue) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setStatus(value);
    const life = statusLifetime(value, okMs);
    if (life !== null) timer.current = setTimeout(() => setStatus(null), life);
  }, [okMs]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return { status, show };
}

type Sink = { show: (value: ActionStatusValue) => void };
const Scope = createContext<Sink | null>(null);

/** The buttons inside write in the status line of this block instead of their own. */
export function ActionStatusScope({ show, children }: { /** Stable (the `show` of `useActionStatus`). */ show: (value: ActionStatusValue) => void; children: React.ReactNode }) {
  const value = useMemo<Sink>(() => ({ show }), [show]);
  return <Scope.Provider value={value}>{children}</Scope.Provider>;
}

/** The status line of the enclosing block, if any. */
export function useStatusScope(): Sink | null {
  return useContext(Scope);
}
