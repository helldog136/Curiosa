"use client";

import { useActionState, useMemo, useState, useTransition } from "react";
import type { MyAccessState } from "@/app/admin/(panel)/account/actions";
import { ActionButton } from "./ActionButton";
import { Badge } from "./Badge";
import { CopyBlock } from "./CopyBlock";
import { McpCopyConfig, type CopyConfigTexts } from "./McpCopyConfig";
import { HelpTip } from "./HelpTip";
import { MoreOptions } from "./MoreOptions";
import { ConfirmButton } from "./ConfirmButton";
import { PendingButton } from "./PendingButton";
import { RowMenu } from "./RowMenu";
import { Segmented } from "./Segmented";
import { Switch } from "./Switch";
import { ApprovalChoice, type ApprovalLabels } from "./ApprovalChoice";
import { StatusPill } from "./StatusPill";
import { FieldErrorText } from "./FieldErrors";
import { PLAIN_INPUT, MANAGER_IGNORE } from "./managerHints";
import { submitKeepingValues } from "./keepValues";
import { createGate } from "./singleFlight";
import { ui } from "./ui";
import { CutText } from "./CutText";
import { LiveSearch } from "./LiveSearch";
import { searchText } from "@/core/adminkit/search";

/**
 * "My AI accesses" (Account page, core 0.47.0): the AI accesses that belong to the signed-in person. A person may own several; each has its own LEVEL of permissions,
 * always capped by what the person can do themselves (checked on every request, see docs/PERSONAL-AI.md). Presentation only: every rule is in the service and the actions.
 * The access code is shown ONCE, above the form, and never read again (the same pattern as McpTokenCreator / CreatedAccess).
 */
export type AccessRowView = {
  id: string; name: string; level: string; levelLabel: string; state: "active" | "paused" | "inert"; stateLabel: string; stateWhy?: string;
  /** (T-022 part 3) Only for a connection made without an access code: its written pill, the assistant (from the allow-list), the end at the latest, and what removing it loses. */
  connection?: ConnectionView;
  /** (T-038) Only when the owner of the site allowed acting without asking AND this access can choose (a key, not holding full powers): the choice of the person for this access. */
  approval?: { current: "human" | "direct"; labels: ApprovalLabels };
  /** (T-038) The owner of the site gave this access full powers: a pill with its explanation in a tooltip, shown to the person it belongs to. */
  fullPowers?: { pill: string; why: string };
  /** An older access that acts without asking, whatever the site switch says: its pill, what that means (added to the "?" of the row), and the only change offered here, back to "ask first". */
  actsAlone?: { pill: string; why: string; askFirst: string; confirm: string; done: string };
  /** (T-095 part 7) The line under the level menu, per level offered: « After saving: X actions allowed, against Y now » (absent for the current level). */
  previews?: Record<string, string>;
  /** (T-095 part 10) The page of this access by area (or of its conversion, when it keeps the same rights): an entry of the "⋯" menu. Absent: nothing to do there. */
  areas?: { href: string; label: string };
};
export type ConnectionView = { pill: string; assistant: string; ends: string; endsIso: string; remove: string; removeConfirm: string };
/** The live search above the list (R15): one more connection is one more row, so the list can grow. */
export type AccessSearchLabels = { placeholder: string; none: string; clear: string; count: string };
export type MyAccessesLabels = {
  name: string; example: string; password: string; level: string; submit: string; new: string; levelReplaces: string; pending: string; createdTitle: string; secret: string; createdOnce: string; copy: string; copied: string;
  active: string; paused: string; switchLabel: string; resumeNeed: string; resume: string; resumeWith: string;
  /** (0.54.0) "Copy the configuration" (what to paste per product, with the code already in it). */ config: CopyConfigTexts;
  menu: string; changeLevel: string; saveLevel: string; remove: string; removeConfirm: string; removeAction: string; ceiling: string;
};

export function MyAccesses({ rows, levels, create, pause, resume, remove, setLevel, setApproval, labels, canCreate, baseUrl, initial = null, search }: {
  /** (T-022 part 3) The live search above the list; absent: no search (tests of the earlier screens). */ search?: AccessSearchLabels;
  /** The address of the site (for the configuration to paste). */ baseUrl: string;
  /** The state the form starts from (tests and captures: the "created" and "error" screens). */ initial?: MyAccessState;
  rows: AccessRowView[]; /** `tip` (T-095 part 7): what a new access of this level can do, by area, in the « ? » after its button. */ levels: { value: string; label: string; tip?: string }[]; canCreate: boolean;
  create: (prev: MyAccessState, form: FormData) => Promise<MyAccessState>;
  pause: (id: string) => Promise<{ error?: string }>; resume: (id: string, password: string) => Promise<{ ok?: boolean; error?: string }>;
  remove: (id: string) => Promise<void>; setLevel: (id: string, level: string) => Promise<{ ok?: boolean; error?: string }>;
  /** (T-038) "Ask first" / "act without asking" for one access; absent: the choice is never drawn. */ setApproval?: (id: string, mode: string) => Promise<{ ok?: boolean; error?: string }>;
  labels: MyAccessesLabels;
}) {
  const [gate] = useState(createGate);
  const [state, run, pending] = useActionState(useMemo(() => gate.wrap(create), [gate, create]), initial);
  const submit = (data: FormData) => { if (gate.enter()) run(data); };
  const created = state?.created;
  return (
    <div className="space-y-5" data-testid="my-accesses">
      {created && (
        <div className="space-y-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4" role="status" data-testid="my-access-created">
          <h3 className="text-base font-semibold">{labels.createdTitle.replace("{name}", created.name)}</h3>
          <CopyBlock text={created.token} label={labels.secret} copyLabel={labels.copy} copiedLabel={labels.copied} />
          <p className="text-sm font-medium">{labels.createdOnce}</p>
          <McpCopyConfig texts={labels.config} baseUrl={baseUrl} token={created.token} />
        </div>
      )}
      {rows.length > 0 && search && <LiveSearch scope="my-accesses" placeholder={search.placeholder} noneLabel={search.none} clearLabel={search.clear} countLabel={search.count} />}
      {rows.length > 0 && (
        <ul className="divide-y divide-line rounded-xl border border-line" data-testid="my-access-list">
          {rows.map((r) => <AccessRow key={r.id} row={r} pause={pause} resume={resume} remove={remove} setLevel={setLevel} setApproval={setApproval} levels={levels} labels={labels} />)}
        </ul>
      )}
      {canCreate && (
        <MoreOptions title={labels.new}>
        <form onSubmit={submitKeepingValues(submit)} key={created?.token ?? "new"} autoComplete="off" {...MANAGER_IGNORE} className="space-y-4" data-testid="my-access-form">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className={ui.label} htmlFor="my-access-name">{labels.name}</label>
              <input {...PLAIN_INPUT} id="my-access-name" name="accessLabel" required maxLength={80} placeholder="Claude" aria-invalid={state?.errors?.name ? true : undefined} aria-describedby={state?.errors?.name ? "err-accessLabel" : undefined} className={ui.input} />
              <p className={ui.help}>{labels.example}</p>
              <FieldErrorText id="err-accessLabel" message={state?.errors?.name ?? null} />
            </div>
            <div>
              <label className={ui.label} htmlFor="my-access-password">{labels.password}</label>
              <input id="my-access-password" name="confirmPassword" type="password" required autoComplete="current-password" aria-invalid={state?.errors?.password ? true : undefined} aria-describedby={state?.errors?.password ? "err-confirmPassword" : undefined} className={ui.input} />
              <FieldErrorText id="err-confirmPassword" message={state?.errors?.password ?? null} />
            </div>
          </div>
          <Segmented label={labels.level} name="level" options={levels} defaultValue="read" />
          {state?.error && <p role="alert" className="rounded-lg border border-red-500/50 bg-red-500/10 p-3 text-sm text-red-700">{state.error}</p>}
          <PendingButton variant="primary" pending={pending} pendingLabel={labels.pending}>{labels.submit}</PendingButton>
        </form>
        </MoreOptions>
      )}
    </div>
  );
}

function AccessRow({ row, pause, resume, remove, setLevel, setApproval, levels, labels }: { setApproval?: (id: string, mode: string) => Promise<{ ok?: boolean; error?: string }>; row: AccessRowView; pause: (id: string) => Promise<{ error?: string }>; resume: (id: string, password: string) => Promise<{ ok?: boolean; error?: string }>; remove: (id: string) => Promise<void>; setLevel: (id: string, level: string) => Promise<{ ok?: boolean; error?: string }>; levels: { value: string; label: string }[]; labels: MyAccessesLabels }) {
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const tone = row.state === "active" ? "ok" : "warn";
  const c = row.connection;
  const alone = row.actsAlone;
  return (
    <li className="space-y-2 px-4 py-3" data-testid="my-access-row" data-state={row.state} data-kind={c ? "connection" : "key"} data-live-item="my-accesses"
      data-search={searchText([c?.assistant ?? row.name, row.name, c?.pill, row.levelLabel, alone?.pill, row.state !== "active" && row.stateLabel, c?.ends])}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className={c || alone ? "min-w-[14rem] flex-1" : "min-w-0 flex-1"}>
          {/* (390 px) the switch and the menu of a connection go under its details rather than cut its name (or the state pill of an older access that acts alone). A connection is named by its assistant as the allow-list recognised it (never the name the application sent); its row name stays in the tooltip. */}
          {/* (R16) A long name is cut with « … », complete in its tooltip and, while cut, shown whole on keyboard focus (CutText). */}
          <p className="font-medium"><CutText text={c ? c.assistant : row.name} title={row.name} testid="my-access-name" /></p>
          {/* (390 px) An access that acts alone shows that one pill: its « ? » also says that it holds all the powers, so the row keeps at most the level, the pause and one more pill. */}
          <p className="mt-1 flex flex-wrap items-center gap-1.5">{c && <Badge tone="accent" testid="my-access-connection">{c.pill}</Badge>}<Badge tone="info" testid="my-access-level">{row.levelLabel}</Badge>{row.state !== "active" && <Badge tone={tone} title={row.stateWhy} testid="my-access-state">{row.stateLabel}</Badge>}{row.fullPowers && !alone && <StatusPill tone="danger" testid="my-access-fullpowers">{row.fullPowers.pill}</StatusPill>}{alone && <StatusPill tone="warn" testid="my-access-acts-alone">{alone.pill}</StatusPill>}{c && <time dateTime={c.endsIso} className="whitespace-nowrap text-xs text-muted" data-testid="my-access-ends">{c.ends}</time>}<HelpTip help={[row.fullPowers ? row.fullPowers.why : labels.ceiling, alone?.why].filter(Boolean).join("\n")} name={row.fullPowers ? row.fullPowers.pill : row.name} always /></p>
        </div>
        {/* On a second line they stay at the right edge: the menu opens towards the left and would leave a 390 px screen. */}
        <div className="ml-auto flex items-center gap-2">
          {row.state === "inert" ? null : (
            /* (R37) A row switch writes no state word: its position, colour and mark say it, its accessible name keeps the access and the state; a paused row says « Paused » once, in its badge. */
            <Switch quiet label={labels.switchLabel.replace("{name}", row.name)} checked={row.state === "active"} onText={labels.active} offText={labels.paused} testid="my-access-switch"
              onToggle={async (next) => {
                if (!next) return pause(row.id);
                setAsking(true);
                return { error: labels.resumeNeed };
              }} />
          )}
          <RowMenu label={labels.menu.replace("{name}", row.name)}>
            {row.areas && <a href={row.areas.href} className="flex min-h-11 w-full items-center px-4 text-left text-sm hover:bg-bg" data-testid="my-access-areas">{row.areas.label}</a>}
            {alone && setApproval && (
              <ActionButton variant="menu" testid="my-access-ask-first" confirm={alone.confirm} confirmLabel={alone.askFirst}
                action={async () => { const r = await setApproval(row.id, "human"); return r.error ? { error: r.error } : { ok: alone.done }; }}>{alone.askFirst}</ActionButton>
            )}
            <LevelForm row={row} levels={levels} setLevel={setLevel} labels={labels} />
            <div className="mt-1 border-t border-line pt-1">
              <form action={remove.bind(null, row.id)}><ConfirmButton menu message={c ? c.removeConfirm : labels.removeConfirm.replace("{name}", row.name)} confirmLabel={c ? c.remove : labels.removeAction} dangerConfirm>{c ? c.remove : labels.remove}</ConfirmButton></form>
            </div>
          </RowMenu>
        </div>
      </div>
      {row.approval && setApproval && <ApprovalChoice current={row.approval.current} labels={row.approval.labels} onChange={(mode) => setApproval(row.id, mode)} />}
      {asking && row.state === "paused" && (
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
          e.preventDefault();
          const password = String(new FormData(e.currentTarget).get("confirmPassword") ?? "");
          setProblem(null);
          start(async () => { const r = await resume(row.id, password); if (r.error) setProblem(r.error); else setAsking(false); });
        }}>
          <div className="min-w-[12rem] flex-1">
            <label className={ui.label} htmlFor={`resume-${row.id}`}>{labels.resumeWith}</label>
            <input id={`resume-${row.id}`} name="confirmPassword" type="password" required autoComplete="current-password" aria-invalid={problem ? true : undefined} aria-describedby={problem ? `err-resume-${row.id}` : undefined} className={ui.input} />
            <FieldErrorText id={`err-resume-${row.id}`} message={problem} />
          </div>
          <PendingButton variant="primary" pending={busy}>{labels.resume}</PendingButton>
        </form>
      )}
    </li>
  );
}

/** Level of one access, within what its owner can do (the select only offers those levels). Inside the "⋯" menu: no permanent field. */
function LevelForm({ row, levels, setLevel, labels }: { row: AccessRowView; levels: { value: string; label: string }[]; setLevel: (id: string, level: string) => Promise<{ ok?: boolean; error?: string }>; labels: MyAccessesLabels }) {
  const [message, setMessage] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [picked, setPicked] = useState(row.level);
  // (T-095 part 7) The count the chosen level would give, live, before saving (nothing for the current level: saving it changes nothing).
  const preview = picked !== row.level ? row.previews?.[picked] : undefined;
  // The person may no longer choose any level (the right was withdrawn): the current level is shown, nothing to pick.
  if (levels.length === 0) return <p className="px-4 py-2 text-sm"><span className="font-medium">{labels.changeLevel}</span> {row.levelLabel}</p>;
  return (
    <form className="space-y-2 px-4 py-2" onSubmit={(e) => { e.preventDefault(); const level = String(new FormData(e.currentTarget).get("level") ?? ""); start(async () => { const r = await setLevel(row.id, level); setMessage(r.error ?? null); }); }}>
      <span className="flex items-center gap-1.5"><label className="block text-sm font-medium" htmlFor={`level-${row.id}`}>{labels.changeLevel}</label><HelpTip help={labels.levelReplaces} name={labels.changeLevel} always /></span>
      <select id={`level-${row.id}`} name="level" value={picked} onChange={(e) => setPicked(e.target.value)} aria-describedby={`level-preview-${row.id}`} className={ui.input}>{levels.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}</select>
      <p id={`level-preview-${row.id}`} role="status" className="text-sm empty:hidden" data-testid="my-access-level-preview">{preview ?? ""}</p>
      <PendingButton pending={busy}>{labels.saveLevel}</PendingButton>
      {message && <p role="alert" className="text-xs font-medium text-red-700">{message}</p>}
    </form>
  );
}
