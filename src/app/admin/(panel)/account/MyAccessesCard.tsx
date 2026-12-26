import type { Translator } from "@/core/i18n/dictionary";
import { MyAccesses, type MyAccessesLabels } from "@/components/admin/MyAccesses";
import { Panel } from "@/components/admin/Page";
import { COPY_CONFIG_KEYS, type CopyConfigTexts } from "@/components/admin/McpCopyConfig";
import { siteUrl } from "@/core/config";
import { myAccessHref } from "@/core/adminLinks";
import { ownAreaEntry } from "@/core/personalAi/areas";
import { mayOwnAccess } from "@/core/personalAi/owners";
import { levelChangePreviews, levelsFor, ownAccessStates, personalLevelAreas } from "@/core/personalAi/service";
import { listMcpToolCatalogue } from "@/core/platform";
import { areasPresent } from "@/core/services/mcp/presets";
import { PRESET_TIP_KEY, presetSummary } from "@/core/services/mcp/presetTexts";
import { createMyAccessAction, pauseMyAccessAction, removeMyAccessAction, resumeMyAccessAction, setMyAccessApprovalAction, setMyAccessLevelAction } from "./actions";
import { getPersonalPolicy } from "@/core/personalAi/policy";
import { ActAloneOff } from "../assistants/ApprovalSetting";
import { siteOwnerName } from "@/core/personalAi/approvalView";
import { isSiteOwner } from "@/core/personalAi/raise";
import { personalApprovalLabels } from "../assistants/[id]/grantsLabels";
import type { MyAccessState } from "./actions";
import { connectionView, searchLabels } from "./connectionView";
import { fullPowersWhy, oldAccessActsAlone } from "./oldAccess";

const LABEL_KEYS = ["name", "example", "password", "level", "submit", "new", "levelReplaces", "pending", "createdTitle", "secret", "createdOnce", "copy", "copied", "active", "paused", "switchLabel", "resumeNeed", "resume", "resumeWith", "menu", "changeLevel", "saveLevel", "remove", "removeConfirm", "removeAction", "ceiling"] as const;

/**
 * "My AI accesses" on the account page: the accesses that belong to the signed-in person. Shown to a person who may own one, or who already owns one (an access they own keeps
 * showing even if the right was withdrawn, so that they can still pause or remove it); nothing at all to anyone else (R33). `initial`: tests and captures only.
 */
export async function MyAccessesCard({ t, userId, locale, initial }: { t: Translator; userId: string; /** For the end date of a connection. */ locale: string; initial?: MyAccessState }) {
  const mayOwn = await mayOwnAccess(userId);
  const owned = await ownAccessStates(userId);
  if (!mayOwn && owned.length === 0) return null;
  // (T-095 part 7) Each level says, by area, what a new access of that level can do (clipped to this person), in the « ? » after its button.
  const catalogue = await listMcpToolCatalogue();
  const areas = areasPresent(catalogue);
  const levels = await Promise.all((await levelsFor(userId)).map(async (l) => ({ value: l, label: t(`myai.level.${l}`), tip: t(PRESET_TIP_KEY, { summary: presetSummary(t, await personalLevelAreas(userId, l), areas) }) })));
  const previews = owned.length ? await levelChangePreviews(userId) : new Map();
  // (T-038) The choice exists only while the owner of the site allows it, and only for a key that can use it: never a connection, never an access that holds full powers (R33: no control that does nothing).
  const allowDirect = (await getPersonalPolicy()).allowDirect;
  // While the site switch is off, one line says so once, above the list, for someone who has an access that would follow it.
  const switchedOff = !allowDirect && owned.some((o) => o.key && o.strict && o.state !== "inert");
  const siteOwner = switchedOff && (await isSiteOwner(userId));
  // (T-095 part 10) The page by area of each access, when there is something to do there (an access by area, or a conversion that keeps the same rights).
  const withAreas = new Set((await Promise.all(owned.map(async (o) => ((await ownAreaEntry(userId, o.id, catalogue)) ? o.id : null)))).filter((x): x is string => x !== null));
  // An older access set to "act" ignores the site switch and has no choice here: its state is written, with the way back to "ask first" in its menu (never the other way).
  const alone = new Set((await Promise.all(owned.map(async (o) => ((await oldAccessActsAlone(userId, o.id)) ? o.id : null)))).filter((x): x is string => x !== null));
  const rows = owned.map((o) => ({
    id: o.id, name: o.name, level: o.level, levelLabel: t(`myai.level.${o.level}`), state: o.state, stateLabel: t(`myai.state.${o.state}`), stateWhy: o.state === "inert" ? t("myai.state.inertWhy") : undefined,
    ...(o.connection ? { connection: connectionView(t, locale, o.connection) } : {}),
    ...(allowDirect && o.key && o.strict && o.state !== "inert" ? { approval: { current: o.approval, labels: personalApprovalLabels(t, o.name) } } : {}),
    ...(o.fullPowers ? { fullPowers: { pill: t("myai.fullpowers.pill"), why: fullPowersWhy(t, alone.has(o.id)) } } : {}),
    ...(alone.has(o.id) ? { actsAlone: { pill: t("assistants.approval.act"), why: t("myai.old.actsWhy"), askFirst: t("myai.old.askFirst"), confirm: t("myai.old.askConfirm", { name: o.name }), done: t("myai.old.askDone") } } : {}),
    ...(withAreas.has(o.id) ? { areas: { href: myAccessHref(o.id), label: t("myai.areas.open") } } : {}),
    // The preview line of each level; for an access set by area, the actions allowed apart that the new level drops are said too (its refusals stay).
    ...(previews.has(o.id) ? { previews: Object.fromEntries(Object.entries(previews.get(o.id)!.after).map(([level, n]) => { const p = previews.get(o.id)!; return [level, [t("assistants.areas.screen.preview", { after: n as number, before: p.before }), p.dropped ? t(p.dropped === 1 ? "myai.levelDropped.one" : "myai.levelDropped", { n: p.dropped }) : ""].filter(Boolean).join(" ")]; })) } : {}),
  }));
  const labels = { ...(Object.fromEntries(LABEL_KEYS.map((k) => [k, t(`myai.${k}`)])) as Omit<MyAccessesLabels, "config">), config: Object.fromEntries(COPY_CONFIG_KEYS.map((k) => [k, t(k)])) as CopyConfigTexts } as MyAccessesLabels;
  return (
    <Panel title={t("myai.title")} help={t("myai.help")} id="my-accesses" testid="my-accesses-card">
      {switchedOff && <ActAloneOff t={t} owner={siteOwner} ownerName={siteOwner ? null : await siteOwnerName()} />}
      <MyAccesses search={searchLabels(t)} rows={rows} levels={levels} canCreate={mayOwn} create={createMyAccessAction} pause={pauseMyAccessAction} resume={resumeMyAccessAction} remove={removeMyAccessAction} setLevel={setMyAccessLevelAction} setApproval={setMyAccessApprovalAction} labels={labels} baseUrl={siteUrl} initial={initial} />
    </Panel>
  );
}
