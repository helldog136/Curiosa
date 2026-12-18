import { record } from "@/core/auditRecord";
import { listContexts } from "./context";
import { VALUE_MAX, validateLook, type LookIssue, type PageLook } from "./look";
import type { OverlayPageData } from "./model";
import { getPage, saveLook } from "./store";
import { usableOverlaySkinIds } from "./skinLoad";

/**
 * Changing the look of a page, ONE way for the administration and the AI tools (core 0.8.0): read the page, build the next look from the current one,
 * validate it against the skins that really work and the contexts the active modules really offer, save it. Nothing here deletes a skin or a module.
 */
export type LookUpdate = { ok: true; page: OverlayPageData } | { ok: false; error: "notFound" | "invalid"; issues: LookIssue[] };

export async function updateLook(pageId: string, next: (current: PageLook) => unknown, lang: string, defaultLocale: string): Promise<LookUpdate> {
  const page = await getPage(pageId);
  if (!page) return { ok: false, error: "notFound", issues: [] };
  const [skins, contexts] = await Promise.all([usableOverlaySkinIds(), listContexts(lang, defaultLocale)]);
  const checked = validateLook(next(page.look), { skins, contexts, previous: page.look });
  if (!checked.ok) return { ok: false, error: "invalid", issues: checked.issues };
  const saved = await saveLook(pageId, checked.value);
  return saved.ok ? { ok: true, page: saved.page } : { ok: false, error: "notFound", issues: [] };
}

/**
 * Removes the skin rule of one context value from a page: the ONE implementation, called by the admin's « Remove » button (overlay-pages/[id]/skin/actions.ts
 * `removeRuleAction`) and by the assistant's request `overlay_rule_delete` (maintenance/deletions.ts). Only that rule goes: the page, its default skin, its other
 * rules and the skins themselves stay. The journal line is the same for both (`overlay.skin.rule.remove` with the page id); only the actor differs.
 */
export async function removeSkinRule(pageId: string, value: string, actor: string, lang: string, defaultLocale: string): Promise<LookUpdate> {
  const wanted = String(value ?? "").slice(0, VALUE_MAX);
  const r = await updateLook(pageId, (cur) => ({ ...cur, byContext: { ...cur.byContext, rules: cur.byContext.rules.filter((x) => x.value !== wanted) } }), lang, defaultLocale);
  await record({ actor, action: "overlay.skin.rule.remove", target: pageId });
  return r;
}
