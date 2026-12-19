"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { askConfirm } from "@/components/admin/confirmDialog";
import { fontAdvice, type AdviceInfo, type Role } from "@/core/fonts/types";
import { HelpTip } from "@/components/admin/HelpTip";
import { ui } from "@/components/admin/ui";
import { PLAIN_INPUT } from "@/components/admin/managerHints";
import { useAL } from "./AppearanceLabels";
import { deleteFontAction } from "./actions";
import { FONTS_MORE_ID } from "./touchesIds";

/** Une police proposée dans une liste : sa valeur à enregistrer, son nom, son groupe, sa pile CSS (pour s'afficher dans sa propre police) et ce que le conseil en sait. */
export type FontOption = { value: string; label: string; group: string; stack: string | null; info: AdviceInfo | null; /** Police envoyée : les fichiers à supprimer avec elle. */ ids?: string[] };
export type FontGroupModel = { id: string; label: string };


type Ctx = {
  heading: string; body: string; setHeading: (v: string) => void; setBody: (v: string) => void;
  groups: FontGroupModel[]; options: FontOption[]; skin: Props["skin"];
  uploadOpen: boolean; setUploadOpen: (v: boolean) => void; openUpload: () => void; onDelete: (o: FontOption) => void;
  byValue: Map<string, FontOption>;
};
const FontsCtx = createContext<Ctx | null>(null);
function useFonts(): Ctx {
  const c = useContext(FontsCtx);
  if (!c) throw new Error("FontField needs FontsProvider");
  return c;
}

type Props = {
  groups: FontGroupModel[];
  options: FontOption[];
  headingValue: string;
  bodyValue: string;
  /** Piles du skin actif, pour l'aperçu de « celle du skin » (ses polices propres ne sont chargées que sur le site). */
  skin: { body: string; heading: string; headingFollowsBody: boolean };
  /** Règles `@font-face` des aperçus (écrites par le cœur à partir de la bibliothèque et des polices envoyées ; les fichiers ne se téléchargent que si un aperçu les montre). */
  faces: string;
  /** Identifiant du formulaire « Retouches » auquel les deux choix se rattachent (les listes sont HORS du formulaire : l'envoi d'une police est un formulaire à part). */
  formId: string;
  children: React.ReactNode;
};

/** Sans accents ni majuscules : « Lisibilité » se trouve en tapant « lisib » ou « LISIB ». */
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * The two font choices (titles, text) live in ONE state shared by the short path (the text font), the "Fonts" group (the title font, the upload) and the preview.
 * Both choices go with the "Adjustments" form by two hidden fields (`fontHeading`, `fontBody`). The font files are only downloaded when a list is open.
 */
export function FontsProvider({ groups, options, headingValue, bodyValue, skin, faces, formId, children }: Props) {
  const al = useAL();
  const router = useRouter();
  const [uploadOpen, setUploadOpen] = useState(false);
  const [heading, setHeading] = useState(headingValue);
  const [body, setBody] = useState(bodyValue);
  // « Utiliser ma propre police… » : le groupe « Polices » s'ouvre, le formulaire d'envoi aussi, et le champ fichier reçoit le focus (voir FontsUploadBox).
  const openUpload = useCallback(() => {
    const d = document.getElementById(FONTS_MORE_ID);
    if (d instanceof HTMLDetailsElement) d.open = true;
    setUploadOpen(true);
  }, []);
  const remove = async (o: FontOption) => {
    if (!(await askConfirm(al("appearance.font.deleteConfirm", { name: o.label }), { danger: true, confirmLabel: al("appearance.font.delete") }))) return;
    for (const id of o.ids ?? []) { const fd = new FormData(); fd.set("id", id); await deleteFontAction(null, fd); }
    if (heading === o.value) setHeading("");
    if (body === o.value) setBody("");
    router.refresh();
  };
  // Les aperçus ont besoin des polices : une feuille propre à cette page, posée au navigateur (jamais une feuille de skin) et retirée en quittant la page.
  useEffect(() => {
    const style = document.createElement("style");
    style.setAttribute("data-font-preview", "");
    style.textContent = faces;
    document.head.appendChild(style);
    return () => style.remove();
  }, [faces]);
  const byValue = useMemo(() => new Map(options.map((o) => [o.value, o])), [options]);
  const value = useMemo<Ctx>(() => ({ heading, body, setHeading, setBody, groups, options, skin, uploadOpen, setUploadOpen, openUpload, onDelete: remove, byValue }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [heading, body, groups, options, skin, uploadOpen, openUpload, byValue]);
  return (
    <FontsCtx.Provider value={value}>
      <input type="hidden" name="fontHeading" form={formId} value={heading} />
      <input type="hidden" name="fontBody" form={formId} value={body} />
      {children}
    </FontsCtx.Provider>
  );
}

/** One of the two font lists: `body` on the short path, `heading` in the "Fonts" group. */
export function FontField({ role }: { role: Role }) {
  const al = useAL();
  const c = useFonts();
  const value = role === "heading" ? c.heading : c.body;
  const advice = fontAdvice(role, c.byValue.get(value)?.info ?? null);
  return <FontList role={role} label={al(role === "heading" ? "appearance.font.heading" : "appearance.font.body")} value={value} onChange={role === "heading" ? c.setHeading : c.setBody}
    groups={c.groups} options={c.options} advice={advice} onUpload={c.openUpload} onDelete={c.onDelete} />;
}

/** The sample text in the two chosen fonts. The precision about the fonts of a skin goes in the "?" bubble (R32). */
export function FontPreview() {
  const al = useAL();
  const c = useFonts();
  const stackOf = (v: string) => c.byValue.get(v)?.stack ?? null;
  const bodyStack = stackOf(c.body) ?? c.skin.body;
  const headingStack = stackOf(c.heading) ?? (c.body !== "" && c.skin.headingFollowsBody ? bodyStack : c.skin.heading);
  return (
    <figure className="rounded-xl border border-line bg-bg p-4" data-testid="font-preview" aria-label={al("appearance.font.preview")}>
      <figcaption className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted">{al("appearance.font.preview")}
        {(c.heading === "" || c.body === "") && <HelpTip help={al("appearance.font.skinPreview")} name={al("appearance.font.preview")} always />}
      </figcaption>
      <p className="text-2xl leading-tight font-bold [overflow-wrap:anywhere]" style={{ fontFamily: headingStack }} data-testid="preview-heading">{al("appearance.font.sampleTitle")}</p>
      <p className="mt-2 text-base leading-7 [overflow-wrap:anywhere]" style={{ fontFamily: bodyStack }} data-testid="preview-body">
        {al("appearance.font.sampleText")} <strong>{al("appearance.font.sampleBold")}</strong> <em>{al("appearance.font.sampleItalic")}</em>
      </p>
    </figure>
  );
}

/** « Upload my own font (n of max) » and its form (a form of its own, so it sits OUTSIDE the "Adjustments" form). */
export function FontsUploadBox({ uploadSlot, uploadCount, maxFiles }: { uploadSlot: React.ReactNode; uploadCount: number; maxFiles: number }) {
  const al = useAL();
  const c = useFonts();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!c.uploadOpen) return;
    const input = box.current?.querySelector<HTMLInputElement>("input[type=file]");
    box.current?.scrollIntoView({ block: "nearest" });
    input?.focus();
  }, [c.uploadOpen]);
  return (
    <div data-testid="font-upload" id="envoi-police">
      <button type="button" aria-expanded={c.uploadOpen} onClick={() => c.setUploadOpen(!c.uploadOpen)} className="min-h-11 text-sm font-medium text-accent underline underline-offset-2">
        {al("appearance.font.mine.summary", { n: uploadCount, max: maxFiles })}
      </button>
      <div ref={box} hidden={!c.uploadOpen} className="mt-2 rounded-xl border border-line bg-bg p-4">{uploadSlot}</div>
    </div>
  );
}

function FontList({ role, label, value, onChange, groups, options, advice, onUpload, onDelete }: {
  role: Role; label: string; value: string; onChange: (v: string) => void; groups: FontGroupModel[]; options: FontOption[]; advice: ReturnType<typeof fontAdvice>; onUpload: () => void; onDelete: (o: FontOption) => void;
}) {
  const al = useAL();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const current = options.find((o) => o.value === value) ?? options[0]!;

  const q = fold(query.trim());
  const shown = useMemo(() => options.filter((o) => !q || fold(o.label).includes(q) || fold(groups.find((g) => g.id === o.group)?.label ?? "").includes(q)), [options, groups, q]);

  useEffect(() => { if (open) search.current?.focus(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (root.current && !root.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const close = () => { setOpen(false); setQuery(""); trigger.current?.focus(); };
  const pick = (v: string) => { onChange(v); setOpen(false); setQuery(""); trigger.current?.focus(); };
  const buttons = () => Array.from(root.current?.querySelectorAll<HTMLButtonElement>("[role=option]") ?? []);
  const onKeys = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    // Entrée dans la recherche ne doit pas enregistrer tout le formulaire.
    if (e.key === "Enter" && e.target === search.current) { e.preventDefault(); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const list = buttons();
    if (!list.length) return;
    e.preventDefault();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "ArrowDown" ? (at < 0 ? 0 : Math.min(list.length - 1, at + 1)) : at <= 0 ? -1 : at - 1;
    if (next < 0) search.current?.focus(); else list[next]!.focus();
  };

  return (
    <div ref={root} onKeyDown={onKeys} data-testid={`font-${role}`}>
      <span id={`${uid}-l`} className={ui.label}>{label}</span>
      <button ref={trigger} type="button" id={`${uid}-b`} aria-haspopup="listbox" aria-expanded={open} aria-labelledby={`${uid}-l ${uid}-b`} onClick={() => setOpen(!open)}
        className={`${ui.input} flex min-h-11 items-center justify-between gap-3 text-left`}>
        <span className="min-w-0 [overflow-wrap:anywhere]" style={{ fontFamily: current.stack ?? undefined }}>{current.label}</span>
        <span aria-hidden="true" className="shrink-0 text-muted">{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div className="mt-2 rounded-xl border border-line bg-surface p-3" data-testid={`font-panel-${role}`}>
          <label className="block text-sm"><span className="sr-only">{al("appearance.font.search")}</span>
            <input ref={search} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={al("appearance.font.searchExample")} {...PLAIN_INPUT} spellCheck={false}
              className={ui.input} data-testid={`font-search-${role}`} />
          </label>
          <div role="listbox" aria-label={label} className="mt-2 max-h-[min(30rem,65vh)] space-y-3 overflow-y-auto pr-1">
            {shown.some((o) => o.group === "") && (
              <ul role="presentation" className="space-y-1">
                {shown.filter((o) => o.group === "").map((o) => <Option key={o.value} o={o} selected={o.value === value} onPick={pick} onDelete={onDelete} />)}
              </ul>
            )}
            {groups.map((g) => {
              const inGroup = shown.filter((o) => o.group === g.id);
              if (!inGroup.length) return null;
              return (
                <div key={g.id} role="group" aria-label={g.label}>
                  <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">{g.label} <span className="font-normal">({inGroup.length})</span></p>
                  <ul role="presentation" className="space-y-1">
                    {inGroup.map((o) => <Option key={o.value} o={o} selected={o.value === value} onPick={pick} onDelete={onDelete} />)}
                  </ul>
                </div>
              );
            })}
            {shown.length === 0 && (
              <p className="text-sm" role="status">{al("appearance.font.none")}{" "}
                <button type="button" className="font-medium text-accent underline underline-offset-2" onClick={() => { setQuery(""); search.current?.focus(); }}>{al("appearance.font.clearSearch")}</button>
              </p>
            )}
          </div>
          <button type="button" data-testid={`font-own-${role}`} onClick={() => { setOpen(false); setQuery(""); onUpload(); }}
            className="mt-2 flex min-h-11 w-full items-center gap-2 rounded-lg border border-dashed border-line px-3 py-2 text-left text-sm font-medium text-accent hover:bg-bg">
            <span aria-hidden="true">＋</span>{al("appearance.font.useOwn")}
          </button>
        </div>
      )}
      {advice.length > 0 && (
        <ul className="mt-2 space-y-1" data-testid={`font-advice-${role}`}>
          {advice.map((c) => (
            <li key={c} role="note" className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
              <span aria-hidden="true">ℹ</span><span><span className="font-medium">{al("appearance.font.advice")}</span> {al(`appearance.font.advice.${c}`)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Option({ o, selected, onPick, onDelete }: { o: FontOption; selected: boolean; onPick: (v: string) => void; onDelete: (o: FontOption) => void }) {
  const al = useAL();
  return (
    <li role="presentation" className="flex items-stretch gap-1">
      <button type="button" role="option" aria-selected={selected} onClick={() => onPick(o.value)} data-value={o.value}
        className={`flex min-h-11 min-w-0 flex-1 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-lg [overflow-wrap:anywhere] ${selected ? "border-accent bg-accent/10" : "border-transparent hover:border-line hover:bg-bg"}`}
        style={{ fontFamily: o.stack ?? undefined }}>
        <span className="min-w-0">{o.label}</span>
        {selected && <span aria-hidden="true" className="shrink-0 text-sm text-accent">✓</span>}
      </button>
      {o.ids && <button type="button" onClick={() => onDelete(o)} aria-label={`${al("appearance.font.delete")} : ${o.label}`} className="min-h-11 shrink-0 rounded-lg px-3 text-sm text-muted hover:text-red-700">{al("appearance.font.deleteShort")}</button>}
    </li>
  );
}
