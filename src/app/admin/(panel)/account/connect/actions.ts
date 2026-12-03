"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { adminCtx } from "@/core/admin";
import { prisma } from "@/core/db";
import { ARM_COOKIE, decideRequest } from "@/core/oauth/flow";
import { OAUTH_CARD_READY } from "@/core/oauth/ready";
import { oauthOrigin } from "@/core/services/mcp/oauthSwitch";
import type { ActionState } from "@/components/admin/ActionForm";

/**
 * (T-022 part 2) The person's decision on the approval screen. Anti-forgery, three locks (RFC 6749 §10.12, RFC 9700 §4.7): the `Origin` of the request is THIS site's
 * (from SITE_URL; Next.js also compares it to the Host for every server action), the form carries a value bound to the request AND to the browser's window cookie,
 * and the session cookie is SameSite=Lax. Never an approval by GET. On success the browser leaves for the assistant (303), the window cookie is dropped.
 */
async function decide(formData: FormData, allow: boolean): Promise<ActionState> {
  const { user, t } = await adminCtx("member");
  if (!OAUTH_CARD_READY) return { error: t("connect.err.off") };
  const origin = (await headers()).get("origin");
  if (!origin || origin !== oauthOrigin()) return { error: t("connect.err.csrf") };
  const jar = await cookies();
  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { sessionVersion: true } });
  const r = await decideRequest({
    userId: user.id, sessionVersion: row?.sessionVersion ?? -1, cookie: jar.get(ARM_COOKIE)?.value ?? null, requestId: String(formData.get("req") ?? ""), csrf: formData.get("csrf"),
    allow, level: formData.get("level"), days: formData.get("days"),
  });
  if (!r.ok) return { error: t(r.reason === "csrf" ? "connect.err.csrf" : r.reason === "not_allowed" ? "myai.error.notAllowed" : r.reason === "off" ? "connect.err.off" : "connect.err.window") };
  jar.delete(ARM_COOKIE);
  redirect(r.redirect);
}

export async function approveConnectionAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return decide(formData, true);
}

export async function refuseConnectionAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return decide(formData, false);
}
