import { buildContext, forViewer, asAssistant } from "@/core/modules/context";
import type { ActiveInstance } from "@/core/modules/registry";
import { audit, auditDenied, type AdminUser } from "@/core/permissions";
import { record } from "@/core/auditRecord";
import { decideAdminAction } from "@/core/modules/adminActionAccess";
import type { AdminActionResult } from "@/core/modules/types";
import { PERIOD_MARK, periodErrorKey } from "@/core/adminkit/values";
import { checkGalleryValues } from "@/core/gallery";

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** Who pressed the button: the person, or (T-095, the bridge) an assistant acting for the person who owns its access. */
export type AdminRunBy = { person: AdminUser; assistant?: { tokenName: string } };

/**
 * What came of an `adminAction`:
 *  - `missing`: no action of that name in this module;
 *  - `denied`: the person (the owner of the access, for an assistant) may not run it now (the refusal is in the journal);
 *  - `invalid`: a period or gallery value the core refuses, by field, before the module is called;
 *  - `failed`: the module's code threw (logged on the server, never shown);
 *  - `done`: the module answered (`ok`, `error`, `errors`, `redirect`), and the journal line is written.
 */
export type AdminRunOutcome =
  | { kind: "missing" } | { kind: "denied" } | { kind: "invalid"; errors: Record<string, string> } | { kind: "failed" }
  | { kind: "done"; result: AdminActionResult };

/**
 * THE ONE WAY AN `adminAction` RUNS, from its form or row button (instances/module-actions.ts) and from an assistant through the bridge (adminBridge.ts): the same right
 * check (`decideAdminAction`, for `by.person`), the same checks of period and gallery values, the same context (`forViewer` with the person's rights carried to the
 * services the action calls), the same journal line `module.<instance>.<action>`. For an assistant the context also says so (`asAssistant`: the module's own journal
 * lines read « assistant ») and the journal line's actor is the access (`mcp:<name>`); nothing is opened that the person could not do with the button.
 * `values` must already be bounded (gallery.ts `boundFormValues`); this function removes the period marks it reads.
 */
export async function performAdminAction(active: ActiveInstance, action: string, values: Record<string, string>, by: AdminRunBy, locale: string, t: Translate): Promise<AdminRunOutcome> {
  const decision = decideAdminAction(by.person, active.mod.manifest.id, active.mod.def.adminActions, action);
  if (!decision) return { kind: "missing" };
  if (!("handler" in decision)) {
    if (by.assistant) await record({ actor: `mcp:${by.assistant.tokenName}`, kind: "assistant", action: "access.denied", target: decision.denied });
    else await auditDenied(by.person, decision.denied);
    return { kind: "denied" };
  }

  // Period fields: a value half filled or the wrong way round is refused HERE, under the field, before the module is called (otherwise it would read as "no period").
  const fieldErrors: Record<string, string> = {};
  for (const [k, mode] of Object.entries(values)) {
    if (!k.endsWith(PERIOD_MARK) || k.length === PERIOD_MARK.length) continue;
    const name = k.slice(0, -PERIOD_MARK.length);
    const key = periodErrorKey(values[name] ?? "", mode === "open");
    if (key) fieldErrors[name] = t(key);
    delete values[k];
  }
  // Gallery fields (core 0.14.0): the list is read again HERE (shape, accepted kinds, maximum, minimum, no outside address) and rewritten in canonical form before the module.
  for (const [field, problem] of Object.entries(checkGalleryValues(values))) fieldErrors[field] = t(problem.key, problem.vars);
  if (Object.keys(fieldErrors).length) return { kind: "invalid", errors: fieldErrors };

  let result: AdminActionResult;
  try {
    // `carryRights`: the `asCaller` calls of THIS action carry the rights of the person who triggered it (and hers alone): for an assistant, its owner's.
    const ctx = forViewer(await buildContext(active.mod, active.instance, locale), by.person, { carryRights: true });
    result = await decision.handler(by.assistant ? asAssistant(ctx, by.assistant.tokenName) : ctx, values);
  } catch (error) {
    console.error(`[modules] ${active.instance.key} adminAction ${action} failed:`, error);
    return { kind: "failed" };
  }
  const line = `module.${active.instance.key}.${action}`;
  const where = { module: active.mod.manifest.id, instance: active.instance.key };
  if (by.assistant) await record({ actor: `mcp:${by.assistant.tokenName}`, kind: "assistant", action: line, target: "", ...where });
  else await audit(by.person.email, line, "", where);
  return { kind: "done", result: result ?? {} };
}
