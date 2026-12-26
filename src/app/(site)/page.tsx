import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { LOCALE_HEADER, getVisitorLocale, getVisitorTranslator } from "@/core/i18n/request";
import { homeLayout } from "@/core/home";
import { emptyHomeHref } from "@/core/homeEmpty";
import { currentUser } from "@/core/permissions";
import { getActiveInstances } from "@/core/modules/registry";
import { runSection } from "@/core/modules/runtime";
import { getSiteConfig } from "@/core/settings";
import { Blocks } from "@/components/site/Blocks";
import { HomeEmpty } from "@/components/site/HomeEmpty";

export const dynamic = "force-dynamic";

/** Langue préférée d'un visiteur qui arrive sur "/" sans préférence mémorisée. */
function detect(acceptLanguage: string | null, enabled: string[]): string | null {
  for (const part of (acceptLanguage ?? "").split(",")) {
    const code = part.trim().split(/[;-]/)[0]?.toLowerCase();
    if (code && enabled.includes(code)) return code;
  }
  return null;
}

/**
 * La page d'accueil n'a pas de contenu propre : c'est un assemblage de sections
 * proposées par les instances de modules, dans l'ordre choisi dans l'admin.
 */
export default async function HomePage() {
  const config = await getSiteConfig();
  const h = await headers();

  if (!h.get(LOCALE_HEADER)) {
    const remembered = (await cookies()).get("curiosa_locale")?.value;
    const target =
      remembered && remembered !== "default"
        ? config.locales.includes(remembered) ? remembered : null
        : !remembered && config.autoDetect
          ? detect(h.get("accept-language"), config.locales)
          : null;
    if (target && target !== config.defaultLocale) redirect(`/${target}`);
  }

  const locale = await getVisitorLocale();
  const layout = homeLayout(config.homeSections, await getActiveInstances());
  const rendered = await Promise.all(
    layout.map(async ({ section: s, size, isolated }) => ({ id: s.id, size, isolated, blocks: await runSection(s.instance, s.section, s.options, locale) })),
  );
  // Un morceau vide (module sans rien à montrer) ne prend pas de place : les autres s'écoulent à sa place.
  const shown = rendered.filter((s) => s.blocks.length > 0);
  // Nothing to show: the one person who may open the page of the home sections gets a way there. The session is read ONLY in this case (the page is dynamic already), and the public
  // page stays exactly what it was: the same markup, nothing added.
  const addHref = shown.length === 0 ? emptyHomeHref(await currentUser()) : null;
  const t = addHref ? await getVisitorTranslator() : null;

  return (
    <div data-skin-part="home-flow" className="vh-flow">
      {addHref && t && <HomeEmpty text={t("site.homeEmpty")} button={t("home.addBlock")} href={addHref} />}
      {shown.map((s, n) => (
        <div key={s.id} data-skin-part="home-cell" data-size={s.size} className={`vh-cell vh-${s.size}${s.isolated ? " vh-isolated" : ""}`}>
          {s.isolated ? (
            <div className="vh-solo">
              <Blocks blocks={s.blocks} locale={locale} reveal={n === 0 ? "after-first" : "all"} />
            </div>
          ) : (
            <Blocks blocks={s.blocks} locale={locale} reveal={n === 0 ? "after-first" : "all"} />
          )}
        </div>
      ))}
    </div>
  );
}
