"use client";

import { useState, useSyncExternalStore } from "react";
import { useFormSaveState } from "./formSaveState";

/** The words of the line (the page passes them, already in the language of the administration). `saved` and `savedOn` carry `{time}` (and `{date}`). */
export type FormSaveLabels = { saved: string; savedOn: string; unsaved: string; saving: string };

const never = () => () => {};

/**
 * WHERE A FORM THAT SAVES BY HAND STANDS, written at the top of its page: "Saved at 14:02" (the time of the person, in their time zone), "Unsaved changes", "Saving…".
 * The region is always in the page and empty at rest, so a screen reader announces what is written in it later (the same pattern as `ActionStatus`). A shape goes before
 * the words (✓ or ●): the colour is never the only sign (R28). It says nothing the form does not know: before the first save of the visit it gives the time the page was
 * last saved (`initial`, from the server); the time is written once the page is in the browser, because only the browser knows the time zone of the person.
 */
export function FormSaveStatus({ formId, initial, locale, labels, className = "" }: { formId: string; /** When the page was last saved, before this visit (ISO date). */ initial: string; locale: string; labels: FormSaveLabels; className?: string }) {
  const state = useFormSaveState(formId);
  const inBrowser = useSyncExternalStore(never, () => true, () => false);
  const [now] = useState(() => Date.now());

  let text: string | null = null;
  let tone: "ok" | "warn" | "muted" = "ok";
  let shape = "✓";
  if (state.pending) { text = labels.saving; tone = "muted"; shape = ""; }
  else if (state.dirty) { text = labels.unsaved; tone = "warn"; shape = "●"; }
  else if (inBrowser) {
    const at = new Date(state.savedAt ?? Date.parse(initial));
    if (!Number.isNaN(at.getTime())) {
      const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(at);
      const sameDay = at.toDateString() === new Date(now).toDateString();
      text = sameDay ? labels.saved.replace("{time}", time) : labels.savedOn.replace("{date}", new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(at)).replace("{time}", time);
    }
  }
  const color = tone === "warn" ? "text-warn-text" : tone === "muted" ? "text-muted" : "text-ok-text";
  return (
    <span role="status" aria-live="polite" aria-atomic="true" data-testid="form-save-status" data-state={state.pending ? "saving" : state.dirty ? "unsaved" : text ? "saved" : undefined}
      className={text ? `text-sm font-medium ${color} ${className}` : undefined}>
      {text ? <>{shape && <span aria-hidden="true">{shape} </span>}{text}</> : null}
    </span>
  );
}
