import { pickLogo } from "@/core/logos";
import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { ADMIN_THEME_COOKIE, adminFestiveCss, adminThemeCss, parseAdminTheme } from "@/core/adminTheme";
import { FESTIVE_COOKIE, FESTIVE_SETTING, festiveActive } from "@/core/adminFestive";
import { siteTimezone } from "@/core/siteTime";
import { getAdminTranslator } from "@/core/i18n/request";
import { RTL_LOCALES } from "@/core/i18n/locales";
import { currentUser } from "@/core/permissions";
import { faviconUrl } from "@/core/favicon";
import { getSetting, getSiteConfig } from "@/core/settings";
import { ProgressLabelsProvider } from "@/components/admin/ProgressLabels";
import { PROGRESS_LABEL_KEYS } from "@/components/admin/progressLabelKeys";
import { APP_MANIFEST_PATH, appColors, appIconPath, shortNameOf } from "@/core/pwa";
import "../globals.css";

export async function generateMetadata(): Promise<Metadata> {
  // L'onglet de l'admin porte l'icône du site, comme le site lui-même.
  const config = await getSiteConfig().catch(() => null);
  return {
    title: { default: "Admin", template: "%s · Admin" },
    robots: { index: false, follow: false },
    // The administration is an installable app (core/pwa.ts): its manifest, the name under the icon, the iPhone icon (always a PNG) and the standalone window.
    icons: { icon: faviconUrl(config ? pickLogo(config.logos, "favicon", false) : null), apple: [{ url: appIconPath("180.png"), sizes: "180x180", type: "image/png" }] },
    manifest: APP_MANIFEST_PATH,
    appleWebApp: { capable: true, title: shortNameOf(config?.name ?? "Admin"), statusBarStyle: "default" },
    other: { "apple-mobile-web-app-capable": "yes" },   // the name iPhones read first (the standard one is added by `appleWebApp`)
  };
}

/** The colour of the phone's bar: the administration's page colour, in the mode this browser chose (or, in "auto", the system's). */
export async function generateViewport(): Promise<Viewport> {
  const theme = parseAdminTheme((await cookies()).get(ADMIN_THEME_COOKIE)?.value);
  const colors = appColors();
  return { themeColor: theme === "light" ? colors.light : theme === "dark" ? colors.dark : [{ media: "(prefers-color-scheme: light)", color: colors.light }, { media: "(prefers-color-scheme: dark)", color: colors.dark }] };
}

// Interface d'admin : palette chaleureuse (papier crème, cartes blanches, accent violet doux) ou sombre, indépendante du thème du site (voir core/adminTheme.ts).
// The festive accents (December) are scoped by `data-admin-festive`: without the attribute they change nothing.
const CSS = adminThemeCss() + adminFestiveCss();

export default async function AdminRootLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser({ allowForced: true }); // seulement pour la langue de la page ; l'accès, lui, est décidé par chaque page et chaque action
  const { locale, t } = await getAdminTranslator(user?.locale);
  const jar = await cookies();
  const theme = parseAdminTheme(jar.get(ADMIN_THEME_COOKIE)?.value);
  // Festive decoration (src/core/adminFestive.ts): only during its period (site time zone), unless the site or this browser turned it off.
  const festive = festiveActive({ now: new Date(), timeZone: await siteTimezone(), site: await getSetting(FESTIVE_SETTING).catch(() => undefined), cookie: jar.get(FESTIVE_COOKIE)?.value });
  return (
    <html lang={locale} dir={RTL_LOCALES.has(locale) ? "rtl" : "ltr"} data-admin-theme={theme} data-admin-festive={festive ?? undefined}>
      <head>
        <style dangerouslySetInnerHTML={{ __html: CSS }} />
      </head>
      <body className="min-h-screen bg-bg text-fg antialiased"><ProgressLabelsProvider labels={Object.fromEntries(PROGRESS_LABEL_KEYS.map((k) => [k, t(`progress.${k}`)]).filter(([k, v]) => v !== `progress.${k}`))}>{children}</ProgressLabelsProvider></body>
    </html>
  );
}
