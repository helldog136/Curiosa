import { record } from "../auditRecord";
import type { Level } from "./rights";

/**
 * Audit line about an account (invitation, reset, suspension). Never a token, a password or a link. `by` is the acting LEVEL (owner, coordinator, admin, editor, none, or
 * "visitor" for a public page): it is written in the structured `data` column, so the journal names the level that acted, not only the address.
 * A failed write never blocks the action (the journal is a record, not a gate) but is reported on the server console.
 * `data` is valid JSON within 500 characters: when it is too long the last fields go, the JSON is never cut in the middle.
 */
export async function auditAccount(actor: string, by: Level | "visitor" | "system", action: string, target = "", extra: Record<string, string | number> = {}): Promise<void> {
  await record(
    { actor, action, target, kind: by === "system" ? "system" : "person", data: { by, ...extra } },
    { onError: "log", max: { actor: 200, target: 300, data: 500 } },
  );
}
