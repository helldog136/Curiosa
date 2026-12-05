import { getSetting } from "@/core/settings";
import { MOTION_KEY, normalizeMotion, type MotionLevel } from "@/core/motionConfig";

/** The saved level of the site animations (always safe to use: absent or damaged = "none"). */
export async function getMotion(): Promise<MotionLevel> {
  return normalizeMotion(await getSetting(MOTION_KEY));
}
