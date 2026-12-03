// Fichier JavaScript volontairement : Next le lit tel quel au démarrage. Un next.config.ts obligerait le serveur de production à embarquer le compilateur
// (SWC, ≈ 180 Mo) ou TypeScript rien que pour lire sa configuration.
import fs from "node:fs";
import { hashVersion } from "./scripts/update-lib.mjs";

// Empreinte de la version, lue UNE fois (au build, puis figée dans le manifeste du serveur) : la mise à jour demande /api/health pour savoir si le site
// qui répond est bien le nouveau. Un ancien serveur, resté en mémoire sur ses anciens fichiers, répond toujours l'ancienne empreinte.
const VERSION = (() => { try { return JSON.parse(fs.readFileSync(new URL("./package.json", import.meta.url), "utf8")).version; } catch { return "0.0.0"; } })();

// Language codes (the same list as core/i18n/locales.ts): the only URL prefixes that are rewritten, see rewrites() below.
// Read from src/locales/languages.json in a repository (dev, build), else from `languages` of release.json (written by scripts/release-pack.mjs: a release
// archive has no src/), else English and French. Never throws: a missing file must not stop the server from starting.
const LANGUAGE_CODES = (() => {
  const read = (file) => { try { return JSON.parse(fs.readFileSync(new URL(file, import.meta.url), "utf8")); } catch { return null; } };
  const fromSource = read("./src/locales/languages.json");
  const codes = fromSource && typeof fromSource === "object" ? Object.keys(fromSource) : read("./release.json")?.languages;
  const valid = (Array.isArray(codes) ? codes : []).filter((code) => typeof code === "string" && /^[a-z]{2}$/.test(code));
  return valid.length > 0 ? valid : ["en", "fr"];
})();

/** @type {import("next").NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // Next n'optimise aucune image (le site n'utilise pas next/image). `sharp` est pourtant présent : c'est le recadrage des images (core/imageDerive.ts) qui l'emploie.
  images: { unoptimized: true },
  // Les modules installés vivent dans data/modules et sont chargés à l'exécution :
  // ils ne doivent jamais être analysés ni embarqués par le bundler.
  // (0.46.1) The skin the owner drops as a .zip (Appearance) is at most 4 MB: the default cap of a server action (1 MB) would refuse it. The check of the file itself (size, content) is core/skins/zip.ts.
  experimental: { serverActions: { bodySizeLimit: "5mb" } },
  serverExternalPackages: ["@prisma/client", "@prisma/adapter-better-sqlite3", "better-sqlite3", "bcryptjs", "sharp"],
  /**
   * Language prefix (/fr/blog -> /blog) and the "link ended" page (410), as CONFIG rewrites with a path-only destination. They used to be
   * `NextResponse.rewrite(absoluteUrl)` in src/proxy.ts, and the server only treats an absolute rewrite as internal when its origin equals the one it
   * computes for itself. Behind nginx (`next start -H 127.0.0.1`, `X-Forwarded-Proto: https`) it never does, so Next fetched `https://localhost:<port>`
   * and every prefixed page answered a bare 500 "Internal Server Error". The proxy only DECIDES (it sets x-curiosa-locale / x-curiosa-gone, which it
   * strips from visitors' requests first, and only for the addresses it handles); these rules apply the decision.
   */
  async rewrites() {
    return {
      beforeFiles: [
        // Never for the addresses the proxy leaves alone (admin, API, modules, overlays, uploads, files with a dot): a header forged there changes nothing.
        { source: "/:path((?!(?:api|admin|_next|m|overlays|uploads)(?:/|$))[^.]*)", has: [{ type: "header", key: "x-curiosa-gone" }], destination: "/api/redirect-gone" },
        { source: `/:locale(${LANGUAGE_CODES.join("|")})/:path*`, has: [{ type: "header", key: "x-curiosa-locale" }], destination: "/:path*" },
      ],
    };
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // FERMÉ par défaut, partout (admin, API, fichiers). Le proxy (src/proxy.ts, core/permissionsPolicy.ts) ne passe `geolocation` à `(self)` que sur les pages
          // publiques et seulement si un module installé déclare la permission « visitor.geolocation ». Caméra et micro : fermés sans condition.
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
      // Contrôle de la mise à jour (aucune donnée : l'empreinte d'une version, pas son numéro).
      { source: "/api/health", headers: [{ key: "X-Curiosa-Version", value: hashVersion(VERSION) }, { key: "Cache-Control", value: "no-store" }] },
      // Serveur MCP : l'adresse secrète `/api/mcp/<jeton>` ne doit jamais fuir par un en-tête « Referer », ni être mise en cache.
      { source: "/api/mcp/:path*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "no-store" }] },
      { source: "/api/mcp", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
      // Pages d'overlay (0.5.0) : l'adresse secrète `/overlays/page/<secret>` ne fuit jamais par « Referer » et rien n'est gardé en cache ; la politique de sécurité et le reste viennent de la page elle-même (core/overlays/render.ts).
      { source: "/overlays/page/:path*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "no-store, max-age=0" }] },
      // (0.49.0) One-time link pages (invitation, reset): never cached, never leak the address to another site. The token is in the fragment, which is not sent anyway: this is the second lock.
      { source: "/admin/:page(invitation|reset-password|forgot-password)", headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "no-store, max-age=0" }] },
      { source: "/admin/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      // (T-022 part 2) The approval screen of an assistant connection: never inside a frame (clickjacking), no referrer, never cached. After the rule of every address,
      // so that its X-Frame-Options (DENY) replaces SAMEORIGIN there. /api/oauth/* sets the same headers itself (src/core/oauth/http.ts).
      // The same for the OAuth endpoints: a header that a route sets itself is replaced by the rule of every address above, so it is repeated here (a real run showed it).
      { source: "/api/oauth/:path*", headers: [{ key: "X-Frame-Options", value: "DENY" }, { key: "Content-Security-Policy", value: "frame-ancestors 'none'" }, { key: "Referrer-Policy", value: "no-referrer" }] },
      { source: "/admin/account/connect", headers: [{ key: "X-Frame-Options", value: "DENY" }, { key: "Content-Security-Policy", value: "frame-ancestors 'none'" }, { key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "no-store, max-age=0" }] },
      // Recherche dans le site (core/search/) : la page de résultats ne s'indexe pas, quelle que soit la langue (la balise de la page dit la même chose). Aucun cache partagé : Next répond « private, no-store » à une page dynamique.
      { source: "/search", headers: [{ key: "X-Robots-Tag", value: "noindex, follow" }] },
      { source: "/:locale([a-z]{2})/search", headers: [{ key: "X-Robots-Tag", value: "noindex, follow" }] },
    ];
  },
};

export default nextConfig;
