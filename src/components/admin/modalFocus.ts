/**
 * Keyboard and screen reader behaviour of a modal window, in plain DOM (no React, no dependency), shared by `ModalWindow`, the confirmation box (`askConfirm`) and
 * the native `<dialog>` boxes. The way of doing follows the usual dialog primitives: the focus enters the window, Tab and Shift+Tab loop inside it, Esc closes the
 * top window only, the rest of the page is inert (neither focusable nor read by a screen reader) and does not scroll, and on closing the focus returns to the
 * element that opened the window.
 *
 * A window marks the element that should take the focus when it opens with `data-initial-focus` (a destructive confirmation marks "Cancel"); without it the
 * focus goes to the panel itself, never to the first button.
 */

export const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, iframe, audio[controls], video[controls], [contenteditable]:not([contenteditable="false"]), [tabindex]:not([tabindex="-1"])';
/** The attribute that names the element focused when a window opens. */
export const INITIAL_FOCUS = "data-initial-focus";

/**
 * The elements Tab can reach inside `root`, in order: enabled, rendered (not in a closed `<details>`, not `display: none`), not inert, not `tabindex="-1"`, and
 * for a group of radio buttons only the one Tab stops on (the checked one, else the first).
 */
export function tabbables(root: HTMLElement): HTMLElement[] {
  const active = root.ownerDocument.activeElement;
  const seen = new Set<string>();
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => {
    if (n.getAttribute("tabindex") === "-1" || n.closest("[inert]") || (n.getClientRects().length === 0 && n !== active)) return false;
    if (!(n instanceof HTMLInputElement) || n.type !== "radio" || !n.name) return true;
    const group = `${n.form ? "f" : "d"}:${n.name}`;
    if (seen.has(group)) return false;
    const checked = [...root.querySelectorAll<HTMLInputElement>("input[type=radio]")].find((r) => r.name === n.name && r.form === n.form && r.checked);
    if (checked && checked !== n) return false;
    seen.add(group);
    return true;
  });
}

/**
 * Keeps Tab inside `root`: from the last element (or the panel itself with Shift+Tab) it goes round to the other end, and a focus found outside comes back to the
 * first element. Between two inner elements the browser moves the focus as usual. Returns true when it moved the focus itself.
 */
export function loopTab(e: KeyboardEvent, root: HTMLElement): boolean {
  // `defaultPrevented`: a box nested in another one already moved the focus; the outer one does nothing more.
  if (e.key !== "Tab" || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return false;
  const items = tabbables(root);
  const active = root.ownerDocument.activeElement;
  if (!items.length) { e.preventDefault(); root.focus(); return true; }
  const first = items[0]!, last = items[items.length - 1]!;
  let next: HTMLElement | null = null;
  if (!root.contains(active)) next = e.shiftKey ? last : first;
  else if (e.shiftKey && (active === first || active === root)) next = last;
  else if (!e.shiftKey && active === last) next = first;
  if (!next) return false;
  e.preventDefault();
  next.focus();
  return true;
}

/** Elements never made inert: they must keep speaking or working while a window is open (live regions, the route announcer, other open boxes). */
const KEEP = "script, style, template, link, meta, [aria-live], next-route-announcer, dialog[open]";

/**
 * Makes everything outside `keep` inert: the siblings of `keep` and of each of its ancestors up to `<body>`. Elements that were already inert are left alone, and
 * the returned function gives back exactly what was changed (so windows opened one above the other undo their own work, last first).
 */
export function hideOutside(keep: Element): () => void {
  const changed: Element[] = [];
  const body = keep.ownerDocument.body;
  for (let node: Element | null = keep; node && node !== body && node.parentElement; node = node.parentElement) {
    for (const sibling of node.parentElement.children) {
      if (sibling === node || sibling.hasAttribute("inert") || sibling.matches(KEEP)) continue;
      sibling.setAttribute("inert", "");
      changed.push(sibling);
    }
  }
  return () => { for (const el of changed) el.removeAttribute("inert"); };
}

/** Scroll locks held per document: how many windows hold one, and the `overflow` the page had before the first. */
const scrollLocks = new WeakMap<Document, { count: number; previous: string }>();

/**
 * The page behind no longer scrolls; the returned function releases this lock (a second call does nothing). Locks are counted: the page scrolls again only when
 * the last open window lets go, whatever the order in which the windows close (a window below closed before the one above keeps the page still).
 */
export function lockScroll(doc: Document = document): () => void {
  const held = scrollLocks.get(doc) ?? { count: 0, previous: doc.body.style.overflow };
  held.count++;
  scrollLocks.set(doc, held);
  doc.body.style.overflow = "hidden";
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--held.count > 0) return;
    scrollLocks.delete(doc);
    doc.body.style.overflow = held.previous;
  };
}

/** Where the focus goes when a window opens: the element marked `data-initial-focus` when there is one (and it can take the focus), else the panel. */
export function initialFocusTarget(panel: HTMLElement): HTMLElement {
  const marked = panel.querySelector<HTMLElement>(`[${INITIAL_FOCUS}]`);
  return marked && !marked.matches(":disabled") && marked.getClientRects().length > 0 ? marked : panel;
}

/** Can the focus land on `el` and be seen there: in the page, rendered, not inert, not disabled, and not in a window that is closing. */
function canTakeFocus(el: Element | null | undefined, panel: HTMLElement): el is HTMLElement {
  const win = panel.ownerDocument.defaultView ?? window;
  return el instanceof win.HTMLElement && el.isConnected && !panel.contains(el) && !el.closest("[inert]") && !el.matches(":disabled") && el.getClientRects().length > 0;
}

/**
 * Where the focus goes back when a window closes, never `<body>` (a keyboard user would start again from the top of the page):
 * 1. the element that opened it, when it is still in the page;
 * 2. else a link of the page to the address that opened the window (`?edit=…`): the opener drawn again, or the same way in after a save (« Choose » became « Edit »),
 *    and the link the person followed when the window came with a full page load (that load forgot the focus);
 * 3. else the closest container of the opener still in the page, then the main region (`focusBack` lets them take the focus for that moment only).
 */
export function focusTarget(panel: HTMLElement, opener: HTMLElement | null, trail: readonly Element[], openedAt: string): HTMLElement | null {
  const doc = panel.ownerDocument;
  if (canTakeFocus(opener, panel)) return opener;
  const same = [...doc.querySelectorAll<HTMLAnchorElement>("a[href]")].find((a) => a.href === openedAt && canTakeFocus(a, panel));
  if (same) return same;
  for (const box of [...trail, doc.querySelector("main"), doc.getElementById("main-content")]) {
    if (!box || box === doc.body || box === doc.documentElement || !canTakeFocus(box, panel)) continue;
    return box;
  }
  return null;
}

/**
 * Puts the focus on `el`. A container that cannot take the focus by itself (no `tabindex`, not a control) gets `tabindex="-1"` only while it holds it: the attribute
 * goes as soon as the focus leaves, so no ring shows on it later, a click does not focus it and the tab order never changes. A `tabindex` it already had is left alone.
 */
export function focusBack(el: HTMLElement | null): void {
  if (!el) return;
  if (el.matches(FOCUSABLE) || el.hasAttribute("tabindex")) { el.focus(); return; }
  el.setAttribute("tabindex", "-1");
  const doc = el.ownerDocument;
  const release = () => {
    // The whole window lost the focus (another tab, another app): the element still holds it and gets it back on return, so it keeps the attribute until then.
    if (doc.activeElement === el) return;
    el.removeEventListener("blur", release);
    if (el.getAttribute("tabindex") === "-1") el.removeAttribute("tabindex");
  };
  el.addEventListener("blur", release);
  el.focus();
  if (doc.activeElement !== el) release();
}

/** Open windows, the last one on top: a window opened above another one alone answers the keyboard. */
const openWindows: symbol[] = [];

/**
 * Everything a modal window does while it is open. Call it once the panel is in the page; the returned function undoes it all, then gives the focus back to the
 * opener (after the page is no longer inert, otherwise the focus could not land there).
 */
export function openModal(panel: HTMLElement, { onEscape }: { onEscape: () => void }): () => void {
  const doc = panel.ownerDocument;
  const win = doc.defaultView ?? window;
  const opener = doc.activeElement instanceof win.HTMLElement && doc.activeElement !== doc.body ? doc.activeElement : null;
  // What helps find the way back if the opener is gone by then (redrawn by a save, or never known after a full page load): its containers and the address.
  const trail: Element[] = [];
  for (let n = opener?.parentElement ?? null; n && n !== doc.body; n = n.parentElement) trail.push(n);
  const openedAt = win.location.href;
  const unlock = lockScroll(doc);
  const show = hideOutside(panel);
  initialFocusTarget(panel).focus();
  const me = Symbol("window");
  openWindows.push(me);
  const key = (e: KeyboardEvent) => {
    if (openWindows[openWindows.length - 1] !== me) return;
    // A confirmation box is open above: it answers Esc and Tab by itself.
    if (doc.querySelector("dialog[open]")) return;
    if (e.key === "Escape") { e.preventDefault(); onEscape(); return; }
    loopTab(e, panel);
  };
  win.addEventListener("keydown", key);
  return () => {
    win.removeEventListener("keydown", key);
    openWindows.splice(openWindows.indexOf(me), 1);
    show();
    unlock();
    // A focus already moved elsewhere by the closing action itself (a window opened in its place, a field focused by the page) is left where it is.
    const now = doc.activeElement;
    if (now && now !== doc.body && now.isConnected && !panel.contains(now)) return;
    focusBack(focusTarget(panel, opener, trail, openedAt));
  };
}
