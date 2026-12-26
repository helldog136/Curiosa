/**
 * Addresses of the « AI assistants » area of the admin, and what the old ones became (API & MCP, Maintenance by AI, the `?tab=` views).
 * Pure logic (no dependency): every page, action, e-mail and redirection goes through here; no address is written anywhere else.
 */
import { ASSISTANTS_HREF, MAINTENANCE_IA_LEGACY_HREF, MCP_LEGACY_HREF, USERS_HREF } from "../../adminLinks";

export { ASSISTANTS_HREF };

/** The views of the area, in display order. Each one is a page with its own address (the access table reads the address, never `?tab=`). The list is the landing page. */
export const ASSISTANT_TABS = ["list", "requests", "history", "settings"] as const;
export type AssistantTab = (typeof ASSISTANT_TABS)[number];

/** Address of a view. */
export function assistantsTabHref(tab: AssistantTab, extra: Record<string, string> = {}): string {
  const path = tab === "list" ? ASSISTANTS_HREF : `${ASSISTANTS_HREF}/${tab}`;
  const s = new URLSearchParams(extra).toString();
  return s ? `${path}?${s}` : path;
}

/** Page d'un accès. */
export function accessHref(id: string): string {
  return `${ASSISTANTS_HREF}/${encodeURIComponent(id)}`;
}

/** La page Équipe : les assistants IA y sont listés avec les personnes (tableau unique). */
export const TEAM_HREF = USERS_HREF;
/** Ancre du formulaire d'ajout d'un assistant, sur la page Équipe. */
export const ADD_ASSISTANT_ANCHOR = "add-assistant";

/** Formulaire d'ajout d'un assistant IA (dans l'Équipe), éventuellement avec le type « Entretien du site » déjà choisi. */
export function newAccessHref(maintenance = false): string {
  return `${TEAM_HREF}${maintenance ? "?assistant=maintenance" : ""}#${ADD_ASSISTANT_ANCHOR}`;
}

export type RawQuery = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
/** The notices the « Requests to approve » view can show (closed list: nothing else goes into the address). */
export const REQUEST_NOTICES = ["busy", "expired", "not-pending", "unknown", "forbidden"] as const;

/** Only a known notice goes on into an address. */
const noticeOf = (query: RawQuery): Record<string, string> => {
  const notice = REQUEST_NOTICES.find((n) => n === first(query.notice));
  return notice ? { notice } : {};
};

/** The old tabs (`/admin/assistants?tab=…`, before each view had its own address) and the view that holds the same things today. */
const OLD_TABS: Record<string, AssistantTab> = { access: "settings", owners: "list", requests: "requests", history: "history" };

/**
 * Where an old address of the page goes: `?tab=…` to the view that replaced it (`&notice=…` kept), `?profile=maintenance` to the form of the Team page. An unknown tab goes
 * to the list. Null: today's address of the list, nothing to redirect. A `#fragment` never reaches the server: the browser puts it back after the redirection.
 */
export function oldTabTarget(query: RawQuery): string | null {
  const asked = first(query.tab);
  const tab = asked === undefined ? undefined : Object.hasOwn(OLD_TABS, asked) ? OLD_TABS[asked] : "list";
  if (first(query.profile) === "maintenance" && (tab === undefined || tab === "settings")) return newAccessHref(true);
  if (tab === undefined) return null;
  return assistantsTabHref(tab, tab === "requests" ? noticeOf(query) : {});
}

/**
 * Old pages → today's view, useful parameters kept:
 *   /admin/mcp                → AI assistants, the list (?profile=maintenance: the form of the Team page, with the upkeep type already chosen)
 *   /admin/mcp/<id>           → the page of that access
 *   /admin/maintenance-ia     → AI assistants, Requests to approve (?notice=… kept)
 * Null for an address that is not an old page.
 */
export function legacyAssistantsTarget(pathname: string, query: RawQuery = {}): string | null {
  const path = pathname.replace(/\/+$/, "");
  if (path === MCP_LEGACY_HREF) return first(query.profile) === "maintenance" ? newAccessHref(true) : ASSISTANTS_HREF;
  const one = new RegExp(`^${MCP_LEGACY_HREF}/([^/]+)$`).exec(path);
  if (one) return `${ASSISTANTS_HREF}/${one[1]}`;
  if (path === MAINTENANCE_IA_LEGACY_HREF) {
    return assistantsTabHref("requests", noticeOf(query));
  }
  return null;
}
