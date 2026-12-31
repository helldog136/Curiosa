import { getSiteConfig } from "@/core/settings";
import { buildManifest, MANIFEST_HEADERS } from "@/core/pwa";

export const dynamic = "force-dynamic";

/** The manifest of the administration app (see core/pwa.ts). Public: a browser fetches it without a session, and it holds nothing but the site's name and icons. */
export async function GET(): Promise<Response> {
  const config = await getSiteConfig();
  return new Response(JSON.stringify(buildManifest({ name: config.name, lang: config.adminLocale ?? config.defaultLocale })), { headers: { ...MANIFEST_HEADERS } });
}
