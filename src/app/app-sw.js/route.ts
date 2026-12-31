import { SERVICE_WORKER_HEADERS, SERVICE_WORKER_SOURCE } from "@/core/pwa";

export const dynamic = "force-static";

/** The service worker of the administration app: a fixed text that keeps nothing (see core/pwa.ts). */
export function GET(): Response {
  return new Response(SERVICE_WORKER_SOURCE, { headers: { ...SERVICE_WORKER_HEADERS } });
}
