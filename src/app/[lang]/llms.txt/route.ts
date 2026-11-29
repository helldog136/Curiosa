import { buildLlmsTxt, isLlmsServable } from "@/core/llms";
import { getSiteConfig } from "@/core/settings";

export const dynamic = "force-dynamic";

/** /<language>/llms.txt for each enabled language of the site (the proxy does not rewrite addresses that contain a dot). */
export async function GET(_request: Request, { params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  const config = await getSiteConfig();
  if (!(await isLlmsServable()) || !config.locales.includes(lang)) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  if (lang === config.defaultLocale) return new Response(null, { status: 308, headers: { location: "/llms.txt" } });
  const body = await buildLlmsTxt(lang);
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300, s-maxage=600" } });
}
