import { setSetting } from "@/core/settings";
import { prisma } from "@/core/db";

/**
 * FULL POWERS of an AI access (core 0.35.0). A flag per access, kept as a core setting (a list of access ids, like the secret-address list in tokens.ts):
 * no column, so no migration, and it is part of the access settings, not of the rights (`grants`), which a rights page edit can never touch.
 *
 *  - (T-038) A personal KEY can hold them too, given by the owner with the owner's password (`setPersonalKeyFullPowers`); an OAuth connection never can.
 *  - WHO SETS IT: only the owner, in the admin (`setFullPowersAction`, which checks `adminCtx("owner")`). THIS FILE'S SETTER IS IMPORTED BY NOTHING ELSE that an assistant can
 *    reach: no MCP tool, no module action, no import. A test reads the source tree and fails if another file imports `setFullPowers`.
 *  - EFFECT: `canUse` (access.ts) grants every tool of the catalogue at the moment of the request. Nothing is copied into `grants`.
 *  - ONLY a write access can hold it (the ceiling of a read-only access is never raised).
 *  - BACKUPS: never in a backup, and a restore switches it off everywhere (the settings are replaced, and the key is filtered out of the file).
 */
export const FULL_POWERS_KEY = "mcp.fullPowers";

/** Read straight from the database, never from the settings cache: turning it off must take effect on the very next request, in any process. */
export async function fullPowersIds(): Promise<string[]> {
  const row = await prisma.setting.findUnique({ where: { key_locale: { key: FULL_POWERS_KEY, locale: "" } } });
  if (!row) return [];
  try {
    const v = JSON.parse(row.value);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
}

export async function hasFullPowers(id: string): Promise<boolean> {
  const ids = await fullPowersIds();
  return ids.includes(id) || ids.includes(personalKeyEntry(id));
}

/**
 * (T-038) Full powers of a personal KEY are written in the same list under their own entry, `pk:<id>`, so that the flag a legacy or independent access has (a plain id) can never be
 * mistaken for it: a plain id on a personal key is still ignored, exactly as before. Backups and the restore treat the whole list, so this entry follows the same rules (never in a
 * backup, switched off by a restore).
 */
const personalKeyEntry = (id: string): string => `pk:${id}`;
/** The ids of the personal keys that hold full powers (not yet checked against the access row). */
export async function personalKeyPowerIds(): Promise<Set<string>> {
  return new Set((await fullPowersIds()).filter((x) => x.startsWith("pk:")).map((x) => x.slice(3)));
}

/**
 * Turns it on or off for one ACTIVE access. The caller (an owner-only admin action) has checked who is asking. Returns false when nothing could change
 * (unknown or revoked access, or a read-only one for "on"). Turning off always works for any id still in the list.
 */
export async function setFullPowers(id: string, on: boolean): Promise<boolean> {
  const ids = await fullPowersIds();
  if (!on) {
    if (!ids.includes(id) && !ids.includes(personalKeyEntry(id))) return true;
    await setSetting(FULL_POWERS_KEY, ids.filter((x) => x !== id && x !== personalKeyEntry(id)));
    return true;
  }
  const row = await prisma.apiToken.findUnique({ where: { id }, select: { scope: true, revokedAt: true, ownerId: true, coarseCeiling: true } });
  // An access that belongs to a user holds full powers only if it already existed before owners were mandatory (coarseCeiling): the owner's ceiling still bounds it (access.ts).
  if (!row || row.revokedAt || row.scope !== "write" || (row.ownerId && !row.coarseCeiling)) return false;
  if (!ids.includes(id)) await setSetting(FULL_POWERS_KEY, [...ids, id]);
  return true;
}

/**
 * (T-038) Turns full powers on for ONE personal KEY (an access that belongs to a person and is not a legacy one) that is active and can write. Never an OAuth connection (its
 * level is its consent), never a read-only or revoked access. The caller is the owner-only admin action, which has checked the owner AND asked for the owner's password again.
 * `setFullPowers` above keeps refusing such an access, exactly as before: the two doors are separate so that nothing written before this change moves.
 * What the key then holds is still bounded by the person's ceiling and by `neverForPersonal` (access.ts), and "act without asking" is forced off for it (maintenance/approval.ts).
 */
export async function setPersonalKeyFullPowers(id: string): Promise<boolean> {
  const row = await prisma.apiToken.findUnique({ where: { id }, select: { scope: true, revokedAt: true, ownerId: true, coarseCeiling: true, kind: true } });
  if (!row || row.revokedAt || row.scope !== "write" || !row.ownerId || row.coarseCeiling || row.kind !== "key") return false;
  const ids = await fullPowersIds();
  if (!ids.includes(personalKeyEntry(id))) await setSetting(FULL_POWERS_KEY, [...ids, personalKeyEntry(id)]);
  return true;
}

/** The active accesses that hold full powers (for the badges and the banner). A revoked or read-only access never shows. */
export async function accessesWithFullPowers(): Promise<{ id: string; name: string }[]> {
  const ids = await fullPowersIds();
  if (!ids.length) return [];
  const keys = [...(await personalKeyPowerIds())];
  const rows = await prisma.apiToken.findMany({
    where: { revokedAt: null, scope: "write", OR: [{ id: { in: ids }, OR: [{ ownerId: null }, { coarseCeiling: true }] }, { id: { in: keys }, kind: "key", ownerId: { not: null }, coarseCeiling: false }] },
    select: { id: true, name: true }, orderBy: { createdAt: "asc" },
  });
  return rows;
}
