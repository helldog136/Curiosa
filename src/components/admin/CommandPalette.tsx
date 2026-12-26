"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { ModalWindow } from "./ModalWindow";
import { MenuIcon } from "./MenuIcon";
import { isPaletteShortcut, paletteBlockedByWindow, type PaletteItem } from "./paletteModel";
import { confirmLeave } from "./leaveGuard";
import { PaletteBody, type PaletteLabels } from "./PaletteBody";

/**
 * « Go to… » (T-074): a button in the header of the administration and the Ctrl+K / ⌘K shortcut open a window above the page (ModalWindow: focus kept inside and
 * given back to the opener, Esc, the page behind inert and still) with every page this person may open. The list comes from the server, already filtered by
 * rights (src/core/adminPalette.ts, R35): the browser never receives a page it may not open.
 */
export function CommandPalette({ items, labels }: { items: readonly PaletteItem[]; labels: PaletteLabels }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!isPaletteShortcut(e) || e.defaultPrevented) return;
      // Another window is open above the page (a confirmation box, an edit window): it alone answers the keyboard; the palette never opens above it.
      if (paletteBlockedByWindow(document)) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  // Unsaved changes: the same question as a link click (leaveGuard.ts); « Cancel » keeps the page and the palette as they are.
  const pick = (href: string) => {
    if (!confirmLeave(href, labels.leave)) return;
    setOpen(false);
    router.push(href);
  };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title={labels.shortcut} aria-keyshortcuts="Control+K Meta+K" aria-haspopup="dialog"
        className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-line bg-surface px-3 text-sm font-medium shadow-sm hover:border-accent hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent group-has-[[data-search-open]]/row:justify-center group-has-[[data-search-open]]/row:px-0"
        data-testid="palette-open">
        {/* An arrow, not a magnifier: the magnifier next to it is the settings search. In the sidebar row (MobileMenu), while that search field is open, only the icon stays; the name stays for screen readers. */}
        <MenuIcon name="goto" className="size-4" /><span className="group-has-[[data-search-open]]/row:sr-only">{labels.open}</span>
      </button>
      {/* Drawn at the root of the page (never inside the sidebar that holds the button), so that only the window stays alive while it is open. */}
      {open && createPortal(
        <ModalWindow title={labels.open} closeLabel={labels.close} onClose={() => setOpen(false)} size="form" testid="palette-window">
          <PaletteBody items={items} labels={labels} onPick={pick} />
        </ModalWindow>,
        document.body,
      )}
    </>
  );
}
