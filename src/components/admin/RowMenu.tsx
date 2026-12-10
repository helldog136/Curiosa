"use client";

import { useCallback, useEffect, useRef } from "react";
import { ActionStatus, ActionStatusScope, useActionStatus } from "./ActionStatus";
import type { ActionStatusValue } from "./actionStatus";

/**
 * Small "⋯" menu of a row: a native button (<details>), so it works with a keyboard and a finger without anything more; Escape or a click elsewhere
 * closes it (focus then goes back to the button). The content (forms, links) is prepared on the server. The button looks 40 x 40 px; its hit area
 * is 44 x 44 px at every width (`tap-area`, T-072), with or without the `touch` key of the table.
 * (T-073) The entries that run an action (`ActionButton`, `RowMenuItem`) write their answer in ONE status line beside the button (`ActionStatusScope`): it stays
 * when the entry that was clicked goes away with the change (not when the whole row goes away: then only a refusal is written), and a success closes the menu.
 */
export function RowMenu({ label, children }: { label: string; children: React.ReactNode }) {
  const box = useRef<HTMLDetailsElement>(null);
  const line = useActionStatus();
  const { show: showLine } = line;
  const show = useCallback((value: ActionStatusValue) => {
    showLine(value);
    if (value?.tone === "ok" && box.current?.open) { box.current.open = false; box.current.querySelector("summary")?.focus(); }
  }, [showLine]);
  useEffect(() => {
    const close = (e: Event) => {
      const el = box.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent) { if (e.key === "Escape") { el.open = false; el.querySelector("summary")?.focus(); } }
      else if (!el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", close);
    return () => { document.removeEventListener("keydown", close); document.removeEventListener("pointerdown", close); };
  }, []);
  return (
    <span className="inline-flex items-center">
      <ActionStatus status={line.status} testid="row-menu-status" small className="mr-2 max-w-56 text-right" />
      <details ref={box} className="relative" data-testid="row-menu">
        <summary aria-label={label} title={label} className="tap-area flex h-10 w-10 cursor-pointer list-none items-center justify-center rounded-xl border border-line bg-surface text-lg leading-none text-muted transition-colors hover:border-accent hover:text-accent [&::-webkit-details-marker]:hidden"><span aria-hidden>⋯</span></summary>
        <div className="absolute right-0 z-20 mt-1 w-60 overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-lg"><ActionStatusScope show={show}>{children}</ActionStatusScope></div>
      </details>
    </span>
  );
}
