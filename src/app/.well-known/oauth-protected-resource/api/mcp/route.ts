import { protectedResourceMetadata } from "@/core/oauth/http";

export const dynamic = "force-dynamic";

// (T-022) The same document at the address derived from the resource path (RFC 9728 §3.1), the one the 401 of /api/mcp names.
export function GET(request: Request) {
  return protectedResourceMetadata(request);
}
