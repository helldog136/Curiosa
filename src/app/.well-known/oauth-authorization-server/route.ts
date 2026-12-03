import { authorizationServerMetadata } from "@/core/oauth/http";

export const dynamic = "force-dynamic";

// (T-022) OAuth authorization server metadata (RFC 8414). 404 while OAuth is off or when the Host is not the site's: see src/core/oauth/http.ts.
export function GET(request: Request) {
  return authorizationServerMetadata(request);
}
