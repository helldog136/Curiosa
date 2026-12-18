"use client";

import { useLayoutEffect, useRef, useState } from "react";

/** True when a one-line text does not fit its box (the browser cuts it with « … »). */
export function isCut(box: { scrollWidth: number; clientWidth: number }): boolean {
  return box.scrollWidth > box.clientWidth + 1;
}

/**
 * A LONG TEXT ON ONE LINE (R16): cut with « … » when it does not fit, and complete in a tooltip (`title`). While it is cut it also takes the keyboard focus, and the
 * focus shows the whole text in place (it wraps), so the complete name is never reachable with the mouse alone (R28). Screen readers always read the whole text:
 * the cut is visual only. Nothing is cut: no tab stop, no change.
 */
export function CutText({ text, title, className = "", testid }: {
  text: string;
  /** The tooltip, when it says more than the text itself (a connection: the name its application sent). Defaults to the text. */
  title?: string;
  className?: string;
  testid?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => { if (el !== document.activeElement) setCut(isCut(el)); };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);
  return (
    <span ref={ref} title={title ?? text} tabIndex={cut ? 0 : undefined} data-cut={cut || undefined} data-testid={testid}
      className={`block truncate rounded focus-visible:whitespace-normal focus-visible:break-words focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${className}`}>
      {text}
    </span>
  );
}
