import type { AdminUser } from "@/core/auth/access";
import { can } from "@/core/auth/access";
import { actionRight } from "@/core/auth/rights";
import type { InstanceView } from "@/core/instances";
import { buildContext, forViewer } from "./context";
import { entryTargetOf, resolveEntry } from "./entryPanelsLoad";
import { switchesFor, cleanStates, type SwitchProvider } from "./entrySwitches";
import { getInstanceLabeler } from "./labels";
import { getActiveInstances, getModule, type ActiveInstance } from "./registry";
import { localized, type EntrySwitch, type EntrySwitchDecl, type EntryPanelTarget } from "./types";

/** The active modules that declare switch columns AND have the code for them. */
const providersOf = (actives: ActiveInstance[]) => actives.flatMap((a) => (a.mod.def.entrySwitches && a.mod.manifest.entrySwitches?.length ? [{ instance: a, decls: a.mod.manifest.entrySwitches, switches: a.mod.def.entrySwitches }] : []));

/** Does this person hold the right the switch declares (a local right of the providing module)? The ONLY gate, for the column and for the action. */
export const holdsSwitchRight = (user: AdminUser | null, moduleId: string, decl: Pick<EntrySwitchDecl, "right">): boolean => {
  const right = actionRight(moduleId, decl.right);
  return !!right && can(user, right);
};

export type LoadedSwitchColumn = {
  /** What the browser sends back to the action: the instance that provides the switch and the switch. */
  instanceId: string;
  instanceKey: string;
  switchId: string;
  label: string;
  help: string;
  /** One boolean per entry shown. */
  states: Record<string, boolean>;
};

/**
 * The switch columns of the entry list of `host`, for the entries shown (one page) and the person who looks. `read` is called ONCE per column for the whole page, never per row.
 * A column is left out (never half drawn) when the person lacks the right, when no entry is shown, or when the provider's `read` fails (logged; the list itself always displays).
 */
export async function loadEntrySwitches(host: InstanceView, rows: Parameters<typeof entryTargetOf>[0][], locale: string, defaultLocale: string, viewer: AdminUser | null): Promise<LoadedSwitchColumn[]> {
  if (!rows.length) return [];
  const mod = await getModule(host.moduleId);
  if (!mod) return [];
  const matches = switchesFor({ id: mod.manifest.id, provides: (mod.manifest.provides ?? []).map((p) => p.topic) }, providersOf(await getActiveInstances()))
    .filter((m) => holdsSwitchRight(viewer, m.instance.mod.manifest.id, m.decl));
  if (!matches.length) return [];
  const targets = rows.map((r) => entryTargetOf(r, host, defaultLocale));
  const labeler = await getInstanceLabeler(locale, defaultLocale);
  const out: LoadedSwitchColumn[] = [];
  for (const m of matches) {
    const { instance, mod: providerMod } = m.instance;
    try {
      const raw = await m.code.read(forViewer(await buildContext(providerMod, instance, locale), viewer), targets);
      const label = localized(m.decl.label, locale, defaultLocale);
      out.push({
        instanceId: instance.id, instanceKey: instance.key, switchId: m.decl.id,
        label: labeler.hasSiblings(instance.moduleId) ? `${label} — ${labeler.label(instance)}` : label,
        help: m.decl.help ? localized(m.decl.help, locale, defaultLocale) : "",
        states: cleanStates(raw, targets.map((t) => t.id)),
      });
    } catch (error) {
      console.error(`[modules] ${instance.key} entrySwitches.${m.decl.id}.read failed:`, error);
    }
  }
  return out;
}

/**
 * Finds the switch an action aims at and checks it applies to this entry, which the core re-reads from the database (null: nothing is executed). The right of the person is
 * checked by the caller with `holdsSwitchRight`; this function only answers "does this switch exist for this entry".
 */
export async function resolveSwitchAction(instanceId: string, switchId: string, entryId: string): Promise<{ active: ActiveInstance; decl: EntrySwitchDecl; code: EntrySwitch; target: EntryPanelTarget } | null> {
  const info = await resolveEntry(entryId);
  if (!info) return null;
  const providers: SwitchProvider<ActiveInstance>[] = providersOf((await getActiveInstances()).filter((a) => a.instance.id === instanceId));
  const match = switchesFor(info.hostModule, providers).find((m) => m.decl.id === switchId);
  return match ? { active: match.instance, decl: match.decl, code: match.code, target: info.target } : null;
}

