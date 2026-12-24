"use server";

import { adminCtx } from "@/core/admin";
import { buildContext, forViewer } from "@/core/modules/context";
import { holdsSwitchRight, resolveSwitchAction } from "@/core/modules/entrySwitchesLoad";
import { audit } from "@/core/permissions";

/**
 * (core 0.66.0) Sets one switch that a module adds to the entry list (a column of the Content page). Same roles as the list itself (editor and up) AND the right the switch
 * declares in its manifest, checked here on the person re-read from the database. The core re-reads the entry and checks the switch applies to it: the browser only sends
 * identifiers and the state WANTED (never "invert", so a double click never undoes the first). No redirect: the page stays where it is, the switch answers next to itself.
 */
export async function setEntrySwitch(instanceId: string, switchId: string, entryId: string, on: boolean): Promise<{ ok?: string; error?: string }> {
  const { user, t, locale } = await adminCtx("editor");
  if (typeof on !== "boolean") return { error: t("entries.switch.failed") };
  const found = await resolveSwitchAction(instanceId, switchId, entryId);
  if (!found) return { error: t("entries.switch.gone") };
  if (!holdsSwitchRight(user, found.active.mod.manifest.id, found.decl)) return { error: t("entries.switch.denied") };
  let result;
  try {
    result = await found.code.toggle(forViewer(await buildContext(found.active.mod, found.active.instance, locale), user), found.target, on);
  } catch (error) {
    console.error(`[modules] ${found.active.instance.key} entrySwitches.${switchId}.toggle failed:`, error);
    return { error: t("entries.switch.failed") };
  }
  if (result?.error) return { error: String(result.error) };
  await audit(user.email, `module.${found.active.instance.key}.entry.${switchId}.${on ? "on" : "off"}`, entryId);
  return { ok: typeof result?.ok === "string" && result.ok ? result.ok : t("entries.switch.saved") };
}
