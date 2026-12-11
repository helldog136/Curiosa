import { headers } from "next/headers";
import { getVisitorLocale, PATH_HEADER } from "@/core/i18n/request";
import { makeTranslator } from "@/core/i18n/dictionary";
import { pickName, type InstanceView } from "@/core/instances";
import { withLocale } from "@/core/links";
import { getSiteConfig } from "@/core/settings";
import { entryIsGone, goOutcome, lookupEntry, resolveSitePath } from "@/core/content/sitePath";

/**
 * "GONE LINK" PAGE: what a visitor sees on /go/<instance>/<slug> or /<basePath>/<slug> of a content instance when the entry is not there
 * (deleted, unpublished, never existed, or a /go address that is not safe). Answered with a 404, in place (the address stays).
 * ONE body for every case: it never tells a draft from a missing entry, and never shows the destination. Only the instance's name and list address.
 */
export type GoneLink = { title: string; message: string; button: string; href: string };

/** The instance whose "gone link" page this address shows, or null (the usual 404 then). */
export async function goneInstanceFor(segments: string[], locale: string): Promise<InstanceView | null> {
  const resolved = await resolveSitePath(segments);
  if (resolved.kind === "go") {
    const go = await goOutcome(resolved.instanceKey, resolved.slug, locale);
    return go.kind === "gone" ? go.instance : null;
  }
  if (resolved.kind === "entry") {
    const { instance } = resolved.active;
    return entryIsGone(instance, await lookupEntry(instance, locale, resolved.slug)) ? instance : null;
  }
  return null;
}

/** Texts and button of the page, in the visitor's language: « See {name} » leads to the instance's list (its root when it is mounted at the root). */
export function goneLinkView(instance: Pick<InstanceView, "names" | "key" | "basePath">, locale: string, defaultLocale: string): GoneLink {
  const t = makeTranslator(locale);
  return {
    title: t("site.goGone.title"),
    message: t("site.goGone.message"),
    button: t("site.goGone.button", { name: pickName(instance, locale, defaultLocale) }),
    href: withLocale(instance.basePath ? `/${instance.basePath}` : "/", locale, defaultLocale),
  };
}

/**
 * The page for THIS request, or null. Read by the not-found UI of the catch-all page, which has no props: the address comes from the path header set by
 * src/proxy.ts (without the language prefix). The answers are shared with the page through React `cache` (no second read of the database).
 */
export async function goneLinkForRequest(): Promise<GoneLink | null> {
  const raw = (await headers()).get(PATH_HEADER) ?? "";
  if (!raw.startsWith("/")) return null;
  const segments = raw.split("/").filter(Boolean);
  if (segments.length < 2 || segments.length > 3) return null;
  try {
    const locale = await getVisitorLocale();
    const instance = await goneInstanceFor(segments, locale);
    return instance ? goneLinkView(instance, locale, (await getSiteConfig()).defaultLocale) : null;
  } catch {
    // A malformed address (bad %-escape): the usual 404.
    return null;
  }
}
