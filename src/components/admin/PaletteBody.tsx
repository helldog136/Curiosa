"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { PLAIN_INPUT } from "./managerHints";
import { filterPalette, groupPalette, nextActive, paletteOrder, type PaletteGroup, type PaletteItem } from "./paletteModel";

export type PaletteLabels = {
  /** The button and the title of the window: « Go to… ». */ open: string;
  /** Tooltip of the button: the keyboard shortcut. */ shortcut: string;
  /** Name of the search field. */ search: string;
  /** Example under the field (R11). */ example: string;
  /** Name of the list of results. */ results: string;
  groups: Record<PaletteGroup, string>;
  none: string; clear: string;
  /** « {n} of {total} », announced politely to screen readers. */ count: string;
  close: string;
  /** The question asked before leaving a page with unsaved changes (the same words as a link click). */ leave: string;
};

const fill = (text: string, vars: Record<string, number>) => text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));

/**
 * The search and the list of the palette: the WAI-ARIA APG combobox pattern with a list popup (https://www.w3.org/WAI/ARIA/apg/patterns/combobox/).
 * The field has role combobox, `aria-controls` names the listbox, `aria-expanded` says whether the list is shown, `aria-autocomplete="list"`, and
 * `aria-activedescendant` names the active option: DOM focus never leaves the field. Options have role option and `aria-selected` on the active one; they sit in
 * groups (role group, named by their heading) as the listbox pattern allows. Down and Up move and wrap, Home and End go to the first and last option, Enter opens
 * the active option. Escape belongs to the window around (ModalWindow closes and gives the focus back to the opener). Navigation only: nothing here changes data.
 */
export function PaletteBody({ items, labels, onPick, initialQuery = "" }: { items: readonly PaletteItem[]; labels: PaletteLabels; onPick: (href: string) => void; initialQuery?: string }) {
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const base = useId();
  const listId = `${base}-list`;
  const exampleId = `${base}-example`;
  const shown = useMemo(() => filterPalette(items, query), [items, query]);
  const order = useMemo(() => paletteOrder(shown), [shown]);
  const groups = useMemo(() => groupPalette(shown), [shown]);
  const index = new Map(order.map((item, i) => [item.id, i] as const));
  const current = order.length === 0 ? -1 : Math.min(Math.max(active, 0), order.length - 1);
  const optionId = (i: number) => `${base}-opt-${i}`;
  const expanded = order.length > 0;

  // The active option stays in view while the arrows walk the list (the list scrolls, never the page).
  useEffect(() => {
    if (current < 0) return;
    listRef.current?.querySelector<HTMLElement>(`[id="${optionId(current)}"]`)?.scrollIntoView?.({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      const item = order[current];
      if (item) { e.preventDefault(); onPick(item.href); }
      return;
    }
    const next = nextActive(e.key, current, order.length);
    if (next === null) return;
    e.preventDefault();
    setActive(next);
  };

  return (
    <div className="space-y-3" data-testid="palette">
      <div>
        <label htmlFor={`${base}-input`} className="sr-only">{labels.search}</label>
        <input
          ref={input} id={`${base}-input`} type="text" role="combobox" data-initial-focus=""
          aria-expanded={expanded} aria-controls={listId} aria-autocomplete="list" aria-describedby={exampleId}
          aria-activedescendant={current >= 0 ? optionId(current) : undefined}
          {...PLAIN_INPUT} autoCapitalize="off" spellCheck={false} enterKeyHint="go"
          value={query} placeholder={labels.search}
          onChange={(e) => { setQuery(e.target.value); setActive(0); }}
          onKeyDown={onKey}
          className="w-full rounded-xl border border-line-strong bg-bg px-4 py-3 text-base min-h-11 transition-colors placeholder:text-muted/70 hover:border-accent/50 focus:border-accent"
          data-testid="palette-input"
        />
        <p id={exampleId} className="mt-1.5 text-[13px] leading-5 text-muted">{labels.example}</p>
      </div>
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="palette-count">{fill(labels.count, { n: order.length, total: items.length })}</p>
      {/* The listbox stays in the page when it is empty, so that `aria-controls` always names an element; it is hidden then (aria-expanded is false). */}
      <div ref={listRef} id={listId} role="listbox" aria-label={labels.results} hidden={!expanded} className="max-h-[min(60dvh,28rem)] overflow-y-auto overscroll-contain" data-testid="palette-list">
        {groups.map((g) => {
          const headingId = `${base}-group-${g.group}`;
          return (
            <div key={g.group} role="group" aria-labelledby={headingId} className="pb-2" data-testid={`palette-group-${g.group}`}>
              <div id={headingId} aria-hidden="true" className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted">{labels.groups[g.group]}</div>
              {g.items.map((item) => {
                const i = index.get(item.id) ?? -1;
                const on = i === current;
                return (
                  <div key={item.id} id={optionId(i)} role="option" aria-selected={on}
                    onMouseMove={() => { if (!on) setActive(i); }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onPick(item.href)}
                    data-active={on ? "" : undefined}
                    className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-[15px] ${on ? "bg-accent text-accent-fg" : "text-fg"}`}>
                    <span className="min-w-0 truncate" title={item.label}>{item.label}</span>
                    {item.context && <span className={`shrink-0 text-[13px] ${on ? "text-accent-fg/85" : "text-muted"}`}>{item.context}</span>}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      {!expanded && (
        <div className="flex flex-wrap items-center gap-3 px-1 py-2" data-testid="palette-empty">
          <p className="text-[15px]">{labels.none}</p>
          <button type="button" className="inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-4 text-sm font-medium shadow-sm transition-colors hover:border-accent hover:text-accent"
            onClick={() => { setQuery(""); setActive(0); input.current?.focus(); }} data-testid="palette-clear">{labels.clear}</button>
        </div>
      )}
    </div>
  );
}
