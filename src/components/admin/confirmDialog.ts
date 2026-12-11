import { loopTab } from "./modalFocus";

let count = 0;

/**
 * A question asked in the page, instead of `window.confirm`. The browser silently drops its own box when the tab is not in front (developer tools, another window,
 * a relayed click): the answer is then "no" and the action never runs, without any message. This box always shows and answers the keyboard: Esc cancels, Tab loops
 * inside it, the page behind is inert (native modal `<dialog>`) and, once closed, the focus returns to the element that asked.
 * The box is named by its question. For what erases (`danger`), the focus arrives on the button that gives up, never on the red one (T-071), unless `focusCancel`
 * says otherwise.
 */
export function askConfirm(message: string, opts: { /** Text of the button that confirms (default "Continue"). */ confirmLabel?: string; /** Red confirm button: for what erases. */ danger?: boolean; /** Text of the button that gives up (default "Cancel"). */ cancelLabel?: string; /** The focus arrives on the button that gives up (default: true for `danger`, false otherwise). */ focusCancel?: boolean } = {}): Promise<boolean> {
  const fr = (document.documentElement.lang || "en").toLowerCase().startsWith("fr");
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "m-auto w-[min(92vw,28rem)] rounded-2xl border border-line bg-surface p-6 text-fg shadow-2xl backdrop:bg-black/60";
    dialog.setAttribute("role", "alertdialog");
    const text = document.createElement("p");
    text.id = `confirm-dialog-text-${++count}`;
    text.className = "mb-6 whitespace-pre-line text-base";
    text.textContent = message;
    dialog.setAttribute("aria-labelledby", text.id);
    const row = document.createElement("div");
    row.className = "flex flex-wrap justify-end gap-3";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "min-h-11 rounded-full border border-line px-5 py-2 text-sm font-medium";
    cancel.textContent = opts.cancelLabel ?? (fr ? "Annuler" : "Cancel");
    const ok = document.createElement("button");
    ok.type = "button";
    ok.className = `min-h-11 rounded-full px-5 py-2 text-sm font-semibold ${opts.danger ? "bg-red-600 text-white" : "bg-accent text-accent-fg"}`;
    ok.textContent = opts.confirmLabel ?? (fr ? "Continuer" : "Continue");
    let answer = false;
    cancel.onclick = () => dialog.close();
    ok.onclick = () => { answer = true; dialog.close(); };
    dialog.addEventListener("keydown", (e) => loopTab(e, dialog));
    dialog.addEventListener("close", () => { dialog.remove(); resolve(answer); });
    row.append(cancel, ok);
    dialog.append(text, row);
    document.body.append(dialog);
    dialog.showModal();
    ((opts.focusCancel ?? !!opts.danger) ? cancel : ok).focus();
  });
}
