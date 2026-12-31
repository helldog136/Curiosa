import { renderAppIcon } from "@/core/appIcon";
import { isAppIconFile } from "@/core/pwa";
import { getSiteConfig } from "@/core/settings";

export const dynamic = "force-dynamic";

/** The icons of the administration app (see core/appIcon.ts). Public (a browser asks for them without a session); a short cache, since the owner can change the logo. */
export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }): Promise<Response> {
  const { file } = await params;
  if (!isAppIconFile(file)) return new Response(null, { status: 404 });
  const icon = await renderAppIcon(await getSiteConfig(), file);
  if (!icon) return new Response(null, { status: 404 });
  const headers = { "Content-Type": "image/png", "Cache-Control": "public, max-age=300", ETag: icon.etag, Vary: "Host, X-Forwarded-Host", "X-Content-Type-Options": "nosniff" };
  if (request.headers.get("if-none-match") === icon.etag) return new Response(null, { status: 304, headers });
  return new Response(request.method === "HEAD" ? null : new Uint8Array(icon.body), { headers: { ...headers, "Content-Length": String(icon.body.byteLength) } });
}
