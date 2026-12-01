"use server";

import { revalidatePath } from "next/cache";
import { adminCtx } from "@/core/admin";
import { ADMIN_HREF } from "@/core/adminLinks";
import { disableStats, enableStats, getStatsState } from "@/core/usageStats";

/** The single switch of the settings card, immediate (no "Save"): on = count this site, off = stop and ask for erasure. Reserved to the Administration. */
export async function setUsageStats(want: boolean): Promise<{ ok?: string; error?: string }> {
  const { user, t } = await adminCtx("admin");
  try {
    const now = await getStatsState();
    if (want && !now.enabled) await enableStats(user.email);
    else if (!want && now.enabled) await disableStats(user.email);
  } catch {
    return { error: t("stats.failed") };
  }
  revalidatePath(ADMIN_HREF, "layout");
  // Turning on says nothing (the switch already shows it); turning off says what happens next (erasure).
  return want ? {} : { ok: t("stats.nowOff") };
}

/** The two buttons of the "Getting started" step: "Yes, count this site" / "No thanks". Either one ends the question for good. */
export async function answerUsageStats(formData: FormData): Promise<void> {
  const { user } = await adminCtx("admin");
  if (formData.get("answer") === "yes") await enableStats(user.email);
  else await disableStats(user.email);
  revalidatePath(ADMIN_HREF, "layout");
}
