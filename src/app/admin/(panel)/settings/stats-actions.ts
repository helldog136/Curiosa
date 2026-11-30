"use server";

import { revalidatePath } from "next/cache";
import { adminCtx } from "@/core/admin";
import { ADMIN_HREF } from "@/core/adminLinks";
import { disableStats, enableStats, getStatsState } from "@/core/usageStats";
import type { ActionState } from "@/components/admin/ActionForm";

/** The single switch of the settings card: on = count this site, off = stop and erase the id. Reserved to the Administration. */
export async function saveUsageStats(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user, t } = await adminCtx("admin");
  const want = formData.get("statsEnabled") === "on";
  const now = await getStatsState();
  if (want && !now.enabled) await enableStats(user.email);
  else if (!want && now.enabled) await disableStats(user.email);
  revalidatePath(ADMIN_HREF, "layout");
  return { ok: t("action.saved") };
}

/** The two buttons of the "Getting started" step: "Yes, count this site" / "No thanks". Either one ends the question for good. */
export async function answerUsageStats(formData: FormData): Promise<void> {
  const { user } = await adminCtx("admin");
  if (formData.get("answer") === "yes") await enableStats(user.email);
  else await disableStats(user.email);
  revalidatePath(ADMIN_HREF, "layout");
}
