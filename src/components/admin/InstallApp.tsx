"use client";

import { useEffect, useState } from "react";
import { ui } from "./ui";

export type InstallLabels = { title: string; button: string; ios: [string, string, string] };

/** The event Chromium-based browsers send when the page can be installed (not in the DOM typings). */
type InstallPrompt = Event & { prompt: () => Promise<unknown> };

const isStandalone = (): boolean => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
const isIphone = (): boolean => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/**
 * "Install on this device" (R33): drawn ONLY when there is something to do. Once the app is installed (or the browser cannot install it, or the site is not in https) the
 * card does not exist: no sentence that says all is well. Android and computers: one button that opens the browser's own question. iPhone (no such question exists):
 * the three steps, which are the setup and disappear with it.
 */
export function InstallApp({ labels }: { labels: InstallLabels }) {
  const [mode, setMode] = useState<"none" | "button" | "ios">("none");
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  useEffect(() => {
    if (isStandalone() || !window.isSecureContext) return;
    if (isIphone()) { setMode("ios"); return; }
    const ready = (e: Event) => { e.preventDefault(); setPrompt(e as InstallPrompt); setMode("button"); };
    const done = () => { setPrompt(null); setMode("none"); };
    window.addEventListener("beforeinstallprompt", ready);
    window.addEventListener("appinstalled", done);
    return () => { window.removeEventListener("beforeinstallprompt", ready); window.removeEventListener("appinstalled", done); };
  }, []);
  if (mode === "none") return null;
  return (
    <section id="app" aria-labelledby="app-title" data-testid="install-app" className={`${ui.card} space-y-3`}>
      <h2 id="app-title" className="text-lg font-semibold">{labels.title}</h2>
      {mode === "button" && prompt && (
        <button type="button" className={`${ui.btnPrimary} min-h-11`} data-testid="install-button" onClick={() => { void prompt.prompt(); }}>{labels.button}</button>
      )}
      {mode === "ios" && (
        <>
          <ol className="list-decimal space-y-1 pl-5 text-sm" data-testid="install-ios-steps">{labels.ios.map((step) => <li key={step}>{step}</li>)}</ol>
        </>
      )}
    </section>
  );
}
