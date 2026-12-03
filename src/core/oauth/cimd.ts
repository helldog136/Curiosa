import { validateClientMetadata, type ClientMeta } from "./clientMeta";
import { LIMITS, overLimit } from "./limits";
import type { ClientIdentity } from "./redirects";

/**
 * CLIENT METADATA DOCUMENTS (CIMD, T-022): a client whose `client_id` is the https address of its own metadata document.
 *
 * Allow-list by EXACT address (review N7): only the documents below are ever fetched; any other `client_id` that looks like an address is `invalid_client` with no
 * network access at all (MCP 2025-11-25, "Trust Policies"). This removes the server-side request forgery of an open fetch. The fetch of an allowed document is still
 * hardened: https only, no redirect followed, 5 seconds, 10 KB, JSON only, `client_id` of the document = the exact address, redirect addresses checked like a registration
 * (clientMeta.ts), 10 fetches per minute per document, a result kept 1 hour (a failure 5 minutes).
 *
 * claude.ai's document address is not documented yet (to check, kb-003): it is added here only once verified. Until then claude.ai registers (RFC 7591).
 */
export const CIMD_DOCUMENTS: Readonly<Record<string, ClientIdentity>> = Object.freeze({
  "https://chatgpt.com/oauth/client.json": "chatgpt.com",
});

const TIMEOUT_MS = 5_000;
export const MAX_DOCUMENT_BYTES = 10 * 1024;
const KEEP_OK_MS = 60 * 60_000;
const KEEP_FAILED_MS = 5 * 60_000;

export type CimdClient = ClientMeta & { id: string; kind: "cimd" };
export type CimdResult = { ok: true; client: CimdClient } | { ok: false; error: "invalid_client" | "temporarily_unavailable"; reason: string };

/** Is this `client_id` an allowed metadata document? Exact text, nothing normalised. */
export function isAllowedCimd(clientId: unknown): clientId is string {
  return typeof clientId === "string" && Object.prototype.hasOwnProperty.call(CIMD_DOCUMENTS, clientId);
}

const cache = ((globalThis as unknown as { curiosaCimdCache?: Map<string, { until: number; result: CimdResult }> }).curiosaCimdCache ??= new Map());
export function resetCimdCache(): void { cache.clear(); }

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

async function readCapped(res: Response, max: number): Promise<string | null> {
  const declared = Number(res.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > max) return null;
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Resolves an allowed CIMD client (fetches its document when not kept). Never throws. `fetchImpl` is for the tests. */
export async function resolveCimdClient(clientId: string, fetchImpl: Fetch = fetch, now = Date.now()): Promise<CimdResult> {
  if (!isAllowedCimd(clientId)) return { ok: false, error: "invalid_client", reason: "not-allowed" };
  const kept = cache.get(clientId);
  if (kept && kept.until > now) return kept.result;
  if (overLimit(`cimd:${clientId}`, LIMITS.cimd, now)) return { ok: false, error: "temporarily_unavailable", reason: "rate" };
  const result = await fetchDocument(clientId, fetchImpl);
  cache.set(clientId, { until: now + (result.ok ? KEEP_OK_MS : KEEP_FAILED_MS), result });
  return result;
}

async function fetchDocument(clientId: string, fetchImpl: Fetch): Promise<CimdResult> {
  const bad = (reason: string): CimdResult => ({ ok: false, error: "invalid_client", reason });
  let res: Response;
  try {
    res = await fetchImpl(clientId, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json" }, credentials: "omit" });
  } catch { return bad("unreachable"); }
  if (res.status !== 200) return bad(res.status >= 300 && res.status < 400 ? "redirect" : "status");
  if (!/^application\/(?:[a-z0-9.+-]*\+)?json\b/i.test(res.headers.get("content-type") ?? "")) return bad("type");
  let text: string | null;
  try { text = await readCapped(res, MAX_DOCUMENT_BYTES); } catch { return bad("unreachable"); }
  if (text === null) return bad("too-large");
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { return bad("json"); }
  if (!doc || typeof doc !== "object" || Array.isArray(doc) || (doc as Record<string, unknown>).client_id !== clientId) return bad("client-id");
  const checked = validateClientMetadata(doc);
  if (!checked.ok) return bad(checked.error);
  if (checked.meta.identity !== CIMD_DOCUMENTS[clientId]) return bad("identity");
  return { ok: true, client: { ...checked.meta, id: clientId, kind: "cimd" } };
}
