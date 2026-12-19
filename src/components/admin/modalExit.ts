/**
 * Exit fade of a window (spec "voile de focus", R38): the veil gets `data-closing`, its opacity goes to 0 over `--dur-fade` x `--dur-exit-k` (globals.css), then `done`
 * runs (the window unmounts). Under reduced motion there is no animation: `done` runs at once. A timer at the 400 ms ceiling covers a missing `animationend`.
 */
export const EXIT_CEILING_MS = 400;

export function leaveWithFade(veil: HTMLElement | null, done: () => void): void {
  const reduce = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!veil || reduce) { done(); return; }
  let finished = false;
  const end = () => { if (finished) return; finished = true; done(); };
  veil.addEventListener("animationend", (e) => { if (e.target === veil) end(); });
  setTimeout(end, EXIT_CEILING_MS);
  veil.setAttribute("data-closing", "");
}
