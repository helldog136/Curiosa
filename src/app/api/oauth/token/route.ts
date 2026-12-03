import { tokenEndpoint } from "@/core/oauth/http";

export const dynamic = "force-dynamic";

// (T-022) Token endpoint: code exchange with PKCE and refresh with rotation (src/core/oauth/grants.ts). 404 while OAuth is off.
export function POST(request: Request) {
  return tokenEndpoint(request);
}
