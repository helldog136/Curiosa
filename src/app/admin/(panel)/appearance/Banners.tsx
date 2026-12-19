import { ActionForm } from "@/components/admin/ActionForm";
import type { Translator } from "@/core/i18n/dictionary";
import type { AppearanceView } from "@/core/skins/appearanceView";
import { undoSkinAction } from "./actions";

/** « Undo »: what the last change of skin (or the last return to the skin's values) can be taken back to. Said on the Skins tab and on the Adjustments tab. */
export function UndoBanner({ view, t, locale }: { view: AppearanceView; t: Translator; locale: "fr" | "en" }) {
  if (!view.snapshot) return null;
  return (
    <div role="status" data-testid="undo-banner" className="space-y-2 rounded-xl border border-line bg-surface p-4 text-sm">
      <p>{view.snapshot.kind === "choose" ? t("appearance.undo.choose", { name: view.snapshot.fromName?.[locale] ?? t("appearance.undo.unknown") }) : t("appearance.undo.reset")}</p>
      <ActionForm action={undoSkinAction} submitLabel={t("appearance.undo.button")} secondary pendingLabel={t("appearance.undo.doing")} className="space-y-1"><input type="hidden" name="what" value="undo" /></ActionForm>
    </div>
  );
}
