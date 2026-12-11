import type { AdminUser } from "./auth/access";
import type { Level } from "./auth/rights";
import type { Translator } from "./i18n/dictionary";
import { canOpen, type AccessContext } from "./adminAccess";
import { ACCOUNT_LINKS, ADMIN_LINKS, CONNECTIONS_LINK, DASHBOARD_LINK, siteLinks } from "./adminSidebar";
import { HOME_MENU_TAB_HREFS, MAINTENANCE_TAB_HREFS, OVERLAY_PAGES_HREF } from "./adminLinks";
import { EXTENSIONS_ADD_HREF } from "./modules/extensionsLinks";
import { administrationEntries, maintenanceTabs } from "./modules/adminMenu";
import { ASSISTANT_TABS, assistantsTabHref } from "./services/mcp/assistantsLinks";
import type { PaletteItem } from "@/components/admin/paletteModel";

// The destinations of the « Go to… » palette (T-074), decided on the SERVER (rule R35): the palette offers the pages of the menu, their tabs and the pages of the
// modules, and nothing this person cannot open. Two filters, both on the server, before anything is sent to the browser:
//  1. the same rules as the sidebar (`siteLinks`, `administrationEntries`, `maintenanceTabs`, and the module entries the layout already filtered);
//  2. the access table (`canOpen`, adminAccess.ts), which answers exactly like the gate of each page.
// Hiding is a convenience, never the protection: each page and each action keeps its own server-side check.

/** The tabs of « Home and menu », in the order of the page (HomeMenuHeader). */
const HOME_MENU_TABS = ["home", "menu", "header", "social"] as const;
/** The tabs of Maintenance, in the order of the page (MaintenanceHeader). */
const MAINTENANCE_ORDER = ["health", "backup", "updates", "upkeep", "audit"] as const;

/** A module page the layout already keeps for this person (its sidebar entries and its place pages). */
export type PaletteModuleEntry = { id: string; label: string; href: string; context?: string };

/**
 * Every destination the menu would offer this person, before the access table: the core pages and their tabs (group « pages »), then the module pages
 * (group « modules »). Pure: the layout passes what it already knows.
 */
export function paletteCandidates({ t, level, advanced, overlays, showConnections, modules }: {
  t: Translator; level: Level; advanced: boolean;
  /** The site uses overlays (the « Overlay pages » entry exists in the menu). */ overlays: boolean;
  /** The « Accounts and connections » entry is in the menu. */ showConnections: boolean;
  modules: readonly PaletteModuleEntry[];
}): PaletteItem[] {
  const manage = level === "admin" || level === "coordinator" || level === "owner";
  const editor = manage || level === "editor";
  const out: PaletteItem[] = [];
  const page = (id: string, label: string, href: string, context?: string) => out.push({ id: `core:${id}`, label, href, group: "pages", ...(context ? { context } : {}) });

  page(DASHBOARD_LINK.id, t(DASHBOARD_LINK.label), DASHBOARD_LINK.href);
  for (const l of siteLinks({ canManage: manage, editor })) {
    if (l.id === "homeMenu") for (const tab of HOME_MENU_TABS) page(`homeMenu.${tab}`, t(`homemenu.tab.${tab}`), HOME_MENU_TAB_HREFS[tab], t(l.label));
    else page(l.id, t(l.label), l.href);
  }
  if (showConnections) page(CONNECTIONS_LINK.id, t(CONNECTIONS_LINK.label), CONNECTIONS_LINK.href);
  const entries = administrationEntries({ role: level, advanced, overlays });
  if (entries.includes("overlays")) page("overlays", t("nav.overlayCustom"), OVERLAY_PAGES_HREF);
  for (const id of entries) {
    if (id === "overlays") continue;
    if (id === "maintenance") {
      const tabs = maintenanceTabs({ role: level, advanced });
      for (const tab of MAINTENANCE_ORDER) if (tabs.includes(tab)) page(`maintenance.${tab}`, t(`maint.tab.${tab}`), MAINTENANCE_TAB_HREFS[tab], t(ADMIN_LINKS.maintenance.label));
      continue;
    }
    if (id === "assistants") {
      for (const tab of ASSISTANT_TABS) page(`assistants.${tab}`, t(`assistants.tab.${tab}`), assistantsTabHref(tab), t(ADMIN_LINKS.assistants.label));
      continue;
    }
    page(id, t(ADMIN_LINKS[id].label), ADMIN_LINKS[id].href);
    if (id === "extensions") page("extensions.add", t(advanced ? "hub.tab.catalogue" : "hub.tab.catalogue.simple"), EXTENSIONS_ADD_HREF, t(ADMIN_LINKS.extensions.label));
  }
  for (const l of ACCOUNT_LINKS) if (!("external" in l)) page(l.id, t(l.label), l.href);
  for (const m of modules) out.push({ id: `module:${m.id}`, label: m.label, href: m.href, group: "modules", ...(m.context ? { context: m.context } : {}) });
  return out;
}

/**
 * What the palette sends to the browser: only the destinations this person may open (`canOpen`, the answer of each page's own gate), each address once (the
 * first wins). Never more than the candidates: this step can only remove.
 */
export function paletteFor(user: AdminUser | null, candidates: readonly PaletteItem[], ctx: AccessContext = {}): PaletteItem[] {
  const seen = new Set<string>();
  return candidates.filter((c) => {
    if (seen.has(c.href) || !canOpen(user, c.href, ctx)) return false;
    seen.add(c.href);
    return true;
  });
}
