"use server";

import { redirect } from "next/navigation";
import { adminCtx, type AdminCtx } from "@/core/admin";
import { revalidatePath } from "next/cache";
import { clearRecognizedCache } from "@/core/modules/recognized";
import { clearPreviewCache } from "@/core/modules/readme";
import { installFromCatalogue, installModule, type InstallResult } from "@/core/modules/installer";
import { addSource, clearSourcesCache, removeSource } from "@/core/modules/sources";
import { audit } from "@/core/permissions";
import { auditInstall } from "@/core/modules/installAudit";
import { buildNames } from "@/core/modules/dependencyView";
import { describeMissingList } from "@/core/modules/dependencyMessages";
import { EXTENSIONS_ADD_HREF, EXTENSIONS_HREF } from "@/core/modules/extensionsLinks";
import { removalNoticeHref } from "@/core/modules/removal";
import { getModule } from "@/core/modules/registry";
import { localized } from "@/core/modules/types";
import type { ActionState } from "@/components/admin/ActionForm";
import { opIdOf, trackOperation } from "@/core/operations/run";
import { BETA_TEXT } from "@/core/modules/betaTexts";

// Installer du code exécuté côté serveur est réservé au propriétaire.

/** Après une installation : la liste des extensions, avec « vos données ont été retrouvées » si celles d'une désinstallation précédente sont revenues. */
async function afterInstall(id: string, restored: string[] | undefined, locale: string, defaultLocale: string, user: string): Promise<string> {
  // (0.31.0) `placed`: Extensions then says where the new module's settings are (« Réglages ajoutés dans : … → »).
  if (!restored?.length) return `${EXTENSIONS_HREF}?placed=${encodeURIComponent(id)}`;
  await audit(user, "module.restore", id);
  const mod = await getModule(id).catch(() => null);
  return `${removalNoticeHref(EXTENSIONS_HREF, { notice: "restored", name: mod ? localized(mod.manifest.name, locale, defaultLocale) : id })}&placed=${encodeURIComponent(id)}`;
}

export async function installFromCatalogueAction(id: string): Promise<void> {
  const admin = await adminCtx({ right: "core:modules.install" });
  const result = await installFromCatalogue(id);
  if (!result.ok) redirect(`${EXTENSIONS_ADD_HREF}?error=${encodeURIComponent(result.error)}`);
  await finishInstall(admin, id, result);
}

/** Installation depuis la fiche d'un module : sans redirection, pour que le bouton montre le téléchargement avant de passer à la page des modules. */
export async function installModuleAction(id: string, opId?: string): Promise<{ ok: true; /** Combien d'éléments gardés d'une désinstallation précédente sont revenus. */ restored: number } | { ok: false; error: string }> {
  const admin = await adminCtx({ right: "core:modules.install" });
  // Suivi d'opération (téléchargement → vérification → dépendances → activation → vos réglages). Un second clic rejoint l'installation en cours.
  const run = await trackedInstall(admin, `install:${String(id).slice(0, 60)}`, opId, () => installFromCatalogue(id));
  if (run.busy) return { ok: false, error: admin.t("progress.busy") };
  const result = run.result;
  if (!result.ok) return { ok: false, error: await refusalText(admin, result) };
  await auditInstall(admin.user.email, id, result);
  if (result.restored?.length) await audit(admin.user.email, "module.restore", id);
  revalidatePath(EXTENSIONS_HREF);
  return { ok: true, restored: result.restored?.length ?? 0 };
}

/**
 * Module de l'index supplémentaire (non vérifié par le catalogue officiel) : propriétaire seulement, et seulement après avoir coché qu'il a lu l'avertissement.
 * Jamais d'office : c'est le seul chemin qui passe `confirmExtra`.
 */
export async function installExtraAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await adminCtx({ right: "core:modules.install" });
  if (formData.get("trust") !== "on") return { error: admin.t("catalogue.trustRequired") };
  const id = String(formData.get("id") ?? "");
  return installFromForm(admin, formData, { key: `install:${id.slice(0, 60)}`, run: () => installFromCatalogue(id, { confirmExtra: true }), id });
}

/**
 * (0.59.0) A module in beta: only someone who may install modules, and only after ticking the box on its page. This is the ONLY place that passes `confirmBeta`; the check that
 * matters is in `installFromCatalogue` (server side), never the hidden card.
 */
export async function installBetaAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await adminCtx({ right: "core:modules.install" });
  if (formData.get("confirmBeta") !== "on") return { error: admin.t(BETA_TEXT.required) };
  const id = String(formData.get("id") ?? "");
  // A beta of a personal catalogue or of the extra index is also unverified: the "trust" box of its page is passed as `confirmExtra` (refused without it).
  const trust = formData.get("trust") === "on";
  return installFromForm(admin, formData, { key: `install:${id.slice(0, 60)}`, run: () => installFromCatalogue(id, { confirmBeta: true, confirmExtra: trust }), id });
}

/** Dépôt git personnel : jamais vérifié. L'installation exige que l'utilisateur ait coché qu'il l'a compris. */
export async function installCustomAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await adminCtx({ right: "core:modules.install" });
  if (formData.get("trust") !== "on") return { error: admin.t("catalogue.trustRequired") };
  const repo = String(formData.get("repo") ?? "");
  return installFromForm(admin, formData, { key: `install-custom:${repo.slice(0, 200)}`, run: () => installModule(repo), action: "module.install.custom", withDetail: false });
}

// What the installation actions share (the rights are checked by each action BEFORE any of this runs).
type Admin = AdminCtx;
type Installed = Extract<InstallResult, { ok: true }>;
type Refused = Extract<InstallResult, { ok: false }>;

/** The words for a refused installation: the provider that could not be set up (and why) when there is one, else the error itself. `withDetail`: the detail fills `{services}` / `{modules}` of the message. */
async function refusalText({ t, locale, config }: Admin, result: Refused, withDetail = true): Promise<string> {
  if (result.missing?.length) return describeMissingList(result.missing, t, await buildNames(locale, config.defaultLocale)).join(" ");
  return t(result.error, withDetail ? { services: result.detail ?? "", modules: result.detail ?? "" } : undefined);
}

/**
 * Tracked installation (download → check → dependencies → activation → your settings): a second click joins the one in progress; `busy` when there are too many.
 * The report of outdated modules needs nothing here: the installer announces "module changed" (see moduleChanged.ts).
 */
function trackedInstall({ user }: Admin, key: string, opId: unknown, run: () => Promise<InstallResult>) {
  return trackOperation(user, { kind: "install", key, opId: opIdOf(opId) }, run, (r) => ({ ok: r.ok, error: r.ok ? undefined : r.error }));
}

/** The end of every installation that leaves the page: the journal, then the list of modules (with « your data was found again » when needed). */
async function finishInstall(admin: Admin, id: string, result: Installed, action?: string): Promise<never> {
  await auditInstall(admin.user.email, id, result, action);
  redirect(await afterInstall(id, result.restored, admin.locale, admin.config.defaultLocale, admin.user.email));
}

/**
 * The four installation actions of a form share this: tracked run, then the error under the form (state returned to it) or the journal and the redirect.
 * `id`: the module the form names (absent: the id the installer answers with); `action`: the journal entry when it is not the usual « module.install ».
 */
async function installFromForm(admin: Admin, formData: FormData, spec: { key: string; run: () => Promise<InstallResult>; id?: string; action?: string; withDetail?: boolean }): Promise<ActionState> {
  const run = await trackedInstall(admin, spec.key, formData.get("_op"), spec.run);
  if (run.busy) return { error: admin.t("progress.busy") };
  const result = run.result;
  if (!result.ok) return { error: await refusalText(admin, result, spec.withDetail) };
  return finishInstall(admin, spec.id ?? result.id, result, spec.action);
}

/** Relit tout de suite la liste des modules reconnus (sinon elle est relue au plus toutes les 15 minutes). */
export async function refreshCatalogueAction(): Promise<void> {
  await adminCtx({ right: "core:modules.install" });
  clearRecognizedCache();
  clearPreviewCache(); // « Actualiser » relit aussi les fiches (README, visuels) : plus de copie de 10 minutes
  revalidatePath(EXTENSIONS_ADD_HREF);
}

/** Ajoute un dépôt de modules personnel (propriétaire seulement) : il doit contenir au moins un module. */
export async function addSourceAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user, t } = await adminCtx({ right: "core:modules.install" });
  const result = await addSource(String(formData.get("repo") ?? ""));
  if (!result.ok) return { error: t(result.error) };
  await audit(user.email, "module.source.add", String(formData.get("repo") ?? "").slice(0, 200));
  revalidatePath(EXTENSIONS_ADD_HREF);
  return { ok: t("catalogue.sources.added", { count: String(result.modules.length) }) };
}

export async function removeSourceAction(url: string): Promise<void> {
  const { user } = await adminCtx({ right: "core:modules.install" });
  await removeSource(url);
  await audit(user.email, "module.source.remove", url.slice(0, 200));
  revalidatePath(EXTENSIONS_ADD_HREF);
}

/** Relit tout de suite les modules des dépôts personnels (sinon relus au plus toutes les 10 minutes). */
export async function refreshSourcesAction(): Promise<void> {
  await adminCtx({ right: "core:modules.install" });
  clearSourcesCache();
  revalidatePath(EXTENSIONS_ADD_HREF);
}
