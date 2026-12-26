"use client";

import { useSyncExternalStore } from "react";

/**
 * What a form that saves by hand (ActionForm with the floating bar) knows about itself, shared with the rest of the page by the id of the form: a status line in
 * the header of the page can say "Saved at 14:02" or "Unsaved changes" without the form having to draw it. Only forms given an `id` publish here.
 *   - `dirty`    the fields differ from what was last saved (or loaded);
 *   - `pending`  a save is going out;
 *   - `savedAt`  when the last save of THIS visit succeeded (epoch ms); `null` before the first one.
 */
export type FormSaveState = { dirty: boolean; pending: boolean; savedAt: number | null };

const REST: FormSaveState = { dirty: false, pending: false, savedAt: null };
const states = new Map<string, FormSaveState>();
const listeners = new Set<() => void>();

export function publishFormState(id: string, patch: Partial<FormSaveState>) {
  const before = states.get(id) ?? REST;
  const next = { ...before, ...patch };
  if (next.dirty === before.dirty && next.pending === before.pending && next.savedAt === before.savedAt) return;
  states.set(id, next);
  listeners.forEach((l) => l());
}

export function forgetFormState(id: string) {
  if (states.delete(id)) listeners.forEach((l) => l());
}

const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };

/** The state of the form with this `id` (the same object until something changes). */
export function useFormSaveState(id: string): FormSaveState {
  return useSyncExternalStore(subscribe, () => states.get(id) ?? REST, () => REST);
}
