import { protectedResourceMetadata } from "@/core/oauth/http";

export const dynamic = "force-dynamic";

// (T-022) OAuth protected resource metadata (RFC 9728). 404 while OAuth is off or when the Host is not the site's: see src/core/oauth/http.ts.
export function GET(request: Request) {
  return protectedResourceMetadata(request);
}
