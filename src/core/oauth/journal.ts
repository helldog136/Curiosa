import { record } from "@/core/auditRecord";

/**
 * Journal lines of the OAuth endpoints (T-022). NEVER a request body, a code, a token, a `code_verifier` or an address with a query: only an action code and a short target
 * built by the caller from cleaned values (the identity from the allow-list, a name already cleaned by clientMeta.ts). The journal also cuts at 300 characters.
 * `throttle`: a key; at most one line per key per 10 minutes (refusals and limits must not flood the journal).
 */
const THROTTLE_MS = 10 * 60_000;
const seen = ((globalThis as unknown as { curiosaOAuthJournal?: Map<string, number> }).curiosaOAuthJournal ??= new Map<string, number>());

export async function oauthJournal(action: string, target: string, throttle?: string, throttleMs = THROTTLE_MS): Promise<void> {
  if (throttle) {
    const now = Date.now();
    const last = seen.get(throttle);
    if (last !== undefined && now - last < throttleMs) return;
    seen.set(throttle, now);
    if (seen.size > 5_000) seen.delete(seen.keys().next().value!);
  }
  await record({ actor: "oauth", kind: "system", action, target }, { max: { target: 300 } });
}

/** Tests only. */
export function resetOAuthJournalThrottle(): void { seen.clear(); }

/** (T-022 part 2) How the journal names an OAuth access: "assistant <identity>, for <person>" (the identity comes from the allow-list, never from the client's own name). */
export function assistantFor(identity: string, personName: string): string {
  const label = identity === "loopback" ? "a program on this computer" : identity;
  const name = String(personName ?? "").replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 60) || "?";
  return `assistant ${label}, for ${name}`;
}
