"use client";

import { PLAIN_INPUT } from "./managerHints";
import { createContext, startTransition, useActionState, useContext, useEffect, useId, useRef, useState, useTransition, type FormEvent } from "react";
import { clearSecrets, submitKeepingValues } from "./keepValues";
import { useFieldErrorsDom } from "./FieldErrors";
import { useClientChecks } from "./useClientChecks";
import { PendingButton } from "./PendingButton";
import { Spinner } from "./ActionKit";
import { useRouter } from "next/navigation";
import type { AdminField, Block } from "@/core/blocks";
import { ImageField } from "./ImageField";
import { FileField } from "./FileField";
import { SharesField, type SharesLabels } from "./SharesField";
import { GalleryField, type ComposeTestRun, type GalleryLabels } from "./GalleryField";
import type { ComposeLabels } from "./ComposeEditor";
import { composeOption } from "@/core/compose/option";
import { galleryLibrary } from "@/core/gallery";
import { ui } from "./ui";
import { Checkbox, FieldLabel, TextField } from "./Field";
import { valueHintView } from "@/core/adminkit/valueHint";
import { HelpBelow } from "./HelpTip";
import { Switch, SwitchField } from "./Switch";
import { Segmented, fitsSegmented } from "./Segmented";
import { MoreOptions } from "./MoreOptions";
import { NumberField } from "./NumberField";
import { PeriodField, type PeriodLabels } from "./PeriodField";
import { DateTimeField, type DateTimeLabels } from "./DateTimeField";
import { DurationField, type DurationLabels } from "./DurationField";
import { useCropLabels } from "./CropLabels";
import { askConfirm } from "./confirmDialog";
import { EditDialog, DialogLink } from "./EditDialog";
import { useModalWindow, type DiscardGuard } from "./ModalWindow";
import { SAVED_EVENT, type SavedDetail } from "./savedEvent";
import { runModuleAdminAction, runPlaceAdminAction } from "@/app/admin/(panel)/instances/module-actions";
import { usePlaceReturn } from "./PlaceReturn";
import { runEntryPanelAction } from "@/app/admin/(panel)/entries/panel-actions";
import type { ActionState } from "./ActionForm";
import { ActionStatus, useActionStatus, useStatusScope } from "./ActionStatus";
import { isFrameworkSignal, statusFromAnswer, type ActionStatusValue } from "./actionStatus";
import { useProgressText, type ProgressText } from "./ProgressLabels";

/** (T-073) The status line of an answer of a module action (nothing while it runs: the button says it works). */
const answerStatus = (state: ActionState, pending: boolean, p: ProgressText): ActionStatusValue =>
  pending || !state ? null : statusFromAnswer(state, { done: p("done"), fixFields: p("fixFields") });

/** Textes du champ fichier ({max} : taille en Mo à remplacer). */
export type FileLabels = { tooBig: string; sending: string; failed: string; done: string };
const MAX_FILE = 5 * 1024 * 1024;
const mbOf = (bytes: number) => String(Math.round((bytes / 1048576) * 10) / 10).replace(/\.0$/, "");

/** Section ajoutée à l'éditeur d'une entrée : les actions passent par `runEntryPanelAction` (droits d'éditeur, aucune redirection) au lieu des actions du panneau d'une instance. */
export type EntryScope = { panelId: string; entryId: string };
const runner = (instanceId: string, action: string, entry?: EntryScope, back?: string | null): ((prev: ActionState, formData: FormData) => Promise<ActionState>) =>
  entry ? runEntryPanelAction.bind(null, instanceId, entry.panelId, entry.entryId, action) : back ? runPlaceAdminAction.bind(null, instanceId, action, back) : runModuleAdminAction.bind(null, instanceId, action);

type FormBlock = Extract<Block, { type: "adminForm" }>;

/** What a non-destructive extra button of the form (`extraActions`, core 0.14.0) answered: shown beside the buttons; nothing is closed or reset. */
type ExtraResult = { ok?: string; error?: string; errors?: Record<string, string> } | null;

/** One extra button: posts the SAME fields to its own adminAction, keeps the window open and reports the answer to the form. */
function ExtraActionButton({ label, run, formRef, onResult, index, touch = false }: { touch?: boolean; label: string; run: (prev: ActionState, formData: FormData) => Promise<ActionState>; formRef: React.RefObject<HTMLFormElement | null>; onResult: (r: ExtraResult) => void; index: number }) {
  const [state, formAction, pending] = useActionState(run, null);
  useEffect(() => { if (state) onResult(state); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return (
    <PendingButton type="button" variant="btn" pending={pending} testid={`form-extra-${index}`} className={touch ? ui.tap : ""}
      onClick={() => { if (formRef.current) { const data = new FormData(formRef.current); startTransition(() => formAction(data)); } }}>{label}</PendingButton>
  );
}
/** The extra buttons of a form (two at most, valid label and action only). */
const extraOf = (block: FormBlock) => (Array.isArray(block.extraActions) ? block.extraActions : []).filter((a) => a && typeof a.label === "string" && a.label && typeof a.action === "string" && a.action).slice(0, 2);
/** The answer of an extra button, in the shared status line (T-073); a field error is also written under its field. */
function ExtraStatus({ result }: { result: ExtraResult }) {
  const problem = result?.error ?? (result?.errors ? Object.values(result.errors)[0] : undefined);
  const status: ActionStatusValue = problem ? { tone: "error", text: problem } : result?.ok ? { tone: "ok", text: result.ok } : null;
  return <ActionStatus status={status} testid="form-extra-result" className="block" />;
}

/**
 * Textes des contrôles de la 0.6.0 (déjà traduits par le serveur) et ce que le serveur a calculé pour chaque champ : l'indication d'un nombre borné (`hints`) et le
 * résumé du groupe replié « Plus d'options » (`fold`). Absents (autre appelant) : les nouveaux contrôles se rabattent sur un champ texte.
 */
export type FormLabels = {
  locale: string; example: string; more: string;
  period: PeriodLabels; datetime: DateTimeLabels; duration: DurationLabels;
  hints?: Record<string, string>;
  /** Le message d'un nombre hors bornes (par champ), à la place de la bulle du navigateur. */
  invalid?: Record<string, string>;
  fold?: { summary: string; count: number };
  /** (core 0.36.0) The two sentences of `valueHint` (`field.kept`, `field.carried` with its `{source}`); present only when a field of the form has one. */
  valueHint?: { kept: string; carried: string };
  /** Texts of the edit dialog (`presentation: "dialog"`); absent: the form stays in the page. */
  dialog?: DialogLabels;
  /** (core 0.14.0) Texts of the `gallery` field (the `gallery.*` keys); present only when the form has one. Absent: the field falls back to a text field. */
  gallery?: GalleryLabels;
  /** (core 0.57.0) Texts of the `shares` field (the `shares.*` keys); present only when the form has one. Absent: the field falls back to a text field. */
  shares?: SharesLabels;
  /** (core 0.19.0) Texts of the composition editor (`compose.*`); present only when a gallery declares `compose`. */
  compose?: ComposeLabels;
};
/** (0.19.0) Runs another action of the module with given fields (the "Test on the overlay" of the composition editor). Null outside a module form. */
const FormRun = createContext<ComposeTestRun | null>(null);

/** Texts of the edit dialog, already translated by the server. */
export type DialogLabels = { close: string; cancel: string; saved: string; discard: DiscardGuard };

/** Rend un champ déclaré par un module (formulaires d'admin pilotés par les modules). */
function Field({ f, labels }: { f: AdminField; labels?: FormLabels }) {
  const run = useContext(FormRun);
  if (f.kind === "hidden") return <input type="hidden" name={f.name} value={f.value ?? ""} />;
  const example = f.example && labels ? labels.example.replace("{example}", f.example) : undefined;
  // (0.6.0) Interrupteur, boutons segmentés, période, date et heure, durée, nombre borné : un seul contrôle par notion.
  if (f.kind === "switch") return <SwitchField label={f.label} name={f.name} defaultChecked={["on", "1", "true"].includes(f.value ?? "")} help={f.help} example={example} required={f.required} />;
  if (f.kind === "segmented" && fitsSegmented((f.options ?? []).length)) return <Segmented label={f.label} name={f.name} options={f.options ?? []} defaultValue={f.value} help={f.help} example={example} required={f.required} />;
  if (labels && f.kind === "period") return <PeriodField label={f.label} name={f.name} defaultValue={f.value} help={f.help} example={example} required={f.required} locale={labels.locale} labels={labels.period} openEnded={f.openEnded === true} />;
  if (labels && f.kind === "datetime") return <DateTimeField label={f.label} name={f.name} defaultValue={f.value} optionalTime={f.optionalTime} help={f.help} example={example} required={f.required} locale={labels.locale} labels={labels.datetime} />;
  if (labels && f.kind === "duration") return <DurationField label={f.label} name={f.name} defaultValue={f.value} min={f.min} max={f.max} invalidText={labels.invalid?.[f.name]} help={f.help} example={[labels.hints?.[f.name], example].filter(Boolean).join(" · ") || undefined} required={f.required} labels={labels.duration} />;
  if (f.kind === "number" && (f.min !== undefined || f.max !== undefined || f.step !== undefined || f.unit !== undefined)) {
    return <NumberField label={f.label} name={f.name} defaultValue={f.value} min={f.min} max={f.max} step={f.step} unit={f.unit} required={f.required} help={f.help} hint={labels?.hints?.[f.name]} invalidText={labels?.invalid?.[f.name]} example={example}
      emptyValue={f.placeholder} />;
  }
  if (f.kind === "gallery" && labels?.gallery) return <GalleryField name={f.name} label={f.label} defaultValue={f.value} accept={f.accept} max={f.max} min={f.min} itemLabel={f.itemLabel === true} library={galleryLibrary(f.library, f.accept)} required={f.required} help={f.help} example={example} labels={labels.gallery}
    compose={labels.compose ? composeOption(f.compose) : null} composeLabels={labels.compose} testRun={run ?? undefined} />;
  if (f.kind === "shares" && labels?.shares) return <SharesField name={f.name} label={f.label} items={f.shares ?? []} defaultValue={f.value} addHref={f.addHref} help={f.help} labels={labels.shares} words={f.words} />;
  if (f.kind === "image") return <ImageField name={f.name} label={f.label} defaultValue={f.value} uploadLabel="↑" />;
  if (f.kind === "audio") return <ImageField name={f.name} label={f.label} defaultValue={f.value} uploadLabel="↑" kind="audio" required={f.required} />;
  // Case à cocher : `value` « on », « 1 » ou « true » = cochée ; décochée, le champ est absent des `values` reçus par le module.
  if (f.kind === "checkbox") return <Checkbox label={f.label} name={f.name} value="on" defaultChecked={["on", "1", "true"].includes(f.value ?? "")} help={f.help} required={f.required} />;
  if (f.kind === "file") return <FileField f={f} />;
  // (0.36.0) A secret, or a field whose value is set but not shown (`valueHint`): never looks like an empty field, and says that leaving it empty keeps the current value (R33.3).
  if (f.kind === "secret") {
    const hint = valueHintView(f, labels?.valueHint);
    return <TextField label={f.label} name={f.name} help={f.help} example={hint?.line ?? (f.example && labels ? labels.example.replace("{example}", f.example) : undefined)} required={f.required && !hint} type="password"
      placeholder={hint?.placeholder ?? f.placeholder} autoComplete="new-password" noManager />;
  }
  if (f.valueHint && labels?.valueHint) {
    const hint = valueHintView(f, labels.valueHint);
    return <TextField label={f.label} name={f.name} help={f.help} example={hint?.line ?? (f.example ? labels.example.replace("{example}", f.example) : undefined)} required={f.required && !hint} type={f.kind === "url" ? "url" : f.kind === "email" ? "email" : "text"}
      placeholder={hint?.placeholder ?? f.placeholder} autoComplete="off" defaultValue="" />;
  }
  const common = { id: `f_${f.name}`, name: f.name, required: f.required, defaultValue: f.value ?? "", className: ui.input, ...(example ? { "aria-describedby": `ex-${f.name}` } : {}) };
  // Un nouveau genre de champ sur un cœur qui ne le connaît pas (autre appelant) : un champ texte.
  const kind = f.kind === "segmented" || f.kind === "period" || f.kind === "datetime" || f.kind === "duration" || f.kind === "gallery" || f.kind === "shares" ? "text" : f.kind;
  return (
    <div>
      <FieldLabel id={common.id} className={ui.label} help={f.help} text={f.label}>{f.label}</FieldLabel>
      {kind === "textarea" ? (
        <textarea {...common} rows={4} placeholder={f.placeholder} />
      ) : kind === "select" || f.kind === "segmented" ? (
        <select {...common}>{(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
      ) : (
        <input {...common} {...PLAIN_INPUT} type={kind ?? "text"} placeholder={f.placeholder} />
      )}
      <HelpBelow help={f.help} className={ui.help} />
      {example && <p id={`ex-${f.name}`} className={ui.help} data-field-example="">{example}</p>}
    </div>
  );
}

/** Les champs d'un formulaire : les champs cachés, les champs visibles en grille, puis (0.6.0) les champs `folded` sous « Plus d'options » (ouvert d'office si l'un d'eux a déjà une valeur). */
function FormFields({ fields, labels }: { fields: AdminField[]; labels?: FormLabels }) {
  const wide = (f: AdminField) => f.kind === "textarea" || f.kind === "image" || f.kind === "audio" || f.kind === "gallery" || f.kind === "shares" || f.kind === "file" || f.kind === "period" || f.kind === "datetime";
  const grid = (list: AdminField[]) => (
    <div className="grid gap-4 sm:grid-cols-2">
      {list.map((f) => <div key={f.name} className={wide(f) ? "sm:col-span-2" : ""}><Field f={f} labels={labels} /></div>)}
    </div>
  );
  const visible = fields.filter((f) => f.kind !== "hidden" && !f.folded);
  const folded = fields.filter((f) => f.kind !== "hidden" && f.folded);
  return (
    <>
      {fields.filter((f) => f.kind === "hidden").map((f) => <Field key={f.name} f={f} />)}
      {grid(visible)}
      {folded.length > 0 && (
        <MoreOptions title={labels?.more ?? "…"} summary={labels?.fold?.summary} count={labels?.fold?.count} defaultOpen={folded.some((f) => (f.value ?? "") !== "" && f.value !== "0" && f.value !== "off")}>
          {grid(folded)}
        </MoreOptions>
      )}
    </>
  );
}

/**
 * Formulaire qui contient un champ fichier : envoyé à la route du cœur `/api/admin/modules/<instance>/action/<action>` (les actions serveur de Next sont plafonnées
 * à 1 Mo). La taille est vérifiée ICI pour éviter un envoi inutile ; le cœur la revérifie (5 Mo au plus par fichier, texte UTF-8 seulement).
 */
function FileBlockForm({ instanceId, block, labels, form }: { instanceId: string; block: FormBlock; labels: FileLabels; form?: FormLabels }) {
  const router = useRouter();
  const c = useCropLabels();
  const [state, setState] = useState<ActionState>(null);
  const [pending, setPending] = useState(false);
  const p = useProgressText();
  const formRef = useRef<HTMLFormElement>(null);
  useFieldErrorsDom(formRef, state?.errors, state);
  const check = useClientChecks(formRef);
  const fileFields = block.fields.filter((f) => f.kind === "file");
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    if (!check(form)) return;
    const data = new FormData(form);
    for (const f of fileFields) {
      const max = Math.min(MAX_FILE, f.maxBytes && f.maxBytes > 0 ? f.maxBytes : MAX_FILE);
      const file = data.get(f.name);
      if (file instanceof File && file.size > max) { setState({ errors: { [f.name]: labels.tooBig.replace("{max}", mbOf(max)) } }); return; }
      data.set(`$max_${f.name}`, String(max));
      if (typeof f.accept === "string" && f.accept) data.set(`$accept_${f.name}`, f.accept.slice(0, 200));
    }
    setPending(true);
    setState(null);
    const abort = new AbortController();
    const timer = window.setTimeout(() => abort.abort(), 150_000);
    try {
      const res = await fetch(`/api/admin/modules/${encodeURIComponent(instanceId)}/action/${encodeURIComponent(block.action)}`, { method: "POST", body: data, signal: abort.signal, headers: { accept: "application/json" }, credentials: "same-origin" });
      const json = (await res.json().catch(() => null)) as { ok?: string; error?: string; errors?: Record<string, string>; redirect?: string } | null;
      if (json?.error || json?.errors) setState({ error: json.error, errors: json.errors });
      else if (!res.ok) setState({ error: labels.failed });
      else {
        setState({ ok: json?.ok || labels.done });
        if (json?.redirect) router.push(json.redirect); else router.refresh();
      }
    } catch {
      setState({ error: labels.failed });
    } finally {
      window.clearTimeout(timer);
      setPending(false);
    }
  }
  return (
    <form ref={formRef} noValidate onSubmit={onSubmit} className={`${ui.card} space-y-4`}>
      {block.title && <h3 className="text-lg font-semibold">{block.title}</h3>}
      <FormFields fields={block.fields} labels={form} />
      <div className="flex flex-wrap items-center gap-3">
        <PendingButton pending={pending} pendingLabel={labels.sending} variant={block.submitStyle === "secondary" ? "btn" : "primary"} className={block.touch === true ? ui.tap : ""}>{block.submitLabel}</PendingButton>
        {block.cancelHref && <a href={block.cancelHref} className={block.touch === true ? `${ui.btn} ${ui.tap}` : ui.btn} aria-label={c("cancel")}>↩</a>}
        <ActionStatus status={answerStatus(state, pending, p)} />
      </div>
    </form>
  );
}

export function AdminBlockForm({ instanceId, block, entry, fileLabels, labels }: { instanceId: string; block: FormBlock; entry?: EntryScope; fileLabels?: FileLabels; labels?: FormLabels }) {
  // `presentation: "dialog"` (next core release): the same form, in a window above the page. Not in an entry editor, not with a file field, not without the texts.
  if (!entry && block.presentation === "dialog" && labels?.dialog && !block.fields.some((f) => f.kind === "file")) return <DialogBlockForm instanceId={instanceId} block={block} labels={labels} dialog={labels.dialog} />;
  // Un champ fichier n'existe que dans le panneau d'une instance (route dédiée) ; dans l'éditeur d'une entrée il est écarté.
  if (!entry && fileLabels && block.fields.some((f) => f.kind === "file")) return <FileBlockForm instanceId={instanceId} block={block} labels={fileLabels} form={labels} />;
  return <ActionBlockForm instanceId={instanceId} block={entry ? { ...block, fields: block.fields.filter((f) => f.kind !== "file") } : block} entry={entry} labels={labels} />;
}

function ActionBlockForm({ instanceId, block, entry, labels }: { instanceId: string; block: FormBlock; entry?: EntryScope; labels?: FormLabels }) {
  const back = usePlaceReturn();
  const [state, action, pending] = useActionState(runner(instanceId, block.action, entry, back), null);
  const p = useProgressText();
  const formRef = useRef<HTMLFormElement>(null);
  const c = useCropLabels();
  const [extra, setExtra] = useState<ExtraResult>(null);
  useFieldErrorsDom(formRef, state?.errors, state);
  useFieldErrorsDom(formRef, extra?.errors, extra);
  const check = useClientChecks(formRef);
  const send = submitKeepingValues(action);
  // Une erreur garde ce qui a été tapé (pour le corriger). Un formulaire qui CRÉE quelque chose se vide après un succès ; un formulaire de modification (lien « annuler ») garde ses valeurs.
  useEffect(() => {
    if (!state?.ok || !formRef.current) return;
    if (block.cancelHref) clearSecrets(formRef.current); else formRef.current.reset();
  }, [state, block.cancelHref]);
  return (
    <form ref={formRef} noValidate onSubmit={(e) => { if (!check(e.currentTarget)) { e.preventDefault(); return; } send(e); }} className={`${ui.card} space-y-4`}>
      {block.title && <h3 className="text-lg font-semibold">{block.title}</h3>}
      <FormRun.Provider value={(a, data) => runner(instanceId, a, entry, back)(null, data)}><FormFields fields={block.fields} labels={labels} /></FormRun.Provider>
      {extraOf(block).length > 0 && <ExtraStatus result={extra} />}
      <div className="flex flex-wrap items-center gap-3">
        <PendingButton pending={pending} variant={block.submitStyle === "secondary" ? "btn" : "primary"} className={block.touch === true ? ui.tap : ""}>{block.submitLabel}</PendingButton>
        {extraOf(block).map((a, i) => <ExtraActionButton key={a.action} index={i} label={a.label} run={runner(instanceId, a.action, entry, back)} formRef={formRef} onResult={setExtra} touch={block.touch === true} />)}
        {block.cancelHref && <a href={block.cancelHref} className={block.touch === true ? `${ui.btn} ${ui.tap}` : ui.btn} aria-label={c("cancel")}>↩</a>}
        <ActionStatus status={answerStatus(state, pending, p)} />
      </div>
    </form>
  );
}

/**
 * The form of a module in an edit dialog (`presentation: "dialog"`): the SAME fields, the same server action and the same validation as `ActionBlockForm`, in the
 * shared window. Errors stay under the fields (the first one gets the focus) and the typed values are kept; the single main button is in the sticky footer
 * (it submits the form through the `form` attribute); a success closes the window, announces itself near the saved row (see `savedEvent`) and shows the list again.
 */
function DialogBlockForm({ instanceId, block, labels, dialog }: { instanceId: string; block: FormBlock; labels: FormLabels; dialog: DialogLabels }) {
  const back = usePlaceReturn();
  const [state, action, pending] = useActionState(runner(instanceId, block.action, undefined, back), null);
  // (core 0.12.0) The optional destructive button of the footer: the same fields go to ITS action, after a confirmation.
  const secondary = block.secondaryAction;
  const [secondState, secondRun, secondPending] = useActionState(runner(instanceId, secondary?.action ?? "", undefined, back), null);
  const formRef = useRef<HTMLFormElement>(null);
  const formId = useId();
  const [extra, setExtra] = useState<ExtraResult>(null);
  useFieldErrorsDom(formRef, state?.errors, state);
  useFieldErrorsDom(formRef, extra?.errors, extra);
  const check = useClientChecks(formRef);
  const send = submitKeepingValues(action);
  const title = block.title ?? block.submitLabel;
  const error = state?.error ?? secondState?.error ?? (secondState?.errors ? Object.values(secondState.errors)[0] : undefined);
  return (
    <EditDialog title={title} closeLabel={dialog.close} closeHref={block.cancelHref} guard={dialog.discard}
      footer={<DialogFooter formId={formId} submitLabel={block.submitLabel} cancel={dialog.cancel} cancelHref={block.cancelHref} pending={pending} danger={block.danger === true} secondaryStyle={block.submitStyle === "secondary"} error={error}
        status={extraOf(block).length > 0 ? <ExtraStatus result={extra} /> : undefined} extras={extraOf(block).map((a, i) => <ExtraActionButton key={a.action} index={i} label={a.label} run={runner(instanceId, a.action, undefined, back)} formRef={formRef} onResult={setExtra} touch={block.touch === true} />)} />}
      secondary={secondary ? (
        <PendingButton type="button" variant="danger" pending={secondPending} testid="edit-dialog-secondary"
          onClick={async () => {
            if (!formRef.current) return;
            // The red button of the box is never the default focus: Enter does not destroy anything by itself.
            if (!(await askConfirm(secondary.confirm, { confirmLabel: secondary.label, danger: true, focusCancel: true }))) return;
            const data = new FormData(formRef.current);
            startTransition(() => secondRun(data));
          }}>{secondary.label}</PendingButton>
      ) : undefined}>
      <DialogOutcome state={state} formRef={formRef} instanceId={instanceId} saved={dialog.saved} />
      {secondary && <DialogOutcome state={secondState} formRef={formRef} instanceId={instanceId} saved={dialog.saved} />}
      <form id={formId} ref={formRef} noValidate onSubmit={(e) => { if (!check(e.currentTarget)) { e.preventDefault(); return; } send(e); }} className="space-y-4" data-testid="edit-dialog-form">
        <FormRun.Provider value={(a, data) => runner(instanceId, a, undefined, back)(null, data)}><FormFields fields={block.fields} labels={labels} /></FormRun.Provider>
      </form>
    </EditDialog>
  );
}

/** Footer of the edit dialog: a general error (when it concerns no field), then ONE main button with a specific verb and a discreet "Cancel". `danger`: the main button is solid red. */
function DialogFooter({ formId, submitLabel, cancel, cancelHref, pending, error, danger = false, secondaryStyle = false, status, extras }: { formId: string; submitLabel: string; cancel: string; cancelHref?: string; pending: boolean; error?: string; danger?: boolean; /** (core 0.14.0) `submitStyle: "secondary"`: the submit button is outlined. */ secondaryStyle?: boolean; /** The answer of an extra button. */ status?: React.ReactNode; /** (core 0.14.0) The non-destructive extra buttons, between "Cancel" and the main button. */ extras?: React.ReactNode }) {
  const win = useModalWindow();
  return (
    <div className="space-y-2">
      <ActionStatus status={error ? { tone: "error", text: error } : null} testid="edit-dialog-status" className="block" />
      {status}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end sm:gap-3">
        {(() => {
          const look = "inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-sm text-muted underline-offset-2 hover:text-fg hover:underline";
          return cancelHref
            ? <a href={cancelHref} onClick={(e) => { e.preventDefault(); win?.close(); }} className={look} data-testid="edit-dialog-cancel">{cancel}</a>
            : <button type="button" onClick={() => win?.close()} className={look} data-testid="edit-dialog-cancel">{cancel}</button>;
        })()}
        {extras}
        <PendingButton pending={pending} variant={danger ? "dangerSolid" : secondaryStyle ? "btn" : "primary"} form={formId} testid="edit-dialog-submit">{submitLabel}</PendingButton>
      </div>
    </div>
  );
}

/** Renders nothing: on a success, closes the window without asking and tells the list which row was saved. */
function DialogOutcome({ state, formRef, instanceId, saved }: { state: ActionState; formRef: React.RefObject<HTMLFormElement | null>; instanceId: string; saved: string }) {
  const win = useModalWindow();
  useEffect(() => {
    if (!state || state.error || state.errors) return;
    const id = (formRef.current?.elements.namedItem("id") as HTMLInputElement | null)?.value;
    const detail: SavedDetail = { instanceId, id: id || undefined, message: state.ok || saved };
    win?.markClean();
    win?.close(true);
    window.dispatchEvent(new CustomEvent(SAVED_EVENT, { detail }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return null;
}

export function RowActionButton({ instanceId, label, action, href, id, confirm: confirmText, danger, entry, presentation, touch = false }: {
  instanceId: string; label: string; action?: string; href?: string; id?: string; confirm?: string; danger?: boolean; entry?: EntryScope; presentation?: "dialog"; /** Opt-in 44 x 44 px minimum (the `touch` key of the table block). */ touch?: boolean;
}) {
  const back = usePlaceReturn();
  const [state, formAction, pending] = useActionState(runner(instanceId, action ?? "", entry, back), null);
  const p = useProgressText();
  const cls = touch ? `${ui.btn} ${ui.tap}` : ui.btn;
  if (href) return presentation === "dialog" && !entry ? <DialogLink href={href} className={cls}>{label}</DialogLink> : <a href={href} className={cls}>{label}</a>;
  return (
    <form onSubmit={submitKeepingValues(formAction)}>
      <input type="hidden" name="id" value={id ?? ""} />
      <PendingButton pending={pending} variant={danger ? "danger" : "btn"} className={touch ? ui.tap : ""}
        onClick={async (e) => {
          if (!confirmText) return;
          // Boîte dans la page (jamais window.confirm : le navigateur la supprime en silence quand l'onglet n'est pas au premier plan).
          const form = e.currentTarget.form;
          e.preventDefault();
          if (await askConfirm(confirmText, { focusCancel: !!danger })) form?.requestSubmit();
        }}>{label}</PendingButton>
      {/* Le résultat d'un bouton de ligne ne se perd pas : une erreur dit quoi faire, une réussite le confirme (la ligne d'état commune, T-073). */}
      <ActionStatus status={answerStatus(state, pending, p)} small className="mt-1 block max-w-64 whitespace-normal" />
    </form>
  );
}

/**
 * (0.6.0) Interrupteur d'état dans une ligne de tableau : un clic appelle l'adminAction du module avec `{ id, enabled: "1" | "0" }` (l'action DIT l'état voulu, elle
 * n'inverse rien : un double clic ne défait donc jamais le premier). Retour là où on a cliqué, retour arrière si l'action échoue.
 * (R37) Aucun mot d'état à côté : `onText` / `offText` ne servent plus qu'au nom accessible (« Commande !salut, activée »).
 */
export function RowSwitch({ instanceId, action, id, on, label, onText, offText, entry, failedText, savedText }: {
  instanceId: string; action: string; id?: string; on: boolean; label: string; onText?: string; offText?: string; entry?: EntryScope; failedText: string; savedText: string;
}) {
  const back = usePlaceReturn();
  return (
    <Switch quiet label={label} checked={on} onText={onText} offText={offText} failedText={failedText} disabled={!id}
      onToggle={async (next) => {
        const data = new FormData();
        data.set("id", id ?? "");
        data.set("enabled", next ? "1" : "0");
        const res = await runner(instanceId, action, entry, back)(null, data);
        const problem = res?.error ?? (res?.errors ? Object.values(res.errors)[0] : undefined);
        return problem ? { error: problem } : { ok: res?.ok ?? savedText };
      }} />
  );
}

/**
 * (0.6.0) Une action de ligne rangée dans le menu « ⋯ » : un élément de menu pleine largeur (cible de 44 px), même confirmation et même retour qu'un bouton de ligne.
 * (T-073) « en cours » dans l'élément pendant l'action ; la réponse s'écrit dans la ligne d'état du menu (`RowMenu`), qui reste quand l'élément disparaît.
 */
export function RowMenuItem({ instanceId, label, action, href, id, confirm: confirmText, danger, entry, presentation }: {
  instanceId: string; label: string; action?: string; href?: string; id?: string; confirm?: string; danger?: boolean; entry?: EntryScope; presentation?: "dialog";
}) {
  const back = usePlaceReturn();
  const p = useProgressText();
  const [pending, start] = useTransition();
  const own = useActionStatus();
  const scope = useStatusScope();
  const show = scope?.show ?? own.show;
  const item = `flex min-h-11 w-full items-center px-4 text-left text-sm transition-colors hover:bg-bg disabled:cursor-progress disabled:opacity-60 ${danger ? "font-medium text-red-700" : ""}`;
  if (href) return presentation === "dialog" && !entry ? <DialogLink href={href} role="menuitem" className={item}>{label}</DialogLink> : <a href={href} role="menuitem" className={item}>{label}</a>;
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      if (pending) return;
      const data = new FormData(e.currentTarget);
      show(null);
      start(async () => {
        let answer: ActionState;
        try { answer = await runner(instanceId, action ?? "", entry, back)(null, data); } catch (error) { if (isFrameworkSignal(error)) throw error; answer = { error: p("network") }; }
        show(statusFromAnswer(answer, { done: p("done"), fixFields: p("fixFields") }));
      });
    }}>
      <input type="hidden" name="id" value={id ?? ""} />
      <button type="submit" role="menuitem" disabled={pending} aria-busy={pending || undefined} className={item}
        onClick={async (e) => {
          if (!confirmText) return;
          const form = e.currentTarget.form;
          e.preventDefault();
          if (await askConfirm(confirmText, { focusCancel: !!danger })) form?.requestSubmit();
        }}>{label}{pending && <Spinner className="ml-auto" />}</button>
      {!scope && <ActionStatus status={own.status} small className="block px-4 pb-2" />}
    </form>
  );
}
