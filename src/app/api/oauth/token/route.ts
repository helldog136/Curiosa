import { tokenEndpoint } from "@/core/oauth/http";

export const dynamic = "force-dynamic";

// (T-022) Token endpoint. In this release it issues NOTHING (no code can exist before the approval screen): see src/core/oauth/http.ts.
export function POST(request: Request) {
  return tokenEndpoint(request);
}
