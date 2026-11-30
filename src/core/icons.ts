import * as simpleIcons from "simple-icons";

type Icon = { slug: string; path: string; title: string };

let bySlug: Map<string, Icon> | null = null;

/**
 * The few icons that are the project's own and do not exist in simple-icons. They are tried FIRST, in this one place.
 * `curiosa` is the letter C of the Curiosa mark (a thick ring open on the right, one closed shape, 24x24, drawn to stay readable at 16 px);
 * it is NOT the full logo (the four-block mark and the wordmark live in docs/brand and src/components/brand and are not copied here).
 */
const OWN_ICONS: Record<string, Icon> = {
  curiosa: { slug: "curiosa", title: "Curiosa", path: "M20.69 19.83A11.70 11.70 0 1 1 20.69 4.17A2.20 2.20 0 0 1 17.42 7.12A7.30 7.30 0 1 0 17.42 16.88A2.20 2.20 0 0 1 20.69 19.83Z" },
};

/**
 * `icon` d'une entrée : soit un identifiant simple-icons ("twitch",
 * "youtube"…), soit n'importe quel texte court (un emoji). Renvoie le chemin
 * SVG si c'est une icône connue.
 */
export function resolveIcon(icon: string | null | undefined): { svg: string; title: string } | { text: string } | null {
  if (!icon) return null;
  if (!/^[a-z0-9]+$/i.test(icon)) return { text: icon.slice(0, 8) };
  const key = icon.toLowerCase();
  const own = Object.hasOwn(OWN_ICONS, key) ? OWN_ICONS[key] : undefined;   // hasOwn: "constructor" is not an icon
  if (own) return { svg: own.path, title: own.title };
  if (!bySlug) {
    bySlug = new Map();
    for (const value of Object.values(simpleIcons) as Icon[]) {
      if (value && typeof value === "object" && "slug" in value && "path" in value) bySlug.set(value.slug, value);
    }
  }
  const hit = bySlug.get(icon.toLowerCase());
  return hit ? { svg: hit.path, title: hit.title } : { text: icon.slice(0, 8) };
}
