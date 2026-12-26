import type { Translator } from "@/core/i18n/dictionary";
import { ConfirmButton } from "@/components/admin/ConfirmButton";
import { FormSaveStatus } from "@/components/admin/FormSaveStatus";
import { ui } from "@/components/admin/ui";
import { ENTRY_FORM_ID } from "../EntryForm";

const CHIP = { draft: ui.chipWarn, scheduled: ui.chip, expired: ui.chipWarn, published: ui.chipOk } as const;

/**
 * Top of the edit page: the way back, the title with the state of the entry, and the line that says where the form stands ("Saved at 14:02", "Unsaved changes").
 * The save button is not here: it is in the bar that stays at the bottom of the window (ActionForm with `keepBar`).
 */
export function EntryHeader({ t, backHref, backName, title, stateKey, updatedAt, adminLocale }: {
  t: Translator; backHref: string; backName: string; title: string | undefined; stateKey: keyof typeof CHIP; /** When the entry was last saved (ISO date). */ updatedAt: string; adminLocale: string;
}) {
  return (
    <div>
      <a href={backHref} className="inline-flex min-h-11 items-center text-sm text-muted hover:text-accent">← {t("entries.backTo", { name: backName })}</a>
      <div className="mt-1 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{title ?? t("entries.new")}</h1>
        <span className={CHIP[stateKey]}>{t(`entries.state.${stateKey}`)}</span>
        <FormSaveStatus formId={ENTRY_FORM_ID} initial={updatedAt} locale={adminLocale} className="sm:ml-auto"
          labels={{ saved: t("entries.savedAt", { time: "{time}" }), savedOn: t("entries.savedOn", { date: "{date}", time: "{time}" }), unsaved: t("floating.dirty"), saving: t("progress.saving") }} />
      </div>
    </div>
  );
}

/**
 * The delete zone: apart from the save button (the foot of the page, under the sections of other modules), written as quiet red links, never the default button.
 * Each link still asks for confirmation, in a window that says what is lost (R24); the line under them says it too and points to the way that loses nothing (« Draft »).
 */
export function EntryDangerZone({ t, title, deleteVersion, deleteEntry }: {
  t: Translator; title: string; /** Only when the entry has another language to keep. */ deleteVersion?: () => Promise<void>; deleteEntry: () => Promise<void>;
}) {
  return (
    <section aria-label={t("entries.dangerTitle")} className="mt-10 space-y-1 border-t border-line pb-24 pt-5">
      <h2 className="text-sm font-medium text-muted">{t("entries.dangerTitle")}</h2>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        {deleteVersion && (
          <form action={deleteVersion}>
            <ConfirmButton quiet message={t("entries.deleteVersionConfirm")}>{t("entries.deleteVersion")}</ConfirmButton>
          </form>
        )}
        <form action={deleteEntry}>
          <ConfirmButton quiet message={t("entries.deleteConfirm", { title })}>{t("entries.delete")}</ConfirmButton>
        </form>
      </div>
      <p className="text-[13px] text-muted">{t("entries.dangerHelp")}</p>
    </section>
  );
}
