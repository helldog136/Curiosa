import { HelpTip } from "./HelpTip";
import type { Translator } from "@/core/i18n/dictionary";
import { ADMIN_THEMES, type AdminTheme } from "@/core/adminTheme";
import { MODE_HREF } from "@/core/adminLinks";
import { FESTIVE_CHOICES, type FestiveChoice } from "@/core/adminFestive";
import { setAdminFestive, setAdminMode, setAdminTheme } from "@/app/admin/(panel)/mode/actions";
import { Panel } from "./Page";
import { ui } from "./ui";

/** One group of buttons side by side where the pressed one shows the current choice; each button is a form, so it works without a script. */
const segment = (on: boolean) => `min-h-11 px-4 py-2 text-sm transition-colors ${on ? "bg-accent font-semibold text-accent-fg" : "bg-surface hover:bg-accent/10"}`;

/**
 * "Preferences" of My account: the admin mode (simple or advanced) and the admin theme (auto, light, dark). They used to sit at the bottom of the sidebar.
 * Both apply at once and only to the person who changes them (mode: stored on the account; theme: a cookie of this browser).
 * `festive`: the festive decoration choice of this browser, given ONLY while a festive period is on and the site has not turned it off (R33: no
 * control for something that does not exist right now); null hides the group.
 */
export function AdminPreferences({ t, advanced, theme, festive = null }: { t: Translator; advanced: boolean; theme: AdminTheme; festive?: FestiveChoice | null }) {
  return (
    <Panel title={t("account.prefs.title")} id="prefs" testid="prefs-card">
      <div className="space-y-5">
        <div role="group" aria-labelledby="pref-mode" className="space-y-2" data-testid="pref-mode">
          <p id="pref-mode" className="flex items-center gap-1 font-medium">{t("account.prefs.mode")}<HelpTip help={t("account.prefs.modeHelp")} name={t("account.prefs.mode")} always /></p>
          <div className="inline-flex overflow-hidden rounded-xl border border-line">
            {([false, true] as const).map((adv) => (
              <form key={String(adv)} action={setAdminMode.bind(null, adv)}>
                <button aria-pressed={advanced === adv} className={segment(advanced === adv)}>{adv ? t("mode.advanced") : t("mode.simple")}</button>
              </form>
            ))}
          </div>
          <p className={ui.help}><a href={MODE_HREF} className={`${ui.touch} underline hover:text-accent`}>{t("mode.page.title")}</a></p>
        </div>
        <div role="group" aria-labelledby="pref-theme" className="space-y-2" data-testid="pref-theme">
          <p id="pref-theme" className="flex items-center gap-1 font-medium">{t("theme.admin")}<HelpTip help={t("account.prefs.themeHelp")} name={t("theme.admin")} always /></p>
          <div className="inline-flex overflow-hidden rounded-xl border border-line">
            {ADMIN_THEMES.map((id) => (
              <form key={id} action={setAdminTheme.bind(null, id)}>
                <button aria-pressed={theme === id} className={segment(theme === id)}>{t(`theme.admin.${id}`)}</button>
              </form>
            ))}
          </div>
        </div>
        {festive && (
          <div role="group" aria-labelledby="pref-festive" className="space-y-2" data-testid="pref-festive">
            <p id="pref-festive" className="flex items-center gap-1 font-medium">{t("account.prefs.festive")}<HelpTip help={t("account.prefs.festiveHelp")} name={t("account.prefs.festive")} always /></p>
            <div className="inline-flex overflow-hidden rounded-xl border border-line">
              {FESTIVE_CHOICES.map((id) => (
                <form key={id} action={setAdminFestive.bind(null, id)}>
                  <button aria-pressed={festive === id} className={segment(festive === id)}>{t(`account.prefs.festive.${id}`)}</button>
                </form>
              ))}
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}
