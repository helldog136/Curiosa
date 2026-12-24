import type { EntrySwitch, EntrySwitchDecl } from "./types";
import { appliesTo, type HostModule } from "./entryPanels";

/**
 * (core 0.66.0) SWITCH COLUMNS ADDED TO THE ENTRY LIST (generic extension point, same spirit as `entryPanels`).
 * A module declares (`entrySwitches` in the manifest + code) ONE switch per row for the entries of ANOTHER module, picked by a topic it provides or by its id. The core draws
 * the column only while the providing module is installed and active, the entries match, and the person holds the right declared in the manifest. The host module knows
 * nothing about it and the data stays with the provider. This file holds the pure decisions; reading the modules and the page are in entrySwitchesLoad.ts.
 */

/** An active module that can provide switch columns: its declarations (manifest) and its code. */
export type SwitchProvider<I> = { instance: I; decls: EntrySwitchDecl[]; switches: Record<string, EntrySwitch> };

/** The switches to draw for the entries of module `host`, in the order of the providers then of their declarations. A declaration without matching code (`read` and `toggle`) is ignored. */
export function switchesFor<I>(host: HostModule, providers: SwitchProvider<I>[]): { instance: I; decl: EntrySwitchDecl; code: EntrySwitch }[] {
  const out: { instance: I; decl: EntrySwitchDecl; code: EntrySwitch }[] = [];
  for (const p of providers) {
    for (const decl of p.decls) {
      const code = p.switches[decl.id];
      if (code && typeof code.read === "function" && typeof code.toggle === "function" && appliesTo(decl, host)) out.push({ instance: p.instance, decl, code });
    }
  }
  return out;
}

/** What `read` answered, reduced to what the core can trust: one boolean per entry asked for (anything else, or a missing entry, is "off"). Never a key the core did not ask for. */
export function cleanStates(raw: unknown, ids: string[]): Record<string, boolean> {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return Object.fromEntries(ids.map((id) => [id, Object.hasOwn(source, id) && source[id] === true]));
}

/** The accessible name of one switch: the entry and what the switch is for, never an action ("Sample partner: Featured"). The state is added by the switch itself. */
export const switchName = (template: string, title: string, label: string): string => template.replace("{title}", title || "—").replace("{label}", label);
