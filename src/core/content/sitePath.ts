import { cache } from "react";
import { prisma } from "@/core/db";
import { RESERVED_PATHS } from "@/core/config";
import { findEntryBySlug, type EntryLookup } from "@/core/content/entries";
import type { InstanceView } from "@/core/instances";
import { hasPublicPage } from "@/core/modules/publicPage";
import { mountedAtRoot, mountedOnBase } from "@/core/modules/mountOrder";
import { getActiveInstances, type ActiveInstance } from "@/core/modules/registry";
import { isSafeExternalUrl } from "@/core/url";

export type Resolved =
  | { kind: "list"; active: ActiveInstance }
  | { kind: "entry"; active: ActiveInstance; slug: string }
  | { kind: "module"; active: ActiveInstance; segments: string[] }
  | { kind: "go"; instanceKey: string; slug: string }
  | { kind: "redirect"; path: string }
  | { kind: "none" };

/**
 * Order in which an address of the site is resolved: /go/<instance>/<entry>, an instance mounted on this path (the module's own page, else the core's list
 * and entries), allowed external redirects, last the page of an instance mounted at the root.
 * Once per request: the page, its metadata and its not-found UI (rendered with every page, core/content/goneLink) share one answer.
 */
const resolveOnce = cache(async (key: string): Promise<Resolved> => {
  const segs = (JSON.parse(key) as string[]).map((s) => decodeURIComponent(s).toLowerCase());
  const first = segs[0] ?? "";
  if (first === "go" && segs.length === 3) return { kind: "go", instanceKey: segs[1]!, slug: segs[2]! };
  if (RESERVED_PATHS.has(first)) return { kind: "none" };

  const mounted = (await getActiveInstances()).filter(hasPublicPage);
  const serve = (active: ActiveInstance, rest: string[], root: boolean): Resolved => {
    if (active.mod.def.page) return { kind: "module", active, segments: rest };
    if (!active.mod.manifest.content) return { kind: "none" };
    if (root) return rest.length === 1 ? { kind: "entry", active, slug: rest[0]! } : { kind: "none" };
    if (rest.length === 0) return { kind: "list", active };
    return rest.length === 1 ? { kind: "entry", active, slug: rest[0]! } : { kind: "none" };
  };

  const byBase = mountedOnBase(mounted, first);
  if (byBase) return serve(byBase, segs.slice(1), false);

  // A disabled short link behaves exactly like a link that does not exist (same answer, same fallback): only active ones claim the path.
  if (await prisma.redirect.findFirst({ where: { path: segs.join("/"), active: true }, select: { id: true } })) {
    return { kind: "redirect", path: segs.join("/") };
  }
  const root = mountedAtRoot(mounted);
  return root ? serve(root, segs, true) : { kind: "none" };
});

export const resolveSitePath = (segments: string[]): Promise<Resolved> => resolveOnce(JSON.stringify(segments));

/** `findEntryBySlug`, once per request for the same instance, language and slug (the page and its not-found UI ask the same question). */
export const lookupEntry = cache((instance: InstanceView, locale: string, slug: string): Promise<EntryLookup> => findEntryBySlug(instance, locale, slug));

/** What /go/<instance>/<slug> does: unknown instance (or no /go links) = the usual 404; a published entry with a safe address = redirect; anything else = gone. */
export type GoOutcome = { kind: "unknown" } | { kind: "gone"; instance: InstanceView } | { kind: "redirect"; url: string };

export async function goOutcome(instanceKey: string, slug: string, locale: string): Promise<GoOutcome> {
  const active = (await getActiveInstances()).find((a) => a.instance.key === instanceKey);
  if (!active || !active.instance.allowGoLinks) return { kind: "unknown" };
  const found = await lookupEntry(active.instance, locale, slug);
  if (found.kind !== "found" || !isSafeExternalUrl(found.entry.url)) return { kind: "gone", instance: active.instance };
  return { kind: "redirect", url: found.entry.url! };
}

/**
 * The entry page /<basePath>/<slug> of a content instance whose entry is not there (deleted, unpublished, never existed): the "gone link" page.
 * An instance mounted at the root claims every one-segment address: there, a missing entry stays the usual 404 (never hide a real 404).
 */
export const entryIsGone = (instance: InstanceView, found: EntryLookup): boolean => Boolean(instance.basePath) && found.kind === "missing";
