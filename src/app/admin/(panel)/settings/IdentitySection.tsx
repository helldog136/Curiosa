import { Fragment } from "react";
import { localeName } from "@/core/i18n/locales";
import { FESTIVE_CHOICES, type FestiveChoice } from "@/core/adminFestive";
import type { Translator } from "@/core/i18n/dictionary";
import type { SiteConfig } from "@/core/settings";
import { TextArea, TextField } from "@/components/admin/Field";
import { Segmented } from "@/components/admin/Segmented";
import { ImageField } from "@/components/admin/ImageField";
import { MoreOptions } from "@/components/admin/MoreOptions";
import { LanguagePane, LanguageScope, LanguageSwitch } from "@/components/admin/LanguageSwitch";
import { ui } from "@/components/admin/ui";

/** The texts that exist once per language of the site, in the order the form reads them. */
export const PER_LANGUAGE_KEYS = ["site.name", "site.tagline", "site.about", "footer.text"] as const;

/**
 * The "Name and logo" tab of the site settings (the content of its form; the form, its button and the other tabs stay in `page.tsx`).
 * A site with SEVERAL languages shows ONE set of texts, the one of the chosen language, under a language switch (`LanguageSwitch`): the other languages' fields stay in
 * the page, hidden, and are sent by the same form with the same names (nothing is lost, nothing is overwritten). A site with one language is drawn as it always was.
 */
export function IdentitySection({ t, config, advanced, values, logo, entity, festive, timezoneSaved, systemZone }: {
  t: Translator; config: SiteConfig; advanced: boolean;
  /** Saved text of each per-language setting, by language: `values["site.name"]["fr"]`. */
  values: Record<string, Record<string, unknown>>;
  logo: string | null | undefined; entity: string; festive: FestiveChoice; timezoneSaved: string; systemZone: string;
}) {
  const multi = config.locales.length > 1;
  const text = (key: string, l: string) => String(values[key]?.[l] ?? "");
  /** The fields of one language: inside its pane when the site has several languages, as they are otherwise. */
  const pane = (l: string, node: React.ReactNode, className?: string) => (multi ? <LanguagePane key={l} locale={l} className={className}>{node}</LanguagePane> : <Fragment key={l}>{node}</Fragment>);
  const suffix = (l: string) => (multi ? ` — ${localeName(l)}` : "");

  // Icône de l'onglet et image de partage : dans la grille en mode avancé, sous « Plus d'images » en mode simple (sans eux le site se débrouille).
  const extraLogos = (
    <>
      <div className="space-y-1"><ImageField svg name="favicon" label={t("settings.favicon")} defaultValue={config.favicon} uploadLabel={t("action.upload")} help={t("settings.faviconHelp")} /></div>
      <div className="space-y-1"><ImageField name="logoShare" label={t("settings.logoShare")} defaultValue={config.logos.share} uploadLabel={t("action.upload")} help={t("settings.logoShareHelp")} /></div>
    </>
  );

  /** The panes of one text, side by side in ONE box: a hidden pane at the end of a stack would leave its gap under the one that is shown. */
  const panes = (nodes: React.ReactNode) => (multi ? <div>{nodes}</div> : <>{nodes}</>);

  const aboutFields = panes(config.locales.map((l) => pane(l, <TextArea name={`site.about__${l}`} label={`${t("settings.about")}${suffix(l)}`} help={t("settings.aboutHelp")} rows={4} defaultValue={text("site.about", l)} />)));

  const contactFields = (
    <>
      <input type="hidden" name="__contact" value="1" />
      <TextField name="contactEmail" type="email" label={t("settings.contactEmail")} help={t("settings.contactEmailHelp")} defaultValue={config.contactEmail} />
      {advanced && <TextField name="timezone" label={t("settings.timezone")} help={t("settings.timezoneHelp", { zone: systemZone })} defaultValue={timezoneSaved} placeholder="Europe/Brussels" autoComplete="off" />}
      {panes(config.locales.map((l) => pane(l, <TextField name={`footer.text__${l}`} label={`${t("settings.footerText")}${suffix(l)}`} defaultValue={text("footer.text", l)} />)))}
    </>
  );

  const body = (
    <>
      <div className={`${ui.card} space-y-5`}>
        <h3 className="font-semibold">{t("settings.who")}</h3>
        <Segmented name="entityType" label={t("settings.entity")} help={t("settings.entityHelp")} defaultValue={entity}
          options={[{ value: "organization", label: t("settings.entity.organization") }, { value: "person", label: t("settings.entity.person") }]} />
        {multi && <LanguageSwitch labels={{ label: t("entries.language"), empty: t("settings.langEmpty"), fix: t("settings.langFix") }} />}
        {config.locales.map((l) => {
          const fields = (
            <>
              <TextField name={`site.name__${l}`} label={t("settings.siteName")} defaultValue={text("site.name", l)} />
              <TextField name={`site.tagline__${l}`} label={t("settings.tagline")} help={t("settings.taglineHelp")} defaultValue={text("site.tagline", l)} />
            </>
          );
          return multi ? pane(l, fields, "space-y-4") : <fieldset key={l} className="space-y-4">{fields}</fieldset>;
        })}
        {advanced ? aboutFields : (
          <MoreOptions title={t("settings.about")} defaultOpen={Object.values(values["site.about"] ?? {}).some(Boolean)}>{aboutFields}</MoreOptions>
        )}
      </div>
      <div className={`${ui.card} space-y-4`}>
        <h3 className="font-semibold">{t("settings.logos")}</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1"><ImageField svg name="logoWide" label={t("settings.logoWide")} defaultValue={config.logos.wide} uploadLabel={t("action.upload")} help={t("settings.logoWideHelp")} /></div>
          <div className="space-y-1"><ImageField svg name="logo" label={t("settings.logoSquare")} defaultValue={logo} uploadLabel={t("action.upload")} help={t("settings.logoSquareHelp")} /></div>
          {advanced && extraLogos}
        </div>
        {!advanced && (
          <MoreOptions title={t("settings.logosMore")} summary={t("settings.logosMoreSummary")} defaultOpen={Boolean(config.favicon || config.logos.share)}>
            <div className="grid gap-4 sm:grid-cols-2">{extraLogos}</div>
          </MoreOptions>
        )}
        <details className="rounded-xl border border-line p-3" open={!!(config.logos.wideDark || config.logos.squareDark)}>
          <summary className="cursor-pointer text-sm font-medium">{t("settings.logosDark")}</summary>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <ImageField svg name="logoWideDark" help={t("settings.logosDarkHelp")} label={t("settings.logoWideDark")} defaultValue={config.logos.wideDark} uploadLabel={t("action.upload")} />
            <ImageField svg name="logoDark" label={t("settings.logoSquareDark")} defaultValue={config.logos.squareDark} uploadLabel={t("action.upload")} />
          </div>
        </details>
      </div>
      {/* Contact et pied de page : des réglages de tous les jours (la politique de confidentialité et la Santé du site s'y réfèrent), donc aussi en mode simple. Seul le fuseau horaire reste avancé. */}
      {advanced ? (
        <div className={`${ui.card} space-y-4`}>
          <h3 className="font-semibold">{t("settings.contactCard")}</h3>
          {contactFields}
        </div>
      ) : (
        <MoreOptions title={t("settings.contactCard")} summary={config.contactEmail || undefined} defaultOpen={Boolean(config.contactEmail || Object.values(values["footer.text"] ?? {}).some(Boolean))}>
          {contactFields}
        </MoreOptions>
      )}
      {/* Advanced only (R7): the festive decoration of the admin (December), on by default; "Off" turns it off for the whole team. */}
      {advanced && (
        <div className={ui.card} data-testid="settings-admin-festive">
          <Segmented name="adminFestive" label={t("settings.adminFestive")} defaultValue={festive}
            options={FESTIVE_CHOICES.map((v) => ({ value: v, label: t(`settings.adminFestive.${v}`), ...(v === "auto" ? { tip: t("settings.adminFestive.autoTip") } : {}) }))} />
        </div>
      )}
    </>
  );

  return (
    <section data-tab="site" className="space-y-5">
      {multi ? (
        <LanguageScope locales={config.locales.map((code) => ({ code, name: localeName(code) }))} initial={config.defaultLocale}
          emptyAtStart={config.locales.filter((l) => PER_LANGUAGE_KEYS.every((k) => !text(k, l).trim()))}>
          {body}
        </LanguageScope>
      ) : body}
    </section>
  );
}
