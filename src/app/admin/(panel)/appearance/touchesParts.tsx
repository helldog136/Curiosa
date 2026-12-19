"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { ActionForm } from "@/components/admin/ActionForm";
import type { ActionState } from "@/components/admin/ActionForm";
import type { FloatingLabels } from "@/components/admin/floating";
import { probableIllegibility } from "@/core/skins/readability";
import { usePulse } from "@/components/admin/usePulse";
import { ui } from "@/components/admin/ui";
import { useAL } from "./AppearanceLabels";
import type { Values } from "./ColorSection";

import { TOUCHES_FORM_ID } from "./touchesIds";

/**
 * What the short path and the colour group say to each other. The accent colour is ONE field (the short path asks it, R6); the palettes, the background and the
 * other colours live in the folded "Colors" group, which reports its set (and the mode choice) here and receives the accent chosen in the short path.
 */
type Bridge = {
  palette: "single" | "both";
  single: Values;
  report: (palette: "single" | "both", single: Values) => void;
  push: { accent: string; n: number };
  pushAccent: (accent: string) => void;
};
const BridgeCtx = createContext<Bridge | null>(null);
export const useColorsBridge = () => useContext(BridgeCtx);

export function ColorsBridgeProvider({ palette, single, children }: { palette: "single" | "both"; single: Values; children: React.ReactNode }) {
  const [state, setState] = useState({ palette, single });
  const [push, setPush] = useState({ accent: single.accent, n: 0 });
  const report = useCallback((p: "single" | "both", v: Values) => {
    setState((s) => (s.palette === p && JSON.stringify(s.single) === JSON.stringify(v) ? s : { palette: p, single: v }));
  }, []);
  const pushAccent = useCallback((accent: string) => {
    setState((s) => ({ ...s, single: { ...s.single, accent } }));
    setPush((x) => ({ accent, n: x.n + 1 }));
  }, []);
  const value = useMemo<Bridge>(() => ({ palette: state.palette, single: state.single, report, push, pushAccent }), [state, report, push, pushAccent]);
  return <BridgeCtx.Provider value={value}>{children}</BridgeCtx.Provider>;
}

/** The accent colour on the short path. Only in "one mode" (with two modes of colours each mode has its own accent, in the "Colors" group). */
export function AccentQuick({ label, skinAccent, mode, locale }: { label: string; skinAccent?: string; mode: "light" | "dark" | null | undefined; locale: "fr" | "en" }) {
  const al = useAL();
  const bridge = useColorsBridge();
  if (!bridge || bridge.palette !== "single") return null;
  const v = bridge.single;
  const tips = probableIllegibility({ background: v.background, accent: v.accent, accent2: v.accent2 || undefined, surface: v.surface || undefined, text: v.text || undefined }, mode ?? null).filter((i) => i.field === "accent");
  const changed = skinAccent !== undefined && v.accent.toLowerCase() !== skinAccent.toLowerCase();
  return (
    <div className="block text-sm" data-testid="accent-quick">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor="accent-color" className={ui.label}>{label}</label>
        {changed && <button type="button" data-testid="reset-accent" onClick={() => bridge.pushAccent(skinAccent!)} className="inline-flex min-h-11 items-center text-sm text-muted hover:text-fg hover:underline">{al("appearance.resetField")}<span className="sr-only"> — {label}</span></button>}
      </div>
      <div className="flex items-center gap-3"><div className="w-28 shrink-0"><input id="accent-color" name="accent" form={TOUCHES_FORM_ID} type="color" value={v.accent} onChange={(e) => bridge.pushAccent(e.target.value)} className={ui.colorInput} /></div><code data-testid="accent-hex" className="text-sm text-muted">{v.accent}</code></div>
      {tips.length > 0 && <ul role="status" data-testid="warn-accent" className="mt-1.5 space-y-1 rounded-xl border border-line bg-surface px-3 py-2 text-[13px] leading-5">{tips.map((i) => <li key={`${i.pair}-${i.field}`}>{i.advice[locale]}</li>)}</ul>}
    </div>
  );
}

/** One pulse, on the card of the short path, when the adjustments are saved (the written "Saved" stays in the sticky bar). */
type Saved = { ref: React.RefObject<HTMLElement | null>; pulse: () => void };
const SavedCtx = createContext<Saved | null>(null);
export function SavedPulseProvider({ children }: { children: React.ReactNode }) {
  const { ref, pulse } = usePulse<HTMLElement>();
  const value = useMemo<Saved>(() => ({ ref, pulse }), [ref, pulse]);
  return <SavedCtx.Provider value={value}>{children}</SavedCtx.Provider>;
}

/** The short path: the two things most people change (the text font and the accent colour), always visible. */
export function QuickCard({ children }: { children: React.ReactNode }) {
  const saved = useContext(SavedCtx);
  return <section ref={saved?.ref as React.RefObject<HTMLElement>} aria-labelledby="touch-quick" data-testid="quick-card" className={`${ui.card} motion-pulse space-y-4`}>{children}</section>;
}

/** The "Adjustments" form: ONE sticky bar (Save / Cancel) with ONE main button, and a pulse on the short path once saved. */
export function TouchesForm({ action, floating, submitLabel, pendingLabel, children }: {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>; floating: FloatingLabels; submitLabel: string; pendingLabel: string; children: React.ReactNode;
}) {
  const saved = useContext(SavedCtx);
  return (
    <ActionForm id={TOUCHES_FORM_ID} action={action} floating={floating} submitLabel={submitLabel} pendingLabel={pendingLabel} className="space-y-4" onSaved={saved?.pulse}>
      {children}
    </ActionForm>
  );
}
