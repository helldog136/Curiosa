import { prisma } from "@/core/db";
import { deleteEntryRecord } from "@/core/content/deleteEntry";
import { loadMenu } from "@/core/menuStore";
import { getActiveInstances } from "@/core/modules/registry";
import type { JsonSchemaLite } from "@/core/modules/types";
import { removeSkinRule } from "@/core/overlays/lookService";
import { VALUE_MAX } from "@/core/overlays/look";
import { getPage } from "@/core/overlays/store";
import { getSiteConfig } from "@/core/settings";
import { CONTENT_PUBLISH, requirementMet } from "@/core/services/mcp/ownerCeiling";
import { resolveOwner } from "@/core/services/mcp/ownerResolver";
import { ownerOfToken } from "@/core/services/mcp/tokens";
import { McpToolError } from "@/core/services/mcp/validate";
import { defineLevel3 } from "./level3";
import { fingerprint } from "./publish";
import { redactSecrets } from "./redact";
import type { Plan } from "./requests";

/**
 * DELETIONS AN ASSISTANT MAY ASK FOR (T-095, the deletions a person can make in the admin). Each one is a level 3 action: a REQUEST the owner approves by default
 * (it follows the approval setting of the access, like uninstalling a module or removing a skin; a strict personal access always asks), prepared read only, checked
 * again when it runs, and executed by the SAME function as the admin's button, which writes the same journal line:
 *
 *   entry_delete         <instance>__delete_entry       content/deleteEntry.ts `deleteEntryRecord` (admin: entries/actions.ts `deleteEntry`)
 *   overlay_rule_delete  overlay_skin_rules_delete      overlays/lookService.ts `removeSkinRule` (admin: overlay-pages/[id]/skin/actions.ts `removeRuleAction`)
 *
 * Stricter than the admin on one point only: an entry that the menu or a short link points at is REFUSED with the places named (the admin's button deletes it anyway
 * and leaves those places pointing at nothing); nothing is ever deleted or changed beyond what the admin's button does.
 */

/** A deletion runs only on exactly what the owner approved: the plan prepared again must be the same, field for field (text fingerprint, status, title, skin...). */
const samePlan = (a: Plan, b: Plan): boolean => JSON.stringify(a) === JSON.stringify(b);

/* ───────────── An entry of a content instance ───────────── */

/**
 * Where else the site points at this entry: the menu (an item that opens it) and the short links that follow it. The admin's button deletes anyway (the menu item
 * then shows « no longer exists », the short link falls back to its stored address); the assistant's request REFUSES instead and names each place, so that
 * nothing changes elsewhere without a person seeing it. Read only.
 */
async function entryReferences(entryId: string): Promise<{ menu: number; shortLinks: string[] }> {
  const { items } = await loadMenu();
  const menu = items.flatMap((n) => [n, ...(n.children ?? [])]).filter((n) => n.kind === "entry" && n.ref === entryId).length;
  const shortLinks = (await prisma.redirect.findMany({ where: { entryId }, select: { path: true }, orderBy: { path: "asc" }, take: 20 })).map((r) => r.path);
  return { menu, shortLinks };
}

/** May the owner of this access take a PUBLISHED entry off the site (the right to publish, as in the admin)? An access without an owner has no person to check: its own grant decides. */
export async function ownerMayPublish(who: { ownerId?: string | null; tokenId?: string }): Promise<boolean> {
  const ownerId = who.ownerId ?? (who.tokenId ? await ownerOfToken(who.tokenId) : null);
  if (!ownerId) return true;
  const owner = await resolveOwner(ownerId);
  return owner.active && requirementMet(CONTENT_PUBLISH, owner);
}

export const PUBLISH_RIGHT_REFUSAL = "this entry is published, and taking it off the site needs the right to publish, which the owner of this access does not have. Return it to draft or ask the owner.";

/** The input of `<instance>__delete_entry` (one entry per call: each deletion is read and approved on its own). */
export const ENTRY_DELETE_INPUT: JsonSchemaLite = {
  type: "object", required: ["id"],
  properties: { id: { type: "string", maxLength: 60, description: "Identifier of the entry, as returned by list_entries." } },
};

async function prepareEntryDelete(args: { instance?: unknown; id?: unknown }): Promise<Plan> {
  const active = (await getActiveInstances()).find((a) => a.instance.key === args.instance);
  if (!active || !active.mod.manifest.content) throw new McpToolError("Unknown content instance.");
  const id = typeof args.id === "string" ? args.id.trim() : "";
  if (!id) throw new McpToolError('Give the "id" of the entry (see list_entries).');
  // Only an entry of THIS instance: another instance's entry is "not found", as for every content tool.
  const e = await prisma.entry.findFirst({ where: { id, instanceId: active.instance.id }, include: { translations: true } });
  if (!e) throw new McpToolError(`${redactSecrets(id, 60)}: entry not found`);
  const refs = await entryReferences(e.id);
  const places = [
    refs.menu > 0 ? `the site menu opens it (change the menu with navigation_set first)` : "",
    refs.shortLinks.length > 0 ? `the short link${refs.shortLinks.length > 1 ? "s" : ""} ${refs.shortLinks.map((p) => `/${p}`).join(", ")} follow${refs.shortLinks.length > 1 ? "" : "s"} it (point ${refs.shortLinks.length > 1 ? "them" : "it"} elsewhere with redirects_update, or delete ${refs.shortLinks.length > 1 ? "them" : "it"}, first)` : "",
  ].filter(Boolean);
  if (places.length) throw new McpToolError(`Not deleted: ${places.join("; ")}. Nothing was changed.`);
  const config = await getSiteConfig();
  const shown = e.translations.find((t) => t.locale === config.defaultLocale) ?? e.translations[0];
  return { entry: { instance: active.instance.key, items: [{ id: e.id, title: redactSecrets(shown?.title ?? "", 80), locales: e.translations.map((t) => t.locale).sort(), fp: fingerprint(e.translations, e), status: e.status }] } };
}

/** The tool `<instance>__delete_entry` is built per content instance (content/mcp.ts) with `ENTRY_DELETE_INPUT`; the instance comes from the tool, never from the assistant. */
export const entryDelete = defineLevel3({
  name: "entry_delete", input: ENTRY_DELETE_INPUT, slot: "content", destructive: true,
  prepare: (args) => prepareEntryDelete({ instance: args.instance, id: args.id }),
  // The entry is read again: changed since the request (text, link, status, title) or referenced since, it is not deleted.
  recheck: (plan) => ({
    kind: "again", args: { instance: plan.entry!.instance, id: plan.entry!.items[0]!.id }, gated: false,
    same: (fresh) => (samePlan(plan, fresh) ? null : "Not done: the entry changed since the request. Read it again and ask again."),
  }),
  async execute({ plan, by, tokenId }) {
    const item = plan.entry!.items[0]!;
    const active = (await getActiveInstances()).find((a) => a.instance.key === plan.entry!.instance);
    if (!active) return { ok: false, message: "Not done: the content instance is no longer active." };
    const r = await deleteEntryRecord(item.id, { actor: by, mayPublish: await ownerMayPublish({ tokenId }), instanceId: active.instance.id });
    if (!r.ok) return { ok: false, message: r.reason === "publishRight" ? `Not done: ${PUBLISH_RIGHT_REFUSAL}` : "Not done: the entry no longer exists." };
    return { ok: true, message: `Entry ${item.id} deleted from "${plan.entry!.instance}" with its ${item.locales.length === 1 ? "language version" : `${item.locales.length} language versions`}. Only a backup can bring it back.` };
  },
  audit: (plan) => `${plan.entry!.instance}/${plan.entry!.items[0]!.id}`,
  summarize(p, t) {
    const item = p.entry?.items[0];
    return t(item?.status === "published" ? "aim.req.entry_delete_published" : "aim.req.entry_delete", { title: item?.title || item?.id || "?", instance: p.entry?.instance ?? "?" });
  },
});

/* ───────────── A skin rule of an overlay page ───────────── */

export const OVERLAY_RULE_DELETE_INPUT: JsonSchemaLite = {
  type: "object", required: ["page", "value"],
  properties: {
    page: { type: "string", maxLength: 60, description: "The id of the overlay page, from overlay_skins_list." },
    value: { type: "string", maxLength: VALUE_MAX, description: "The context value of the rule to remove, exactly as overlay_skin_rules_list shows it in rules[].value." },
  },
};

async function prepareOverlayRuleDelete(args: { page?: unknown; value?: unknown }): Promise<Plan> {
  const pageId = typeof args.page === "string" ? args.page : "";
  const value = typeof args.value === "string" ? args.value : "";
  const page = pageId ? await getPage(pageId) : null;
  if (!page) throw new McpToolError("overlay page not found: pass the \"page\" id from overlay_skins_list");
  const rule = page.look.byContext.rules.find((r) => r.value === value);
  if (!rule) throw new McpToolError(`value: no rule for "${redactSecrets(value, 60)}" on this page; see overlay_skin_rules_list.`);
  return { overlayRule: { page: page.id, pageName: redactSecrets(page.name, 80), value: rule.value, label: redactSecrets(rule.label, 80), skin: rule.skin } };
}

export const overlayRuleDelete = defineLevel3({
  name: "overlay_rule_delete", input: OVERLAY_RULE_DELETE_INPUT, slot: "content", destructive: true,
  prepare: (args) => prepareOverlayRuleDelete({ page: args.page, value: args.value }),
  // The rule is read again: gone, or changed since the request (its skin, its label), it is not removed.
  recheck: (plan) => ({
    kind: "again", args: { page: plan.overlayRule!.page, value: plan.overlayRule!.value }, gated: false,
    same: (fresh) => (samePlan(plan, fresh) ? null : "Not done: the rule changed since the request. Read it again and ask again."),
  }),
  async execute({ plan, by }) {
    const rule = plan.overlayRule!;
    const config = await getSiteConfig();
    const r = await removeSkinRule(rule.page, rule.value, by, config.defaultLocale, config.defaultLocale);
    if (!r.ok) return { ok: false, message: r.error === "notFound" ? "Not done: the overlay page no longer exists." : "Not done: the page's skin settings could not be saved. Check overlay_skin_rules_list." };
    return { ok: true, message: `The rule for "${rule.label || rule.value}" was removed from the overlay page "${rule.page}". When that value is current, the page wears its default skin again.` };
  },
  audit: (plan) => `${plan.overlayRule!.page}: ${plan.overlayRule!.value}`,
  summarize: (p, t) => t("aim.req.overlay_rule_delete", { label: p.overlayRule?.label || p.overlayRule?.value || "?", page: p.overlayRule?.pageName || p.overlayRule?.page || "?" }),
});
