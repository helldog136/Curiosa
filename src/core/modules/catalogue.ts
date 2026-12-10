import { MODULE_API_VERSION } from "../config";
import { entryText, getRecognizedDetailed, readRecognizedCacheOffline, type RecognizedItem, type RecognizedResult } from "./recognized";
import { incompatWithThisCore, type CoreRequirement } from "./compat";
import type { LocalizedString } from "./types";
import type { PlatformInfo } from "./platform";
import type { SocialSpec } from "../socialSpec";
import type { PreviewDecl } from "./previews";
import { normalizeNeeds, normalizeOffers, type ServiceNeed, type ServiceOffer } from "./serviceVersions";

/**
 * MARKETPLACE — la liste des modules que l'on peut installer en confiance, et rien d'autre.
 *
 *   recognized   dépôts git listés dans l'index du dépôt de modules (par défaut curiosa-extras ; version épinglée par étiquette) : le catalogue, lu sur le réseau,
 *                source de vérité de tout module. Le cœur n'embarque aucun module et ne garde aucune copie de la liste : sans réseau (ni dernière copie reçue), elle est vide.
 *
 * Tout autre dépôt git est un module PERSONNEL, non vérifié : il s'installe depuis l'admin avec un avertissement explicite
 * (voir installer.ts), jamais d'office. Le catalogue sert aussi à restaurer une sauvegarde (backup/restore.ts).
 */
export type CatalogueEntry = {
  id: string;
  name: LocalizedString;
  description: LocalizedString;
  version?: string;
  icon?: string;
  author?: string;
  kind: "recognized";
  /** Module suggéré par le Catalogue (`catalogue/suggested.json` du dépôt du catalogue) : mis en avant, proposé à l'assistant de première installation. */
  suggested?: boolean;
  /** Les modules du catalogue se clonent depuis `repo` (étiquette `ref` épinglée). */
  repo?: string;
  ref?: string;
  /** Dossier du module dans `repo` quand ce dépôt en regroupe plusieurs. */
  subdir?: string;
  /** Plateforme concernée (index du catalogue, facultatif). */
  platform?: string;
  /** (0.54.0) What the module says about its platform (label, emoji), copied by the index. */
  platformInfo?: PlatformInfo;
  /** Sujets que le module fournit (ex. `social.link`) : le cœur s'en sert pour proposer les réseaux sociaux. */
  provides?: string[];
  /** (cœur 0.6.1) Réseau social : de quoi reconnaître l'adresse de son profil sans l'installer (voir socialRecognize.ts). */
  social?: SocialSpec;
  /** Ce module vise-t-il l'API de modules de CE framework ? Sinon il est listé mais non installable. */
  compatible: boolean;
  /** Cœur minimal demandé (index ou manifeste), absent = aucune exigence. Ne change pas `compatible` (API) : voir `needsNewerCore`. */
  requires?: CoreRequirement;
  /** Version du cœur demandée quand CE cœur est trop ancien (le module est listé, mais ni installable ni mis à jour ici). */
  needsNewerCore?: string;
  /** Services offerts / exigés (index du catalogue) : lus SANS installer, pour dire ce que l'installation apportera. */
  offers?: ServiceOffer[];
  needs?: ServiceNeed[];
  /** (core 0.34.0) Place pages the module adds settings to (`live.alerts`): facets of the catalogue and of the AI query by topic. Written by the index; an installed module also reads them from its manifest. */
  topics?: string[];
  /** Visuels annoncés par l'index (légende, texte alternatif, type) : sert à dire qu'il y en a, sans rien télécharger. Les images viennent du dépôt du module, lues par le cœur (previewServe.ts). */
  previews?: PreviewDecl[];
  /**
   * D'où vient l'entrée : « official » = dépôt du catalogue (ou sa dernière copie reçue) ; « extra » = index supplémentaire (MODULES_INDEX_URL).
   * Un module « extra » n'est JAMAIS installé d'office (cascade, suggestion) : seulement proposé, avec un avertissement, sur un clic du propriétaire.
   * À ne pas confondre avec `moduleOrigin()` (module installé : catalogue ou dépôt personnel) ni `RecognizedResult.origin` (adresse du dépôt du catalogue).
   */
  origin: "official" | "extra";
  /** (core 0.47.0) Set when the entry comes from a PERSONAL catalogue (a repository the owner registered, maybe private): its id and friendly name. Then `origin` is "extra". */
  personal?: { id: string; name: string };
  /**
   * (core 0.59.0) "beta": listed by `catalogue/beta-index.json` of the official catalogue, "stable" otherwise. A beta is installed ONLY by `installFromCatalogue` with
   * `confirmBeta: true` (passed by the owner's action on its page, nowhere else), and `getCatalogue` leaves it out unless asked (`withBeta`).
   */
  channel: "stable" | "beta";
};

/** Entrée du catalogue pour un dépôt reconnu. */
function recognizedEntry(c: RecognizedItem, suggested: Set<string>): CatalogueEntry {
  const offers = normalizeOffers(c.offers);
  const needs = normalizeNeeds(c.needs);
  return {
    id: c.id, name: entryText(c, "name"), description: entryText(c, "description"), version: c.version, icon: c.icon, author: c.author, suggested: c.catalogueOrigin !== "extra" && suggested.has(c.id),
    // An entry of a personal catalogue is unverified: what it declares about itself (topics it provides, social sources) never drives suggestions or other pages.
    kind: "recognized", provides: c.catalogueSource ? undefined : c.provides, social: c.catalogueSource ? undefined : c.social, platform: c.platform, platformInfo: c.platformInfo, repo: c.repo, ref: c.ref, subdir: c.subdir, compatible: c.apiVersion === undefined || c.apiVersion === MODULE_API_VERSION,
    requires: c.requires, needsNewerCore: incompatWithThisCore(c.requires)?.needs,
    offers: offers?.length ? offers : undefined, needs: needs?.length ? needs : undefined, previews: c.previews, topics: c.places,
    origin: c.catalogueOrigin === "extra" ? "extra" : "official",
    ...(c.catalogueSource ? { personal: c.catalogueSource } : {}),
    channel: c.channel === "beta" ? "beta" : "stable",
  };
}

/**
 * Tout ce qu'on peut installer en confiance : l'index du catalogue (réseau, version épinglée par étiquette), et rien d'autre. Sans réseau ni dernière copie reçue : liste vide.
 * (core 0.59.0) The modules in beta are left out by default, so a cascade, a suggestion, a starter set, an assistant or a restore never sees one. Only the pages that show
 * them to the owner (and say "beta") pass `withBeta: true`. A beta is never suggested.
 */
export async function getCatalogue(opts: { fetchImpl?: typeof fetch; staleOk?: boolean; withBeta?: boolean } = {}): Promise<CatalogueEntry[]> {
  const { items, suggested, beta } = await getRecognizedDetailed({ fetchImpl: opts.fetchImpl, staleOk: opts.staleOk });
  const ids = new Set(suggested);
  const stable = items.map((c) => recognizedEntry(c, ids));
  return opts.withBeta ? [...stable, ...(beta ?? []).map((c) => recognizedEntry(c, new Set()))] : stable;
}

/** Le catalogue tel que la dernière copie reçue le décrit, sans aucun réseau (balayage de conversion au démarrage). Vide sans copie. */
export function getCachedCatalogue(): CatalogueEntry[] {
  return readRecognizedCacheOffline().map((c) => recognizedEntry(c, new Set()));
}

/** Le catalogue est-il injoignable (ni dépôt, ni dernière copie reçue) ? Alors « liste vide » veut dire « réessayez », pas « rien à proposer ». */
export async function catalogueUnreachable(opts: { fetchImpl?: typeof fetch } = {}): Promise<boolean> {
  const r = await getRecognizedDetailed({ fetchImpl: opts.fetchImpl });
  return r.source === "none" && r.items.length === 0;
}

/** One entry by id, a module in beta included (`channel` says which): its page, its install (refused without `confirmBeta`), the target of its update. */
export async function findCatalogueEntry(id: string, opts: { fetchImpl?: typeof fetch; staleOk?: boolean } = {}): Promise<CatalogueEntry | undefined> {
  return (await getCatalogue({ ...opts, withBeta: true })).find((e) => e.id === id);
}

/** D'où vient un module installé ? « catalogue » = listé par le catalogue ; « custom » = dépôt personnel non vérifié. */
export function moduleOrigin(row: { id: string; source: string; repoUrl: string | null; subdir?: string | null }, market: CatalogueEntry[]): "catalogue" | "custom" {
  const entry = market.find((e) => e.id === row.id);
  if (!entry || entry.personal) return "custom";   // a personal catalogue is not "the catalogue": a backup says "custom", so a restore asks and reinstalls from the address (with the access code of the new server)
  if (row.source === "bundled") return "catalogue";   // ligne `bundled` restée d'une très ancienne version, module que le catalogue liste : la sauvegarde la dit « du catalogue », la restauration le réinstalle
  const norm = (u: string | null | undefined) => (u ?? "").replace(/\.git$/, "").replace(/\/$/, "").toLowerCase();
  return norm(entry.repo) === norm(row.repoUrl) && (entry.subdir ?? null) === (row.subdir ?? null) ? "catalogue" : "custom";
}

/** D'où vient la liste des dépôts reconnus affichée (dépôt à jour, dernière copie reçue, ou injoignable) ? */
export async function getCatalogueSource(opts: { fetchImpl?: typeof fetch } = {}): Promise<Pick<RecognizedResult, "source" | "fetchedAt" | "origin">> {
  const { source, fetchedAt, origin } = await getRecognizedDetailed(opts);
  return { source, fetchedAt, origin };
}
