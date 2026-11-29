import { buildLlmsTxt, isLlmsServable } from "@/core/llms";
import { getSiteConfig } from "@/core/settings";

export const dynamic = "force-dynamic";

/** /llms.txt: the presentation of the site for AI assistants, in the main language (the others: /<language>/llms.txt). */
export async function GET() {
  if (!(await isLlmsServable())) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  const body = await buildLlmsTxt((await getSiteConfig()).defaultLocale);
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300, s-maxage=600" } });
}
