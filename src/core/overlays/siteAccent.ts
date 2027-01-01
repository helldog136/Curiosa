import { getSetting } from "../settings";
import { BASE_ACCENT } from "./baseTokens";

/**
 * (core 0.69.0) The accent of the site when the person changed it, else null: it is then the accent of the base tokens (`--ov-accent`) of the pages and
 * the elements, so the overlays follow the colour of the site with no skin worn. A skin's own accent always wins (it is written over the base).
 * Null for the default colour: addresses of the elements stay the same for a site that never changed it.
 */
export async function customSiteAccent(): Promise<string | null> {
  const v = await getSetting<string>("theme.accent").catch(() => null);
  return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) && v.toLowerCase() !== BASE_ACCENT ? v.toLowerCase() : null;
}
