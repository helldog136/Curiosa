"use client";

import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent } from "react";

/** Width, in px, of the fade drawn on an edge that still hides tabs: the current tab is brought out of this zone. */
export const TAB_FADE_PX = 60;
/** Width, in px, of the clear end of that zone, where the arrow sits (the last tab cut by the edge is fully faded there). */
export const TAB_CLEAR_PX = 28;

/**
 * Pure: the scroll position that shows `tab` whole and outside the fade zones, or `null` when it already is. Positions are viewport coordinates
 * (getBoundingClientRect); `scrollLeft` is the current position of the row. The left zone only exists once the row has been scrolled.
 */
export function revealScrollLeft(row: { left: number; right: number; scrollLeft: number }, tab: { left: number; right: number }, fade = TAB_FADE_PX): number | null {
  const leftEdge = row.scrollLeft > 0 ? fade : 0;
  if (tab.left - row.left < leftEdge) return Math.max(0, row.scrollLeft + (tab.left - row.left) - leftEdge);
  if (tab.right > row.right - fade) return row.scrollLeft + (tab.right - (row.right - fade));
  return null;
}

/**
 * One scrolling row of tabs, shared by every tab bar of the admin that can hold more tabs than the width allows (page of a module, site settings):
 *  - a single line that scrolls sideways (the page itself never does), no scrollbar, no label cut by "…", every tab keeps its size;
 *  - on the edge where tabs are still hidden: a fade and an arrow (for the mouse, which has no swipe and no scrollbar here); both go away at the end
 *    of the run, and neither is drawn when everything fits;
 *  - the current tab (`aria-selected="true"` or `aria-current="page"` inside) is brought into view on load and each time `activeKey` changes, and so is
 *    the tab that takes the keyboard focus.
 * The tabs themselves stay the caller's (buttons, links); the page keeps the keyboard behaviour of its own tab bar. The arrows are pointer-only
 * (`aria-hidden`, out of the tab order): the keyboard and screen readers reach every tab through the tabs themselves.
 */
export function TabScroller({ activeKey, className = "", children }: { activeKey: string; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ left: false, right: false });

  const reveal = (tab: Element | null | undefined) => {
    const row = ref.current;
    if (!row || !tab) return;
    const r = row.getBoundingClientRect();
    const to = revealScrollLeft({ left: r.left, right: r.right, scrollLeft: row.scrollLeft }, tab.getBoundingClientRect());
    if (to !== null) row.scrollTo({ left: to, behavior: "auto" });
  };

  useLayoutEffect(() => {
    reveal(ref.current?.querySelector('[aria-selected="true"], [aria-current="page"]'));
  }, [activeKey]);

  useEffect(() => {
    const row = ref.current;
    if (!row) return;
    const update = () => {
      const next = { left: row.scrollLeft > 1, right: row.scrollLeft + row.clientWidth < row.scrollWidth - 1 };
      setFade((f) => (f.left === next.left && f.right === next.right ? f : next));
    };
    update();
    row.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(row);
    for (const child of Array.from(row.children)) observer?.observe(child);
    return () => { row.removeEventListener("scroll", update); window.removeEventListener("resize", update); observer?.disconnect(); };
  }, []);

  const page = (dir: -1 | 1) => {
    const row = ref.current;
    if (!row) return;
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    row.scrollBy({ left: dir * Math.round(row.clientWidth * 0.75), behavior: calm ? "auto" : "smooth" });
  };

  const zone = `${TAB_FADE_PX}px`, clear = `${TAB_CLEAR_PX}px`;
  const mask = fade.left || fade.right
    ? `linear-gradient(to right, ${fade.left ? `transparent ${clear}, black ${zone}` : "black"}, ${fade.right ? `black calc(100% - ${zone}), transparent calc(100% - ${clear})` : "black"})`
    : undefined;
  const arrow = (dir: -1 | 1) => (
    <button type="button" tabIndex={-1} aria-hidden data-tabs-arrow={dir < 0 ? "left" : "right"} onClick={() => page(dir)}
      className={`absolute inset-y-0 flex w-11 items-center text-muted hover:text-fg ${dir < 0 ? "left-0 justify-start pl-1" : "right-0 justify-end pr-1"}`}>
      <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={dir < 0 ? "M10 3 5 8l5 5" : "M6 3l5 5-5 5"} /></svg>
    </button>
  );
  return (
    <div className="relative -mb-px">
      <div ref={ref} data-tabs-scroller="" data-fade-left={fade.left ? "1" : undefined} data-fade-right={fade.right ? "1" : undefined}
        onFocus={(e: FocusEvent<HTMLDivElement>) => reveal((e.target as HTMLElement).closest('[role="tab"], a, button'))}
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
        className={`overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${className}`}>
        {children}
      </div>
      {fade.left && arrow(-1)}
      {fade.right && arrow(1)}
    </div>
  );
}
