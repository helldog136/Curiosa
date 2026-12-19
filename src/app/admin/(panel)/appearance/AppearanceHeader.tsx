import { APPEARANCE_HREF } from "@/core/adminLinks";
import { LinkTabs } from "@/components/admin/LinkTabs";
import { ui } from "@/components/admin/ui";
import type { Translator } from "@/core/i18n/dictionary";

/** The three tabs of the Appearance page: each has its own address (a link, no script). `touches` is the tab « Adjustments » (its address keeps the first spelling). */
export type AppearanceTab = "skins" | "touches" | "options";
export const APPEARANCE_TAB_HREF: Record<AppearanceTab, string> = { skins: APPEARANCE_HREF, touches: `${APPEARANCE_HREF}/touches`, options: `${APPEARANCE_HREF}/options` };
const TABS: AppearanceTab[] = ["skins", "touches", "options"];

/** The head of every tab: the page name (h1, same on all tabs), the one sentence that says what THIS tab is for (R1), and the tabs. */
export function AppearanceHeader({ t, current }: { t: Translator; current: AppearanceTab }) {
  return (
    <header className="space-y-4">
      <div>
        <h1 className={ui.pageTitle}>{t("nav.appearance")}</h1>
        <p className={ui.pageIntro} data-testid="tab-intro">{t(`appearance.tab.${current}.intro`)}</p>
      </div>
      <LinkTabs label={t("appearance.tabs.label")} testid="appearance-tabs" current={current}
        tabs={TABS.map((id) => ({ id, href: APPEARANCE_TAB_HREF[id], label: t(`appearance.tab.${id}`) }))} />
    </header>
  );
}
