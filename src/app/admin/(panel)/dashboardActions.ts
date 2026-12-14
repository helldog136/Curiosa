"use server";
import { ADMIN_HREF, APPEARANCE_HREF } from "@/core/adminLinks";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { adminCtx } from "@/core/admin";
import { setSetupHidden } from "@/core/dashboard/setup";
import { FESTIVE_INVITE_COOKIE, enableFestiveSkin, laterCookie } from "@/core/dashboard/festiveSkin";
import { siteTimezone } from "@/core/siteTime";
import { storageInfo } from "@/core/storage/service";

/** « Masquer cette liste » (mise en route) : réservé à l'administration, noté au journal. */
export async function hideSetup(): Promise<void> {
  const { user } = await adminCtx("admin");
  await setSetupHidden(user, true);
  revalidatePath(ADMIN_HREF);
}

/** « Refresh » on the Storage card: measures again now (at most every 30 seconds; the measurement is bounded). Same people as the card. */
export async function refreshStorage(): Promise<void> {
  await adminCtx({ right: "core:backup" });
  await storageInfo({ refresh: true, waitMs: 8_000 });
  revalidatePath(ADMIN_HREF);
}

/**
 * "Turn on Christmas mode" (December card): the same right as Appearance › Customize, checked here whatever the dashboard showed (R35). Saves through the
 * same function as that page's Save button; the public site is revalidated. If the skin no longer has the switch or refuses the value, the person lands on
 * the Customize page, where the setting and its errors are shown.
 */
export async function enableFestiveSkinAction(): Promise<void> {
  const { user } = await adminCtx("admin");
  const r = await enableFestiveSkin(user.email);
  if (!r.ok) redirect(`${APPEARANCE_HREF}/customize`);
  revalidatePath("/", "layout");
  revalidatePath(APPEARANCE_HREF);
  revalidatePath(ADMIN_HREF);
}

/** "Later" on the December card: this browser only, until 1 January on the site's clocks (like the festive decoration cookie). Same people as the card. */
export async function laterFestiveSkinInvite(): Promise<void> {
  await adminCtx("admin");
  const { value, maxAge } = laterCookie(new Date(), await siteTimezone());
  (await cookies()).set(FESTIVE_INVITE_COOKIE, value, { path: "/", maxAge, sameSite: "lax" });
  revalidatePath(ADMIN_HREF);
  // The dashboard opens again without the card: that is the answer to the click.
  redirect(ADMIN_HREF);
}
