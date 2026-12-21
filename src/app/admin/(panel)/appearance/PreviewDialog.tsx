"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { ActionForm } from "@/components/admin/ActionForm";
import { HelpTip } from "@/components/admin/HelpTip";
import { ui } from "@/components/admin/ui";
import { useAL } from "./AppearanceLabels";
import { chooseSkinAction, previewLinkAction } from "./actions";
import { loopTab } from "@/components/admin/modalFocus";

export type PreviewPage = { label: string; path: string };

/**
 * Preview of a skin BEFORE using it: the real page of the site, dressed with the skin, in a window above the page (nothing is saved). The person can choose the page,
 * the width (phone / computer) and, if the skin has both modes, light or dark. "Use this skin" is in the window: they have seen, they choose.
 * The window is controlled (`open`, `onClose`): the "Preview" entry of the row menu opens it. The veil behind is the plain focus veil (no blur).
 */
export function PreviewWindow({ open, onClose, skinId, skinName, bothModes, pages, canChoose, active, onChosen }: {
  open: boolean; onClose: () => void; skinId: string; skinName: string; bothModes: boolean; pages: PreviewPage[]; canChoose: boolean; active: boolean; /** Called once the skin is in place (the row says it, with "Undo"). */ onChosen?: () => void;
}) {
  const al = useAL();
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [path, setPath] = useState(pages[0]?.path ?? "/");
  const [width, setWidth] = useState<"phone" | "desktop">("phone");
  const [mode, setMode] = useState<"auto" | "light" | "dark">("auto");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [, start] = useTransition();
  const id = useId();

  const load = (p: string) => {
    setError(""); setLoading(true);
    start(async () => {
      const r = await previewLinkAction(skinId, p);
      if (r.ok) setSrc(r.url); else { setError(r.error); setLoading(false); }
    });
  };
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) { d.showModal(); load(path); }
    if (!open && d.open) d.close();
  }, [open]);   // eslint-disable-line react-hooks/exhaustive-deps -- opens and closes with `open`; the page chosen later reloads by itself
  // The choice light / dark is put on the page shown (same origin); "Automatic" takes it off.
  const applyMode = (m: "auto" | "light" | "dark") => {
    try {
      const root = frame.current?.contentDocument?.documentElement;
      if (!root) return;
      if (m === "auto") root.removeAttribute("data-mode"); else root.setAttribute("data-mode", m);
    } catch { /* page of another origin: nothing to do */ }
  };
  useEffect(() => { applyMode(mode); }, [mode]);

  return (
    <dialog ref={dialog} onKeyDown={(e) => loopTab(e.nativeEvent, e.currentTarget)} aria-labelledby={`${id}-t`} onClose={() => { setSrc(null); setLoading(false); onClose(); }}
      className="m-0 h-dvh max-h-none w-screen max-w-none border border-line bg-surface p-0 text-fg backdrop:bg-black/45 sm:m-auto sm:h-[90dvh] sm:w-[min(72rem,96vw)] sm:rounded-2xl">
      {open && (
        <div className="flex h-full flex-col">
          <div className="flex flex-wrap items-center gap-3 border-b border-line p-3 sm:px-5">
            <h2 id={`${id}-t`} className="mr-auto text-lg font-semibold">{al("appearance.preview.title", { name: skinName })}</h2>
            <button type="button" className={`${ui.btn} min-h-11`} onClick={() => dialog.current?.close()}>{al("appearance.preview.close")}</button>
          </div>
          <div className="flex flex-wrap items-end gap-3 border-b border-line p-3 sm:px-5">
            {pages.length > 1 && (
              <label className="text-sm"><span className="mb-1 block font-medium">{al("appearance.preview.page")}</span>
                <select value={path} onChange={(e) => { setPath(e.target.value); load(e.target.value); }} className={`${ui.input} min-h-11 !w-auto`}>
                  {pages.map((p) => <option key={p.path} value={p.path}>{p.label}</option>)}
                </select>
              </label>
            )}
            <fieldset className="text-sm"><legend className="mb-1 font-medium">{al("appearance.preview.size")}</legend>
              <div className="inline-flex overflow-hidden rounded-xl border border-line">
                {(["phone", "desktop"] as const).map((w) => (
                  <button key={w} type="button" aria-pressed={width === w} onClick={() => setWidth(w)} className={`min-h-11 px-4 text-sm ${width === w ? "bg-accent font-semibold text-accent-fg" : "bg-surface hover:bg-accent/10"}`}>{al(`appearance.preview.${w}`)}</button>
                ))}
              </div>
            </fieldset>
            {bothModes && (
              <fieldset className="text-sm"><legend className="mb-1 font-medium">{al("appearance.preview.mode")}</legend>
                <div className="inline-flex overflow-hidden rounded-xl border border-line">
                  {(["auto", "light", "dark"] as const).map((m) => (
                    <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={`min-h-11 px-4 text-sm ${mode === m ? "bg-accent font-semibold text-accent-fg" : "bg-surface hover:bg-accent/10"}`}>{al(`appearance.mode.${m}`)}</button>
                  ))}
                </div>
              </fieldset>
            )}
          </div>
          <p role="status" className="px-3 pt-2 text-[13px] text-muted empty:hidden sm:px-5">{loading && !error ? al("appearance.preview.loading") : null}</p>
          <div className="flex min-h-0 flex-1 justify-center overflow-auto bg-bg/60 p-2 sm:p-4">
            {error ? <p role="alert" className="m-4 rounded-lg border border-red-500/50 bg-red-500/10 p-3 text-sm text-red-700">{error}</p> : src && (
              <iframe ref={frame} src={src} title={al("appearance.preview.frameTitle", { name: skinName })} data-testid="preview-frame"
                onLoad={() => { setLoading(false); applyMode(mode); }}
                className={`h-full rounded-xl border border-line bg-white ${width === "phone" ? "w-[390px] max-w-full" : "w-full"}`} />
            )}
          </div>
          {canChoose && !active && (
            <div className="border-t border-line p-3 sm:px-5">
              <ActionForm action={chooseSkinAction} submitLabel={al("appearance.use")} pendingLabel={al("appearance.using")} onSaved={() => { dialog.current?.close(); onChosen?.(); }} className="flex flex-wrap items-center gap-3">
                <input type="hidden" name="id" value={skinId} />
                <HelpTip always help={al("appearance.use.help")} name={al("appearance.use")} />
              </ActionForm>
            </div>
          )}
        </div>
      )}
    </dialog>
  );
}
