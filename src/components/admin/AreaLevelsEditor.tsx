"use client";

import { useRef, useState } from "react";
import { ActionForm, type ActionState } from "./ActionForm";
import { askConfirm } from "./confirmDialog";
import type { FloatingLabels } from "./floating";
import { HelpTip } from "./HelpTip";
import { MoreOptions } from "./MoreOptions";
import { Segmented } from "./Segmented";

/** One row of the screen by area, as the page computed it (services/mcp/areaScreen.ts): everything the browser needs, nothing to compute again. */
export type AreaRowView = {
  area: string; name: string;
  /** A short precision next to the name (the area of personal data). */
  tip?: string;
  /** The stored level, and the highest one the list offers (the levels above are disabled, `limit` says why: in the title of the list, and in a "?" when `limitTip`). */
  level: string; max: string; limit?: string; limitTip?: boolean;
  /** For each level, by rank (0 none … 4 manage): the actions allowed, and the ones waiting for the owner's agreement. */
  counts: { allowed: number; pending: number }[];
  total: number; exceptions: number;
  /** The actions that "manage" would newly open here (named in the confirmation). */
  manageNames: string[];
};

export type AreaLevelsLabels = {
  save: string; start: string; startOptions: { value: string; label: string }[];
  /** What each starting point does, in the "?" of the choice (R32). */
  startHelp: string;
  head: { area: string; level: string; allowed: string }; levelHelp: string; levels: string[];
  count: string; countTitle: string; exceptionsOne: string; exceptionsMany: string; exceptionsTitle: string; pending: string;
  more: string; preview: string; selectName: string; manageQuestion: string; manageApproval: string; manageConfirm: string; manageCancel: string;
};

const fill = (text: string, vars: Record<string, string | number>) => Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), text);
const LEVELS = ["none", "read", "prepare", "publish", "manage"] as const;
const rankOf = (l: string) => Math.max(0, (LEVELS as readonly string[]).indexOf(l));
/** A table on a computer; on a phone each row is a small grid (the name above, the level and the count below it) so that nothing overlaps at 390 px. */
const TABLE = "w-full border-collapse sm:table-fixed max-sm:block";
const GRID = "max-sm:grid max-sm:grid-cols-[10rem_1fr] max-sm:gap-x-3";
/** The rows shown at once: with the starting point, at most 5 visible fields (R4, C-456-1); the others go under "Other areas". */
export const OPEN_ROWS = 4;

/**
 * (T-095 part 5) THE LEVELS BY AREA of an access, in a form of the core (`ActionForm` with its sticky bar: nothing changes before « Save the areas »).
 * A starting point (`Segmented`) fills every row at once; each row has its list of levels and the count « n of m » that the chosen level gives, computed by the
 * server for every level, so the preview is exactly what the save writes. Raising an area to « Manage » asks a confirmation that names the actions that cannot
 * be undone; the area then goes with the form (`confirmManage`), and the server refuses the level without it.
 */
export function AreaLevelsEditor({ rows, starts, action, labels, floating, exceptionsHref, initialStart }: {
  rows: AreaRowView[]; starts: Record<string, Record<string, string>>; action: (prev: ActionState, data: FormData) => Promise<ActionState>;
  labels: AreaLevelsLabels; floating: FloatingLabels; exceptionsHref: string;
  /** The starting point the stored levels match, or "" when they match none. */
  initialStart: string;
}) {
  const stored = Object.fromEntries(rows.map((r) => [r.area, r.level]));
  const storedSig = JSON.stringify(stored);
  const [levels, setLevels] = useState<Record<string, string>>(stored);
  const [seen, setSeen] = useState(storedSig);
  // The page comes back from the server after a save (or another tab changed the levels): start again from what is stored when it differs.
  if (seen !== storedSig) { setSeen(storedSig); if (JSON.stringify(levels) !== storedSig) setLevels(stored); }
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const startBox = useRef<HTMLDivElement>(null);

  /** The starting point radios say which starting point the levels match now (none when a row was changed by hand). */
  function markStart(next: Record<string, string>) {
    const match = Object.entries(starts).find(([, l]) => rows.every((r) => l[r.area] === next[r.area]))?.[0];
    for (const input of startBox.current?.querySelectorAll<HTMLInputElement>('input[name="start"]') ?? []) input.checked = input.value === match;
  }
  function onStart(e: React.FormEvent<HTMLDivElement>) {
    const value = (e.target as HTMLInputElement).value;
    if (!starts[value]) return;
    setLevels({ ...starts[value] });
  }
  async function onLevel(row: AreaRowView, value: string) {
    if (value === "manage" && row.level !== "manage" && row.manageNames.length > 0 && !confirmed.includes(row.area)) {
      const list = row.manageNames.slice(0, 12).map((n) => `• ${n}`).join("\n") + (row.manageNames.length > 12 ? "\n…" : "");
      const yes = await askConfirm(`${fill(labels.manageQuestion, { area: row.name })}\n\n${list}\n\n${labels.manageApproval}`, { confirmLabel: labels.manageConfirm, cancelLabel: labels.manageCancel, focusCancel: true });
      if (!yes) return;
      setConfirmed((c) => [...c, row.area]);
    }
    const next = { ...levels, [row.area]: value };
    setLevels(next);
    markStart(next);
  }

  const before = rows.reduce((n, r) => n + (r.counts[rankOf(r.level)]?.allowed ?? 0), 0);
  const after = rows.reduce((n, r) => n + (r.counts[rankOf(levels[r.area] ?? "none")]?.allowed ?? 0), 0);
  const changed = rows.some((r) => levels[r.area] !== r.level);

  const head = (
    <thead className="max-sm:block">
      <tr className={`border-b border-line text-left text-sm text-muted ${GRID}`}>
        <th scope="col" className="py-2 pr-3 font-medium max-sm:sr-only">{labels.head.area}</th>
        <th scope="col" className="py-2 pr-3 font-medium"><span className="inline-flex items-center gap-1">{labels.head.level}<HelpTip always name={labels.head.level} help={labels.levelHelp} /></span></th>
        <th scope="col" className="py-2 font-medium">{labels.head.allowed}</th>
      </tr>
    </thead>
  );
  const line = (r: AreaRowView) => {
    const value = levels[r.area] ?? "none";
    const c = r.counts[rankOf(value)] ?? { allowed: 0, pending: 0 };
    const maxRank = Math.max(rankOf(r.max), rankOf(r.level));
    const selectId = `area-level-${r.area}`;
    return (
      <tr key={r.area} className={`border-b border-line align-middle last:border-b-0 max-sm:py-2 ${GRID}`} data-testid={`area-row-${r.area}`}>
        <th scope="row" className="py-2 pr-3 text-left text-[15px] font-medium max-sm:col-span-2 max-sm:py-0 max-sm:pb-1">
          <span className="inline-flex flex-wrap items-center gap-1">{r.name}{r.tip && <HelpTip always name={r.name} help={r.tip} />}</span>
        </th>
        <td className="py-2 pr-3 max-sm:py-0">
          <span className="flex items-center gap-1">
            <select id={selectId} name={`level.${r.area}`} value={value} onChange={(e) => onLevel(r, e.target.value)} aria-label={fill(labels.selectName, { area: r.name })}
              title={r.limit} className="min-h-11 min-w-0 rounded-xl border border-line-strong bg-bg px-3 py-2 text-[15px] hover:border-accent/50 focus:border-accent max-sm:flex-1" data-testid={`area-level-${r.area}`}>
              {labels.levels.map((label, i) => {
                const level = LEVELS[i] ?? "none";
                return <option key={level} value={level} disabled={i > maxRank}>{label}</option>;
              })}
            </select>
            {r.limit && r.limitTip && <HelpTip always name={fill(labels.selectName, { area: r.name })} help={r.limit} />}
          </span>
        </td>
        <td className="py-2 text-[15px] max-sm:py-0 max-sm:self-center">
          <span title={fill(labels.countTitle, { n: c.allowed, m: r.total })} data-testid={`area-count-${r.area}`} className="whitespace-nowrap">{fill(labels.count, { n: c.allowed, m: r.total })}</span>
          {r.exceptions > 0 && <a href={exceptionsHref} title={labels.exceptionsTitle} className="block text-sm text-accent underline underline-offset-2" data-testid={`area-exceptions-${r.area}`}>{fill(r.exceptions === 1 ? labels.exceptionsOne : labels.exceptionsMany, { n: r.exceptions })}</a>}
          {c.pending > 0 && <span className="block text-sm text-muted" data-testid={`area-pending-${r.area}`}>{fill(labels.pending, { n: c.pending })}</span>}
        </td>
      </tr>
    );
  };
  const open = rows.slice(0, OPEN_ROWS);
  const rest = rows.slice(OPEN_ROWS);
  const restSummary = rest.filter((r) => (levels[r.area] ?? "none") !== "none").map((r) => `${r.name} · ${labels.levels[rankOf(levels[r.area]!)]}`).join(" · ");

  return (
    <ActionForm action={action} floating={floating} submitLabel={labels.save} className="space-y-4">
      <input type="hidden" name="confirmManage" value={confirmed.join(",")} />
      <div ref={startBox} onChange={onStart} className="max-w-xl" data-testid="area-start">
        <Segmented label={labels.start} name="start" defaultValue={initialStart} options={labels.startOptions} help={labels.startHelp} />
      </div>
      <p role="status" aria-live="polite" className="text-[15px]" data-testid="area-preview">{changed ? fill(labels.preview, { after, before }) : ""}</p>
      <div className="relative overflow-x-auto">
      <table className={TABLE} data-testid="area-table">
        <colgroup className="max-sm:hidden"><col className="w-[38%]" /><col className="w-[34%]" /><col /></colgroup>
        {head}
        <tbody className="max-sm:block">{open.map(line)}</tbody>
      </table>
      </div>
      {rest.length > 0 && (
        <MoreOptions title={fill(labels.more, { n: rest.length })} summary={restSummary} defaultOpen={rest.some((r) => levels[r.area] !== r.level)}>
          <div className="relative overflow-x-auto">
            <table className={TABLE} data-testid="area-table-more">
            <colgroup className="max-sm:hidden"><col className="w-[38%]" /><col className="w-[34%]" /><col /></colgroup>
            {head}
            <tbody className="max-sm:block">{rest.map(line)}</tbody>
          </table>
          </div>
        </MoreOptions>
      )}
    </ActionForm>
  );
}
