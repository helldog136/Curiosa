"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import {
  SHARES_DOMINANT, canMove, isEven, labelFits, maxShare, moveShare, normalizeShares, readPercent, shareStyle, splitEvenly, writeShares, type ShareValues,
} from "@/core/shares";
import type { ShareItem } from "@/core/adminkit/shares";
import { ui } from "./ui";
import { PLAIN_INPUT } from "./managerHints";
import { Badge } from "./Badge";
import { HelpTip } from "./HelpTip";

/** The texts of the field, already translated by the server (`shares.*` of the locale files, plus `search.clear`); `{n}`, `{v}`, `{max}`… are filled here. */
export type SharesLabels = Record<string, string>;
/** The optional words of the module (`words` of the field, already translated and cleaned on the server): they replace the neutral texts of the same key. */
export type SharesWords = Partial<Record<string, string>>;
const say = (labels: SharesLabels, key: string, vars: Record<string, string | number> = {}, words: SharesWords = {}): string => {
  let out = words[key] ?? labels[`shares.${key}`] ?? labels[key] ?? key;
  for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v));
  return out;
};

/** Case and accents ignored (R15). */
const fold = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const initials = (name: string): string => Array.from(name.split(/[\s'’-]+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0] ?? "").join("")).join("").toUpperCase();
/** More than this many items: the written legend folds under "Show the written split". */
const LEGEND_OPEN_MAX = 12;
/** The flash of the rows that moved, in ms (no movement under `prefers-reduced-motion`: the global rule removes the transition). */
const FLASH_MS = 600;
/** The status message names this many items, then "… and N more" (a split of 60 items would be read for a minute). */
const ANNOUNCE_MAX = 12;

const LockIcon = ({ closed }: { closed: boolean }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d={closed ? "M8 11V8a4 4 0 0 1 8 0v3" : "M8 11V8a4 4 0 0 1 7.5-2"} />
  </svg>
);

/**
 * `kind: "shares"` of an `adminForm` (core 0.57.0): a split in whole percents over a list of items, the total always 100, linked sliders. One card: the title (the label the module gives) and its "?" bubble, the
 * state ("Equal shares" / "Custom shares") and "Split evenly"; a sticky bar of the split (a label, a pattern AND a colour per item: the colour is never alone) with
 * its written legend; a live search from two items (R15); one row per item (logo or initials, name, slider, percent field, lock). The rules live in `@/core/shares` (pure, tested without a DOM).
 * The value posted under `name` is the JSON text `{"<id>": <integer>}` (read it with `normalizeShares`). The form's own button saves; nothing here writes by itself.
 * Keyboard: arrows +-1, PageUp/PageDown +-10, Home 0, End the highest possible share. Every target is 44 px tall. Under `prefers-reduced-motion` nothing moves.
 */
export function SharesField({ name, label, items, defaultValue, addHref, help, labels, words }: {
  name: string; label: string; items: ShareItem[]; defaultValue?: string; addHref?: string; help?: string; labels: SharesLabels; words?: SharesWords;
}) {
  const uid = useId();
  const ids = items.map((i) => i.id);
  const idsKey = ids.join("\u0001");
  const [values, setValues] = useState<ShareValues>(() => normalizeShares(ids, defaultValue));
  const [locks, setLocks] = useState<ReadonlySet<string>>(() => new Set());
  const [query, setQuery] = useState("");
  const [changed, setChanged] = useState<string[]>([]);
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null);
  const [barWidth, setBarWidth] = useState(0);
  const [seen, setSeen] = useState(idsKey);
  const [announce, setAnnounce] = useState("");
  const bar = useRef<HTMLDivElement>(null);
  const n = items.length;

  // The items changed under the field (an item added or removed): the new split is read from the current one, in proportion.
  if (seen !== idsKey) {
    setSeen(idsKey);
    setValues(normalizeShares(ids, values));
    setLocks(new Set([...locks].filter((id) => ids.includes(id))));
    setProblem(null); setDraft(null);
  }

  useEffect(() => {
    const el = bar.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => setBarWidth(Math.floor(entries[0]?.contentRect.width ?? 0)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [n > 0]);
  useEffect(() => {
    if (!changed.length) return;
    const t = setTimeout(() => setChanged([]), FLASH_MS);
    return () => clearTimeout(t);
  }, [changed]);

  const w = words ?? {};
  const tr = (key: string, vars: Record<string, string | number> = {}) => say(labels, key, vars, w);
  const val = (id: string): number => values[id] ?? 0;
  const pct = (v: number) => tr("valuetext", { v });
  /** "Shares: A 40%, B 35%, …": the whole split, from the values just written (the first ANNOUNCE_MAX items, then the count of the others). */
  const said = (v: ShareValues): string => {
    const part = items.slice(0, ANNOUNCE_MAX).map((it) => `${it.label} ${pct(v[it.id] ?? 0)}`).join(", ");
    return tr("bar", { list: items.length > ANNOUNCE_MAX ? `${part}, ${tr("more", { n: items.length - ANNOUNCE_MAX })}` : part });
  };
  const apply = (next: ShareValues, movedId?: string) => {
    const moved = ids.filter((id) => id !== movedId && (next[id] ?? 0) !== val(id));
    setChanged(moved);
    setValues(next);
    // A moved item changes the others without taking the focus: a polite status says where the split stands (WCAG 4.1.3). Nothing changed: nothing said.
    if (moved.length || (movedId !== undefined && (next[movedId] ?? 0) !== val(movedId))) setAnnounce(said(next));
  };
  const clearTyped = () => { setProblem(null); setDraft(null); };
  const slide = (id: string, v: number) => { clearTyped(); apply(moveShare(values, locks, id, v, ids), id); };
  const commit = (id: string, text: string) => {
    const cap = maxShare(values, locks, id);
    const read = readPercent(text, cap);
    if (!read.ok) { setProblem({ id, text }); setDraft({ id, text }); return; }
    clearTyped();
    if (read.value !== val(id)) apply(moveShare(values, locks, id, read.value, ids), id);
  };
  const toggleLock = (id: string) => {
    clearTyped(); setChanged([]);
    const next = new Set(locks);
    if (next.has(id)) next.delete(id); else next.add(id);
    setLocks(next);
  };
  const equalize = () => { clearTyped(); apply(splitEvenly(values, locks, ids)); };
  const onSliderKey = (e: KeyboardEvent<HTMLInputElement>, id: string) => {
    const at = val(id);
    const to = e.key === "PageUp" ? at + 10 : e.key === "PageDown" ? at - 10 : e.key === "Home" ? 0 : e.key === "End" ? 100 : null;
    if (to === null) return;
    e.preventDefault();
    slide(id, to);
  };

  const needle = fold(query.trim());
  const shown = items.map((item, i) => ({ item, i })).filter(({ item }) => !needle || fold(item.label).includes(needle));
  const writtenList = items.map((it) => `${it.label} ${pct(val(it.id))}`);
  const barLabel = tr("bar", { list: writtenList.join(", ") });
  const tip = help?.trim() || tr("tip");
  const live = items.filter((it) => val(it.id) > 0);
  const safeAdd = addHref && /^\/(?!\/)[^\s\\]*$/.test(addHref) ? addHref : undefined;
  const style = (i: number) => { const s = shareStyle(i); return { color: `var(--shares-s${s.hue})`, pattern: s.pattern === 1 ? "shares-pat1" : s.pattern === 2 ? "shares-pat2" : "" }; };

  const legend = (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px]" data-shares-legend="">
      {items.map((it, i) => (
        <li key={it.id} className="inline-flex items-center gap-1.5">
          <span className={`shares-swatch ${style(i).pattern}`} style={{ "--c": style(i).color } as React.CSSProperties} aria-hidden="true" />
          {it.label} {pct(val(it.id))}
        </li>
      ))}
    </ul>
  );

  return (
    <section data-shares="" aria-labelledby={`${uid}-t`} className={`${ui.card} min-w-0`}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 max-sm:items-start">
        <div className="min-w-0">
          <h3 id={`${uid}-t`} className="flex items-center gap-2 text-lg font-semibold leading-tight">{label}<HelpTip help={tip} name={label} always /></h3>
          {n > 1 && <p className="mt-0.5 text-[13px] text-muted">{tr(isEven(values, locks) ? "equalState" : "customState")}</p>}
        </div>
        {n > 1 && (
          <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
            <button type="button" className={`${ui.btn} min-h-11 max-sm:flex-1`} onClick={equalize} data-shares-equalize="">{tr("equalize")}</button>
          </div>
        )}
      </div>

      {n === 0 && (
        <div className="mt-4 rounded-2xl border border-dashed border-line-strong p-5 text-center" data-shares-empty="">
          <p>{tr("zeroT")}</p>
          {safeAdd && <a href={safeAdd} className={`${ui.btnPrimary} mt-3 min-h-11`}>{tr("zeroB")}</a>}
        </div>
      )}

      {n > 0 && (
        <div className="sticky top-0 z-[2] mt-3 bg-surface pb-1.5 pt-3.5" data-shares-bar-wrap="">
          <div ref={bar} role="img" aria-label={barLabel} className="shares-bar">
            {live.map((it) => {
              const i = items.indexOf(it);
              const v = val(it.id);
              const st = style(i);
              return (
                <div key={it.id} className={`shares-seg ${st.pattern}`} style={{ "--c": st.color, flex: `${v} 1 0%` } as React.CSSProperties} title={`${it.label} ${pct(v)}`}
                  data-locked={locks.has(it.id) ? "" : undefined}>
                  {labelFits(v, barWidth, live.length, locks.has(it.id)) && <span>{pct(v)}</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {n > 1 && (n > LEGEND_OPEN_MAX
        ? <details className="mt-1"><summary className="flex min-h-11 cursor-pointer items-center text-[13px] font-medium text-accent-text">{tr("legendOpen")}</summary>{legend}</details>
        : legend)}

      {n > 1 && (
        <div className="mt-3">
          <label htmlFor={`${uid}-q`} className="sr-only">{tr("search")}</label>
          <input {...PLAIN_INPUT} id={`${uid}-q`} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("search")} autoComplete="off" form={`${uid}-detached`}
            onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} className={`${ui.input} min-h-11`} data-shares-search="" />
        </div>
      )}

      {n > 0 && (
        <ul className="mt-2 list-none p-0" data-shares-rows="">
          {shown.length === 0 && (
            <li className="flex flex-wrap items-center gap-3 p-4 text-sm text-muted">
              {tr("noMatch")}
              <button type="button" className={`${ui.btn} min-h-11`} onClick={() => setQuery("")}>{tr("search.clear")}</button>
            </li>
          )}
          {shown.map(({ item, i }) => {
            const id = item.id;
            const v = val(id);
            const isLocked = locks.has(id);
            const solo = n === 1;
            const lastFree = !solo && !isLocked && !canMove(ids, locks, id);
            const off = solo || isLocked || lastFree;
            const cap = maxShare(values, locks, id);
            const st = style(i);
            const bad = problem?.id === id;
            const typed = draft?.id === id ? draft.text : String(v);
            const read = bad ? readPercent(problem.text, cap) : null;
            const msg = bad && read && !read.ok ? tr(read.reason === "range" ? "errRange" : "errCap", { max: cap, example: Math.min(cap, 25), locked: 100 - cap }) : "";
            const lockLabel = tr("lock", { n: item.label });
            return (
              <li key={id} className="shares-row" data-share-row={id} data-changed={changed.includes(id) ? "" : undefined}>
                <div data-area="logo" className={`grid size-10 place-items-center overflow-hidden rounded-xl border border-line bg-bg text-[13px] font-bold text-muted ${v === 0 ? "opacity-65" : ""}`}>
                  {item.image
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={item.image.src} alt={item.image.alt} width={40} height={40} loading="lazy" className={`block size-full ${item.image.fit === "contain" ? "object-contain" : "object-cover"}`} />
                    : <span aria-hidden="true">{initials(item.label)}</span>}
                </div>
                <div data-area="who" className="min-w-0">
                  <b className="flex flex-nowrap items-center gap-x-2 text-[15px] font-semibold leading-snug">
                    <span className={`shares-swatch ${st.pattern}`} style={{ "--c": st.color } as React.CSSProperties} aria-hidden="true" />
                    <span className={`min-w-0 flex-1 truncate ${v === 0 ? "text-muted" : ""}`} title={item.label}>{item.label}</span>
                    {v === 0 && <span className="min-w-0 max-w-[55%] flex-none overflow-hidden whitespace-nowrap" data-shares-zero=""><Badge tone="warn"><span aria-hidden="true" className="mr-1">⊘</span>{pct(0)} · {tr("never")}</Badge></span>}
                  </b>
                </div>
                <div data-area="sl">
                  <input type="range" min={0} max={100} step={1} value={v} disabled={off} form={`${uid}-detached`} className="shares-range"
                    style={{ "--c": st.color, "--p": `${v}%` } as React.CSSProperties}
                    aria-label={tr("slider", { n: item.label })} aria-valuetext={`${pct(v)}${isLocked ? ` · ${tr("locked")}` : ""}`}
                    aria-describedby={lastFree ? `${uid}-rest-${i}` : undefined} data-share-slider={id}
                    onChange={(e) => slide(id, Number(e.target.value))} onKeyDown={(e) => onSliderKey(e, id)} />
                </div>
                <div data-area="pct">
                  <label className="relative block">
                    <span className="sr-only">{tr("pct", { n: item.label })}</span>
                    <input type="number" inputMode="numeric" min={0} max={cap} step={1} value={typed} disabled={off} form={`${uid}-detached`} data-share-percent={id}
                      aria-invalid={bad ? true : undefined} aria-describedby={bad ? `${uid}-err-${i}` : undefined}
                      onChange={(e) => setDraft({ id, text: e.target.value })}
                      onBlur={(e) => { if (draft?.id === id) commit(id, e.target.value); }}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(id, e.currentTarget.value); } }}
                      className={`shares-pct-input min-h-11 w-full rounded-xl border bg-bg py-2 pl-3 pr-8 text-right text-[15px] tabular-nums transition-colors hover:border-accent/50 focus:border-accent disabled:bg-neutral-soft disabled:text-muted ${bad ? "border-danger-text" : "border-line-strong"}`} />
                    <span aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted">%</span>
                  </label>
                </div>
                <div data-area="lock">
                  {!solo && (
                    <button type="button" aria-pressed={isLocked} aria-label={lockLabel} title={lockLabel} data-share-lock={id} onClick={() => toggleLock(id)}
                      className={`grid size-11 place-items-center rounded-xl border p-0 transition-colors ${isLocked ? "border-accent-text bg-accent-tint text-accent-text" : "border-line-strong bg-surface text-muted hover:border-accent"}`}>
                      <LockIcon closed={isLocked} />
                    </button>
                  )}
                </div>
                {v > SHARES_DOMINANT && n > 1 && (
                  <p className="col-span-full my-0.5 flex items-center gap-2 rounded-xl bg-warn-soft px-3 py-1.5 text-[13px] font-medium text-warn-text" data-shares-warn="">
                    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-none"><path d="M12 3l10 18H2z" /><path d="M12 10v5M12 18h.01" /></svg>
                    {tr("warn")}
                  </p>
                )}
                {lastFree && <p id={`${uid}-rest-${i}`} className="col-span-full mb-1 text-[13px] text-muted">{tr("restHint")}</p>}
                {bad && msg && <p id={`${uid}-err-${i}`} role="alert" data-field-error="" className="col-span-full mb-1 text-[13px] text-danger-text">{msg}</p>}
              </li>
            );
          })}
        </ul>
      )}

      {n === 1 && (
        <div className="mt-3 rounded-2xl border border-dashed border-line-strong p-5 text-center" data-shares-empty="">
          <p>{tr("oneT")}</p>
          {safeAdd && <a href={safeAdd} className={`${ui.btn} mt-3 min-h-11`}>{tr("oneB")}</a>}
        </div>
      )}

      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-shares-status="">{announce}</div>
      <input type="hidden" name={name} value={writeShares(values, ids)} />
    </section>
  );
}
