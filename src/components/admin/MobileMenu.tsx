"use client";

import { useEffect, useRef, useState } from "react";
import { ui } from "./ui";
import { MenuIcon } from "./MenuIcon";

const SMALL = "(max-width: 767px)";
const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), summary, [tabindex]:not([tabindex='-1'])";

/**
 * Administration menu. From 768 px the sidebar is sticky: full height, the links scroll inside it, the account block stays at the bottom.
 * On a phone only a bar (site name + « Menu » button) stays at the top, and the menu opens as a sheet under it: Escape closes it and gives the focus back to
 * the button, Tab stays inside the bar and the sheet, the page behind does not scroll. The menu is one markup for both sizes (no second copy of the links).
 */
export function MobileMenu({ brand, menuLabel, search, action, footer, children }: { brand: React.ReactNode; menuLabel: string; /** (T-074) The wide button of the row under the site name, at every width (« Go to… »). */ action?: React.ReactNode; /** The settings and content search: an icon button at the end of the same row that opens into a field in place. */ search?: React.ReactNode; /** The account block, pinned under the links. */ footer?: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const small = window.matchMedia(SMALL);
    // Focus the first link of the sheet (the search field would raise the on-screen keyboard).
    root.current?.querySelector<HTMLElement>("#admin-nav nav a, #admin-nav summary")?.focus();
    const lock = () => { document.body.style.overflow = small.matches ? "hidden" : ""; };
    lock();
    const onKey = (e: KeyboardEvent) => {
      if (!small.matches) return;
      if (e.key === "Escape") { setOpen(false); toggle.current?.focus(); return; }
      if (e.key !== "Tab") return;
      const nodes = [...(root.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((n) => n.offsetParent !== null);
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    small.addEventListener("change", lock);
    return () => { document.removeEventListener("keydown", onKey); small.removeEventListener("change", lock); document.body.style.overflow = ""; };
  }, [open]);

  return (
    // From 768 px the sidebar is FIXED to the window (its own box keeps the 16 rem of room in the row): a sticky one rides up with the page as soon as anything
    // overflows the row by a few pixels, and the account block leaves the bottom of the window. On a phone it stays a sticky header (the wrapper then disappears).
    <div className="max-md:contents md:w-64 md:shrink-0">
    <aside ref={root} className="sticky top-0 z-30 shrink-0 border-b border-line bg-surface md:fixed md:top-0 md:flex md:h-dvh md:w-64 md:flex-col md:border-b-0 md:border-r" data-testid="admin-sidebar">
      <div className="flex min-h-[4.5rem] shrink-0 items-center justify-between gap-3 p-4 pb-3">
        {brand}
        <button ref={toggle} type="button" className={`${ui.btn} min-h-11 md:hidden`} aria-expanded={open} aria-controls="admin-nav" onClick={() => setOpen((o) => !o)}>
          <MenuIcon name={open ? "close" : "menu"} /> {menuLabel}
        </button>
      </div>
      {/* Its own row under the site name (never beside it: the name is never cut), at every width: « Go to… » takes the width, the search is an icon at the end of the row.
          Opened, the search field takes the room and « Go to… » shrinks to its icon (the `data-search-open` mark is read with :has(), no state is shared); the row never grows,
          and it is the anchor of the results that drop down under it. */}
      {(action || search) && (
        <div className="shrink-0 px-4 pb-3" data-testid="admin-sidebar-action">
          <div className="group/row relative flex items-center gap-2">
            {action && <div className="min-w-0 flex-1 group-has-[[data-search-open]]/row:w-11 group-has-[[data-search-open]]/row:flex-none">{action}</div>}
            {search}
          </div>
        </div>
      )}
      <div id="admin-nav" className={`${open ? "flex" : "hidden"} min-h-0 flex-col bg-surface max-md:absolute max-md:inset-x-0 max-md:top-full max-md:z-40 ${action || search ? "max-md:h-[calc(100dvh-8rem)]" : "max-md:h-[calc(100dvh-4.5rem)]"} max-md:border-t max-md:border-line md:flex md:flex-1`}>
        <div data-nav-scroll="" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">{children}</div>
        {footer && <div className="shrink-0 border-t border-line bg-surface px-3 py-2" data-testid="admin-sidebar-account">{footer}</div>}
      </div>
    </aside>
    </div>
  );
}
