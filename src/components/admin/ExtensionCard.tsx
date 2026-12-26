import Link from "next/link";
import type { Translator } from "@/core/i18n/dictionary";
import { setPlacementAction } from "@/app/admin/(panel)/extensions/actions";
import { addInstance } from "@/app/admin/(panel)/modules/actions";
import type { InstalledInstance, InstalledModule } from "@/app/admin/(panel)/extensions/loadInstalled";
import { CopyText } from "@/components/site/CopyText";
import { InstanceState } from "./InstanceState";
import { RowMenu } from "./RowMenu";
import { ui } from "./ui";
import { StatusPill } from "./StatusPill";
import { PendingButton } from "./PendingButton";
import { entriesHref, instanceHref, moduleHref } from "@/core/adminLinks";

const ITEM = "flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm hover:bg-accent/10 hover:text-accent";

/** Adresse à coller dans OBS, sur une ligne : l'adresse (coupée si besoin) et « Copier ». */
function ObsLine({ t, url }: { t: Translator; url: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs" title={t("overlays.obsAddress")}>
      <span className="shrink-0 font-medium text-muted">OBS</span>
      <code data-testid="overlay-url" className="min-w-0 flex-1 truncate font-mono">{url}</code>
      <CopyText text={url} copyLabel={t("overlays.copy")} copiedLabel={t("overlays.copied")} />
    </div>
  );
}

/** A-t-elle des actions rares à ranger dans « ⋯ » ? (épingler / retirer du menu). Sans action, pas de bouton « ⋯ ». */
const hasActions = (i: InstalledInstance) => !!i.unpinTo;

/** Les actions rares d'une instance, dans le menu « ⋯ » : épingler / retirer du menu. « Réglages » et « Contenu » restent visibles (R16 : deux actions visibles). */
function InstanceActions({ t, i }: { t: Translator; i: InstalledInstance }) {
  return (
    <>
      {i.unpinTo && (
        <form action={setPlacementAction.bind(null, i.id, i.pinned ? i.unpinTo : "menu")}>
          <button className={ITEM} data-testid={i.pinned ? "unpin" : "pin"}>📌 {i.pinned ? t("placement.unpin") : t("placement.pin")}</button>
        </form>
      )}
    </>
  );
}

/** Pastilles qui demandent un regard : à configurer, erreur, mise à jour, dépendance manquante, données gardées. Un état normal n'a pas de pastille. */
function Chips({ t, m }: { t: Translator; m: InstalledModule }) {
  // One list, then the wrapper: a pill added here can never be dropped by a second list of conditions.
  const pills = [
    (m.attention === "setup" || m.attention === "error") && <InstanceState t={t} state={m.attention} missing={m.setup} key="state" />,
    m.update && <StatusPill tone="warn" testid={`module-behind-${m.id}`} key="update">{t("modules.updateBadge")}</StatusPill>,
    m.missing && <StatusPill tone="warn" testid={`module-missing-${m.id}`} key="missing">{t("deps.missing.badge")}</StatusPill>,
    m.auto && <StatusPill tone="info" testid={`module-auto-${m.id}`} key="auto">{t("deps.auto.badge")}</StatusPill>,
    m.kept > 0 && <StatusPill tone="neutral" testid={`module-kept-${m.id}`} key="kept">{t("kept.badge")}</StatusPill>,
    !!m.platform && m.platform !== m.name && <StatusPill tone="neutral" testid="platform-chip" key="platform">{m.platform}</StatusPill>,
  ].filter(Boolean);
  if (pills.length === 0) return null;
  // The pills come after the name: on their own line when the card is narrow, so the name stays the one thing read first; beside it when there is room.
  return <span className="flex basis-full flex-wrap items-center gap-1.5 @md:contents">{pills}</span>;
}

/**
 * Un module installé = UNE ligne : icône, nom, courte description, pastilles utiles, et une seule action visible (« Réglages », qui ouvre une fenêtre
 * par-dessus la liste : réglages, instances, adresse OBS, retrait… voir extensions/@modal). Contenu (s'il y en a) reste visible ; le reste (épingler…) tient dans « ⋯ ». Une seule instance : jamais montrée
 * à part (même nom). Plusieurs : repliées sous la ligne. Il n'y a pas d'interrupteur : une extension installée tourne, pour ne plus l'avoir on la retire.
 */
export function ExtensionCard({ t, m, advanced }: { t: Translator; m: InstalledModule; advanced: boolean }) {
  const single = m.instances.length === 1 ? m.instances[0]! : null;
  const many = m.instances.length > 1;
  const settingsHref = single ? instanceHref(single.id) : moduleHref(m.id);
  const badge = m.instances.reduce((n, i) => n + i.badge, 0);
  const hasMenu = single !== null && hasActions(single);
  return (
    <li data-catalogue-item data-search={m.search} data-testid={`extension-${m.id}`} className={`@container ${ui.card} !p-3 sm:!p-4`}>
      {/* Container queries, not the screen width: the same card is narrow on a phone and in the two-column list of a small laptop. Narrow = the actions go under the text, on the right so the « ⋯ » menu opens inside the card (the name is never cut). */}
      <div className="flex flex-col gap-3 @md:flex-row @md:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3 @md:items-center">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-2xl" aria-hidden>{m.icon}</span>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="break-words font-semibold leading-tight">{m.name}</span>
              {advanced && <span className="hidden text-xs text-muted sm:inline">v{m.version}</span>}
              {badge > 0 && <span data-testid="admin-badge" className="min-w-5 rounded-full bg-accent px-1.5 text-center text-xs font-semibold leading-5 text-accent-fg">{badge}<span className="sr-only"> {t("nav.badge.todo")}</span></span>}
              <Chips t={t} m={m} />
            </p>
            <p className="line-clamp-2 text-sm text-muted @md:line-clamp-none @md:truncate" title={m.description}>{m.description}</p>
          </div>
        </div>
        <div data-testid="extension-actions" className="flex shrink-0 items-center justify-end gap-2 @md:justify-start">
          {m.loaded && m.count === 0 && m.kept === 0
            ? <form action={addInstance.bind(null, m.id)}><PendingButton variant="primary" pendingLabel={t("progress.creating")}>{t("modules.setUp")}</PendingButton></form>
            : <Link href={settingsHref} scroll={false} aria-label={`${t("integrations.settings")} — ${m.name}`} data-testid={`settings-${m.id}`} className={`${ui.btn} !px-3`}>{t("integrations.settings")}</Link>}
          {single?.content && <Link href={entriesHref(single.key)} aria-label={`${t("integrations.items")} — ${m.name}`} data-testid={`content-${m.id}`} className={`${ui.btn} !px-3`}>{t("integrations.items")}</Link>}
          {hasMenu && (
            <RowMenu label={t("extensions.menu", { name: m.name })}>
              <InstanceActions t={t} i={single} />
            </RowMenu>
          )}
        </div>
      </div>

      {single?.obsUrl && <div className="mt-2"><ObsLine t={t} url={single.obsUrl} /></div>}

      {many && (
        <details className="group mt-2 rounded-xl border border-line bg-bg" data-testid={`extension-many-${m.id}`}>
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
            <span aria-hidden className="text-[10px] text-muted transition-transform group-open:rotate-90">▶</span>
            {advanced ? t("modules.instanceCountMany", { count: m.count }) : t("extensions.manyItems", { count: m.count })}
          </summary>
          <ul className="divide-y divide-line border-t border-line">
            {m.instances.map((i) => (
              <li key={i.id} className="space-y-2 px-3 py-2" data-testid={`extension-instance-${i.id}`} data-state={i.state} data-pinned={i.pinned ? "1" : "0"}>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
                  <Link href={instanceHref(i.id)} scroll={false} className="min-w-0 basis-full break-words text-sm font-medium hover:text-accent sm:flex-1 sm:basis-0">{i.name}</Link>
                  {i.state !== "on" && <InstanceState t={t} state={i.state} missing={i.setup} />}
                  {i.badge > 0 && <span data-testid="admin-badge" className="min-w-5 rounded-full bg-accent px-1.5 text-center text-xs font-semibold leading-5 text-accent-fg">{i.badge}<span className="sr-only"> {t("nav.badge.todo")}</span></span>}
                  <Link href={instanceHref(i.id)} scroll={false} aria-label={`${t("integrations.settings")} — ${i.name}`} className={`${ui.btn} !px-3 !py-1.5`}>{t("integrations.settings")}</Link>
                  {i.content && <Link href={entriesHref(i.key)} aria-label={`${t("integrations.items")} — ${i.name}`} className={`${ui.btn} !px-3 !py-1.5`}>{t("integrations.items")}</Link>}
                  {hasActions(i) && <RowMenu label={t("extensions.menu", { name: i.name })}><InstanceActions t={t} i={i} /></RowMenu>}
                </div>
                {i.obsUrl && <ObsLine t={t} url={i.obsUrl} />}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}
