// Mise à jour des modules « en bloc », rattachée à la page Mises à jour : repérer ceux qui sont en retard, les mettre à jour un par un,
// faire le bilan. Aucune dépendance à la base ni au réseau ici : la vérification et la mise à jour réelles sont INJECTÉES (voir updateStatus.ts),
// ce qui permet de tout tester sans réseau.

export type UpdateLevel = "patch" | "minor" | "major";
export type CheckOutcome = { check: { available: boolean; target?: string; level?: UpdateLevel; /** Cœur minimal demandé par la version proposée, si CE cœur est trop ancien. */ needsCore?: string }; failed: boolean };
export type SourcedModule = { id: string; version: string };
export type OutdatedModule = { id: string; current: string; target: string; level?: UpdateLevel; /** La mise à jour demande ce cœur (ou plus) : elle sera sautée tant que le site n'est pas mis à jour. */ needsCore?: string };
export type ModulesReport = {
  checkedAt: number;
  /** Modules vérifiés (avec une source). */
  checked: number;
  outdated: OutdatedModule[];
  /** Modules dont la vérification a échoué (réseau, source absente) : on le dit discrètement, sans bloquer le reste. */
  unchecked: string[];
  /** (0.71.0) Modules d'un dépôt du propriétaire dont l'étiquette d'installation pointe maintenant ailleurs : jamais proposés en mise à jour. */
  tagMoved?: string[];
};

/** Ce qui manque à un module mis à jour (service, version voulue, version disponible, cause) : voir dependencyInstaller.ts. */
export type MissingService = { service: string; min: number; have: number | null; reason: string; module?: string; error?: string };
export type UpdateResult = { ok: true; migrations?: { status: string }[]; /** Mise à jour réussie, mais il manque de quoi faire fonctionner le module. */ missing?: MissingService[]; /** Fournisseurs installés d'office pour la nouvelle version. */ provided?: string[] } | { ok: false; error: string; needsCore?: string; /** Précision lisible (ex. les services qui manquent). */ detail?: string };
/** Erreur renvoyée par le cœur quand un module demande un cœur plus récent (voir compat.ts) : ce n'est pas un échec, la mise à jour est SAUTÉE. */
export const CORE_TOO_OLD = "modules.error.core";
export type Failure = { id: string; /** Clé de traduction de la raison. */ error: string; migration: boolean; /** Précision (services qui manquent…), pour la phrase traduite. */ detail?: string };
export type Summary = {
  updated: string[];
  failed: Failure[];
  /** Non tentés parce que la mise à jour s'est arrêtée avant eux. */
  skipped: string[];
  /** Module sur lequel on s'est arrêté (erreur de migration de données). */
  stoppedOn: string | null;
  /** Sautés sans erreur : le module demande un cœur plus récent (`core` = version demandée) ; absent s'il n'y en a aucun. À dire dans le bilan : « mettez d'abord le site à jour ». */
  incompatible?: { id: string; core: string }[];
  /** Mis à jour (donc aussi dans `updated`) mais auxquels il manque encore un service : à dire dans le bilan. N'empêche jamais les autres mises à jour. */
  warnings?: { id: string; missing: MissingService[] }[];
  /** Fournisseurs installés d'office par ces mises à jour. */
  provided?: string[];
};

const clean = (v: string) => v.replace(/^v(?=\d)/, "");

/** Vérifie chaque module (lecture seule, quelques-uns à la fois) ; une vérification qui lève une erreur compte comme un échec, jamais comme une exception. */
export async function collectReport(modules: SourcedModule[], check: (id: string) => Promise<CheckOutcome>, now: () => number = Date.now, concurrency = 3): Promise<ModulesReport> {
  const results: (CheckOutcome | null)[] = new Array(modules.length).fill(null);
  let next = 0;
  async function worker() {
    while (next < modules.length) {
      const i = next++;
      results[i] = await check(modules[i]!.id).catch((): CheckOutcome => ({ check: { available: false }, failed: true }));
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, modules.length) }, worker));
  const report: ModulesReport = { checkedAt: now(), checked: modules.length, outdated: [], unchecked: [] };
  modules.forEach((m, i) => {
    const r = results[i]!;
    if (r.failed) report.unchecked.push(m.id);
    else if ((r.check as { tagMoved?: true }).tagMoved) (report.tagMoved ??= []).push(m.id);
    else if (r.check.available) report.outdated.push({ id: m.id, current: clean(m.version), target: clean(r.check.target ?? "?"), level: r.check.level, ...(r.check.needsCore ? { needsCore: r.check.needsCore } : {}) });
  });
  return report;
}

/** Offres et besoins de la version VISÉE d'un module (entrée du catalogue, à défaut le manifeste installé). Forme de serviceVersions.ts, recopiée ici pour rester sans import. */
export type UpdateLinks = { id: string; offers: { service: string; version: number }[]; needs: { service: string; min: number; optional?: true }[] };

/**
 * Ordre d'une mise à jour groupée : les FOURNISSEURS passent avant leurs consommateurs (un consommateur migre ses données une fois ses services à jour).
 * À égalité, par identifiant ; les modules pris dans un cycle gardent leur ordre d'origine, après les autres. Pur ; chaque identifiant une seule fois.
 */
export function orderForUpdate(items: UpdateLinks[]): string[] {
  const unique = items.filter((it, i) => items.findIndex((o) => o.id === it.id) === i);
  const provides = (p: UpdateLinks, need: { service: string; min: number }) => p.offers.some((o) => o.service === need.service && o.version >= need.min);
  // Arête p → c : c a besoin (dur ou facultatif) d'un service que p offre dans la version voulue.
  const before = new Map(unique.map((c) => [c.id, new Set(unique.filter((p) => p.id !== c.id && c.needs.some((n) => provides(p, n))).map((p) => p.id))]));
  const out: string[] = [];
  const left = new Set(unique.map((u) => u.id));
  for (;;) {
    const ready = [...left].filter((id) => [...before.get(id)!].every((p) => !left.has(p))).sort();
    if (!ready.length) break;
    const next = ready[0]!;
    out.push(next);
    left.delete(next);
  }
  // Cycle : ce qui reste, dans l'ordre d'origine.
  for (const u of unique) if (left.has(u.id)) out.push(u.id);
  return out;
}

/** Une migration de données qui a échoué (ou qui vient d'une version plus récente) : la mise à jour du module est faite, mais ses données ne suivent pas. */
export const hasMigrationProblem = (r: { migrations?: { status: string }[] }) => !!r.migrations?.some((m) => m.status === "failed" || m.status === "newer");

/**
 * Met à jour les modules UN PAR UN (jamais deux à la fois : chacun touche aux fichiers, à la base et aux données). Une erreur ordinaire d'un module
 * n'arrête pas les autres ; une erreur de MIGRATION s'arrête net (les modules suivants ne sont pas touchés) et nomme le module en cause.
 */
export async function updateSequentially(ids: string[], update: (id: string) => Promise<UpdateResult>): Promise<Summary> {
  const summary: Summary = { updated: [], failed: [], skipped: [], stoppedOn: null };
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!;
    let result: UpdateResult;
    try { result = await update(id); } catch { result = { ok: false, error: "error.generic" }; }
    if (!result.ok && result.error === CORE_TOO_OLD) { (summary.incompatible ??= []).push({ id, core: result.needsCore ?? "" }); continue; }
    if (!result.ok) { summary.failed.push({ id, error: result.error, migration: false, ...(result.detail ? { detail: result.detail } : {}) }); continue; }
    if (hasMigrationProblem(result)) {
      summary.failed.push({ id, error: "modules.error.migration", migration: true });
      summary.stoppedOn = id;
      summary.skipped = ids.slice(i + 1);
      break;
    }
    summary.updated.push(id);
    if (result.missing?.length) (summary.warnings ??= []).push({ id, missing: result.missing });
    if (result.provided?.length) summary.provided = [...new Set([...(summary.provided ?? []), ...result.provided])];
  }
  return summary;
}

/** Résultat de vérification mis en cache quelques minutes : la page s'ouvre vite, et la pastille du menu ne fait pas de réseau à chaque page. */
export function createReportCache(load: () => Promise<ModulesReport>, ttlMs = 5 * 60_000, now: () => number = Date.now) {
  let cached: ModulesReport | null = null;
  let inflight: Promise<ModulesReport> | null = null;
  const fresh = () => !!cached && now() - cached.checkedAt < ttlMs;
  const refresh = () => (inflight ??= load().then((r) => (cached = r)).finally(() => { inflight = null; }));
  return {
    /** Rapport récent, sinon une nouvelle vérification (`force` : toujours). */
    async get(force = false): Promise<ModulesReport> { return !force && fresh() ? cached! : refresh(); },
    /** Sans réseau : ce qu'on sait déjà (éventuellement un peu ancien), et relance une vérification en arrière-plan si besoin. */
    peek(): ModulesReport | null {
      if (!fresh() && !inflight) refresh().catch(() => {});
      return cached;
    },
    /** Retire des modules du rapport (ils viennent d'être mis à jour) sans refaire de réseau. */
    markUpdated(ids: string[]) { if (cached) cached = { ...cached, outdated: cached.outdated.filter((o) => !ids.includes(o.id)) }; },
    clear() { cached = null; },
  };
}
