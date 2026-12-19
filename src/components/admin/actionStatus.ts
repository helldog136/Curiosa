// The answer of an admin action, said next to the button that was clicked (R23, T-073): pure logic, without React, so a test can run it as it is.
// The component that shows it is `ActionStatus.tsx`.

/** What a status line says: a success (`ok`) or a problem with the way out (`error`). `null`: nothing to say. */
export type ActionStatusValue = { tone: "ok" | "error"; text: string } | null;

/** What an action answers (the shape of `ActionState`, without importing a client file). */
export type ActionAnswer = { ok?: string | boolean; error?: string; errors?: Record<string, string> } | null | undefined | void;

/** A success stays this long, then the line empties (the result is already visible in the page). A problem stays until the next action. */
export const STATUS_OK_MS = 6000;

/** The longest text a status line shows: a longer one is cut (a status is a short sentence, never a report). */
export const STATUS_MAX = 240;

const clip = (text: string) => {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > STATUS_MAX ? `${one.slice(0, STATUS_MAX - 1)}…` : one;
};

/**
 * The status line for an answer. A general error wins; field errors (already written under their fields) give `fixFields` ("A field needs fixing"), because the
 * button may be far from the field; a success gives its text, or `done` when the action said nothing. Nothing returned at all is a silent success: `done` too.
 */
export function statusFromAnswer(answer: ActionAnswer, words: { done: string; fixFields: string }): ActionStatusValue {
  if (answer && typeof answer === "object") {
    if (typeof answer.error === "string" && answer.error.trim()) return { tone: "error", text: clip(answer.error) };
    if (answer.errors && Object.keys(answer.errors).length) return { tone: "error", text: clip(words.fixFields) };
    if (typeof answer.ok === "string" && answer.ok.trim()) return { tone: "ok", text: clip(answer.ok) };
  }
  return { tone: "ok", text: clip(words.done) };
}

/** How long a status stays on screen: a success fades after `okMs` (`null`: it stays), a problem stays until the next action. */
export function statusLifetime(value: ActionStatusValue, okMs: number | null = STATUS_OK_MS): number | null {
  if (!value || value.tone === "error") return null;
  return okMs;
}

/**
 * A thrown value that belongs to Next.js itself (a redirection, "not found", a sign-in required): it must go on to the router, never be shown as
 * "cannot reach the site". Those values carry a `digest` that starts with `NEXT_`.
 */
export function isFrameworkSignal(error: unknown): boolean {
  const digest = (error as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && digest.startsWith("NEXT_");
}

/**
 * Does the form still write the general line "fix the fields"? Not when exactly ONE field is in error AND its message was really written under a field
 * (R33.7: said once). A key with no field of that name (the message went nowhere), several keys, or no message in the page: the line stays.
 */
export function needsFixFieldsLine(errorKeys: number, messageShown: boolean): boolean {
  return errorKeys > 1 || (errorKeys === 1 && !messageShown);
}
