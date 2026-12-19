import Link from "next/link";
import { adminCtx } from "@/core/admin";
import { floatingLabels } from "@/components/admin/floating";
import { Segmented } from "@/components/admin/Segmented";
import { HelpTip } from "@/components/admin/HelpTip";
import { StatusPill } from "@/components/admin/StatusPill";
import { ui } from "@/components/admin/ui";
import { APPEARANCE_HREF } from "@/core/adminLinks";
import { loadAppearanceView } from "@/core/skins/appearanceView";
import { getMotion } from "@/core/motion";
import { MOTION_LEVELS } from "@/core/motionConfig";
import { saveMotion } from "../actions";
import { AppearanceHeader } from "../AppearanceHeader";
import { MotionCard } from "../OptionsParts";
import type { Metadata } from "next";
import { adminTitle } from "@/core/adminTitle";

export async function generateMetadata(): Promise<Metadata> {
  return adminTitle(({ t }) => `${t("nav.appearance")}, ${t("appearance.tab.options")}`);
}

/**
 * The Options tab: the site animations (one choice, always saved with a sensible value) and the state of the Light / Dark button for the visitors.
 * The button is not a setting of this page: it comes from the skin and the colors. So it is a STATE (configured / degraded / not configured) with the way to
 * fix it when it can be fixed, never a row that looks like a control (R33).
 */
export default async function AppearanceOptionsPage() {
  const { t } = await adminCtx("admin");
  const view = await loadAppearanceView();
  const motion = await getMotion();
  const two = view.modes.length === 2;
  const state = view.switchAvailable ? "configured" : two ? "oneMode" : "single";
  const only = view.modes[0] === "light" ? "lightOnly" : "darkOnly";
  return (
    <div className="space-y-6 pb-20">
      <AppearanceHeader t={t} current="options" />

      <MotionCard action={saveMotion} floating={floatingLabels(t)} submitLabel={t("appearance.motion.save")} pendingLabel={t("progress.saving")}>
        <Segmented name="motion" label={t("appearance.motion.label")} help={[t("appearance.motion.help"), ...MOTION_LEVELS.map((v) => `${t(`appearance.motion.${v}`)} — ${t(`appearance.motion.${v}Tip`)}`)].join("\n")} helpTip equal defaultValue={motion}
          options={MOTION_LEVELS.map((v) => ({ value: v, label: t(`appearance.motion.${v}`), title: t(`appearance.motion.${v}Tip`) }))} />
      </MotionCard>

      <section aria-labelledby="visitors-title" className={`${ui.card} flex flex-wrap items-center gap-x-3 gap-y-2`} data-testid="visitor-switch" data-switch={view.switchAvailable ? "on" : "off"}>
        <h2 id="visitors-title" className="flex items-center gap-1 text-lg font-semibold">{t("appearance.visitors.title")}<HelpTip always help={t("appearance.visitors.help")} name={t("appearance.visitors.title")} /></h2>
        <StatusPill tone={state === "configured" ? "ok" : state === "oneMode" ? "warn" : "neutral"} testid="visitor-state">{state === "configured" ? t("connection.state.configured") : state === "oneMode" ? t("appearance.visitors.oneMode") : t(`appearance.modes.${only}`)}</StatusPill>
        {state !== "configured" && (
          <>
            <p className="basis-full text-sm" data-testid="visitor-reason">{state === "oneMode" ? t("appearance.visitors.offOneMode") : t("appearance.visitors.offSkin")}</p>
            <Link href={state === "oneMode" ? `${APPEARANCE_HREF}/touches#couleurs` : `${APPEARANCE_HREF}#choose-skin`} className={`${ui.btn} min-h-11`} data-testid="visitor-fix">
              {state === "oneMode" ? t("appearance.visitors.fixColors") : t("appearance.change")} →
            </Link>
          </>
        )}
      </section>
    </div>
  );
}
