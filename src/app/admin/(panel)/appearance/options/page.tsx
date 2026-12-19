import { adminCtx } from "@/core/admin";
import { floatingLabels } from "@/components/admin/floating";
import { ActionForm } from "@/components/admin/ActionForm";
import { Segmented } from "@/components/admin/Segmented";
import { HelpTip } from "@/components/admin/HelpTip";
import { ui } from "@/components/admin/ui";
import { loadAppearanceView } from "@/core/skins/appearanceView";
import { getMotion } from "@/core/motion";
import { MOTION_LEVELS } from "@/core/motionConfig";
import { saveMotion } from "../actions";
import { AppearanceHeader } from "../AppearanceHeader";
import type { Metadata } from "next";
import { adminTitle } from "@/core/adminTitle";

export async function generateMetadata(): Promise<Metadata> {
  return adminTitle(({ t }) => `${t("nav.appearance")}, ${t("appearance.tab.options")}`);
}

export default async function AppearanceOptionsPage() {
  const { t } = await adminCtx("admin");
  const view = await loadAppearanceView();
  const motion = await getMotion();
  return (
    <div className="space-y-8">
      <AppearanceHeader t={t} current="options" />

        <section className={ui.card} data-testid="motion-card">
          <ActionForm action={saveMotion} floating={floatingLabels(t)} submitLabel={t("appearance.motion.save")} pendingLabel={t("progress.saving")} className="space-y-3">
            <Segmented name="motion" label={t("appearance.motion.label")} help={t("appearance.motion.help")} defaultValue={motion}
              options={MOTION_LEVELS.map((v) => ({ value: v, label: t(`appearance.motion.${v}`) }))} />
          </ActionForm>
        </section>

        <section aria-labelledby="visitors-title" className={`${ui.card} space-y-2`} data-testid="visitor-switch">
          <h2 id="visitors-title" className="flex items-center gap-1 text-lg font-semibold">{t("appearance.visitors.title")}{view.switchAvailable && <HelpTip always help={t("appearance.visitors.help")} name={t("appearance.visitors.title")} />}</h2>
          <p className="text-sm" data-switch={view.switchAvailable ? "on" : "off"}>{view.switchAvailable ? t("appearance.visitors.on") : view.modes.length === 2 ? t("appearance.visitors.offOneMode") : t("appearance.visitors.offSkin")}</p>
          {view.switchAvailable && (
            <div aria-hidden="true" className="inline-flex overflow-hidden rounded-xl border border-line text-xs">
              {(["auto", "light", "dark"] as const).map((m) => <span key={m} className={`px-3 py-2 ${m === "auto" ? "bg-accent text-accent-fg" : "bg-surface"}`}>{t(`appearance.mode.${m}`)}</span>)}
            </div>
          )}
        </section>

    </div>
  );
}
