import type { Translator } from "@/core/i18n/dictionary";
import { personalIndex } from "@/core/modules/personalCatalogues";
import { betaIndex } from "@/core/modules/betaChannel";
import { BETA_TEXT } from "@/core/modules/betaTexts";
import { listModuleRows } from "@/core/modules/registry";
import { getModulesReport, moduleNames } from "@/core/modules/updateStatus";
import { ActionForm } from "./ActionForm";
import { Callout } from "./Page";
import { ModulesUpdates, type ModuleUpdateRow } from "./ModulesUpdates";
import { ui } from "./ui";
import { StatusPill } from "./StatusPill";
import { EmptyState } from "./EmptyState";
import { EXTENSIONS_ADD_HREF } from "@/core/modules/extensionsLinks";
import { relativeAge } from "@/core/relativeTime";
import { recheckModules } from "@/app/admin/(panel)/updates/actions";

/** Modules en retard (vérifiés au plus toutes les quelques minutes ; jamais d'erreur ici : un échec devient un simple message par module). */
export async function loadModulesUpdates(t: Translator, locale: string, defaultLocale: string) {
  const report = await getModulesReport();
  const names = await moduleNames(locale, defaultLocale);
  const nameOf = (id: string) => names.get(id) ?? id;
  // (0.47.0) A module of a personal catalogue is updated one by one, on purpose; never by "Update all". Unreadable origin = personal.
  const personal = await personalIndex();
  // (0.59.0) A module in beta is never part of "Update all" either; one that left the beta says so on its line (never a silent change). Unreadable = beta.
  const beta = report.outdated.length ? await betaIndex() : null;
  const betaOf = (id: string) => (beta ? beta.stateOf(id) : "beta");
  const installed = new Map((await listModuleRows().catch(() => [])).map((r) => [r.id, r]));
  const rows: ModuleUpdateRow[] = report.outdated.map((o) => ({ ...(!personal || personal.has(installed.get(o.id) ?? { id: o.id }) ? { personal: true as const } : {}), ...(betaOf(o.id) ? { beta: betaOf(o.id)! } : {}), id: o.id, name: nameOf(o.id), icon: "🧩", current: o.current, target: o.target, major: o.level === "major", levelLabel: o.level ? t(`updates.level.${o.level}`) : "", ...(o.needsCore ? { needsCore: o.needsCore } : {}) }));
  return { report, rows, nameOf };
}
export type ModulesUpdatesData = Awaited<ReturnType<typeof loadModulesUpdates>>;

/** « Vos modules » : la liste des modules en retard, « Tout mettre à jour » et « Revérifier ». Onglet « Mises à jour » du hub Modules. */
export function ModulesUpdatesSection({ t, data, checkedAt, locale, highlight = false }: { t: Translator; data: ModulesUpdatesData; checkedAt: number | null; locale: string; highlight?: boolean }) {
  const { report, rows, nameOf } = data;
  return (
    <section className={`${ui.card} space-y-4 ${highlight ? "border-accent bg-accent/5" : ""}`} data-testid="modules-updates">
      <div className={highlight || rows.length > 0 ? undefined : "sr-only"}>
        <h2 className={highlight ? "text-lg font-semibold" : "sr-only"}>🧩 {t("updates.modules.title")}</h2>
        {highlight && <p className="mt-1 text-sm font-semibold text-accent" data-testid="modules-remind">{t("updates.modules.remind")}</p>}
        {rows.length > 0 && <p className="mt-1 text-sm leading-6 text-muted">{t("updates.modules.behind", { n: rows.length })}</p>}
      </div>
      {rows.some((r) => r.major) && <Callout tone="warn">{t("updates.modules.majorWarning")}</Callout>}
      {rows.length === 0 && report.checked > 0 && report.unchecked.length < report.checked && <p><StatusPill tone="ok" title={t("updates.modules.upToDate")} testid="modules-uptodate">{t("modules.chip.upToDate")}</StatusPill></p>}
      {report.checked === 0 && <EmptyState testid="modules-none" title={t("updates.modules.none")} action={<a href={EXTENSIONS_ADD_HREF} className={ui.btn}>{t("modules.emptyAction")}</a>} />}
      <ModulesUpdates rows={rows} labels={{
        all: { idle: t("updates.modules.all"), working: t("modules.updating"), done: t("modules.updated"), failed: t("modules.updateFailed") },
        one: { idle: t("modules.update"), working: t("modules.updating"), done: t("modules.updated"), failed: t("modules.updateFailed") },
        confirmAll: t("updates.modules.confirmAll"), confirmMajor: t("updates.modules.confirmMajor"), incomplete: t("updates.modules.incomplete"), busy: t("progress.busy"),
        beta: t(BETA_TEXT.pill), graduated: t(BETA_TEXT.graduated), graduatedTip: t(BETA_TEXT.graduatedTip),
        updatedLine: t("updates.modules.updatedLine"), failedLine: t("updates.modules.failedLine"), stoppedLine: t("updates.modules.stoppedLine"), skippedLine: t("updates.modules.skippedLine"), incompatLine: t("updates.modules.incompatLine"), needsCore: t("modules.core.needs"), missingLine: t("updates.modules.missingLine"), providedLine: t("updates.modules.providedLine"),
      }} />
      {report.unchecked.length > 0 && (
        // One line, whatever the number: the names are in the tooltip (R33.7: 22 identical lines say the same thing 22 times).
        <p className="text-xs text-muted" data-testid="modules-unchecked" title={report.unchecked.map(nameOf).join(", ")}>
          {report.unchecked.length === 1 ? t("updates.modules.unchecked", { name: nameOf(report.unchecked[0]!) }) : t("updates.modules.uncheckedMany", { n: report.unchecked.length })}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <p className="text-sm text-muted" title={checkedAt ? new Date(checkedAt).toLocaleString(locale) : undefined} data-testid="modules-checked">{t("updates.modules.checkedAgo", { when: relativeAge(checkedAt, locale) })}</p>
        <ActionForm action={recheckModules} submitLabel={t("updates.modules.recheck")} pendingLabel={t("progress.checking")} secondary className="space-y-2">{null}</ActionForm>
      </div>
    </section>
  );
}
