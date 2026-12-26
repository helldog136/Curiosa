import { siteOwnerName } from "@/core/personalAi/approvalView";
import { assistantList, type AssistantRow, type AssistantState } from "@/core/personalAi/assistantList";
import { getPersonalPolicy } from "@/core/personalAi/policy";
import { accessHref, newAccessHref } from "@/core/services/mcp/assistantsLinks";
import type { BadgeTone } from "@/core/blocks";
import type { Translator } from "@/core/i18n/dictionary";
import { ActAloneSwitch } from "@/components/admin/ActAloneSwitch";
import { ActionButton } from "@/components/admin/ActionButton";
import { ConfirmButton } from "@/components/admin/ConfirmButton";
import { HelpTip } from "@/components/admin/HelpTip";
import { LiveSearch, type LiveFilter } from "@/components/admin/LiveSearch";
import { EmptyState, Panel } from "@/components/admin/Page";
import { RowMenu } from "@/components/admin/RowMenu";
import { RowTable, type TableRow } from "@/components/admin/RowTable";
import { StatusPill } from "@/components/admin/StatusPill";
import { ui } from "@/components/admin/ui";
import { ACT_ALONE_ANCHOR, ActAloneOff } from "./ApprovalSetting";
import { pauseAccessAction, revokeTokenAction } from "./actions";
import { setActAloneAction } from "./fullPowersActions";

/** The few filter pills for the owners: more than this many people and the search does the job (R19: never a wall of pills). */
const OWNER_PILLS_MAX = 6;
const STATES: readonly AssistantState[] = ["active", "paused", "stopped", "ended", "none"];
const TONE: Record<AssistantState, BadgeTone> = { active: "ok", paused: "warn", stopped: "warn", ended: "neutral", none: "danger" };
const STATE_WHY: Partial<Record<AssistantState, string>> = { none: "owners.state.noneWhy", stopped: "owners.state.stoppedWhy" };

/**
 * THE LIST OF THE ASSISTANTS (ADR 0013): one table (R30) for every access that is not removed, in place of "By person" and "Who decides for each Maintenance assistant?". Each row
 * says whose it is, what it may do, what happens to its risky actions and its state; the choice "ask me first / act without asking" is made on the page of the access
 * ("View and adjust"), by the person who may make it. THE OWNER OF AN ACCESS NEVER CHANGES (0.47.1): no row offers to choose another one. The site switch is above the list, for
 * the owner of the site only (R35). Only holders of `core:mcp.tokens` see this page (the page and every action check it).
 */
export async function AssistantList({ t, viewerId, owner = false, state: asked }: { t: Translator; /** The signed-in person: the "?" of someone else's key says who chooses. */ viewerId: string; /** They are the OWNER of the site. */ owner?: boolean; /** A state to show first (`?state=`). */ state?: string }) {
  const [rows, policy] = await Promise.all([assistantList(viewerId), getPersonalPolicy()]);
  // The site switch only matters for a strict personal key.
  const switchedOff = !policy.allowDirect && (owner || rows.some((r) => r.approval.switchedOff));
  // One message per row: with no risky action the setting changes nothing today, so the pill says that, and its "?" says which setting would apply.
  const acts = (r: AssistantRow) => r.risky && r.approval.mode === "direct";
  const modeText = (r: AssistantRow) => t(r.approval.mode === "direct" ? "assistants.approval.act" : "assistants.approval.ask");
  // What the setting covers and, for someone else's key, who chooses (nothing to add for one's own key that asks first).
  const chooser = (r: AssistantRow) => r.approval.strict && !r.approval.oauth && r.owner && r.owner.id !== viewerId && t("assistants.approval.ownerChooses", { name: r.owner.name });
  const modeHelp = (r: AssistantRow) => !r.risky ? [t("assistants.approval.noRisk", { mode: modeText(r) }), chooser(r)].filter(Boolean).join(" ")
    : r.approval.oauth ? t("myai.approval.err.oauth")
    : !r.approval.strict ? t(r.approval.mode === "direct" ? "aim.approval.actHelp" : "aim.approval.askHelp")
    : [r.approval.mode === "direct" && t("aim.approval.personalAct"), chooser(r)].filter(Boolean).join(" ");
  const stateText = (s: AssistantState) => (s === "ended" ? t("assistants.state.expired") : t(`owners.state.${s}`));
  const count = (test: (r: AssistantRow) => boolean) => rows.filter(test).length;

  const owners = [...new Map(rows.flatMap((r) => (r.owner ? [[r.owner.id, r.owner.name] as const] : [])))];
  const pills = owners.length > 1 && owners.length <= OWNER_PILLS_MAX;
  const states = STATES.filter((s) => rows.some((r) => r.state === s));
  const acting = count(acts);
  // One group for the state and « acts without asking » (a row answers to both pills): two groups would push the list below the fold on a phone.
  const filters: LiveFilter[] = [
    { key: "state", allLabel: t("owners.filter.all"), label: t("owners.col.state"), options: states.map((s) => ({ value: s as string, label: stateText(s), count: count((r) => r.state === s) })).concat(acting > 0 ? [{ value: "direct", label: t("assistants.approval.act"), count: acting }] : []) },
    ...(pills ? [{ key: "owner", allLabel: t("owners.filter.everyone"), label: t("owners.col.owner"), options: owners.map(([id, name]) => ({ value: id, label: name, count: count((r) => r.owner?.id === id) })) }] : []),
  ];

  const tableRows: TableRow[] = rows.map((r) => {
    const mode = r.risky ? modeText(r) : t("assistants.approval.noRiskPill"), level = t(`myai.level.${r.level}`), why = STATE_WHY[r.state];
    return {
      key: r.id, testid: "assistant-row",
      search: [r.name, r.owner?.name, r.owner?.email, level, mode, stateText(r.state)],
      filters: { state: acts(r) ? `${r.state} direct` : r.state, ...(pills && r.owner ? { owner: r.owner.id } : {}) },
      titles: { access: r.name, owner: r.owner ? `${r.owner.name} — ${r.owner.email}` : undefined },
      cells: {
        access: <><span className="line-clamp-2 break-words font-medium">{r.name}</span><span className="line-clamp-2 text-muted" data-testid="assistant-level">{level}</span></>,
        owner: r.owner ? <><span className="line-clamp-2 break-words">{r.owner.name}</span><span className="block truncate text-muted">{r.owner.email}</span></> : <span className="text-muted">—</span>,
        approval: (
          <span className="inline-flex items-center gap-1.5 max-xl:max-w-full max-xl:flex-wrap max-sm:justify-end max-xl:[&>span]:whitespace-normal" data-testid="assistant-approval" data-mode={r.approval.mode} data-risky={r.risky}>
            <StatusPill tone={acts(r) ? "warn" : "neutral"} testid="assistant-mode">{mode}</StatusPill><HelpTip always name={`${mode}, ${r.name}`} help={modeHelp(r)} />
          </span>
        ),
        state: <span className="inline-flex max-xl:max-w-full max-xl:[&>span]:px-1.5 max-xl:[&>span]:whitespace-normal"><StatusPill tone={TONE[r.state]} title={why && t(why)} testid="assistant-state">{stateText(r.state)}</StatusPill></span>,
      },
      actions: (
        <>
          <a href={accessHref(r.id)} className={ui.btn} data-testid="assistant-open">{t("assistants.manage")}<span className="sr-only"> {r.name}</span></a>
          <RowMenu label={t("users.menu.open", { name: r.name })}>
            {r.pausable && <ActionButton variant="menu" action={pauseAccessAction.bind(null, r.id)} testid="assistant-pause">{t("owners.pause")}<span className="sr-only"> {r.name}</span></ActionButton>}
            <form action={revokeTokenAction.bind(null, r.id)}><ConfirmButton menu message={t("owners.removeConfirm", { name: r.name })} confirmLabel={t("assistants.revoke")} dangerConfirm>{t("owners.remove")}</ConfirmButton></form>
          </RowMenu>
        </>
      ),
    };
  });
  const add = <a href={newAccessHref()} className={rows.length === 0 ? ui.btnPrimary : ui.btn} data-testid="assistant-add">{t("team.ai.add")}</a>;
  const upkeep = !rows.some((r) => r.upkeep) && <a href={newAccessHref(true)} className={`${ui.touch} text-sm text-accent underline underline-offset-2`} data-testid="assistant-add-upkeep">{t("assistants.approval.create")}</a>;

  return (
    <Panel title={t("assistants.tab.list")} help={t("assistants.approval.help")} testid="assistants-list">
      {owner && (
        <div id={ACT_ALONE_ANCHOR} className="scroll-mt-4">
          <ActAloneSwitch initial={policy.allowDirect} change={setActAloneAction}
            labels={{ label: t("actalone.label"), help: t("actalone.help"), title: t("actalone.dialog.title"), body: t("actalone.dialog.body"), password: t("actalone.dialog.password"), submit: t("actalone.dialog.submit"), cancel: t("actalone.dialog.cancel"), close: t("actalone.dialog.close"), failed: t("grants.failed") }} />
        </div>
      )}
      {switchedOff && <ActAloneOff t={t} owner={owner} ownerName={owner ? null : await siteOwnerName()} here />}
      {rows.length === 0 ? (
        <EmptyState icon="🤖" title={t("owners.empty.title")} action={<span className="flex flex-col items-center gap-2">{add}{upkeep}</span>}>{t("owners.empty.body")}</EmptyState>
      ) : (
        <>
          <LiveSearch scope="assistants" placeholder={t("owners.search")} noneLabel={t("search.none")} clearLabel={t("search.clear")} countLabel={t("search.count")} filters={filters}
            {...(states.some((s) => s === asked) ? { initialPills: { state: asked! } } : {})} />
          <RowTable scope="assistants" actionsLabel={t("users.actions")} testid="assistants-table" actionsWidth="w-[13rem] max-xl:w-[12.25rem]"
            columns={[
              { key: "access", label: t("assistants.col.name"), width: "w-[17%] max-xl:w-[19%]" },
              { key: "owner", label: t("owners.col.owner"), width: "w-[16%] max-xl:w-[15%]" },
              { key: "approval", label: t("assistants.col.approval"), width: "w-[24%] max-xl:w-[18%]" },
              { key: "state", label: t("owners.col.state"), width: "w-[18.5%] max-xl:w-[17%]" },
            ]} rows={tableRows} />
          <p className="flex flex-wrap items-center gap-x-4 gap-y-2">{add}{upkeep}</p>
        </>
      )}
    </Panel>
  );
}
