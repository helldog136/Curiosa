import type { Translator } from "@/core/i18n/dictionary";
import { level3Def } from "@/core/maintenance/level3Registry";
import type { MaintenanceRequest } from "@/core/maintenance/requests";

/** Ce que la demande va faire, en langage simple : la phrase est écrite par la définition de l'action (core/maintenance/level3.ts, `summarize`). */
/**
 * (T-095, the bridge) The values a request of a module's admin button will send, EVERY one IN FULL (the form's period marks left out): the owner approves what they
 * read, so nothing is cut here. The card folds a long text under « See all » (R16), it never shortens it. Empty for every other action.
 */
export function requestValues(r: Pick<MaintenanceRequest, "action" | "plan">): { name: string; value: string }[] {
  if (r.action !== "module_admin_action") return [];
  return Object.entries(r.plan.admin?.values ?? {}).filter(([k]) => !k.endsWith("__period")).map(([name, value]) => ({ name, value: String(value) }));
}

/** A value longer than this is folded on the card: its beginning shows, « See all » opens the whole text. */
export const VALUE_FOLD = 280;

export function describeRequest(r: MaintenanceRequest, t: Translator, name: (id: string) => string): string {
  return level3Def(r.action).summarize(r.plan, t, name);
}
