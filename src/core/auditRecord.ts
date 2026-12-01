import { prisma } from "@/core/db";
import { actorKindOf, serializeData, type ActorKind } from "@/core/journal/events";

/**
 * THE WRITER OF THE AUDIT TRAIL (one line of `AuditLog`). Depends on the database and on the journal's vocabulary only (no `next/*`, no `@/auth`): the low layers
 * (auth, personal assistants, services) write through it too, which `permissions.ts` (`audit()`, a thin call of this function) could not allow without an import cycle.
 *
 * What each caller used to decide by hand is explicit here:
 *  - `onError`: "swallow" (default, like `audit()`: the journal is a record, not a gate), "log" (swallow and say so on the server console), "throw" (the error reaches the caller:
 *    a flow that must not go on without its record);
 *  - `max`: a limit PER CALLER on `actor`, `target` and `data` (characters). None given = NO cut (what `audit()` has always done); a caller that cut by hand passes its own limit;
 *  - `kind`: who acted. Absent = read from the shape of `actor` (`actorKindOf`: an e-mail is a person, `mcp:` an assistant, `module:` a module, else the system);
 *  - `data`: serialized by `serializeData` (valid JSON always: the last fields go before the JSON is cut), bounded by `max.data` (default: the journal's limit);
 *  - `module` / `instance`: written only when given (a line of a module's history); `level` likewise (default "info").
 * The action codes live in `auditLabels.ts` (`AUDIT_ACTIONS`); a test checks that every literal action written by the code is there.
 */
export type AuditEntry = {
  actor: string;
  action: string;
  target?: string;
  kind?: ActorKind;
  level?: "info" | "warn" | "error";
  module?: string;
  instance?: string;
  data?: Record<string, unknown>;
};

export type RecordOptions = {
  onError?: "swallow" | "log" | "throw";
  max?: { actor?: number; target?: number; data?: number };
};

const cut = (text: string, max: number | undefined): string => (max === undefined ? text : text.slice(0, max));

export async function record(entry: AuditEntry, opts: RecordOptions = {}): Promise<void> {
  const { onError = "swallow", max = {} } = opts;
  const data = entry.data ? serializeData(entry.data, max.data) : "";
  try {
    await prisma.auditLog.create({
      data: {
        actor: cut(entry.actor, max.actor),
        action: entry.action,
        target: cut(entry.target ?? "", max.target),
        actorKind: entry.kind ?? actorKindOf(entry.actor),
        ...(entry.module !== undefined ? { module: entry.module, instance: entry.instance ?? "" } : {}),
        ...(entry.level ? { level: entry.level } : {}),
        ...(data ? { data } : {}),
      },
    });
  } catch (error) {
    if (onError === "throw") throw error;
    if (onError === "log") console.error("[audit] could not write", entry.action, (error as Error)?.message);
  }
}
