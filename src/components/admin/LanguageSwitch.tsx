"use client";

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { Segmented, fitsSegmented } from "./Segmented";
import { ui } from "./ui";

/**
 * LANGUAGE SWITCH for a form that holds the same texts in each language of the site (name, tagline, presentation, footer…).
 *
 *  - ONE set of fields is shown, the one of the chosen language; the others stay in the page, `hidden`, so the SAME form sends EVERY value as before: nothing is lost,
 *    nothing is overwritten, no check changes. The switch itself is never sent (its radios belong to no form).
 *  - 2 to 4 languages: side-by-side buttons (`Segmented`: arrows, 44 px, the chosen one carries a ✓). More: a list.
 *  - On a language that is not shown, a mark says "empty" (nothing written in it) or "to fix" (a field in error). An error in a hidden language switches to it
 *    BEFORE the focus goes to the field (rule R22); a native check (`nativeValidation`) reaches hidden fields too.
 *  - Usage: `<LanguageScope>` around everything that depends on the language (it can span several cards), `<LanguageSwitch>` once, and each language's fields in a
 *    `<LanguagePane locale>`. A site with one language draws none of this (the caller renders its fields as they were).
 */
type Ctx = { locales: { code: string; name: string }[]; active: string; choose: (code: string) => void; marks: Record<string, "empty" | "error" | undefined> };
const ScopeContext = createContext<Ctx | null>(null);

type Labels = { label: string; empty: string; fix: string };

const panesOf = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>("[data-lang-pane]"));

/** Nothing written in any field of this language (inside the scope). */
function isEmpty(root: HTMLElement, code: string): boolean {
  const fields = root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(`[data-lang-pane="${CSS.escape(code)}"] input:not([type="hidden"]), [data-lang-pane="${CSS.escape(code)}"] textarea`);
  return Array.from(fields).every((f) => f.value.trim() === "");
}

export function LanguageScope({ locales, initial, emptyAtStart, children }: {
  locales: { code: string; name: string }[]; initial: string;
  /** Languages with nothing written, known by the server: the mark is there from the first paint. */
  emptyAtStart: string[];
  children: React.ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(locales.some((l) => l.code === initial) ? initial : locales[0]!.code);
  const [empty, setEmpty] = useState<string[]>(emptyAtStart);
  const [failing, setFailing] = useState<string[]>([]);
  const choose = useCallback((code: string) => setActive(code), []);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const scan = () => {
      const none = locales.filter((l) => isEmpty(el, l.code)).map((l) => l.code);
      setEmpty((prev) => (prev.join() === none.join() ? prev : none));
      const bad = locales.filter((l) => el.querySelector(`[data-lang-pane="${CSS.escape(l.code)}"] [aria-invalid="true"]`)).map((l) => l.code);
      setFailing((prev) => (prev.join() === bad.join() ? prev : bad));
      return bad;
    };
    // A field in error in a language that is not shown: show that language NOW (the hidden flag is set by hand too, so that the focus that follows finds a visible field).
    const reveal = (bad: string[]) => {
      const shown = el.querySelector<HTMLElement>("[data-lang-pane]:not([hidden])")?.dataset.langPane;
      if (!bad.length || (shown && bad.includes(shown))) return;
      const target = bad[0]!;
      for (const p of panesOf(el)) p.hidden = p.dataset.langPane !== target;
      setActive(target);
    };
    const onChange = () => { scan(); };
    const watcher = new MutationObserver(() => reveal(scan()));
    watcher.observe(el, { subtree: true, attributes: true, attributeFilter: ["aria-invalid"] });
    el.addEventListener("input", onChange); el.addEventListener("change", onChange);
    scan();
    return () => { watcher.disconnect(); el.removeEventListener("input", onChange); el.removeEventListener("change", onChange); };
  }, [locales]);

  const marks: Ctx["marks"] = {};
  for (const l of locales) marks[l.code] = failing.includes(l.code) ? "error" : empty.includes(l.code) ? "empty" : undefined;
  return (
    <ScopeContext.Provider value={{ locales, active, choose, marks }}>
      <div ref={root} data-lang-scope="" className="space-y-5">{children}</div>
    </ScopeContext.Provider>
  );
}

/** The fields of one language: shown only while that language is chosen; always in the page and in the form. */
export function LanguagePane({ locale, children, className }: { locale: string; children: React.ReactNode; className?: string }) {
  const ctx = useContext(ScopeContext);
  return <div data-lang-pane={locale} hidden={ctx ? ctx.active !== locale : undefined} className={className}>{children}</div>;
}

/** The choice of the language shown. Buttons for 2 to 4 languages, a list beyond. The mark appears on the languages that are not shown only. */
export function LanguageSwitch({ labels }: { labels: Labels }) {
  const ctx = useContext(ScopeContext);
  const id = useId();
  if (!ctx || ctx.locales.length < 2) return null;
  const markOf = (code: string) => (code === ctx.active ? undefined : ctx.marks[code]);
  const failing = ctx.locales.filter((l) => markOf(l.code) === "error");
  if (fitsSegmented(ctx.locales.length)) {
    return (
      <div data-lang-switch="">
        <Segmented name="lang-switch" label={labels.label} value={ctx.active} onChange={ctx.choose} unsent showCheck
          options={ctx.locales.map((l) => {
            const m = markOf(l.code);
            return { value: l.code, label: l.name, ...(m ? { mark: m === "error" ? { text: labels.fix, tone: "danger" as const } : { text: labels.empty, tone: "warn" as const } } : {}) };
          })} />
      </div>
    );
  }
  return (
    <div data-lang-switch="">
      <label htmlFor={id} className={ui.label}>{labels.label}</label>
      <select id={id} value={ctx.active} onChange={(e) => ctx.choose(e.target.value)} className={`${ui.input} min-h-11`}>
        {ctx.locales.map((l) => {
          const m = markOf(l.code);
          return <option key={l.code} value={l.code}>{l.name}{m ? ` — ${m === "error" ? labels.fix : labels.empty}` : ""}</option>;
        })}
      </select>
      {/* A list shows the chosen language only: a language in error that is NOT shown (the chosen one has an error too) is named under it, in a word and a shape. */}
      {failing.length > 0 && (
        <p className="mt-1.5 flex flex-wrap gap-1.5" data-lang-failing="">
          {failing.map((l) => <span key={l.code} className={ui.chipDanger}><span aria-hidden="true">⚠</span>{l.name} {labels.fix}</span>)}
        </p>
      )}
    </div>
  );
}
