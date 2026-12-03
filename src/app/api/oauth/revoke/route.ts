import { revokeEndpoint } from "@/core/oauth/http";

export const dynamic = "force-dynamic";

// (T-022) Token revocation (RFC 7009): see src/core/oauth/http.ts.
export function POST(request: Request) {
  return revokeEndpoint(request);
}
