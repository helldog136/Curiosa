"use server";
import { ACCOUNT_HREF, ADMIN_HREF } from "@/core/adminLinks";
import { redirect } from "next/navigation";

import { revalidatePath } from "next/cache";
import { adminCtx } from "@/core/admin";
import { cookies } from "next/headers";
import { prisma } from "@/core/db";
import { ADMIN_THEME_COOKIE, parseAdminTheme } from "@/core/adminTheme";
import { FESTIVE_COOKIE, parseFestivePreference } from "@/core/adminFestive";

/** Bascule entre l'admin simplifiée et l'admin avancée (préférence de chaque utilisateur). */
export async function setAdminMode(advanced: boolean): Promise<void> {
  const { user } = await adminCtx("member");
  await prisma.user.update({ where: { id: user.id }, data: { advanced } });
  revalidatePath(ADMIN_HREF, "layout");
}

/** Thème de l'admin : auto (suit le système), clair ou sombre. Mémorisé dans un cookie, un an. */
export async function setAdminTheme(theme: string): Promise<void> {
  await adminCtx("member");
  (await cookies()).set(ADMIN_THEME_COOKIE, parseAdminTheme(theme), { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  revalidatePath(ADMIN_HREF, "layout");
}

/** Festive decoration of the admin for this browser: "auto" (shown during its period) removes the cookie, "off" keeps it off for a year. The page reopens on Preferences, where the pressed choice shows the answer. */
export async function setAdminFestive(choice: string): Promise<void> {
  await adminCtx("member");
  const jar = await cookies();
  if (parseFestivePreference(choice) === "off") jar.set(FESTIVE_COOKIE, "off", { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  else jar.delete(FESTIVE_COOKIE);
  revalidatePath(ADMIN_HREF, "layout");
  redirect(`${ACCOUNT_HREF}#prefs`);
}
