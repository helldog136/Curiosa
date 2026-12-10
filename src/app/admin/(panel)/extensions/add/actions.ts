"use server";

import { redirect } from "next/navigation";
import { adminCtx } from "@/core/admin";
import { revalidatePath } from "next/cache";
import { clearRecognizedCache } from "@/core/modules/recognized";
import { clearPreviewCache } from "@/core/modules/readme";
import { installFromCatalogue, installModule } from "@/core/modules/installer";
import { forgetModulesReport } from "@/core/modules/updateStatus";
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
  const { user, locale, config } = await adminCtx({ right: "core:modules.install" });
  const result = await installFromCatalogue(id);
  forgetModulesReport();
  if (!result.ok) redirect(`${EXTENSIONS_ADD_HREF}?error=${encodeURIComponent(result.error)}`);
  await auditInstall(user.email, id, result);
  redirect(await afterInstall(id, result.restored, locale, config.defaultLocale, user.email));
}

/** Installation depuis la fiche d'un module : sans redirection, pour que le bouton montre le téléchargement avant de passer à la page des modules. */
export async function installModuleAction(id: string, opId?: string): Promise<{ ok: true; /** Combien d'éléments gardés d'une désinstallation précédente sont revenus. */ restored: number } | { ok: false; error: string }> {
  const { user, t, locale, config } = await adminCtx({ right: "core:modules.install" });
  // Suivi d'opération (téléchargement → vérification → dépendances → activation → vos réglages). Un second clic rejoint l'installation en cours.
  const run = await trackOperation(user, { kind: "install", key: `install:${String(id).slice(0, 60)}`, opId: opIdOf(opId) }, () => installFromCatalogue(id), (r) => ({ ok: r.ok, error: r.ok ? undefined : r.error }));
  if (run.busy) return { ok: false, error: t("progress.busy") };
  const result = run.result;
  forgetModulesReport();
  if (!result.ok) {
    // Un fournisseur qui n'a pas pu être mis en place : on dit lequel et pourquoi (le bouton affiche ce message).
    if (result.missing?.length) {
      const names = await buildNames(locale, config.defaultLocale);
      return { ok: false, error: describeMissingList(result.missing, t, names).join(" ") };
    }
    return { ok: false, error: t(result.error, { services: result.detail ?? "", modules: result.detail ?? "" }) };
  }
  await auditInstall(user.email, id, result);
  if (result.restored?.length) await audit(user.email, "module.restore", id);
  revalidatePath(EXTENSIONS_HREF);
  return { ok: true, restored: result.restored?.length ?? 0 };
}

/**
 * Module de l'index supplémentaire (non vérifié par le catalogue officiel) : propriétaire seulement, et seulement après avoir coché qu'il a lu l'avertissement.
 * Jamais d'office : c'est le seul chemin qui passe `confirmExtra`.
 */
export async function installExtraAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user, t, locale, config } = await adminCtx({ right: "core:modules.install" });
  if (formData.get("trust") !== "on") return { error: t("catalogue.trustRequired") };
  const id = String(formData.get("id") ?? "");
  const run = await trackOperation(user, { kind: "install", key: `install:${id.slice(0, 60)}`, opId: opIdOf(formData.get("_op")) }, () => installFromCatalogue(id, { confirmExtra: true }), (r) => ({ ok: r.ok, error: r.ok ? undefined : r.error }));
  if (run.busy) return { error: t("progress.busy") };
  const result = run.result;
  forgetModulesReport();
  if (!result.ok) return { error: result.missing?.length ? describeMissingList(result.missing, t, await buildNames(locale, config.defaultLocale)).join(" ") : t(result.error, { services: result.detail ?? "", modules: result.detail ?? "" }) };
  await auditInstall(user.email, id, result);
  redirect(await afterInstall(id, result.restored, locale, config.defaultLocale, user.email));
}

/**
 * (0.59.0) A module in beta: only someone who may install modules, and only after ticking the box on its page. This is the ONLY place that passes `confirmBeta`; the check that
 * matters is in `installFromCatalogue` (server side), never the hidden card.
 */
export async function installBetaAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user, t, locale, config } = await adminCtx({ right: "core:modules.install" });
  if (formData.get("confirmBeta") !== "on") return { error: t(BETA_TEXT.required) };
  const id = String(formData.get("id") ?? "");
  // A beta of a personal catalogue or of the extra index is also unverified: the "trust" box of its page is passed as `confirmExtra` (refused without it).
  const trust = formData.get("trust") === "on";
  const run = await trackOperation(user, { kind: "install", key: `install:${id.slice(0, 60)}`, opId: opIdOf(formData.get("_op")) }, () => installFromCatalogue(id, { confirmBeta: true, confirmExtra: trust }), (r) => ({ ok: r.ok, error: r.ok ? undefined : r.error }));
  if (run.busy) return { error: t("progress.busy") };
  const result = run.result;
  forgetModulesReport();
  if (!result.ok) return { error: result.missing?.length ? describeMissingList(result.missing, t, await buildNames(locale, config.defaultLocale)).join(" ") : t(result.error, { services: result.detail ?? "", modules: result.detail ?? "" }) };
  await auditInstall(user.email, id, result);
  redirect(await afterInstall(id, result.restored, locale, config.defaultLocale, user.email));
}

/** Dépôt git personnel : jamais vérifié. L'installation exige que l'utilisateur ait coché qu'il l'a compris. */
export async function installCustomAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user, t, locale, config } = await adminCtx({ right: "core:modules.install" });
  if (formData.get("trust") !== "on") return { error: t("catalogue.trustRequired") };
  const repo = String(formData.get("repo") ?? "");
  const run = await trackOperation(user, { kind: "install", key: `install-custom:${repo.slice(0, 200)}`, opId: opIdOf(formData.get("_op")) }, () => installModule(repo), (r) => ({ ok: r.ok, error: r.ok ? undefined : r.error }));
  if (run.busy) return { error: t("progress.busy") };
  const result = run.result;
  forgetModulesReport();
  if (!result.ok) return { error: result.missing?.length ? describeMissingList(result.missing, t, await buildNames(locale, config.defaultLocale)).join(" ") : t(result.error) };
  await auditInstall(user.email, result.id, result, "module.install.custom");
  redirect(await afterInstall(result.id, result.restored, locale, config.defaultLocale, user.email));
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
