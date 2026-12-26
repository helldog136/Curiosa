import { sweepOrphanedAccesses } from "@/core/personalAi/lifecycle";
import { prisma } from "@/core/db";
import { listMcpToolCatalogue } from "@/core/platform";
import { canUse } from "@/core/services/mcp/access";
import { abilities, accessState, splitAccesses } from "@/core/services/mcp/accessView";
import { accessHref, assistantsTabHref } from "@/core/services/mcp/assistantsLinks";
import { assistantFlags, assistantHistoryHref, lastActivity, memberFilter, summarizeRights } from "@/core/services/mcp/teamView";
import { accessOfRow, isMcpEnabled } from "@/core/services/mcp/tokens";
import { fullPowersIds } from "@/core/services/mcp/fullPowers";
import { approvalContext } from "@/core/maintenance/approval";
import { listRequests } from "@/core/maintenance/requests";
import type { Translator } from "@/core/i18n/dictionary";
import { BADGE, Badge } from "@/components/admin/Badge";
import { ConfirmButton } from "@/components/admin/ConfirmButton";
import { RowMenu } from "@/components/admin/RowMenu";
import type { TableRow } from "@/components/admin/RowTable";
import { ui } from "@/components/admin/ui";
import { ownerNames } from "@/core/personalAi/owners";
import { revokeTokenAction } from "../assistants/actions";
import { connectionsOf } from "@/core/oauth/connections";
import { connectionView } from "../account/connectionView";

/**
 * Les assistants IA, mis en forme comme des lignes de l'Équipe (même tableau que les personnes, voir RowTable). La présentation est celle des personnes ;
 * le modèle reste celui des accès (jeton, plafond, actions accordées) : ni rôle, ni mot de passe, ni double vérification. Aucun secret n'est lu ni affiché ici.
 * Réservé à qui détient `core:mcp.tokens` (le contrôle est fait par la page ET par les actions, qui le revérifient).
 */
export async function assistantMembers({ t, locale, canHistory }: { t: Translator; locale: string; canHistory: boolean }) {
  const now = new Date();
  await sweepOrphanedAccesses().catch(() => []); // an access whose owner disappeared is revoked before the list is read (0.47.1)
  const [enabled, rows, catalogue, requests, fullIds] = await Promise.all([isMcpEnabled(), prisma.apiToken.findMany({ orderBy: { createdAt: "asc" } }), listMcpToolCatalogue(), listRequests(), fullPowersIds()]);
  // (T-022 part 3) A connection made without an access code ends with its grant: past that end (or once its grant is revoked) it is listed with the stopped accesses.
  const connections = await connectionsOf(rows, now);
  const { active, inactive } = splitAccesses(rows.map((r) => { const c = connections.get(r.id); return c && !c.live && !r.revokedAt ? { ...r, expiresAt: c.endsAt.getTime() <= now.getTime() ? c.endsAt : now } : r; }), now);
  const people = await ownerNames();
  // Dernière activité : la plus récente entre l'usage de l'accès et une ligne du Journal central signée de son nom (une seule requête groupée, aucun minuteur).
  const journal = active.length === 0 ? [] : await prisma.auditLog.groupBy({ by: ["actor"], where: { actor: { in: active.map((k) => `mcp:${k.name}`) } }, _max: { createdAt: true } });
  const journalAt = new Map(journal.map((j) => [j.actor, j._max.createdAt]));
  const pending = new Map<string, number>();
  for (const r of requests) if (r.status === "pending") pending.set(r.tokenId, (pending.get(r.tokenId) ?? 0) + 1);
  const date = (d: Date) => d.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });

  const tableRows: TableRow[] = await Promise.all(active.map(async (k) => {
    const full = k.scope === "write" && (fullIds.includes(k.id) || fullIds.includes(`pk:${k.id}`));
    // (T-132 lot 1) The rights shown are the REAL ones: the access as the server reads it on a request, owner ceiling included.
    const token = await accessOfRow(k);
    const can = abilities(catalogue.filter((x) => !x.instanceOptedOut && canUse(x, token)).map((x) => ({ readOnly: x.readOnly, destructive: x.destructive, source: x.source })));
    const summary = summarizeRights(can);
    const rightsText = [t(`team.rights.${summary.level}`), summary.canDelete && t("team.rights.delete")].filter(Boolean).join(" · ");
    const seenAt = lastActivity(k.lastUsedAt, journalAt.get(`mcp:${k.name}`));
    const waiting = pending.get(k.id) ?? 0;
    // Seule l'exception s'écrit (R14) : un assistant d'entretien qui agit sans demander. La validation par une personne est la règle, donc sans étiquette.
    // Read from the rule that applies now, like the list of the assistants: the two pages never disagree.
    const direct = (await approvalContext(k.id)).mode === "direct";
    const ownerName = k.ownerId ? people.get(k.ownerId) : undefined;
    const noOwner = !ownerName;
    const flags = assistantFlags({ enabled, pending: waiting });
    const historyHref = canHistory ? assistantHistoryHref(k.name) : assistantsTabHref("history");
    const info = connections.get(k.id);
    const c = info ? connectionView(t, locale, info) : null;
    return {
      key: `ai:${k.id}`,
      testid: "assistant-row",
      search: [k.name, ownerName, noOwner && t("owners.state.none"), t("team.type.assistant"), c?.pill, c?.assistant, c?.ends, rightsText, direct && t("assistants.chip.direct"), full && t("fullpowers.chip"), ...flags.map((f) => t(`team.flag.${f}`))],
      filters: { who: memberFilter("assistant") },
      titles: { person: k.name, role: can.map((a) => t(`assistants.can.${a}`)).join(" ") },
      cells: {
        person: <><span className="block break-words font-medium">{k.name}</span>{ownerName && <span className="block truncate text-muted">{ownerName}</span>}{c && <time dateTime={c.endsIso} className="block text-xs text-muted" data-testid="assistant-ends">{c.ends}</time>}</>,
        type: c
          ? <span className="flex flex-col items-start gap-1.5"><Badge tone="accent" testid="member-type">{t("team.type.assistant")}</Badge><span data-testid="assistant-connection" className={`inline-flex max-w-full rounded-lg px-2.5 py-0.5 text-xs font-medium leading-5 ${BADGE.info}`}>{c.pill}</span></span>
          : <Badge tone="accent" testid="member-type">{t("team.type.assistant")}</Badge>,
        role: <span data-testid="assistant-rights" className="block">{rightsText}</span>,
        state: flags.length === 0 && !direct && !full && !noOwner ? null : (
          <span className="flex flex-wrap gap-1.5" data-testid="assistant-flags">
            {noOwner && <a href={assistantsTabHref("list", { state: "none" })} className={`${ui.chipDanger} underline`} data-testid="assistant-no-owner">{t("owners.state.none")}</a>}
            {flags.includes("paused") && <span className={ui.chipWarn}>{t("team.flag.paused")}</span>}
            {flags.includes("waiting") && <a href={assistantsTabHref("requests")} className={`${ui.chipWarn} underline`}>{t("team.flag.waiting")}</a>}
            {full && <a href={accessHref(k.id)} className={`${ui.chipDanger} underline`} data-testid="fullpowers-chip">{t("fullpowers.chip")}</a>}
            {direct && <span className={ui.chipWarn}>{t("assistants.chip.direct")}</span>}
          </span>
        ),
        seen: seenAt
          ? <>
              <time dateTime={seenAt.toISOString()} className="block whitespace-nowrap">{date(seenAt)}</time>
              <a href={historyHref} className="block text-accent underline underline-offset-2" data-testid="assistant-history">{t("team.ai.history")}<span className="sr-only"> {k.name}</span></a>
            </>
          : <span className="text-muted">{t("team.ai.neverSeen")}</span>,
      },
      actions: (
        <>
          <a href={accessHref(k.id)} className={ui.btn} data-testid="assistant-settings">{t("team.ai.settings")}<span className="sr-only"> {k.name}</span></a>
          <RowMenu label={t("users.menu.open", { name: k.name })}>
            <form action={revokeTokenAction.bind(null, k.id)}><ConfirmButton menu message={c ? t("myai.oauth.removeConfirm", { name: k.name }) : t("assistants.revokeConfirm", { name: k.name })} confirmLabel={c ? c.remove : t("assistants.revoke")} dangerConfirm>{c ? c.remove : t("assistants.revoke")}</ConfirmButton></form>
          </RowMenu>
        </>
      ),
    };
  }));

  const stopped = inactive.map((k) => ({
    id: k.id, name: k.name, lastUsedAt: k.lastUsedAt,
    state: accessState(k, now) === "revoked" && k.revokedAt ? t("assistants.state.revoked", { date: date(k.revokedAt) }) : t("assistants.state.expired"),
  }));
  return { enabled, rows: tableRows, stopped, waiting: [...pending.values()].reduce((a, b) => a + b, 0), count: active.length, date };
}
