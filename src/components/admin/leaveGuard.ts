import { leaveNeedsConfirm } from "./pageTabsModel";

// The question asked before leaving a page with unsaved changes, shared by every way of leaving inside the administration: a click on a link (PageTabs) and
// a navigation started by code (the « Go to… » palette). Closing or reloading the tab is guarded by ActionForm (`beforeunload`).

/** A form whose changes are not saved marks itself `data-dirty="1"` (ActionForm). */
export const DIRTY_FORM = 'form[data-dirty="1"]';

/** True when a form of the page holds changes that are not saved. */
export function hasUnsavedChanges(doc: Document = document): boolean {
  return doc.querySelector(DIRTY_FORM) !== null;
}

/**
 * May the page go to `href` now? Yes when nothing is unsaved or the address stays on this page; otherwise the same question as a link click
 * (`window.confirm(message)`), and the answer decides.
 */
export function confirmLeave(href: string, message: string, win: Window = window): boolean {
  const ask = leaveNeedsConfirm({ href, rawHref: href }, { button: 0, modifier: false }, win.location.href, hasUnsavedChanges(win.document));
  return !ask || win.confirm(message);
}
