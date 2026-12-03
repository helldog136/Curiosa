import { registerEndpoint } from "@/core/oauth/http";

export const dynamic = "force-dynamic";

// (T-022) Client registration (RFC 7591), public clients only, allow-listed redirect addresses: see src/core/oauth/http.ts.
export function POST(request: Request) {
  return registerEndpoint(request);
}
