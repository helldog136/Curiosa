"use client";

import { createPortal } from "react-dom";
import { startTransition, useActionState, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import type { FieldErrorMap } from "@/core/fieldErrors";
import { FieldErrorsProvider, useFieldErrorsDom } from "./FieldErrors";
import type { FloatingLabels } from "./floating";
import { askConfirm } from "./confirmDialog";
import { ui } from "./ui";
import { PendingButton } from "./PendingButton";
import { OperationProgress } from "./OperationProgress";
import { useProgressText } from "./ProgressLabels";
import { clearSecrets } from "./keepValues";
import { useTrackedRun } from "./useTrackedRun";
import { SecretReveal, type OneTimeSecret } from "./OneTimeSecret";
import { collectNativeErrors, validatableFields, type InvalidKey } from "./nativeValidation";
import { StickyActionBar } from "./StickyActionBar";
import { forgetFormState, publishFormState } from "./formSaveState";
import { ActionStatus } from "./ActionStatus";
import { needsFixFieldsLine, statusFromAnswer, statusLifetime, type ActionStatusValue } from "./actionStatus";

/** `error` : erreur GÉNÉRALE (bandeau). `errors` : erreurs PAR CHAMP, affichées sous chaque champ (voir FieldErrors.tsx) ; une action peut renvoyer l'une, l'autre ou les deux. */
export type ActionState = {
  ok?: string; error?: string; errors?: FieldErrorMap;
  /** Un secret à montrer UNE SEULE FOIS (mot de passe provisoire), avec « Copier » : voir OneTimeSecret.tsx. Il n'existe que dans la réponse de cette action, jamais dans l'adresse ni le stockage. */
  secret?: OneTimeSecret;
} | null;

type Props = {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  children: React.ReactNode;
  submitLabel: string;
  className?: string;
  /** Pas de bouton d'envoi (le formulaire en fournit un) */
  hideSubmit?: boolean;
  /** Bouton d'envoi discret (action secondaire de la page) : l'action principale reste la seule à être pleine couleur. */
  secondary?: boolean;
  /** Bouton d'envoi d'une action rare qui efface (« Supprimer le rôle ») : contour rouge, jamais le bouton plein de la page (R3). */
  danger?: boolean;
  /** Demande confirmation (boîte du navigateur) avant d'envoyer. */
  confirm?: string;
  /** Vide les champs après un succès : pour les formulaires qui CRÉENT quelque chose (utilisateur, redirection, jeton). Par défaut les valeurs saisies restent affichées. */
  reset?: boolean;
  /** Dans une page à onglets : les onglets (séparés par des espaces) où le bouton d'envoi est visible. */
  submitTabs?: string;
  /**
   * Barre flottante en bas, au centre de la page quand des modifications sont enregistrables : « Enregistrer » et « Annuler » restent à portée sans remonter ni
   * descendre dans une longue page de réglages. Pour les formulaires qui MODIFIENT quelque chose (réglages, menu, accueil, entrée), pas pour ceux qui créent.
   */
  floating?: FloatingLabels;
  /**
   * With `floating`: the bar is there from the start, not only once something changed. The save button is in it from the first moment, inactive while there is nothing to
   * save. For the edit page of something that exists (an entry), where the one main button must be in sight without scrolling.
   */
  keepBar?: boolean;
  /** Texte du bouton pendant l'envoi (« Création… ») ; à défaut « Enregistrement… » (barre flottante) ou « Je m'en occupe… ». */
  pendingLabel?: string;
  /** Type d'opération suivie (`install`, `restore`…) : une barre d'étapes RÉELLE s'affiche pendant l'envoi (l'action lit l'identifiant dans le champ `_op`). */
  track?: string;
  /** Identifiant du formulaire : des champs ailleurs dans la page peuvent s'y rattacher par `form="…"` (leurs valeurs partent avec lui). */
  id?: string;
  /** (C5c) Called once after each successful save (the edit window of an account closes itself with it). */
  onSaved?: () => void;
  /** (C5b) The send button is inactive (nothing to save yet: a role dialog whose choice has not changed). The server still checks everything. */
  submitDisabled?: boolean;
};

/** Formulaires dont la barre est affichée en ce moment, dans l'ordre d'apparition : plusieurs barres se superposent sans se recouvrir. */
const shown: string[] = [];
/** Formulaire et état « modifié » de chaque barre affichée : une seule barre sert pour toute la page (celle du premier formulaire), et enregistre tous les formulaires modifiés. */
const registry = new Map<string, { form: HTMLFormElement; dirty: boolean }>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
const never = () => () => {};
function show(id: string, on: boolean, form?: HTMLFormElement | null, dirty = false) {
  if (on && form) registry.set(id, { form, dirty }); else registry.delete(id);
  const i = shown.indexOf(id);
  if (on && i === -1) shown.push(id);
  else if (!on && i !== -1) shown.splice(i, 1);
  emit();
}

/** Empreinte des valeurs actuelles du formulaire (champs texte, listes, cases, champs cachés des éditeurs) : deux empreintes différentes = des modifications. */
function snapshot(form: HTMLFormElement): string {
  const out: [string, string][] = [];
  for (const [k, v] of new FormData(form).entries()) if (typeof v === "string" && !k.startsWith("$ACTION")) out.push([k, v]);
  return JSON.stringify(out);
}

/** Formulaire branché sur une action serveur, avec retour d'erreur / succès. */
export function ActionForm({ action, children, submitLabel, className = "space-y-4", hideSubmit, secondary, danger, confirm: confirmMessage, reset = false, submitTabs, floating, keepBar, pendingLabel, track, id: formId, submitDisabled, onSaved }: Props) {
  const [state, formAction, pending] = useActionState(action, null);
  const p = useProgressText();
  const tracker = useTrackedRun();
  const { end: endTracking } = tracker;
  useEffect(() => { if (!pending) endTracking(); }, [pending, endTracking]);
  const busyLabel = pendingLabel ?? (floating ? p("saving") : p("working"));
  const ref = useRef<HTMLFormElement>(null);
  // Erreurs par champ : les champs nommés sont marqués par useFieldErrorsDom, ceux des éditeurs répétables le sont par l'éditeur (contexte) ; corriger un champ efface son erreur.
  const [cleared, setCleared] = useState<{ for: unknown; keys: string[] }>({ for: null, keys: [] });
  const clearedKeys = cleared.for === state ? cleared.keys : null;
  const fieldErrors = useMemo<FieldErrorMap>(() => Object.fromEntries(Object.entries(state?.errors ?? {}).filter(([k]) => !clearedKeys?.includes(k))), [state, clearedKeys]);
  const clearField = useCallback((path: string) => setCleared((c) => ({ for: state, keys: [...(c.for === state ? c.keys : []), path] })), [state]);
  // Valeur du contexte stable : l'éditeur (menu, grille…) ne se redessine que si une erreur change, pas à chaque rendu du formulaire.
  const fieldErrorsValue = useMemo(() => ({ errors: fieldErrors, clear: clearField }), [fieldErrors, clearField]);
  // Champs obligatoires, adresses, nombres : `noValidate` retire la bulle du navigateur (dans SA langue, sur le libellé) ; le même message que celui du serveur
  // s'écrit sous le champ, avec un exemple et le focus sur le premier. La saisie reste.
  const [clientErrors, setClientErrors] = useState<FieldErrorMap | null>(null);
  useFieldErrorsDom(ref, clientErrors ?? state?.errors, clientErrors ?? state);
  // On n'utilise pas `<form action>` : React remettrait alors tous les champs à leur ancienne valeur après l'envoi (les listes et cases
  // reviendraient à ce qui était affiché avant l'enregistrement). On envoie nous-mêmes, et on ne vide que si `reset` le demande.
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const submitter = (e.nativeEvent as SubmitEvent).submitter ?? undefined;
    const invalid = collectNativeErrors(validatableFields(form), (k: InvalidKey, v) => p(`invalid.${k}`, v));
    if (Object.keys(invalid).length) { setClientErrors(invalid); return; }
    setClientErrors(null);
    if (confirmMessage && !(await askConfirm(confirmMessage, { focusCancel: !!danger }))) return;
    const data = new FormData(form, submitter as HTMLElement | undefined);
    if (track) data.set("_op", tracker.begin());
    startTransition(() => formAction(data));
  }
  useEffect(() => {
    if (state?.ok && !state.error && !state.errors) onSaved?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  useEffect(() => {
    if (!state || !ref.current) return;
    if (state.ok && reset) ref.current.reset();
    // Un mot de passe saisi ne reste jamais affiché après l'envoi, réussi ou refusé (les autres champs gardent leur valeur : après une erreur on corrige, on ne retape pas tout).
    else clearSecrets(ref.current);
  }, [reset, state]);

  // ── Barre flottante ────────────────────────────────────────────────────────────────────────────────────────────────
  const id = useId();
  const baseline = useRef<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const leaving = useRef(false);
  /** Dernier résultat d'envoi déjà « consommé » (affiché quelques secondes, ou remplacé par de nouvelles modifications). */
  const [seen, setSeen] = useState<unknown>(null);
  const latest = useRef<unknown>(null);
  useEffect(() => { latest.current = state; }, [state]);
  const slot = useSyncExternalStore(subscribe, () => shown.indexOf(id), () => -1);
  // The bar goes in the page only once it is in the browser: a bar kept from the start (`keepBar`) must not be drawn while the page is being hydrated (the server never draws it).
  const inBrowser = useSyncExternalStore(never, () => true, () => false);
  useEffect(() => {
    if (!floating) return;
    const form = ref.current;
    if (!form) return;
    // Les éditeurs (menu, accueil, thème…) initialisent leurs champs cachés juste après l'affichage : la référence est prise un instant plus tard.
    const start = window.setTimeout(() => { baseline.current = snapshot(form); }, 500);
    const check = () => { if (baseline.current !== null) { const d = snapshot(form) !== baseline.current; setDirty(d); if (d) setSeen(latest.current); } };
    // Un éditeur React change ses champs cachés sans déclencher d'événement : en plus des événements, un contrôle régulier.
    const poll = window.setInterval(check, 400);
    form.addEventListener("input", check); form.addEventListener("change", check);
    const warn = (e: BeforeUnloadEvent) => { if (!leaving.current && baseline.current !== null && snapshot(form) !== baseline.current) { e.preventDefault(); e.returnValue = ""; } };
    const keys = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && baseline.current !== null && snapshot(form) !== baseline.current) { e.preventDefault(); form.requestSubmit(); } };
    window.addEventListener("beforeunload", warn); window.addEventListener("keydown", keys);
    return () => { window.clearTimeout(start); window.clearInterval(poll); form.removeEventListener("input", check); form.removeEventListener("change", check); window.removeEventListener("beforeunload", warn); window.removeEventListener("keydown", keys); show(id, false); };
  }, [floating, id]);
  // Après un envoi réussi, l'état actuel devient la nouvelle référence : la barre se retire (avec un « Enregistré » de quelques secondes).
  useEffect(() => {
    if (!floating || !ref.current || !state) return;
    if (state.ok) baseline.current = snapshot(ref.current);
    const form = ref.current;
    const recheck = window.setTimeout(() => setDirty(baseline.current !== null && snapshot(form) !== baseline.current), 0);
    const expire = window.setTimeout(() => setSeen(state), 4000);
    return () => { window.clearTimeout(recheck); window.clearTimeout(expire); };
  }, [floating, state]);
  // The status line: a check that failed in the browser, else what the server answered (nothing while sending: the button says it works).
  // A success fades after STATUS_OK_MS like everywhere else (the answer it belongs to is remembered as "faded"); a problem stays until the next send.
  const [faded, setFaded] = useState<unknown>(null);
  // One field in error already says it under the field (and has the focus): a second line "see above" would say the same thing twice (R33.7).
  const [messageShown, setMessageShown] = useState(false);
  useEffect(() => { setMessageShown(!!ref.current?.querySelector("[data-field-error]")); }, [state, clientErrors]);
  const answeredKeys = Object.keys(state?.errors ?? {}).length;
  const oneFieldError = !state?.error && answeredKeys === 1 && !needsFixFieldsLine(1, messageShown);
  const answered: ActionStatusValue = state && !oneFieldError ? statusFromAnswer(state, { done: p("done"), fixFields: p("fixFields") }) : null;
  useEffect(() => {
    if (!state || statusLifetime(answered) === null) return;
    const timer = window.setTimeout(() => setFaded(state), statusLifetime(answered)!);
    return () => window.clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  const status: ActionStatusValue = pending ? null : clientErrors ? (needsFixFieldsLine(Object.keys(clientErrors).length, messageShown) ? { tone: "error", text: p("fixFields") } : null) : faded === state ? null : answered;
  const recent: "ok" | "error" | null = state && state !== seen ? (state.ok ? "ok" : state.error || state.errors ? "error" : null) : null;
  const visible = !!floating && (dirty || recent !== null || !!keepBar);
  useEffect(() => { show(id, visible, ref.current, dirty); }, [id, visible, dirty]);
  // A form with an `id` tells the rest of the page where it stands (the status line in the header of the edit page): changed, sending, last saved.
  const published = !!floating && !!formId;
  useEffect(() => {
    if (!published || !formId) return;
    publishFormState(formId, { dirty, pending });
  }, [published, formId, dirty, pending]);
  useEffect(() => {
    if (!published || !formId || !state?.ok || state.error || state.errors) return;
    publishFormState(formId, { savedAt: Date.now() });
  }, [published, formId, state]);
  useEffect(() => () => { if (formId) forgetFormState(formId); }, [formId]);
  // Read through the store, so the bar follows the moment the form is saved (a plain read of the registry in the render would stay out of date until the next render).
  const anyChanged = useSyncExternalStore(subscribe, () => [...registry.values()].some((r) => r.dirty), () => false);
  const anyDirty = slot === 0 && anyChanged;
  const saveAll = () => { for (const r of [...registry.values()]) if (r.dirty) r.form.requestSubmit(); };

  return (
    // `data-dirty` : lu par les onglets de la page (point sur l'onglet modifié, avertissement avant de quitter par un lien).
    <form id={formId} ref={ref} method="post" noValidate onSubmit={onSubmit} className={className} data-dirty={floating && dirty ? "1" : undefined}>
      <FieldErrorsProvider value={fieldErrorsValue}>{children}</FieldErrorsProvider>
      {state?.secret && <SecretReveal key={state.secret.value} secret={state.secret} />}
      {/* (T-073) The answer is written next to the button that sends (a status line always in the page, announced when it changes). Without a button of its own, at the end
          of the form; with the floating bar, the bar shows the success and this line only announces it (a problem stays written here). */}
      {!hideSubmit && !floating ? (
        <div data-tab={submitTabs}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <PendingButton pending={pending} pendingLabel={busyLabel} disabled={submitDisabled} variant={danger ? "danger" : secondary ? "btn" : "primary"}>{submitLabel}</PendingButton>
            <ActionStatus status={status} testid="action-form-status" />
          </div>
          {track && pending && <OperationProgress kind={track} snap={tracker.snap} lost={tracker.lost} unreachable={tracker.unreachable} className="mt-3 max-w-sm" />}
        </div>
      ) : <ActionStatus status={status} testid="action-form-status" className={floating && status?.tone !== "error" ? "sr-only" : "block"} />}
      {floating && <div aria-hidden="true" className="h-20" />}
      {/* La barre est rendue à la racine de la page : un formulaire peut se trouver dans un onglet masqué (page en onglets), sa barre reste visible. */}
      {floating && visible && slot <= 0 && inBrowser && createPortal(
        <StickyActionBar label={floating.dirty}>
          {dirty || anyDirty ? (
            <>
              {/* With the bar kept from the start, the page already says "unsaved changes" in its own status line: said once (R33.7). */}
              {!keepBar && <span className="hidden text-sm text-muted sm:inline">{floating.dirty}</span>}
              <button type="button" className={`${ui.btn} min-h-11`} disabled={pending} onClick={() => { if (window.confirm(floating.discardConfirm)) { leaving.current = true; window.location.reload(); } }}>{floating.discard}</button>
              <PendingButton type="button" onClick={saveAll} pending={pending} pendingLabel={busyLabel} variant="primary">{submitLabel}</PendingButton>
            </>
          ) : keepBar && recent !== "error" ? (
            // Nothing to save: the same button, inactive. The answer ("Saved at 14:02") is written by the status line of the page.
            <PendingButton type="button" pending={pending} pendingLabel={busyLabel} variant="primary" disabled>{submitLabel}</PendingButton>
          ) : recent === "ok" ? (
            <span className="text-sm font-medium text-ok-text">✓ {floating.saved}</span>
          ) : (
            <span className="text-sm font-medium text-danger-text"><span aria-hidden="true">⚠ </span>{state?.error ?? p("fixFields")}</span>
          )}
        </StickyActionBar>,
        document.body,
      )}
    </form>
  );
}
