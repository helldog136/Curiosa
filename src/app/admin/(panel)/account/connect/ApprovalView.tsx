import type { Translator } from "@/core/i18n/dictionary";
import type { PendingView } from "@/core/oauth/flow";
import { DEFAULT_DAYS, LIFETIMES } from "@/core/oauth/flow";
import { ActionForm, type ActionState } from "@/components/admin/ActionForm";
import { HelpTip } from "@/components/admin/HelpTip";
import { Callout, Panel } from "@/components/admin/Page";
import { Segmented } from "@/components/admin/Segmented";
import { StatusPill } from "@/components/admin/StatusPill";
import { identityKey } from "../identity";
import { PRESET_TIP_KEY } from "@/core/services/mcp/presetTexts";

type Decide = (prev: ActionState, form: FormData) => Promise<ActionState>;

/** How old the request is, in seconds up to two minutes, then in minutes. */
export const ageText = (t: Translator, seconds: number): string => (seconds <= 120 ? t("connect.approve.seconds", { seconds }) : t("connect.approve.minutes", { minutes: Math.round(seconds / 60) }));

/**
 * (T-022 part 3) The approval screen itself, without the page around it (so that a test renders it for real). Consent review (note §21):
 *  - each level says what it allows, in the "?" next to it (a), with "read" preselected and a higher level picked by an explicit choice (C1);
 *  - the one sentence that decides, "Allow only if you have just started the connection", is written next to the button, never hidden in a bubble (b);
 *  - the pill "You approve every risky action" is shown for every level, read only included, with what "risky" means in its "?" (c);
 *  - a replaced request says what happened, nothing more (d);
 *  - (T-095 part 7) the « ? » of each level also lists the areas and levels the connection receives, clipped to the person.
 */
export function ApprovalView({ t, view, personName, approve, refuse, areas = {} }: {
  t: Translator; view: PendingView; personName: string; approve: Decide; refuse: Decide;
  /** (T-095 part 7) Per level: what the connection gets by area, in words (presetTexts.ts), added to the level's « ? ». The hard refusals of a connection stay above it. */
  areas?: Partial<Record<string, string>>;
}) {
  // Each level: its description, then (T-095 part 7) the areas and levels it gives, in its « ? ».
  const levelOptions = view.levels.map((l) => ({ value: l, label: t(`myai.level.${l}`), tip: [t(`connect.level.${l}`), areas[l] ? t(PRESET_TIP_KEY, { summary: areas[l]! }) : ""].filter(Boolean).join(" ") }));
  const hidden = <><input type="hidden" name="req" value={view.requestId} /><input type="hidden" name="csrf" value={view.csrf} /></>;
  return (
    <>
      {view.replaced > 0 && <Callout tone="warn" role="alert" testid="connect-replaced">{t("connect.approve.replaced")}</Callout>}
      <Panel testid="connect-approve">
        <h2 className="text-xl font-semibold" data-testid="connect-identity">{t(identityKey(view.identity))}</h2>
        <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
          <dt className="text-muted">{t("connect.approve.destination")}</dt><dd className="break-all font-medium" data-testid="connect-destination">{view.destinationHost}</dd>
          <dt className="text-muted">{t("connect.approve.forWhom")}</dt><dd className="font-medium">{personName}</dd>
          {view.clientName && <><dt className="text-muted">{t("connect.approve.named")}</dt><dd className="break-all">« {view.clientName} »</dd></>}
          <dt className="text-muted">{t("connect.approve.age")}</dt><dd>{ageText(t, view.ageSeconds)}</dd>
        </dl>
        <p className="flex flex-wrap items-center gap-2">
          {view.firstTime && <StatusPill tone="warn">{t("connect.approve.first")}</StatusPill>}
          {view.levels.includes("assistant") && <span className="inline-flex items-center gap-0.5" data-testid="connect-human"><StatusPill tone="info">{t("connect.approve.human")}</StatusPill><HelpTip help={t("connect.approve.humanTip")} name={t("connect.approve.human")} always /></span>}
        </p>
        <ActionForm action={approve} submitLabel={t("connect.approve.allow")}>
          {hidden}
          <Segmented label={t("myai.level")} name="level" options={levelOptions} defaultValue="read" />
          <Segmented label={t("connect.approve.days")} name="days" options={LIFETIMES.map((d) => ({ value: String(d), label: t(`connect.approve.days.${d}`) }))} defaultValue={String(DEFAULT_DAYS)} />
          <p className="text-sm font-medium" data-testid="connect-warning">{t("connect.approve.tip")}</p>
        </ActionForm>
        <ActionForm action={refuse} submitLabel={t("connect.approve.refuse")} secondary>
          {hidden}
        </ActionForm>
      </Panel>
    </>
  );
}
