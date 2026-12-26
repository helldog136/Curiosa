"use client";

import { useEffect, useRef } from "react";

export type FilterChip = { key: string; href: string; label: string; count: number; current: boolean };

/**
 * (visual audit I8) The filters of a list as a row of links, one of them chosen. The chosen one is NEUTRAL and strong (dark fill, light text, a tick in front: the shape says it
 * as much as the colour), never the colour of the page's main action. Each chip writes its count. The row never wraps: on a narrow screen it scrolls sideways inside its own line
 * (the next chip shows half, which says "more"), and the chosen chip is brought into view when the page opens. At most 10 chips in a group (R19).
 */
export function FilterChips({ label, chips, testid }: { label: string; chips: FilterChip[]; testid?: string }) {
  const row = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = row.current;
    const on = el?.querySelector<HTMLElement>("[aria-current]");
    if (!el || !on) return;
    // Scroll the row itself (never the page) so the chosen chip sits inside it.
    if (on.offsetLeft + on.offsetWidth > el.clientWidth) el.scrollLeft = on.offsetLeft - 8;
  }, [chips]);
  return (
    <nav ref={row} aria-label={label} data-testid={testid} className="relative -my-1 flex min-w-0 gap-1.5 overflow-x-auto py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {chips.map((c) => (
        <a key={c.key} href={c.href} aria-current={c.current ? "true" : undefined} data-state={c.key}
          className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-sm ${c.current ? "border-fg bg-fg font-semibold text-bg" : "border-line-strong bg-surface font-medium hover:border-fg"}`}>
          {c.current && <span aria-hidden="true">✓</span>}{c.label} <span className={c.current ? "opacity-80" : "text-muted"}>{c.count}</span>
        </a>
      ))}
    </nav>
  );
}
