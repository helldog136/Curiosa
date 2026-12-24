import { getVisitorLocale, getVisitorTranslator } from "@/core/i18n/request";
import { popularPages } from "@/core/content/popularPages";

export default async function NotFound() {
  const t = await getVisitorTranslator();
  // Nothing at all when the statistics are off or no page qualifies: the page is then exactly the usual 404.
  const popular = await popularPages(await getVisitorLocale()).catch(() => []);
  return (
    <div className="space-y-4 py-16 text-center">
      <h1 data-skin-part="heading" data-level="1" className="text-4xl font-bold">404</h1>
      <p data-skin-part="lead" className="text-muted">{t("site.notFound")}</p>
      <a href="/" data-skin-part="link" className="text-link hover:underline">{t("site.backHome")}</a>
      {popular.length > 0 && (
        <nav aria-labelledby="not-found-popular" className="space-y-2 pt-8" data-testid="not-found-popular">
          <h2 id="not-found-popular" data-skin-part="heading" data-level="2" className="text-xl font-semibold">{t("site.notFound.popular")}</h2>
          <ul className="space-y-1">
            {popular.map((p) => <li key={p.href}><a href={p.href} data-skin-part="link" className="text-link hover:underline">{p.title}</a></li>)}
          </ul>
        </nav>
      )}
    </div>
  );
}
