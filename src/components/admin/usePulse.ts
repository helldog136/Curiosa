"use client";

import { useCallback, useEffect, useRef } from "react";

/**
 * SUCCESS PULSE (R38, tokens in globals.css): one pulse, on the element that just received the action, never anywhere else.
 * `pulse(el)` puts `data-pulse` on the element (it needs the `motion-pulse` class) and takes it off when the animation ends; calling it again restarts the pulse
 * without stacking. Only one element pulses at a time: starting a new pulse ends the previous one. With reduced motion the animation does not exist (the CSS
 * lives in a `no-preference` block): the attribute is simply removed after a moment, and the static "Saved" line (`ActionStatus`) is the feedback.
 */
let current: HTMLElement | null = null;

export function pulseElement(el: HTMLElement | null | undefined): void {
  if (!el) return;
  if (current && current !== el) current.removeAttribute("data-pulse");
  current = el;
  el.removeAttribute("data-pulse");
  void el.offsetWidth;   // restart the animation
  el.setAttribute("data-pulse", "");
  const end = () => { el.removeAttribute("data-pulse"); if (current === el) current = null; };
  el.addEventListener("animationend", end, { once: true });
  // Reduced motion (or a hidden tab): no animationend will come.
  setTimeout(end, 600);
}

/** A ref for the element to pulse, and the function that pulses it. */
export function usePulse<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  useEffect(() => () => { if (current === ref.current) current = null; }, []);
  const pulse = useCallback(() => pulseElement(ref.current), []);
  return { ref, pulse };
}
