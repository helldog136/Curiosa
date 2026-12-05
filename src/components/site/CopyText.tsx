"use client";

import { useState } from "react";

/** Bouton « copier » pour un texte (le texte lui-même est affiché ailleurs). */
/** `touch` (opt-in): a 44 x 44 px minimum target; without it the button is exactly as before. */
export function CopyText({ text, copyLabel, copiedLabel, touch = false }: { text: string; copyLabel: string; copiedLabel: string; touch?: boolean }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Presse-papiers indisponible : le texte reste affiché et sélectionnable.
    }
  }
  return (
    <button type="button" data-skin-part="copy-code" onClick={copy} className={`rounded-chip border-token border-accent/50 px-3 py-1 text-xs text-accent transition-colors hover:bg-accent/10${touch ? " inline-flex min-h-target min-w-target items-center justify-center" : ""}`}>
      {copied ? copiedLabel : copyLabel}
    </button>
  );
}
