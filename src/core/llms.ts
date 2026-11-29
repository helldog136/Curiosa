import { siteUrl } from "@/core/config";
import { creditSiteUrl } from "@/core/credit";
import { prisma } from "@/core/db";
import { isLlmsTxtEnabled } from "@/core/seoSettings";
import { hasPublicPage } from "./modules/publicPage";
import { collectFeedItems } from "@/core/feeds";
import { getActiveInstances } from "@/core/modules/registry";
import { makeTranslator } from "@/core/i18n/dictionary";
import { pageUrl } from "@/core/seo";
import { loadSocialLinks } from "@/core/social";
import { getSiteConfig } from "@/core/settings";
import { pickDescription, pickName } from "@/core/instances";
import { pageDeclarations } from "@/core/modules/pageDeclarations";

/**
 * /llms.txt: a plain-text presentation of the site, the "llms.txt" standard (title, quote, free paragraphs, then sections of links with a short description).
 * Built ONLY from what is already public on the site: identity settings, published pages and entries, items the modules offer to the feed, social links,
 * and the contact address that the privacy page already prints. Never a draft, an unpublished page, an admin path, a member or an internal id.
 * Purely descriptive: nothing in it addresses the reader (no instruction), nothing is hidden, and the one line about the software is a statement of fact.
 */
export type LlmsLink = { title: string; url: string; description?: string };
export type LlmsSection = { title: string; links: LlmsLink[] };
export type LlmsDoc = { name: string; summary?: string; about?: string; /** One factual sentence (what the site runs on), written after the presentation. */ notice?: string; sections: LlmsSection[] };

export const LLMS_MAX_BYTES = 40_000;
export const LLMS_MAX_LINKS_PER_SECTION = 40;
export const LLMS_MAX_LINKS = 120;

/** A safe line of text: no line break, no HTML or link syntax, bounded. */
export function plain(text: string, max: number): string {
  const t = String(text ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_#>~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}
const label = (s: string) => plain(s, 120).replace(/[[\]]/g, "") || "—";
const safeUrl = (u: string) => u.replace(/[\s()<>]/g, (c) => encodeURIComponent(c));

/** Title of a path declared by a module ("/legal/cookie-policy" becomes "Cookie policy"): the core only knows the address. */
export function pathTitle(path: string): string {
  const last = path.split("/").filter(Boolean).pop() ?? path;
  const words = last.replace(/[-_]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : path;
}

/** Writes the file. Pure and deterministic; never exceeds `LLMS_MAX_BYTES` (the last sections are cut). */
export function renderLlmsTxt(doc: LlmsDoc): string {
  const head = [`# ${label(doc.name)}`];
  if (doc.summary) head.push("", `> ${plain(doc.summary, 300)}`);
  if (doc.about) head.push("", plain(doc.about, 600));
  if (doc.notice) head.push("", plain(doc.notice, 300));
  let out = head.join("\n") + "\n";
  let links = 0;
  for (const section of doc.sections) {
    const lines: string[] = [];
    for (const l of section.links.slice(0, LLMS_MAX_LINKS_PER_SECTION)) {
      if (links >= LLMS_MAX_LINKS) break;
      links++;
      lines.push(`- [${label(l.title)}](${safeUrl(l.url)})${l.description ? `: ${plain(l.description, 160)}` : ""}`);
    }
    if (!lines.length) continue;
    const block = `\n## ${plain(section.title, 80)}\n\n${lines.join("\n")}\n`;
    if (Buffer.byteLength(out + block) > LLMS_MAX_BYTES) break;
    out += block;
  }
  return out;
}

const EMAIL = /^[^\s@<>()[\]]+@[^\s@<>()[\]]+\.[^\s@<>()[\]]+$/;

/** The name of a language, written in the language of the file ("Français" for "fr" in a French file); the code itself when the runtime does not know it. */
function languageName(code: string, inLocale: string): string {
  try { return new Intl.DisplayNames([inLocale], { type: "language" }).of(code) ?? code; } catch { return code; }
}

/**
 * Whether /llms.txt answers at all. It does not (404) while the site is not set up yet (no account: the public pages themselves send the visitor to the setup),
 * nor when the owner switched the file off in the privacy settings. There is no site-wide "noindex" setting in the core; a module that declares itself "noindex"
 * is left out of the file (see `pageDeclarations`).
 */
export async function isLlmsServable(): Promise<boolean> {
  if (!(await isLlmsTxtEnabled())) return false;
  return (await prisma.user.count()) > 0;
}

/** The file of one language (an enabled language of the site). */
export async function buildLlmsTxt(locale: string): Promise<string> {
  const base = await getSiteConfig();
  const loc = base.locales.includes(locale) ? locale : base.defaultLocale;
  const config = await getSiteConfig(loc);
  const t = makeTranslator(loc);
  const at = (path: string) => pageUrl(siteUrl, loc, base.defaultLocale, path);

  const pages: LlmsLink[] = [{ title: t("llms.home"), url: at("/") }];
  for (const active of (await getActiveInstances()).filter((a) => hasPublicPage(a) && !!a.instance.basePath)) {
    const { instance } = active;
    // (0.2.14) A module that asks for it (`sitemapFromPage`) can declare itself "noindex" or add paths of its page; the others: no difference.
    const declared = await pageDeclarations(active, base.defaultLocale);
    if (declared.noindex) continue;
    pages.push({ title: pickName(instance, loc, base.defaultLocale), url: at(`/${instance.basePath}`), description: pickDescription(instance, loc, base.defaultLocale) });
    for (const path of declared.paths) pages.push({ title: pathTitle(path), url: at(path), description: pickName(instance, loc, base.defaultLocale) });
  }

  const items = await collectFeedItems({ locale: loc, limit: 40 });
  const latest: LlmsLink[] = items.map((i) => ({ title: i.title, url: i.link, description: i.summary }));

  const social: LlmsLink[] = (await loadSocialLinks(loc)).map((s) => ({ title: s.label, url: s.href }));

  // Languages: only when the site has several; one link to the home page of each.
  const languages: LlmsLink[] = base.locales.length > 1
    ? base.locales.map((l) => ({ title: languageName(l, loc), url: pageUrl(siteUrl, l, base.defaultLocale, "/") }))
    : [];
  // The contact address is listed only because the privacy page already prints it for every visitor.
  const email = String(config.contactEmail ?? "").trim();
  const contact: LlmsLink[] = EMAIL.test(email) ? [{ title: email, url: `mailto:${email}` }] : [];

  return renderLlmsTxt({
    name: config.name,
    summary: config.tagline,
    about: config.about,
    notice: t("llms.poweredBy", { url: creditSiteUrl(loc) }),
    sections: [
      { title: t("llms.pages"), links: pages },
      { title: t("llms.languages"), links: languages },
      { title: t("llms.contact"), links: contact },
      { title: t("llms.latest"), links: latest },
      { title: t("llms.elsewhere"), links: social },
      // "Optional": a name reserved by the standard (secondary information a hurried reader can skip).
      {
        title: "Optional",
        links: [
          { title: t("llms.feed"), url: `${siteUrl}/feed.xml?lang=${loc}` },
          { title: t("llms.sitemap"), url: `${siteUrl}/sitemap.xml` },
          { title: t("privacy.title"), url: at("/privacy") },
        ],
      },
    ],
  });
}
