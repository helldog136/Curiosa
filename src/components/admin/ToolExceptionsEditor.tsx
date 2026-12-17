"use client";

import { useState, useTransition } from "react";
import type { ActionState } from "./ActionForm";
import { ActionStatus, useActionStatus } from "./ActionStatus";
import { HelpTip } from "./HelpTip";
import { LiveSearch, type LiveFilter } from "./LiveSearch";
import { MoreOptions } from "./MoreOptions";
import { Segmented } from "./Segmented";
import { StatusPill } from "./StatusPill";

/** One action as the page computed it (services/mcp/toolExceptions.ts): everything the browser shows, nothing to compute again. */
export type ToolRowView = {
  name: string;
  /** The name in plain words (cut with « … » on screen); `help`: the full name, what it does and its code name, in the "?" (R16, R32: reachable by keyboard). */
  label: string; help: string;
  /** « Level Prepare », written only when it differs from the level of its area (R14); `levelTitle`: the sentence, always in the accessible name. */
  levelText?: string; levelTitle: string;
  /** The current choice, and the three choices (a choice not offered is disabled); `blockedTip` says why, in a "?" next to the choice (never inside it: R16, rows of one height). */
  state: string; choices: { value: string; label: string; disabled?: boolean }[]; blockedTip?: string;
  /** What the assistant gets now (`canUse`): the pill. `noEffect`: « Always » is chosen but gives nothing, and why (in the "?" next to the choice). */
  effect: "allowed" | "refused" | "pending"; effectText: string; noEffect?: string;
  /** The full state for screen readers (« Allowed. This action needs the level Read »): the screen writes only the exception (R14, R37). */
  stateName: string;
  fingerprint: string;
  /** Everything a search reads, and the filter pills the row answers (« exception », « pending »). */
  search: string; filters: string;
};
export type ToolAreaView = { area: string; name: string; summary: string; open: boolean; tools: ToolRowView[] };
export type ToolExceptionsLabels = { search: string; none: string; clear: string; count: string; choiceName: string; failed: string };

const TONE = { allowed: "ok", refused: "neutral", pending: "warn" } as const;
const fill = (text: string, vars: Record<string, string>) => Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v), text);

/** One action: its name, what it gets now, the level it needs, and its choice in three states, saved at once (R17: the choice shows the state; R23: the answer next to it). */
export function ToolRow({ tool, save, labels }: { tool: ToolRowView; save: (name: string, fingerprint: string, state: string) => Promise<ActionState>; labels: ToolExceptionsLabels }) {
  const [pending, start] = useTransition();
  const { status, show } = useActionStatus();
  // Bumped after a refusal: the radios start again from the stored choice.
  const [round, setRound] = useState(0);
  function onChange(e: React.FormEvent<HTMLDivElement>) {
    const value = (e.target as HTMLInputElement).value;
    if (!value || value === tool.state || pending) return;
    show(null);
    start(async () => {
      let answer: ActionState;
      try { answer = await save(tool.name, tool.fingerprint, value); } catch { answer = { error: labels.failed }; }
      if (answer && "error" in answer && answer.error) { setRound((r) => r + 1); show({ tone: "error", text: answer.error }); return; }
      show({ tone: "ok", text: answer && typeof answer.ok === "string" ? answer.ok : "✓" });
    });
  }
  return (
    <li data-live-item="tool-exceptions" data-search={tool.search} data-live-tool={tool.filters} data-testid={`tool-row-${tool.name}`}
      className="grid gap-x-4 gap-y-2 border-b border-line py-3 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] sm:items-center">
      <div className="min-w-0">
        <p className="flex min-w-0 items-center gap-1 text-[15px] font-medium">
          <span className="truncate" title={tool.label}>{tool.label}</span>
          <HelpTip always name={tool.label} help={tool.help} />
        </p>
        {/* One line of fixed height on every row, empty when there is nothing out of the ordinary: rows keep one height (R16, R27). Only the exception is written:
            « Not allowed », « Waiting for agreement », a level that is not the one of the area (R14, R37); the full state is in the name of the choice. */}
        <p className="mt-1 flex h-7 min-w-0 flex-nowrap items-center gap-x-1.5 overflow-hidden text-sm text-muted" data-testid={`tool-meta-${tool.name}`}>
          {tool.effect !== "allowed" && <span aria-hidden="true" className="shrink-0"><StatusPill tone={TONE[tool.effect]} testid={`tool-state-${tool.name}`}>{tool.effectText}</StatusPill></span>}
          {tool.levelText && <span aria-hidden="true" title={tool.levelTitle} className="shrink-0 whitespace-nowrap">{tool.levelText}</span>}
        </p>
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-1">
          <div className="min-w-0 flex-1" onChange={onChange} aria-busy={pending || undefined} data-testid={`tool-choice-${tool.name}`}>
            <Segmented key={`${tool.state}:${round}`} label={`${fill(labels.choiceName, { action: tool.label })}. ${tool.stateName}`} labelHidden name={`exception.${tool.name}`} defaultValue={tool.state} options={tool.choices} />
          </div>
          {/* Same width on every row, with or without a reason: the choices stay aligned. */}
          <span className="inline-flex w-7 shrink-0 justify-center" data-testid={tool.blockedTip || tool.noEffect ? `tool-blocked-${tool.name}` : undefined}>{(tool.blockedTip || tool.noEffect) && <HelpTip always name={fill(labels.choiceName, { action: tool.label })} help={[tool.noEffect, tool.blockedTip].filter(Boolean).join(" ")} />}</span>
        </div>
        <ActionStatus status={status} small testid={`tool-status-${tool.name}`} />
      </div>
    </li>
  );
}

/**
 * (T-095 part 6) EVERY ACTION OF AN ACCESS IN THE NEW MODEL, BY AREA (advanced mode): a live search over the names and descriptions (R15) with the filters « With an
 * exception » and « Waiting for agreement » (only those that have rows), one folding group per area with its level and count (at most five open, the page decides
 * which), and on each row one choice in three states saved at once. The server checks every choice again (`setToolExceptionAction`).
 */
export function ToolExceptionsEditor({ areas, save, labels, filter, initialFilter }: {
  areas: ToolAreaView[]; save: (name: string, fingerprint: string, state: string) => Promise<ActionState>; labels: ToolExceptionsLabels;
  /** The filter pills (absent when no row has an exception and none waits). `initialFilter`: the pill the address asked for. */
  filter?: LiveFilter; initialFilter?: string;
}) {
  return (
    <div className="space-y-4">
      <LiveSearch scope="tool-exceptions" placeholder={labels.search} noneLabel={labels.none} clearLabel={labels.clear} countLabel={labels.count}
        filters={filter ? [filter] : []} {...(filter && initialFilter ? { initialPills: { [filter.key]: initialFilter } } : {})} />
      {areas.map((a) => (
        <div key={a.area} data-live-group="tool-exceptions" data-testid={`tool-area-${a.area}`}>
          <MoreOptions id={`tool-area-${a.area}`} title={a.name} summary={a.summary} defaultOpen={a.open}>
            <ul className="-my-3">{a.tools.map((t) => <ToolRow key={`${t.name}:${t.state}:${t.fingerprint}`} tool={t} save={save} labels={labels} />)}</ul>
          </MoreOptions>
        </div>
      ))}
    </div>
  );
}
