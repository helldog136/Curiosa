/**
 * THE ADMINISTRATION AS AN APP on a phone (installable web app). Pure: the manifest, the colours, the names of the icons and the text of the service worker.
 *
 *  - Scope: the administration ONLY (`/admin`). The public site stays a site: in a window with no address bar its pages would lose their links, the back button and sharing.
 *  - The look is the ADMINISTRATION's (its own palette, `adminTheme.ts`), not the skin of the site: the app opens the administration.
 *  - The service worker keeps NOTHING: no `fetch` handler, no cache. A page or an administration screen is never served from a copy; installing the app never makes
 *    the site stale. (Notifications will add `push` and `notificationclick` to it, nothing else.)
 */
import { adminTokens } from "./adminTheme";
import { ADMIN_HREF } from "./adminLinks";

/** The address the app opens, and the part of the site it covers (the same text: `/admin` and everything below it). */
export const APP_START = ADMIN_HREF;
export const APP_SCOPE = ADMIN_HREF;
export const APP_SW_PATH = "/app-sw.js";
export const APP_MANIFEST_PATH = "/manifest.webmanifest";

/** Icon files: `<size>.png` for the usual image, `<size>-maskable.png` for the one a phone may crop to a circle or a rounded square. */
export const APP_ICON_FILES = ["180.png", "192.png", "512.png", "512-maskable.png"] as const;
export type AppIconFile = (typeof APP_ICON_FILES)[number];
export const appIconPath = (file: AppIconFile): string => `/app-icon/${file}`;
export const isAppIconFile = (v: string): v is AppIconFile => (APP_ICON_FILES as readonly string[]).includes(v);

/** The name under the icon: the site name cut at a word, 12 characters at most (what a home screen shows without ending in "…"). */
export function shortNameOf(name: string): string {
  const clean = String(name ?? "").replace(/\s+/g, " ").trim();
  if (clean.length <= 12) return clean;
  const cut = clean.slice(0, 12);
  const word = cut.replace(/\s+\S*$/, "");
  return (word.length >= 4 ? word : cut).trim();
}

/** The colours of the bar and of the start screen: the administration's page colour in each mode. */
export function appColors(): { light: string; dark: string } {
  return { light: adminTokens("light")["--cur-bg"], dark: adminTokens("dark")["--cur-bg"] };
}

export type AppManifest = {
  id: string; name: string; short_name: string; start_url: string; scope: string; display: "standalone"; lang: string;
  theme_color: string; background_color: string;
  icons: { src: string; sizes: string; type: "image/png"; purpose: "any" | "maskable" }[];
};

export function buildManifest(input: { name: string; lang: string }): AppManifest {
  const colors = appColors();
  const name = String(input.name ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || "Admin";
  return {
    id: APP_START, name, short_name: shortNameOf(name), start_url: APP_START, scope: APP_SCOPE, display: "standalone", lang: input.lang || "en",
    theme_color: colors.light, background_color: colors.light,
    icons: [
      { src: appIconPath("192.png"), sizes: "192x192", type: "image/png", purpose: "any" },
      { src: appIconPath("512.png"), sizes: "512x512", type: "image/png", purpose: "any" },
      { src: appIconPath("512-maskable.png"), sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}

/** Headers of the manifest: always asked again (the owner can rename the site or change its logo). */
export const MANIFEST_HEADERS = { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" } as const;

/**
 * The service worker: it takes control at once and throws away any copy a former version could have kept. NO `fetch` listener, NO cache API: every request goes to the
 * network as if there were no worker. A fixed text, with no data of the site in it.
 */
export const SERVICE_WORKER_SOURCE = `// Curiosa: the app of the administration. This worker keeps nothing and answers no request.
self.addEventListener("install", () => { self.skipWaiting(); });
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) await caches.delete(name);
    await self.clients.claim();
  })());
});
`;

/** Headers of the worker: never kept (a new version reaches the phone at its next visit), allowed to control the administration only. */
export const SERVICE_WORKER_HEADERS = {
  "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache, max-age=0", "Service-Worker-Allowed": APP_SCOPE, "X-Content-Type-Options": "nosniff",
} as const;
