"use server";
import { ACCOUNT_HREF, ADMIN_HREF, LOGIN_HREF, myAccessHref } from "@/core/adminLinks";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { adminCtx } from "@/core/admin";
import { prisma } from "@/core/db";
import { isKnownLocale } from "@/core/i18n/locales";
import { signOut } from "@/auth";
import { verifyPassword } from "@/core/auth/password";
import { beginEnroll, confirmEnroll, disableTwoFactor, regenerateRecoveryCodes, remainingRecoveryCodes, verifySecondFactor } from "@/core/auth/twoFactor";
import { countPasskeys, deletePasskey, finishRegistration, renamePasskey, startRegistration } from "@/core/auth/passkeys";
import { currentRelying } from "@/core/auth/relying";
import { qrSvg } from "@/core/services/qr";
import { getSetting } from "@/core/settings";
import { revokeSessions } from "@/core/auth/sessions";
import { audit } from "@/core/permissions";
import { passwordProblem } from "@/core/auth/passwordPolicy";
import type { ActionState } from "@/components/admin/ActionForm";
import { cookies } from "next/headers";
import { ARM_COOKIE, WINDOW_MS, armWindow, mcpAddress } from "@/core/oauth/flow";
import { OAUTH_CARD_READY } from "@/core/oauth/ready";
import { convertOwnAccess, setOwnAreaLevels, setOwnToolException, type OwnFailure } from "@/core/personalAi/areas";
import { accessHref } from "@/core/services/mcp/assistantsLinks";
import { CHOICE_TEXT, KEPT_TEXT } from "../assistants/areaLabels";
import { MY_BLOCK_TEXT } from "./myAreaLabels";
import { setOwnPersonalApproval } from "@/core/personalAi/approvalService";
import { createPersonalAccess, pauseOwnPersonalAccess, renameOwnPersonalAccess, resumeOwnPersonalAccess, revokeOwnPersonalAccess, setOwnAccessLevel, type PersonalFailure } from "@/core/personalAi/service";
import { revalidateAssistants } from "../assistants/revalidate";

export async function updateProfile(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user, t } = await adminCtx("member", { allowUnenrolled: true });
  const name = String(formData.get("name") ?? "").trim();
  const locale = String(formData.get("locale") ?? "");
  if (!name || (locale && !isKnownLocale(locale))) return { error: t("error.generic") };
  await prisma.user.update({ where: { id: user.id }, data: { name, locale: locale || null } });
  revalidatePath(ADMIN_HREF, "layout");
  return { ok: t("action.saved") };
}

export async function changePassword(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user, t } = await adminCtx("member", { allowUnenrolled: true });
  const current = String(formData.get("current") ?? "");
  const next = String(formData.get("next") ?? "");
  const row = await prisma.user.findUnique({ where: { id: user.id } });
  if (!row || !(await bcrypt.compare(current, row.passwordHash))) return { errors: { current: t("account.wrongPassword") } };
  if (passwordProblem(next)) return { errors: { next: t("setup.error.password") } };
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(next, 12) } });
  await audit(user.email, "user.password");
  // Un nouveau mot de passe coupe toutes les sessions ouvertes (la vôtre aussi : on se reconnecte avec le nouveau).
  await revokeSessions(user.id);
  await signOut({ redirectTo: `${LOGIN_HREF}?changed=1` });
  return { ok: t("action.saved") };
}

/** « Déconnecter tous mes appareils » : coupe toutes mes sessions ouvertes, celle-ci comprise. */
export async function signOutEverywhere(): Promise<void> {
  const { user } = await adminCtx("member");
  await revokeSessions(user.id);
  await audit(user.email, "user.sessions.revoke");
  await signOut({ redirectTo: LOGIN_HREF });
}

/* ───────────── Double vérification ───────────── */

export type TwoFactorResult = { error?: string; qr?: string; secret?: string; codes?: string[]; remaining?: number };

/** Commence l'activation : une clé neuve, montrée en QR code (et en texte pour la saisir à la main). */
export async function startTwoFactor(): Promise<TwoFactorResult> {
  const { user, t, config } = await adminCtx("member", { allowUnenrolled: true });
  const started = await beginEnroll(user.id, config.name || "Curiosa");
  if (!started) return { error: t("error.generic") };
  return { qr: await qrSvg(started.uri), secret: started.secret };
}

/** Le code saisi confirme que l'application est bien réglée : activé, et les codes de secours sont donnés (une seule fois). */
export async function confirmTwoFactor(code: string): Promise<TwoFactorResult> {
  const { user, t } = await adminCtx("member", { allowUnenrolled: true });
  const r = await confirmEnroll(user.id, String(code ?? ""));
  if (!r.ok) return { error: t("account.twofa.wrongCode") };
  await audit(user.email, "user.2fa.enable");
  revalidatePath(ACCOUNT_HREF);
  return { codes: r.recoveryCodes, remaining: r.recoveryCodes.length };
}

/** Désactiver demande le mot de passe ET un code : une session laissée ouverte ne suffit pas. Impossible si le propriétaire l'exige de tous. */
export async function disableMyTwoFactor(password: string, code: string): Promise<TwoFactorResult> {
  const { user, t } = await adminCtx("member", { allowUnenrolled: true });
  // Exigé par le propriétaire : on peut changer de facteur, pas rester sans (il faut au moins une clé d'accès pour désactiver le code).
  if ((await getSetting<boolean>("security.require2fa")) === true && (await countPasskeys(user.id)) === 0) return { error: t("account.twofa.required") };
  const ok = await verifyPassword(user.email, String(password ?? ""));
  if (!ok) return { error: t("account.wrongPassword") };
  if (!(await verifySecondFactor(user.id, String(code ?? ""))).ok) return { error: t("account.twofa.wrongCode") };
  await disableTwoFactor(user.id);
  await audit(user.email, "user.2fa.disable");
  await signOut({ redirectTo: LOGIN_HREF });
  return {};
}

/** De nouveaux codes de secours remplacent tous les anciens (mot de passe demandé). */
export async function regenerateMyRecoveryCodes(password: string): Promise<TwoFactorResult> {
  const { user, t } = await adminCtx("member", { allowUnenrolled: true });
  if (!(await verifyPassword(user.email, String(password ?? "")))) return { error: t("account.wrongPassword") };
  const codes = await regenerateRecoveryCodes(user.id);
  if (!codes) return { error: t("error.generic") };
  await audit(user.email, "user.2fa.codes");
  return { codes, remaining: await remainingRecoveryCodes(user.id) };
}

/* ───────────── Clés d'accès ───────────── */

export type PasskeyResult = { error?: string; options?: Record<string, unknown>; challengeId?: string; ok?: boolean };

/** Ajouter une clé : le mot de passe est redemandé (une session laissée ouverte ne suffit pas). */
export async function startPasskeyRegistration(password: string): Promise<PasskeyResult> {
  const { user, t } = await adminCtx("member", { allowUnenrolled: true });
  if (!(await verifyPassword(user.email, String(password ?? "")))) return { error: t("account.wrongPassword") };
  const started = await startRegistration(user.id, await currentRelying());
  if ("error" in started) return { error: started.error === "max" ? t("account.passkeys.max") : t("error.generic") };
  return { options: started.options as unknown as Record<string, unknown>, challengeId: started.challengeId };
}

export async function finishPasskeyRegistration(challengeId: string, response: Record<string, unknown>, name: string): Promise<PasskeyResult> {
  const { user, t } = await adminCtx("member", { allowUnenrolled: true });
  const done = await finishRegistration(user.id, String(challengeId ?? ""), response as never, String(name ?? ""), await currentRelying());
  if (!done.ok) return { error: t("account.passkeys.failed") };
  await audit(user.email, "user.passkey.add");
  revalidatePath(ACCOUNT_HREF);
  return { ok: true };
}

export async function renameMyPasskey(id: string, name: string): Promise<PasskeyResult> {
  const { user, t } = await adminCtx("member", { allowUnenrolled: true });
  if (!(await renamePasskey(user.id, String(id ?? ""), String(name ?? "")))) return { error: t("error.generic") };
  revalidatePath(ACCOUNT_HREF);
  return { ok: true };
}

/** Retirer une clé : mot de passe demandé ; impossible de retirer la dernière si le propriétaire exige la double vérification et qu'on n'a pas le code. */
export async function removeMyPasskey(id: string, password: string): Promise<PasskeyResult> {
  const { user, t } = await adminCtx("member", { allowUnenrolled: true });
  if (!(await verifyPassword(user.email, String(password ?? "")))) return { error: t("account.wrongPassword") };
  const enforced = (await getSetting<boolean>("security.require2fa")) === true;
  if (enforced && !user.totp && (await countPasskeys(user.id)) <= 1) return { error: t("account.twofa.required") };
  if (!(await deletePasskey(user.id, String(id ?? "")))) return { error: t("error.generic") };
  await audit(user.email, "user.passkey.remove");
  revalidatePath(ACCOUNT_HREF);
  return { ok: true };
}

/* ───────────── AI accesses of this person (core 0.47.0) ───────────── */


/** What the create form gets back: the code exists only here, once. It is never read again from the database. */
export type MyAccessState = { error?: string; errors?: { name?: string; password?: string }; created?: { name: string; token: string; byUrl: false } } | null;

function failureText(t: (k: string) => string, reason: PersonalFailure): string {
  return t(reason === "password" ? "account.wrongPassword" : reason === "limited" ? "myai.error.limited" : reason === "not_allowed" ? "myai.error.notAllowed" : reason === "direct_off" ? "myai.approval.err.off" : reason === "direct_oauth" ? "myai.approval.err.oauth" : reason === "direct_old" ? "myai.approval.err.old" : "myai.error.missing");
}

/** Creates an access OWNED by the signed-in person (the owner is read from the session, never from the form). The password is asked again. */
export async function createMyAccessAction(_prev: MyAccessState, formData: FormData): Promise<MyAccessState> {
  const { user, t } = await adminCtx("member");
  const name = String(formData.get("accessLabel") ?? "").trim();
  if (!name) return { errors: { name: t("myai.error.name") } };
  const r = await createPersonalAccess(user.id, { password: formData.get("confirmPassword"), name, level: formData.get("level") });
  if (!r.ok) return r.reason === "password" ? { errors: { password: t("account.wrongPassword") } } : { error: failureText(t, r.reason) };
  revalidatePath(ACCOUNT_HREF);
  return { created: { name: r.name, token: r.code, byUrl: false } };
}

export async function pauseMyAccessAction(tokenId: string): Promise<{ ok?: string; error?: string }> {
  const { user, t } = await adminCtx("member");
  const r = await pauseOwnPersonalAccess(user.id, String(tokenId));
  revalidatePath(ACCOUNT_HREF);
  return r.ok ? {} : { error: failureText(t, r.reason) };
}

export async function resumeMyAccessAction(tokenId: string, password: string): Promise<{ ok?: boolean; error?: string }> {
  const { user, t } = await adminCtx("member");
  const r = await resumeOwnPersonalAccess(user.id, String(tokenId), password);
  revalidatePath(ACCOUNT_HREF);
  return r.ok ? { ok: true } : { error: failureText(t, r.reason) };
}

export async function removeMyAccessAction(tokenId: string): Promise<void> {
  const { user } = await adminCtx("member");
  await revokeOwnPersonalAccess(user.id, String(tokenId));
  revalidatePath(ACCOUNT_HREF);
}

export async function renameMyAccessAction(tokenId: string, name: string): Promise<{ ok?: boolean; error?: string }> {
  const { user, t } = await adminCtx("member");
  const r = await renameOwnPersonalAccess(user.id, String(tokenId), name);
  revalidatePath(ACCOUNT_HREF);
  return r.ok ? { ok: true } : { error: failureText(t, r.reason) };
}

export async function setMyAccessLevelAction(tokenId: string, level: string): Promise<{ ok?: boolean; error?: string }> {
  const { user, t } = await adminCtx("member");
  const r = await setOwnAccessLevel(user.id, String(tokenId), level);
  revalidatePath(ACCOUNT_HREF);
  return r.ok ? { ok: true } : { error: failureText(t, r.reason) };
}

/** (T-038) "Ask me first" or "act without asking" for one of the person's own accesses. The site switch, the kind of access and its full powers are checked in the service, not here. */
export async function setMyAccessApprovalAction(tokenId: string, mode: string): Promise<{ ok?: boolean; error?: string }> {
  const { user, t } = await adminCtx("member");
  const r = await setOwnPersonalApproval(user.id, String(tokenId), mode === "direct" ? "direct" : "human");
  revalidatePath(ACCOUNT_HREF);
  // The same choice is drawn on the AI assistants section (the list and the page of the access).
  revalidateAssistants();
  revalidatePath(accessHref(String(tokenId)));
  // The control shows the refusal under itself and goes back to its earlier choice.
  return r.ok ? { ok: true } : { error: failureText(t, r.reason) };
}

/* ───────────── (T-095 part 10) The rights by area of one of the person's own accesses ───────────── */

/** Why the person cannot change their access: it is not theirs (or no longer exists), or they may no longer have an AI access. */
function ownFailureText(t: (k: string) => string, reason: OwnFailure): string {
  return t(reason === "not_allowed" ? "myai.areas.err.notAllowed" : "myai.error.missing");
}

/**
 * Saves the levels by area of one of the person's OWN accesses. The owner is read from the session, never from the form; someone else's access is "missing". The levels
 * are clipped to what the person holds now (`ownerMax`), never above it; « Manage » needs its confirmation; a stale screen writes nothing; journal `mcp.areas.set`.
 */
export async function setMyAreaLevelsAction(tokenId: string, fingerprint: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user, t } = await adminCtx("member");
  const r = await setOwnAreaLevels(user.id, String(tokenId ?? ""), String(fingerprint ?? ""), formData);
  if (!r.ok) {
    if ("area" in r) return { error: t("assistants.areas.screen.confirmNeeded", { area: t(`aim.area.${r.area}`) }) };
    return { error: r.reason === "changed" ? t("assistants.areas.screen.changed") : ownFailureText(t, r.reason) };
  }
  if (r.changed) { revalidatePath(myAccessHref(tokenId)); revalidatePath(ACCOUNT_HREF); }
  return { ok: t("assistants.areas.screen.saved", { n: r.after }) };
}

/** One choice of the advanced editor on one of the person's own accesses: « Always » only for an action the person holds, never a reserved one. */
export async function setMyToolExceptionAction(tokenId: string, toolName: string, fingerprint: string, state: string): Promise<ActionState> {
  const { user, t } = await adminCtx("member");
  const r = await setOwnToolException(user.id, String(tokenId ?? ""), String(toolName ?? ""), String(fingerprint ?? ""), state);
  if (!r.ok) {
    if ("block" in r) return { error: t(MY_BLOCK_TEXT[r.block]) };
    return { error: r.reason === "changed" ? t("assistants.areas.screen.changed") : r.reason === "unknown" ? t("assistants.areas.tools.unknown") : ownFailureText(t, r.reason) };
  }
  revalidatePath(myAccessHref(tokenId));
  return { ok: t(CHOICE_TEXT[r.state].done, { action: r.title }) };
}

/** The person converts one of their own accesses to rights by area: only when it keeps exactly the same rights (personalAi/areas.ts says why no administrator is needed). */
export async function convertMyAccessAction(tokenId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user, t } = await adminCtx("member");
  const r = await convertOwnAccess(user.id, String(tokenId ?? ""), String(formData.get("fingerprint") ?? ""));
  if (!r.ok) return { error: "why" in r ? t(KEPT_TEXT[r.why]) : r.reason === "changed" ? t("assistants.areas.changed") : ownFailureText(t, r.reason) };
  revalidatePath(myAccessHref(tokenId));
  revalidatePath(ACCOUNT_HREF);
  return { ok: t("assistants.areas.done") };
}

/* ───────────── (T-022 part 2) Connect an assistant: the armed window ───────────── */

/**
 * Arms the window of ONE assistant connection for the signed-in person (password again, expected assistant). The window is bound to this browser by a `__Host-` cookie
 * (Secure, HttpOnly, SameSite=Lax so that the assistant's top-level redirect to /api/oauth/authorize carries it, path /), 10 minutes. Nothing is shown before part 3.
 */
export async function armConnectionAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user, t } = await adminCtx("member");
  if (!OAUTH_CARD_READY) return { error: t("connect.err.off") };
  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { sessionVersion: true } });
  const r = await armWindow({ userId: user.id, sessionVersion: row?.sessionVersion ?? -1, identity: formData.get("identity"), password: formData.get("confirmPassword") });
  if (!r.ok) {
    if (r.reason === "password") return { errors: { confirmPassword: t("account.wrongPassword") } };
    if (r.reason === "limited") return { errors: { confirmPassword: t("myai.error.limited") } };
    return { error: t(r.reason === "off" ? "connect.err.off" : r.reason === "not_allowed" ? "myai.error.notAllowed" : "error.generic") };
  }
  (await cookies()).set(ARM_COOKIE, r.cookie, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: Math.round(WINDOW_MS / 1000) });
  return { ok: t("connect.arm.done", { address: mcpAddress() ?? "" }) };
}
