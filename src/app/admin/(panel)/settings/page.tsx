import { floatingLabels } from "@/components/admin/floating";
import { adminCtx } from "@/core/admin";
import { getSettingByLocale, getSetting } from "@/core/settings";
import { systemTimezone, TIMEZONE_SETTING } from "@/core/siteTime";
import { FESTIVE_CHOICES, FESTIVE_SETTING, parseFestivePreference } from "@/core/adminFestive";
import { KNOWN_LOCALES, localeName } from "@/core/i18n/locales";
import { UI_LOCALES } from "@/core/i18n/dictionary";
import { ActionForm } from "@/components/admin/ActionForm";
import { Checkbox, CheckboxGroup, Select, TextArea, TextField } from "@/components/admin/Field";
import { NumberField } from "@/components/admin/NumberField";
import { Segmented } from "@/components/admin/Segmented";
import { SwitchField } from "@/components/admin/Switch";
import { numberHint } from "@/core/adminkit/hints";
import { PER_PAGE_DEFAULT, PER_PAGE_MAX, PER_PAGE_MIN } from "@/core/search/config";
import { searchableTypes } from "@/core/search";
import { getSearchSettings } from "@/core/search/settings";
import { HelpTip } from "@/components/admin/HelpTip";
import { UsageStatsCard } from "./UsageStatsCard";
import { buildPayload, getStatsState } from "@/core/usageStats";
import { ImageField } from "@/components/admin/ImageField";
import { Tabs } from "@/components/admin/Tabs";
import { ui } from "@/components/admin/ui";
import { MoreOptions } from "@/components/admin/MoreOptions";
import { hasRole } from "@/core/permissions";
import { getMailConfig } from "@/core/services/mail";
import { getAiBlocking, getSiteEntity, isLlmsTxtEnabled } from "@/core/seoSettings";
import { saveSettings } from "./actions";

import { saveMail, sendTestMail } from "./mail-actions";
import { saveSearch } from "./search-actions";
import { saveSound } from "./sound-actions";
import { getSoundConfig } from "@/core/backgroundSound";
import { SoundTest } from "@/components/admin/SoundTest";
import { SOUND_CORNERS, SOUND_PAGES, VOLUME_DEFAULT, VOLUME_MAX, VOLUME_MIN } from "@/core/soundConfig";
import Link from "next/link";
import { I18nStatusCard } from "@/components/admin/I18nStatusCard";
import { i18nStatus } from "@/core/i18n/status";
import { LegacyHash } from "@/components/admin/LegacyHash";
import { APPEARANCE_HREF, NAVIGATION_HEADER_HREF, SETTINGS_HREF, SETTINGS_ADDRESS_HREF, SETTINGS_AI_HREF } from "@/core/adminLinks";
import { Suspense } from "react";
import { AiVisibilityPanel } from "./AiVisibilityPanel";
import { siteUrl } from "@/core/config";
import { HostedSections } from "@/components/admin/HostedSections";
import { CoreAnchors } from "@/components/admin/CoreAnchors";
import { coreAnchorMap, plainQuery } from "@/core/modules/coreSections";
import type { Metadata } from "next";
import { adminTitle } from "@/core/adminTitle";

/** Vocabulary tab of `site.general` -> the tab id of this page. */
const HOSTED_TAB: Record<string, string> = { identity: "site", visibility: "search" };
const CORE_ANCHORS = coreAnchorMap(SETTINGS_HREF);

const TRANSLATABLE = ["site.name", "site.tagline", "site.about", "footer.text", "privacy.extra"] as const;

export async function generateMetadata(): Promise<Metadata> {
  return adminTitle(({ t }) => t("nav.settings"));
}

export default async function SettingsPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { t, config, advanced, user, locale } = await adminCtx("admin");
  const hostQuery = plainQuery(await searchParams);
  const statsState = await getStatsState();
  const statsPayload = await buildPayload();
  const search = await getSearchSettings();
  const searchTypes = await searchableTypes(locale);
  const mail = await getMailConfig();
  const isOwner = hasRole(user, "owner");
  const values: Record<string, Record<string, unknown>> = {};
  for (const key of TRANSLATABLE) values[key] = await getSettingByLocale(key);
  const logo = await getSetting<string>("site.logo");
  const timezoneSaved = String((await getSetting<string>(TIMEZONE_SETTING)) ?? "");
  const ai = await getAiBlocking();
  const llmsTxt = await isLlmsTxtEnabled();
  const entity = await getSiteEntity();
  const i18n = await i18nStatus();
  const sound = await getSoundConfig();
  const festive = parseFestivePreference(await getSetting(FESTIVE_SETTING));

  // Icône de l'onglet et image de partage : dans la grille en mode avancé, sous « Plus d'images » en mode simple (sans eux le site se débrouille).
  const extraLogos = (
    <>
              <div className="space-y-1"><ImageField svg name="favicon" label={t("settings.favicon")} defaultValue={config.favicon} uploadLabel={t("action.upload")} help={t("settings.faviconHelp")} /></div>
              <div className="space-y-1"><ImageField name="logoShare" label={t("settings.logoShare")} defaultValue={config.logos.share} uploadLabel={t("action.upload")} help={t("settings.logoShareHelp")} /></div>
    </>
  );

  const aboutFields = (
    <>
      {config.locales.map((l) => (
        <TextArea key={l} name={`site.about__${l}`} label={`${t("settings.about")}${config.locales.length > 1 ? ` — ${localeName(l)}` : ""}`} help={t("settings.aboutHelp")} rows={4} defaultValue={String(values["site.about"]?.[l] ?? "")} />
      ))}
    </>
  );

  const contactFields = (
    <>
      <input type="hidden" name="__contact" value="1" />
      <TextField name="contactEmail" type="email" label={t("settings.contactEmail")} help={t("settings.contactEmailHelp")} defaultValue={config.contactEmail} />
      {advanced && <TextField name="timezone" label={t("settings.timezone")} help={t("settings.timezoneHelp", { zone: systemTimezone() })} defaultValue={timezoneSaved} placeholder="Europe/Brussels" autoComplete="off" />}
      {config.locales.map((l) => (
        <TextField key={l} name={`footer.text__${l}`} label={`${t("settings.footerText")}${config.locales.length > 1 ? ` — ${localeName(l)}` : ""}`} defaultValue={String(values["footer.text"]?.[l] ?? "")} />
      ))}
    </>
  );

  return (
    <div className="space-y-6">
      <header>
        <h1 className={ui.pageTitle}>{t("nav.settings")}</h1>
        <p className={ui.pageIntro}>{t("settings.intro")}</p>
      </header>
      <CoreAnchors map={CORE_ANCHORS} />
      <LegacyHash map={{ appearance: APPEARANCE_HREF, header: NAVIGATION_HEADER_HREF }} />
      <Tabs tabs={[{ id: "site", label: t("settings.identity") }, { id: "languages", label: t("settings.languages") }, { id: "privacy", label: t("settings.privacy") }, { id: "search", label: t("settings.search") }, { id: "sound", label: t("settings.sound") }, { id: "stats", label: t("stats.tab") }, { id: "ai", label: t("settings.ai") }, ...(hasRole(user, "owner") ? [{ id: "mail", label: t("settings.mail") }] : []), ...(advanced ? [{ id: "address", label: t("settings.address") }] : [])]}>
      <div data-tab="site languages privacy">
      <ActionForm action={saveSettings} floating={floatingLabels(t)} submitLabel={t("action.save")} className="space-y-8" submitTabs="site languages privacy">
        {advanced && <input type="hidden" name="__adv" value="1" />}
        <section data-tab="site" className="space-y-5">
          <div className={`${ui.card} space-y-5`}>
            <h3 className="font-semibold">{t("settings.who")}</h3>
            <Segmented name="entityType" label={t("settings.entity")} help={t("settings.entityHelp")} defaultValue={entity}
              options={[{ value: "organization", label: t("settings.entity.organization") }, { value: "person", label: t("settings.entity.person") }]} />
            {config.locales.map((l) => (
              <fieldset key={l} className="space-y-4">
                {config.locales.length > 1 && <legend className="mb-2 text-sm font-medium text-muted">{localeName(l)}</legend>}
                <TextField name={`site.name__${l}`} label={t("settings.siteName")} defaultValue={String(values["site.name"]?.[l] ?? "")} />
                <TextField name={`site.tagline__${l}`} label={t("settings.tagline")} help={t("settings.taglineHelp")} defaultValue={String(values["site.tagline"]?.[l] ?? "")} />
              </fieldset>
            ))}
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
        </section>

        <section data-tab="languages" className="space-y-5">
          <div className={`${ui.card} space-y-5`}>
            <Select name="defaultLocale" label={t("settings.defaultLocale")} defaultValue={config.defaultLocale}
              options={Object.entries(KNOWN_LOCALES).map(([c, n]) => ({ value: c, label: n }))} />
            {/* Version simple : une seule langue suffit à la plupart des sites ; les autres sont repliées (et restent envoyées au formulaire). */}
            <details open={advanced || config.locales.length > 1} className={advanced ? "" : "rounded-xl border border-line bg-bg px-4 py-3"}>
              <summary className={`cursor-pointer ${advanced ? "hidden" : "text-[15px] font-medium"}`}>{t("settings.moreLanguages")}</summary>
              <fieldset className={advanced ? "" : "mt-3"}>
                <legend className={`${ui.label} mb-2 flex items-center gap-1`}>{t("settings.enabledLocales")}<HelpTip help={t("settings.enabledLocalesHelp")} name={t("settings.enabledLocales")} always /></legend>
                <div className="grid gap-1 sm:grid-cols-3">
                  {Object.entries(KNOWN_LOCALES).map(([code, name]) => (
                    <Checkbox key={code} name="enabledLocales" value={code} label={name} defaultChecked={config.locales.includes(code)} />
                  ))}
                </div>
              </fieldset>
            </details>
          </div>
          {advanced && (
            <div className={`${ui.card} space-y-4`}>
              <h3 className="font-semibold">{t("settings.languagesMore")}</h3>
              <Select name="adminLocale" label={t("settings.adminLocale")} help={t("settings.adminLocaleHelp")} defaultValue={config.adminLocale ?? config.defaultLocale}
                options={Object.keys(KNOWN_LOCALES).map((c) => ({ value: c, label: `${localeName(c)}${UI_LOCALES.includes(c) ? "" : ` (${t("settings.fallbackEn")})`}` }))} />
              <Checkbox name="autoDetect" label={t("settings.autoDetect")} help={t("settings.autoDetectHelp")} defaultChecked={config.autoDetect} />
            </div>
          )}
        </section>

        <section data-tab="privacy" className="space-y-5">
          <div className={`${ui.card} space-y-4`}>
            <h3 className="flex items-center gap-1.5 font-semibold">{t("settings.privacyVisits")}<HelpTip help={t("settings.privacyHelp")} name={t("settings.privacyVisits")} always /></h3>
            <Checkbox name="statsEnabled" label={t("settings.stats")} help={t("settings.statsHelp")} defaultChecked={config.statsEnabled} />
            <Checkbox name="newsToggle" label={t("settings.newsToggle")} help={t("settings.newsToggleHelp")} defaultChecked={config.newsToggle} />
          </div>
          <div className={`${ui.card} space-y-4`} id="ai-robots" data-testid="ai-settings">
            <input type="hidden" name="__ai" value="1" />
            <h3 className="flex items-center gap-1.5 font-semibold">{t("settings.aiCard")}<HelpTip help={t("settings.aiExplain")} name={t("settings.aiCard")} always /></h3>
            {ai.fromLegacy && ai.blockAnswers && <p role="note" className="rounded-lg border border-line bg-bg p-3 text-sm" data-testid="ai-legacy-note">{t("settings.aiLegacyNote")}</p>}
            <Segmented name="aiTraining" label={t("settings.aiTraining")} help={t("settings.aiTrainingHelp")} defaultValue={ai.blockTraining ? "block" : "allow"}
              options={[{ value: "block", label: t("settings.aiBlocked") }, { value: "allow", label: t("settings.aiAllowed") }]} />
            <Segmented name="aiAnswers" label={t("settings.aiAnswers")} help={t("settings.aiAnswersHelp")} defaultValue={ai.blockAnswers ? "block" : "allow"}
              options={[{ value: "allow", label: t("settings.aiAllowed") }, { value: "block", label: t("settings.aiBlocked") }]} />
            <Checkbox name="llmsTxt" label={t("settings.llmsTxt")} help={t("settings.llmsTxtHelp")} defaultChecked={llmsTxt} />
            <a href={SETTINGS_AI_HREF} className="inline-block text-sm font-medium text-accent hover:underline">{t("settings.aiSeeChecks")}</a>
          </div>
          <div className={`${ui.card} space-y-4`}>
            <h3 className="flex items-center gap-1.5 font-semibold">{t("settings.privacyPage")}<HelpTip help={t("settings.privacyPageHelp")} name={t("settings.privacyPage")} always /></h3>
            {config.locales.map((l) => (
              <TextArea key={l} name={`privacy.extra__${l}`} label={`${t("settings.privacyExtra")}${config.locales.length > 1 ? ` — ${localeName(l)}` : ""}`} rows={6} defaultValue={String(values["privacy.extra"]?.[l] ?? "")} help={t("settings.privacyExtraHelp")} />
            ))}
            <a href="/privacy" target="_blank" rel="noopener" className="inline-block text-sm font-medium text-accent hover:underline">{t("settings.privacyView")} ↗</a>
          </div>
        </section>

      </ActionForm>
      </div>

      {/* Translation status: outside the settings form (a search field inside it would submit it), in the same "Languages" tab. */}
      <section data-tab="languages" className="space-y-5">
        <I18nStatusCard status={i18n} t={t} />
      </section>

      <section data-tab="search" className="space-y-5">
        <p className={ui.help}>{t("settings.searchIntro")}</p>
        <ActionForm action={saveSearch} floating={floatingLabels(t)} submitLabel={t("settings.searchSave")} pendingLabel={t("progress.saving")} className="space-y-5">
          <div className={`${ui.card} space-y-3`}>
            <SwitchField name="searchEnabled" label={t("settings.searchSwitch")} defaultChecked={search.enabled} onText={t("settings.searchOn")} offText={t("settings.searchOff")} />
            {search.enabled && <a href="/search" target="_blank" rel="noopener" className={`${ui.touch} inline-block text-sm font-medium text-accent hover:underline`}>{t("settings.searchTry")} ↗</a>}
            {searchTypes.length === 0 && <p className={ui.help} data-testid="search-empty">{t("settings.searchEmpty")}</p>}
          </div>
          {(() => {
            const fields = (
              <>
                <Segmented name="searchPlacement" label={t("settings.searchPlacement")} help={t("settings.searchPlacementHelp")} defaultValue={search.placement}
                  options={[{ value: "header", label: t("settings.searchPlace.header") }, { value: "footer", label: t("settings.searchPlace.footer") }, { value: "none", label: t("settings.searchPlace.none") }]} />
                <NumberField name="searchPerPage" label={t("settings.searchPerPage")} unit={t("settings.searchPerPageUnit")} min={PER_PAGE_MIN} max={PER_PAGE_MAX} step={1} emptyValue={PER_PAGE_DEFAULT}
                  hint={numberHint(t, { type: "number", min: PER_PAGE_MIN, max: PER_PAGE_MAX, step: 1, default: PER_PAGE_DEFAULT }, t("settings.searchPerPageUnit"))}
                  defaultValue={search.perPage === PER_PAGE_DEFAULT ? "" : search.perPage}
                  invalidText={t("settings.searchPerPageError", { min: PER_PAGE_MIN, max: PER_PAGE_MAX, example: PER_PAGE_DEFAULT })} />
                {searchTypes.length > 0 && (
                  <CheckboxGroup name="searchTypes" label={t("settings.searchTypes")} help={t("settings.searchTypesHelp")}
                    options={searchTypes.map((x) => ({ value: x.key, label: x.label }))} checked={searchTypes.filter((x) => !search.exclude.includes(x.key)).map((x) => x.key)} />
                )}
              </>
            );
            if (advanced) return <div className={`${ui.card} space-y-4`}><h3 className="font-semibold">{t("settings.searchMore")}</h3>{fields}</div>;
            const where = t(`settings.searchPlace.${search.placement}`);
            const kept = searchTypes.filter((x) => !search.exclude.includes(x.key)).length;
            const summary = [where, t("settings.searchPerPageSummary", { n: search.perPage }), searchTypes.length > 0 && kept < searchTypes.length ? t("settings.searchTypesSummary", { n: kept, total: searchTypes.length }) : t("settings.searchAllContent")].join(" · ");
            return <MoreOptions title={t("settings.searchMore")} summary={summary} defaultOpen={search.placement !== "header" || search.perPage !== PER_PAGE_DEFAULT || search.exclude.length > 0}>{fields}</MoreOptions>;
          })()}
        </ActionForm>
      </section>

      <section data-tab="stats" className="space-y-5" data-testid="settings-stats">
        <p className={ui.help}>{t("stats.intro")}</p>
        <UsageStatsCard enabled={statsState.enabled} payload={statsPayload} t={t} />
      </section>

      <section data-tab="sound" className="space-y-5" data-testid="settings-sound">
        <p className={ui.help}>{t("settings.soundIntro")}</p>
        <ActionForm action={saveSound} floating={floatingLabels(t)} submitLabel={t("settings.soundSave")} pendingLabel={t("progress.saving")} className="space-y-5">
          <div className={`${ui.card} space-y-4`}>
            <SwitchField name="soundEnabled" label={t("settings.soundSwitch")} defaultChecked={sound.enabled} onText={t("settings.soundOn")} offText={t("settings.soundOff")} />
            <p data-testid="sound-state"><span className={sound.enabled && sound.file ? ui.chipOk : ui.chipWarn}>{t(!sound.enabled ? "settings.soundState.off" : !sound.file ? "settings.soundState.waiting" : `settings.soundState.${sound.pages}`)}</span></p>
            <ImageField name="soundFile" kind="audio" label={t("settings.soundFile")} defaultValue={sound.file} uploadLabel={t("action.upload")} />
            <p className={ui.help}>{t(sound.file ? "settings.soundFileHelp" : "settings.soundEmpty")}</p>
            <SoundTest fileName="soundFile" volumeName="soundVolume" labels={{ listen: t("settings.soundTest"), stop: t("settings.soundTestStop"), none: t("settings.soundTestNone"), failed: t("settings.soundTestFailed") }} />
          </div>
          {(() => {
            const fields = (
              <>
                <NumberField name="soundVolume" label={t("settings.soundVolume")} unit={t("settings.soundVolumeUnit")} min={VOLUME_MIN} max={VOLUME_MAX} step={1} emptyValue={VOLUME_DEFAULT}
                  hint={numberHint(t, { type: "number", min: VOLUME_MIN, max: VOLUME_MAX, step: 1, default: VOLUME_DEFAULT }, t("settings.soundVolumeUnit"))}
                  defaultValue={sound.volume === VOLUME_DEFAULT ? "" : sound.volume}
                  invalidText={t("settings.soundVolumeError", { min: VOLUME_MIN, max: VOLUME_MAX, example: VOLUME_DEFAULT })} />
                <Segmented name="soundPages" label={t("settings.soundPages")} defaultValue={sound.pages} options={SOUND_PAGES.map((v) => ({ value: v, label: t(`settings.soundPages.${v}`) }))} />
                <Segmented name="soundCorner" label={t("settings.soundCorner")} defaultValue={sound.corner} options={SOUND_CORNERS.map((v) => ({ value: v, label: t(`settings.soundCorner.${v}`) }))} />
                <SwitchField name="soundStartMuted" label={t("settings.soundMuted")} help={t("settings.soundMutedHelp")} defaultChecked={sound.startMuted} onText={t("settings.soundOn")} offText={t("settings.soundOff")} />
              </>
            );
            const summary = t("settings.soundSummary", { n: sound.volume, pages: t(`settings.soundPages.${sound.pages}`), corner: t(`settings.soundCorner.${sound.corner}`) });
            const changed = sound.volume !== VOLUME_DEFAULT || sound.pages !== "all" || sound.corner !== "bottom-right" || sound.startMuted;
            if (advanced) return <div className={`${ui.card} space-y-4`}><h3 className="font-semibold">{t("settings.soundMore")}</h3>{fields}</div>;
            return <MoreOptions title={t("settings.soundMore")} summary={summary} defaultOpen={changed}>{fields}</MoreOptions>;
          })()}
        </ActionForm>
      </section>

      <section data-tab="ai" className="space-y-5">
        <Suspense fallback={<p className={ui.help} role="status">{t("ai.loading")}</p>}>
          <AiVisibilityPanel />
        </Suspense>
      </section>

      {isOwner && (
        <section data-tab="mail" className="space-y-5">
          <p><span className={mail ? ui.chipOk : ui.chipWarn}>{mail ? t("settings.mailStatusOn") : t("settings.mailStatusOff")}</span></p>
          <ActionForm action={saveMail} floating={floatingLabels(t)} submitLabel={t("settings.mailSave")} className="space-y-5">
            <div className={`${ui.card} space-y-4`}>
              <h3 className="font-semibold">{t("settings.mailServer")}</h3>
              {/* Mode simple : le serveur seul ; le port et la connexion sécurisée (réglés d'avance sur les valeurs courantes) sont rangés sous « Plus d'options ». Les champs repliés partent avec le formulaire : rien n'est perdu. */}
              {advanced ? (
                <>
                  <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
                    <TextField name="mailHost" label={t("settings.mailHost")} defaultValue={mail?.host ?? ""} placeholder="smtp.example.com" autoComplete="off" />
                    <TextField name="mailPort" type="number" label={t("settings.mailPort")} defaultValue={mail?.port ?? 587} />
                  </div>
                  <Checkbox name="mailSecure" label={t("settings.mailSecure")} defaultChecked={mail?.secure ?? false} />
                </>
              ) : (
                <>
                  <TextField name="mailHost" label={t("settings.mailHost")} help={t("settings.mailHostHelp")} defaultValue={mail?.host ?? ""} placeholder="smtp.example.com" autoComplete="off" />
                  <MoreOptions title={t("settings.mailMore")} summary={mail ? t("settings.mailMoreSummary", { port: mail.port ?? 587 }) : undefined} defaultOpen={Boolean(mail && ((mail.port ?? 587) !== 587 || mail.secure))}>
                    <TextField name="mailPort" type="number" label={t("settings.mailPort")} defaultValue={mail?.port ?? 587} />
                    <Checkbox name="mailSecure" label={t("settings.mailSecure")} defaultChecked={mail?.secure ?? false} />
                  </MoreOptions>
                </>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField name="mailUser" label={t("settings.mailUser")} defaultValue={mail?.user ?? ""} autoComplete="off" />
                <TextField name="mailPass" type="password" noManager label={t("settings.mailPass")} help={t("settings.mailPassHelp")} autoComplete="new-password" />
              </div>
            </div>
            <div className={`${ui.card} space-y-4`}>
              <h3 className="font-semibold">{t("settings.mailSender")}</h3>
              <TextField name="mailFrom" label={t("settings.mailFrom")} help={t("settings.mailFromHelp")} defaultValue={mail?.from ?? ""} />
            </div>
          </ActionForm>
          {mail && (
            <ActionForm action={sendTestMail} submitLabel={t("settings.mailTest")} pendingLabel={t("progress.sending")} className="space-y-3">{null}</ActionForm>
          )}
        </section>
      )}
      {advanced && (
        <section data-tab="address" className="space-y-5" data-testid="settings-address">
          <div className={`${ui.card} space-y-4`}>
            <h3 className="font-semibold">{t("domain.current.title")}</h3>
            <p className="break-all text-lg font-semibold" data-testid="settings-address-url">{siteUrl}</p>
            <Link href={SETTINGS_ADDRESS_HREF} className={ui.btnPrimary} data-testid="to-address">{t("settings.addressChange")}</Link>
          </div>
        </section>
      )}
        {/* (0.34.0) Sections that modules add to this page (places `site.general.*`), in the tab they name. */}
        <HostedSections page="site.general" base={SETTINGS_HREF} query={hostQuery} wrap={(tab, children) => <div data-tab={HOSTED_TAB[tab] ?? tab}>{children}</div>} />
      </Tabs>
    </div>
  );
}
