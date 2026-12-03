import { authorizeEndpoint } from "@/core/oauth/http";

export const dynamic = "force-dynamic";

// (T-022 part 2) Authorization endpoint: the armed window, then the approval page of the account. 404 until part 3 shows the screen (src/core/oauth/ready.ts).
export function GET(request: Request) {
  return authorizeEndpoint(request);
}
