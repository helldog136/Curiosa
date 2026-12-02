import { pickLogo } from "@/core/logos";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { siteIconLinks } from "@/core/favicon";
import { requestedPageSkin } from "@/core/content/pageSkin";
import { resolveLook } from "@/core/skins/render";
import { PREVIEW_HEADER, verifyPreview } from "@/core/skins/previewToken";
import { getAuthSecret } from "@/core/secret";
import { RTL_LOCALES } from "@/core/i18n/locales";
import { getVisitorLocale, getVisitorTranslator, LOCALE_HEADER, PATH_HEADER } from "@/core/i18n/request";
import { runSlot } from "@/core/modules/runtime";
import { getSiteConfig } from "@/core/settings";
import { siteUrl } from "@/core/config";
import { getCoreVersion } from "@/core/modules/compat";
import { feedPath } from "@/core/feeds";
import { jsonLd, languageAlternates, pageUrl, SEARCH_TERM_PLACEHOLDER, sameAsList, siteJsonLd, socialMeta } from "@/core/seo";
import { getSiteEntity } from "@/core/seoSettings";
import { loadSocialLinks } from "@/core/social";
import { prisma } from "@/core/db";
import { Blocks, HeadTags } from "@/components/site/Blocks";
import { CookieTray } from "@/components/site/CookieTray";
import { CHOICE_COOKIE, TRAY_TEXT_KEYS, trayState, type TrayLabels } from "@/core/cookieTray";
import { NEWS_COOKIE } from "@/core/visit";
import { withLocale } from "@/core/links";
import { Footer } from "@/components/site/Footer";
import { Header } from "@/components/site/Header";
import { VisitBeacon } from "@/components/site/VisitBeacon";
import { BackgroundSound } from "@/components/site/BackgroundSound";
import { activeSound } from "@/core/backgroundSound";
import { getMotion } from "@/core/motion";
import { REVEAL_SCRIPT_URL } from "@/core/motionConfig";
import { CodeCopyProvider } from "@/components/site/CodeBlock";
import { codeCopyLabels } from "@/components/site/codeCopyLabels";
import { SETUP_HREF } from "@/core/adminLinks";
import "../globals.css";

/** Chemin demandé SANS préfixe de langue (posé par proxy.ts) ; « / » à défaut. */
async function currentPath(): Promise<string> {
  const raw = (await headers()).get(PATH_HEADER) ?? "/";
  return raw.startsWith("/") ? raw : "/";
}

/** Aperçu d'un skin demandé par la page Apparence (jeton signé, quinze minutes) : le skin à montrer, ou null. Rien n'est enregistré. */
async function previewedSkin(): Promise<string | null> {
  const token = (await headers()).get(PREVIEW_HEADER);
  return token ? verifyPreview(token, getAuthSecret()) : null;
}

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getVisitorLocale();
  const config = await getSiteConfig(locale);
  const base = await getSiteConfig();
  const path = await currentPath();
  const share = pickLogo(config.logos, "share", false);
  // Adresse canonique et versions par langue de la page courante. Les pages qui n'existent pas dans toutes les langues
  // (une entrée traduite en partie) redéfinissent `alternates` elles-mêmes.
  const alt = languageAlternates(siteUrl, base.locales, locale, base.defaultLocale, path);
  return {
    ...((await previewedSkin()) !== null ? { robots: { index: false, follow: false } } : {}),
    metadataBase: new URL(siteUrl),
    // Declarative and built in: which software the page was produced by (no setting, no skin can change it).
    generator: `Curiosa ${getCoreVersion()}`,
    title: { default: config.name, template: `%s | ${config.name}` },
    description: config.tagline || undefined,
    icons: siteIconLinks(pickLogo(config.logos, "favicon", false), pickLogo(config.logos, "icon", false)),
    alternates: { canonical: alt.canonical, ...(alt.languages ? { languages: alt.languages } : {}) },
    ...socialMeta({ siteName: config.name, title: config.name, description: config.tagline || undefined, image: share, url: alt.canonical, locale }),
  };
}

export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  // Pas encore configuré : on envoie vers l'onboarding plutôt que d'afficher un site vide.
  if ((await prisma.user.count()) === 0) redirect(SETUP_HREF);

  const config = await getSiteConfig();
  const urlLocale = (await headers()).get(LOCALE_HEADER);
  if (urlLocale && !config.locales.includes(urlLocale)) notFound();

  const locale = await getVisitorLocale();
  const localized = await getSiteConfig(locale);
  const t = await getVisitorTranslator();
  // L'apparence : basic < pièces des modules < skin actif (`skin.active`, absent = basic) < retouches de la personne (core/skins/render.ts). Sans skin choisi,
  // la feuille est celle d'avant les skins (mêmes valeurs) ; elle ne touche jamais l'administration.
  const preview = await previewedSkin();
  // (0.45.0) A page may ask for an installed site skin of its own (page setting "Skin for this page"): the WHOLE frame (header, menu, footer, tray) then wears it, so the page is a
  // faithful preview of that skin. The address decides, and every address is a full document load, so nothing leaks to another page. A preview link wins over it.
  const pageSkin = preview === null ? await requestedPageSkin(await currentPath(), locale) : null;
  const look = await resolveLook(localized, preview !== null ? { previewSkinId: preview } : pageSkin !== null ? { pageSkinId: pageSkin } : {});
  const css = look.sheet;
  const layers = look.layers;
  const headerConfig = look.headerLayout === localized.header.layout ? localized : { ...localized, header: { ...localized.header, layout: look.headerLayout } };

  const profiles = sameAsList((await loadSocialLinks(locale)).map((s) => s.href));
  const entity = await getSiteEntity();
  const [headBlocks, bannerBlocks] = await Promise.all([runSlot("layout.head", locale), runSlot("layout.banner", locale)]);

  // Bandeau de cookies : décidé ici, côté serveur, d'après le réglage et les cookies du visiteur (donc aucun clignotement au chargement).
  const jar = await cookies();
  const tray = trayState({ enabled: config.newsToggle, newsCookie: jar.get(NEWS_COOKIE)?.value, choiceCookie: jar.get(CHOICE_COOKIE)?.value });
  const trayLabels = Object.fromEntries(TRAY_TEXT_KEYS.map((k) => [k, t(`cookies.${k}`)])) as TrayLabels;

  // Son de fond (réglé dans Réglages › Son de fond) : monté ICI, dans le gabarit, pour que la lecture continue d'une page à l'autre. Jamais dans un aperçu de skin.
  const sound = preview === null ? await activeSound() : null;
  // Site animations (Appearance): the level goes on <html> (the core sheet reads it) and, unless it is "none", the reveal script is loaded at the end of <body>.
  const motion = await getMotion();

  return (
    <html lang={locale} dir={RTL_LOCALES.has(locale) ? "rtl" : "ltr"} data-skin={look.composed.skinId} data-accent2={look.composed.hasAccent2 ? "1" : undefined} data-surface={look.composed.hasChosenSurface ? "1" : undefined} data-motion={motion === "none" ? undefined : motion}>
      <head>
        {/* Bascule clair / sombre du visiteur : script du cœur, même origine, BLOQUANT (ni defer ni async) pour poser data-mode avant le premier rendu ; seulement si le skin a les deux modes. */}
        {/* eslint-disable-next-line @next/next/no-sync-scripts -- voulu : le script doit être bloquant pour que le mode soit posé avant le premier rendu (docs/SKINS.md §3.8) */}
        {look.modeScriptUrl && <script src={look.modeScriptUrl} />}
        <style dangerouslySetInnerHTML={{ __html: css }} />
        <link rel="alternate" type="application/rss+xml" title={localized.name} href={`${siteUrl}${feedPath(locale)}`} />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(siteJsonLd({ url: siteUrl, name: localized.name, tagline: localized.tagline, logo: pickLogo(localized.logos, "any", look.appearance.dark), locale, entity, sameAs: profiles, homeUrl: pageUrl(siteUrl, locale, config.defaultLocale, "/").replace(/\/$/, "") || siteUrl, ...(localized.search.enabled ? { searchUrl: `${pageUrl(siteUrl, locale, config.defaultLocale, "/search")}?q=${SEARCH_TERM_PLACEHOLDER}` } : {}) })) }} />
        <HeadTags blocks={headBlocks} />
      </head>
      <body className="min-h-screen bg-bg text-fg antialiased" data-skin-root="">
        {layers.length > 0 && <div className="cbg" aria-hidden="true" data-skin-region="backdrop">{layers.map((_, i) => <i key={i} />)}</div>}
        <a href="#content" data-skin-part="skip-link" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:bg-accent focus:px-3 focus:py-1 focus:text-accent-fg">
          {t("site.skip")}
        </a>
        {tray.enabled && <CookieTray labels={trayLabels} privacyHref={`${withLocale("/privacy", locale, config.defaultLocale)}#cookies`} initialOpen={tray.showTray} />}
        {/* Coquille : le DOM est le même pour tous les skins (docs/SKINS.md §9) ; l'ordre ci-dessous est l'ordre de lecture et de tabulation. Basic : un simple bloc. */}
        <div data-skin-region="shell">
          <div data-skin-region="banner"><Blocks blocks={bannerBlocks} locale={locale} /></div>
          <Header config={headerConfig} locale={locale} appearance={look.appearance} />
          <main id="content" data-skin-region="main">
            <CodeCopyProvider labels={codeCopyLabels(t)}><div data-skin-region="content">{children}</div></CodeCopyProvider>
          </main>
          <Footer config={localized} locale={locale} />
        </div>
        {config.statsEnabled && <VisitBeacon />}
        {/* Reveal on scroll: core script, same origin, loaded last (the elements must exist) and blocking only to set its flag; without it nothing is ever hidden. */}
        {/* eslint-disable-next-line @next/next/no-sync-scripts -- wanted: it runs once the page is parsed, before the first scroll (docs/SITE-MOTION.md) */}
        {motion !== "none" && <script src={REVEAL_SCRIPT_URL} />}
        {sound && (
          <BackgroundSound key={`${sound.file}|${sound.volume}|${sound.startMuted}`} src={sound.file} volume={sound.volume} startMuted={sound.startMuted} corner={sound.corner} pages={sound.pages} locales={config.locales}
            labels={{ label: t("sound.label"), playTitle: t("sound.play"), muteTitle: t("sound.mute"), statusOn: t("sound.statusOn"), statusOff: t("sound.statusOff") }} />
        )}
      </body>
    </html>
  );
}
