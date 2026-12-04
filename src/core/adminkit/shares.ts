/**
 * The items of a `kind: "shares"` field (core 0.57.0), checked on the SERVER before they are sent to the browser (pure, testable without a browser).
 * Same closed list as a table thumbnail for the logo (`validCellImage`): a page of the site, or an `https://` host the module declared in `imageHosts`; `alt` is required.
 * Bounds everywhere: 60 items, an id of 64 characters, a name of 120, nothing unbounded.
 */
import type { AdminField, Block } from "../blocks";
import { validCellImage, type CellImage } from "./image";

export const SHARES_MAX_ITEMS = 60;
export const SHARES_ID_MAX = 64;
export const SHARES_LABEL_MAX = 120;
export const SHARES_WORD_KEYS = ["tip", "search", "noMatch", "zeroT", "zeroB", "oneT", "oneB", "restHint", "never", "warn"] as const;
export const SHARES_WORD_MAX = 120;
export type ShareItem = { id: string; label: string; image?: CellImage };

/** The usable items: an `id` (text, no repeat), a name, a logo only when it passes the image rules; anything else is dropped. */
export function cleanShareItems(raw: unknown, hosts: readonly string[] = []): ShareItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: ShareItem[] = [];
  for (const item of raw) {
    if (out.length >= SHARES_MAX_ITEMS) break;
    if (!item || typeof item !== "object") continue;
    const { id, label, image } = item as Record<string, unknown>;
    if (typeof id !== "string" || !id || id.length > SHARES_ID_MAX || seen.has(id)) continue;
    const name = typeof label === "string" ? Array.from(label.replace(/\s+/g, " ").trim()).slice(0, SHARES_LABEL_MAX).join("") : "";
    if (!name) continue;
    seen.add(id);
    const logo = image === undefined ? null : validCellImage(image, hosts);
    out.push({ id, label: name, ...(logo ? { image: logo } : {}) });
  }
  return out;
}

/** The `words` of a shares field: only the known keys, text only, control characters and runs of spaces folded, 120 characters at most; empty after cleaning = dropped. */
export function cleanShareWords(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const key of SHARES_WORD_KEYS) {
    const v = Object.prototype.hasOwnProperty.call(raw, key) ? (raw as Record<string, unknown>)[key] : undefined;
    if (typeof v !== "string") continue;
    const text = Array.from(v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()).slice(0, SHARES_WORD_MAX).join("");
    if (text) out[key] = text;
  }
  return out;
}

type FormBlock = Extract<Block, { type: "adminForm" }>;

/** The form with the items of every `shares` field cleaned; a form without one comes back untouched (the same object). */
export function sanitizeFormShares(block: FormBlock, hosts: readonly string[] = []): FormBlock {
  if (!block.fields.some((f) => f.kind === "shares")) return block;
  const fields = block.fields.map((f): AdminField => {
    if (f.kind !== "shares") return f;
    const { addHref, words, ...rest } = f;
    const cleanWords = cleanShareWords(words);
    const safeHref = typeof addHref === "string" && /^\/(?!\/)[^\s\\]*$/.test(addHref) && addHref.length <= 300 ? addHref : undefined;
    return { ...rest, shares: cleanShareItems(f.shares, hosts), ...(Object.keys(cleanWords).length ? { words: cleanWords } : {}), ...(safeHref ? { addHref: safeHref } : {}) };
  });
  return { ...block, fields };
}
