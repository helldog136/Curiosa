// The « Go to… » palette (T-074): what it shows and how the keyboard moves in it, as plain data and pure functions (no React, no import), so that the server,
// the browser and the tests share one answer. The list itself is decided on the server (src/core/adminPalette.ts): only what this person may open ever reaches
// the browser (R35). This file only filters, groups and moves the active option.

/** The groups of the palette, in display order. */
export const PALETTE_GROUPS = ["pages", "modules"] as const;
export type PaletteGroup = (typeof PALETTE_GROUPS)[number];

/** One destination: a page of the administration this person may open. */
export type PaletteItem = {
  id: string;
  /** What the person reads (the name of the menu entry or of the tab). */
  label: string;
  /** Where it sits, when it is a tab or a page inside a group (« Maintenance », « Live »); searched too. */
  context?: string;
  href: string;
  group: PaletteGroup;
};

/** Lower case, no accents, single spaces: « Équipe » and « equipe » are the same word (R15). */
export const foldPalette = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** The destinations that match the typed text: every word must appear in the label or the context. An empty text keeps everything (the order is kept). */
export function filterPalette(items: readonly PaletteItem[], query: string): PaletteItem[] {
  const words = foldPalette(query).split(" ").filter(Boolean);
  if (words.length === 0) return [...items];
  return items.filter((i) => {
    const hay = foldPalette(`${i.label} ${i.context ?? ""}`);
    return words.every((w) => hay.includes(w));
  });
}

/** The visible destinations by group, in the order of `PALETTE_GROUPS`; a group with nothing to show is left out (no empty heading). */
export function groupPalette(items: readonly PaletteItem[]): { group: PaletteGroup; items: PaletteItem[] }[] {
  return PALETTE_GROUPS.map((group) => ({ group, items: items.filter((i) => i.group === group) })).filter((g) => g.items.length > 0);
}

/** The flat order the arrows walk through: the groups one after the other, as they are drawn. */
export function paletteOrder(items: readonly PaletteItem[]): PaletteItem[] {
  return groupPalette(items).flatMap((g) => g.items);
}

/**
 * The option that becomes active after a key, as in the WAI-ARIA APG combobox pattern (list popup): Down and Up move to the next and previous option and wrap
 * around; Home and End go to the first and the last option (the first of the two behaviours the pattern allows). Null: the key is not one of these (the field
 * keeps it). -1 means no option (an empty list).
 */
export function nextActive(key: string, active: number, count: number): number | null {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) return null;
  if (count <= 0) return -1;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") return active < 0 || active >= count - 1 ? 0 : active + 1;
  return active <= 0 ? count - 1 : active - 1;
}

/** The key that opens the palette: Ctrl+K, or ⌘K on a Mac. Never with Alt or Shift (other shortcuts), never while the key is held down. */
export function isPaletteShortcut(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; repeat?: boolean }): boolean {
  return (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !e.repeat && e.key.toLowerCase() === "k";
}

/** Open windows the palette never opens above: a native box (`<dialog open>`) or a modal window of the administration (ModalWindow, EditDialog). */
export const OPEN_WINDOW = 'dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]';
/** True when another window is open: Ctrl+K then does nothing (the window keeps the keyboard). */
export function paletteBlockedByWindow(doc: Pick<Document, "querySelector">): boolean {
  return doc.querySelector(OPEN_WINDOW) !== null;
}
