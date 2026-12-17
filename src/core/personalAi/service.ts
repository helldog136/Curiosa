import bcrypt from "bcryptjs";
import { prisma } from "@/core/db";
import { listMcpToolCatalogue } from "@/core/platform";
import { applyProfile, type AccessProfile } from "@/core/services/mcp/profiles";
import { MAINTENANCE_PROFILE } from "@/core/services/mcp/access";
import { canUse, isGranted, parseGrants, withinCeiling, type AccessToken, type Grants } from "@/core/services/mcp/access";
import { ownerCeilingAllows } from "@/core/services/mcp/ownerCeiling";
import { createToken, findTokenId, getTokenGrants, KEY_KIND, saveTokenGrants, saveTokenLevel, saveTokenPreset } from "@/core/services/mcp/tokens";
import { buildPreset, presetLevels } from "@/core/services/mcp/presets";
import type { AreaLevels, AreaPreset } from "@/core/services/mcp/categories";
import { connectionsOf } from "@/core/oauth/connections";
import { getApprovalModes, setApprovalMode } from "@/core/maintenance/settings";
import { fullPowersIds } from "@/core/services/mcp/fullPowers";
import { resolvePersonalOwner } from "./owner";
import { revokeAccess } from "./revoke";
import { getPersonalPolicy } from "./policy";
import { approvalSubject, directRefusal } from "@/core/maintenance/approval";
import { record } from "../auditRecord";

/**
 * AI ACCESSES THAT BELONG TO A PERSON: the service layer (core 0.46.0; screens 0.47.0). Every function takes the user id of the SIGNED-IN person (read from the session by the caller,
 * never from a form) and acts only on accesses THAT person owns. Rules, all enforced here and not in a page:
 *   - a person may own several accesses, each with its own level (look only, look and prepare, upkeep), never above what the person can do;
 *   - creation and resuming need the person's password again; the access code is returned ONCE and only its hash is stored;
 *   - never a secret address, never full powers; the grants are always clipped to what the owner can do now (the runtime ceiling is the real gate, canUse in access.ts);
 *   - the journal gets names and counts, never a code.
 */
export type PersonalFailure = "not_allowed" | "password" | "limited" | "missing" | "direct_off" | "direct_oauth";
export type PersonalResult<T = object> = ({ ok: true } & T) | { ok: false; reason: PersonalFailure };

async function journal(actor: string, action: string, target: string): Promise<void> {
  await record({ actor, kind: "person", action, target }, { max: { target: 300 } });
}

/* Password re-entry: at most 5 wrong answers per person per 15 minutes (in memory), so that this cannot be used to guess a password. */
const WINDOW = 15 * 60_000;
const MAX_WRONG = 5;
const wrong = ((globalThis as unknown as { curiosaPersonalWrong?: Map<string, number[]> }).curiosaPersonalWrong ??= new Map<string, number[]>());
export function resetPersonalPasswordLimits(): void { wrong.clear(); }

async function checkPassword(user: { id: string; passwordHash: string }, password: unknown): Promise<"ok" | "password" | "limited"> {
  const now = Date.now();
  const recent = (wrong.get(user.id) ?? []).filter((t) => now - t < WINDOW);
  if (recent.length >= MAX_WRONG) return "limited";
  const good = typeof password === "string" && password.length > 0 && (await bcrypt.compare(password, user.passwordHash));
  if (!good) { recent.push(now); wrong.set(user.id, recent); return "password"; }
  wrong.delete(user.id);
  return "ok";
}

/** The active accesses a person owns, oldest first (a person may own several). */
export async function ownedAccesses(userId: string) {
  return prisma.apiToken.findMany({ where: { ownerId: String(userId ?? ""), revokedAt: null }, orderBy: { createdAt: "asc" } });
}
/** One access of this person (never another person's: the owner is part of the query). */
async function ownAccess(userId: string, tokenId: string) {
  return prisma.apiToken.findFirst({ where: { id: String(tokenId ?? ""), ownerId: String(userId ?? ""), revokedAt: null } });
}

/**
 * Clips grants to the ceiling: a grant to a tool the owner cannot use now is dropped (a grant that turns a tool OFF is always kept). Defence in depth: `canUse` re-checks on every request.
 */
export async function clipGrantsToOwner(ownerId: string, grants: Grants, scope: "read" | "write"): Promise<Grants> {
  const owner = await resolvePersonalOwner(ownerId);
  const catalogue = await listMcpToolCatalogue();
  const out: Grants = {};
  for (const [name, on] of Object.entries(grants)) {
    if (on === false) { out[name] = false; continue; }
    const tool = catalogue.find((t) => t.name === name);
    if (tool && ownerCeilingAllows(tool, owner) && withinCeiling(tool, scope)) out[name] = true;
  }
  return out;
}

/** The levels of permission an access can have, in plain order: look only, look and prepare, upkeep of the site. */
export const ACCESS_LEVELS = ["read", "assistant", "maintenance"] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];
export const isAccessLevel = (v: unknown): v is AccessLevel => (ACCESS_LEVELS as readonly string[]).includes(v as string);

/** The levels this person may offer themselves: never above what they can do now (upkeep needs the admin tier). */
export async function levelsFor(userId: string): Promise<AccessLevel[]> {
  const owner = await resolvePersonalOwner(userId);
  if (!owner.active) return [];
  const upkeep = owner.tier === "admin" || owner.tier === "coordinator" || owner.tier === "owner";
  return upkeep ? [...ACCESS_LEVELS] : ["read", "assistant"];
}

/** The level an access has, read from its row (a migrated access with custom rights shows as its scope). */
export function levelOfRow(row: { scope: string; grants: string }): AccessLevel {
  if (row.scope !== "write") return "read";
  return parseGrants(row.grants)[MAINTENANCE_PROFILE] === true ? "maintenance" : "assistant";
}

/** The rights of a level: `categoryLevels` present = the NEW model (by area), absent = the old model (boxes and defaults). */
export type LevelRights = { scope: "read" | "write"; grants: Grants; categoryLevels?: AreaLevels };

/** What the OLD model gives a level: `wanted` before the owner's clip (the reference of a preset) and `grants`, clipped, as written until T-095 part 7. */
async function oldGrantsForLevel(userId: string, level: AccessLevel, profileOverride?: AccessProfile): Promise<{ scope: "read" | "write"; wanted: Grants; grants: Grants }> {
  if (level === "maintenance") return { scope: "write", wanted: { [MAINTENANCE_PROFILE]: true }, grants: { [MAINTENANCE_PROFILE]: true } };
  // `profileOverride`: the "full" starting point of the earlier API (publishing, installs by request), still clipped to what the owner can do.
  const profile: AccessProfile = profileOverride ?? (level === "assistant" ? "assistant" : "read");
  const scope = profile === "read" ? "read" : "write";
  const catalogue = await listMcpToolCatalogue();
  const wanted = applyProfile(profile, catalogue.filter((t) => !t.instanceOptedOut), {}, scope).grants;
  return { scope, wanted, grants: await clipGrantsToOwner(userId, wanted, scope) };
}

/**
 * (T-095 part 7) The rights a level gives a NEW access: by area, from the preset of the same name (presets.ts), clipped to the owner, never wider than what the old model
 * gave the same level. The old model is kept for the "full" starting point of the earlier API (its installs are tied to a reserved right no area opens) and whenever the
 * preset cannot keep its promise on this catalogue (`buildPreset` returns null). `model: "old"` asks for the old model on purpose (a level change of an old access).
 */
async function rightsForLevel(userId: string, level: AccessLevel, options: { profileOverride?: AccessProfile; model?: "areas" | "old" } = {}): Promise<LevelRights> {
  const old = await oldGrantsForLevel(userId, level, options.profileOverride);
  if (options.model === "old" || options.profileOverride === "full") return { scope: old.scope, grants: old.grants };
  const preset: AreaPreset = level;
  const [catalogue, owner] = await Promise.all([listMcpToolCatalogue(), resolvePersonalOwner(userId)]);
  const built = buildPreset(preset, catalogue, old.wanted, { personal: owner });
  return built ? { scope: built.scope, grants: built.grants, categoryLevels: built.levels } : { scope: old.scope, grants: old.grants };
}

/** The rights of a level in the OLD model (boxes and defaults, clipped to the owner): what every new access got before T-095 part 7, and what a level change of an old access still gets. */
export async function legacyLevelRights(userId: string, level: AccessLevel): Promise<LevelRights> {
  return rightsForLevel(userId, level, { model: "old" });
}

/**
 * (T-022 part 2) The rights of a level, for an OAuth access approved on the consent screen: EXACTLY the computation of a new personal key (same presets, clipped to the
 * person's ceiling). Never a tool outside the level (condition C5): the "excluded" tools are added only later, on the rights page, by a holder of `core:mcp.tokens`.
 * (T-095 part 7) By area, like a new key.
 */
export function personalLevelGrants(userId: string, level: AccessLevel): Promise<LevelRights> {
  return rightsForLevel(userId, level);
}

/** (T-095 part 7) The levels by area a new access of this level would get for this person now (for the « what this access can do » bubbles). */
export async function personalLevelAreas(userId: string, level: AccessLevel): Promise<AreaLevels> {
  const [catalogue, owner] = await Promise.all([listMcpToolCatalogue(), resolvePersonalOwner(userId)]);
  return presetLevels(level, catalogue, { personal: owner });
}

/** (T-022 part 2) The password asked again before arming the window of an OAuth connection: the same check and the same limit (5 wrong per 15 minutes) as creating a key. */
export async function checkPersonalPassword(userId: string, password: unknown): Promise<"ok" | "password" | "limited" | "missing"> {
  const user = await prisma.user.findUnique({ where: { id: String(userId ?? "") } });
  return user ? checkPassword(user, password) : "missing";
}

const NAME_MAX = 80;
async function freeName(base: string, ignoreId?: string): Promise<string> {
  const clean = base.replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
  // The journal and the history attribute what an access did BY ITS NAME: a name is never reused, whether the access using it is live, removed, or was renamed since.
  const taken = new Set((await prisma.apiToken.findMany({ where: ignoreId ? { id: { not: ignoreId } } : {}, select: { name: true } })).map((r) => r.name));
  for (const line of await prisma.auditLog.findMany({ where: { action: "mcp.personal.rename" }, select: { target: true } })) taken.add(line.target.split(" -> ")[0] ?? "");
  let name = clean;
  for (let n = 2; taken.has(name); n++) name = `${clean.slice(0, NAME_MAX - 5)} (${n})`;
  return name;
}

/**
 * Creates an access OWNED by this person (the signed-in one, read from the session by the caller). Several are allowed. Returns the access code, shown ONCE (only its hash is stored).
 * `level`: look only (default), look and prepare, or upkeep of the site: never above what the person can do now. Never a secret address, never full powers.
 */
export async function createPersonalAccess(userId: string, input: { password: unknown; name?: unknown; level?: unknown; profile?: AccessProfile }): Promise<PersonalResult<{ code: string; id: string | null; name: string }>> {
  const user = await prisma.user.findUnique({ where: { id: String(userId ?? "") } });
  if (!user) return { ok: false, reason: "missing" };
  const owner = await resolvePersonalOwner(user.id);
  if (!owner.active) return { ok: false, reason: "not_allowed" };
  const pw = await checkPassword(user, input.password);
  if (pw !== "ok") return { ok: false, reason: pw };
  const level: AccessLevel = isAccessLevel(input.level) ? input.level : input.profile === "assistant" || input.profile === "full" ? "assistant" : "read";
  if (!(await levelsFor(user.id)).includes(level)) return { ok: false, reason: "not_allowed" };
  const { scope, grants, categoryLevels } = await rightsForLevel(user.id, level, { profileOverride: input.profile === "full" ? "full" : undefined });
  const asked = typeof input.name === "string" ? input.name.trim() : "";
  const name = await freeName(asked || `${user.name}, assistant`);
  const code = await createToken(name, scope, user.email, { grants, ownerId: user.id, ...(categoryLevels ? { categoryLevels } : {}) });
  await journal(user.email, "mcp.personal.create", `${name} (level ${level}${categoryLevels ? ", by area" : ""})`);
  return { ok: true, code, id: await findTokenId(code), name };
}

/** The person removes one of their own accesses (revoked for good). Pending requests of THAT access expire. */
export async function revokeOwnPersonalAccess(userId: string, tokenId: string): Promise<PersonalResult> {
  const user = await prisma.user.findUnique({ where: { id: String(userId ?? "") }, select: { id: true, email: true } });
  const row = user ? await ownAccess(user.id, tokenId) : null;
  if (!user || !row) return { ok: false, reason: "missing" };
  await revokeAccess(row.id);
  await journal(user.email, "mcp.personal.revoke", row.name);
  return { ok: true };
}

/** Renames one of the person's own accesses (names are unique among live accesses). */
export async function renameOwnPersonalAccess(userId: string, tokenId: string, name: unknown): Promise<PersonalResult<{ name: string }>> {
  const user = await prisma.user.findUnique({ where: { id: String(userId ?? "") }, select: { id: true, email: true } });
  const row = user ? await ownAccess(user.id, tokenId) : null;
  if (!user || !row) return { ok: false, reason: "missing" };
  const asked = typeof name === "string" ? name.trim() : "";
  if (!asked) return { ok: false, reason: "missing" };
  const next = await freeName(asked, row.id);
  await prisma.apiToken.update({ where: { id: row.id }, data: { name: next } });
  await journal(user.email, "mcp.personal.rename", `${row.name} -> ${next}`);
  return { ok: true, name: next };
}

/**
 * Changes the level of one of the person's own accesses, within what they can do now. A DIFFERENT level replaces the old rights (and full powers); the same level changes nothing.
 * (T-095 part 7) An access set BY AREA stays set by area: the levels AND the exceptions of the new level's preset replace the old ones in one write (no level is kept
 * from before). An access of the old model gets the old model's rights for the new level, as before (moving it to areas is the conversion, with its own preview).
 */
export async function setOwnAccessLevel(userId: string, tokenId: string, level: unknown): Promise<PersonalResult<{ level: AccessLevel }>> {
  const user = await prisma.user.findUnique({ where: { id: String(userId ?? "") }, select: { id: true, email: true } });
  const row = user ? await ownAccess(user.id, tokenId) : null;
  if (!user || !row) return { ok: false, reason: "missing" };
  if (!isAccessLevel(level) || !(await levelsFor(user.id)).includes(level)) return { ok: false, reason: "not_allowed" };
  // Saving the level an access already has changes nothing: hand-picked rights are never replaced by a save.
  if (levelOfRow(row) === level) return { ok: true, level };
  const byArea = row.categoryLevels !== null;
  const next = await rightsForLevel(user.id, level, { model: byArea ? "areas" : "old" });
  if (byArea && next.categoryLevels) {
    const { grants, dropped } = keepRefusals(parseGrants(row.grants), next.grants);
    if (!(await saveTokenPreset(row.id, next.scope, grants, next.categoryLevels))) return { ok: false, reason: "missing" };
    await journal(user.email, "mcp.personal.rights", `${row.name}: level ${level}, by area${dropped.length ? `; ${dropped.length} allowed apart no more (${dropped.slice(0, 20).join(", ")})` : ""}`);
    return { ok: true, level };
  }
  await saveTokenLevel(row.id, next.scope, next.grants); // also turns full powers off: a new level starts from the level alone
  await journal(user.email, "mcp.personal.rights", `${row.name}: level ${level}${next.categoryLevels ? ", by area" : ""}`);
  return { ok: true, level };
}

/**
 * (T-095 part 7) The exceptions of an access set by area after a change of level: the new preset's ones, plus every REFUSAL the access already had (a `false` is never
 * dropped: an exception chosen by hand, or a protective one, stays). An action ALLOWED apart (`true`) is not carried over: a new level starts from its preset and never
 * gives more than it; `dropped` names them (the preview line and the journal say so). The maintenance marker follows the new level only.
 */
export function keepRefusals(stored: Grants, preset: Grants): { grants: Grants; dropped: string[] } {
  const grants: Grants = { ...preset };
  for (const [name, on] of Object.entries(stored)) if (on === false && name !== MAINTENANCE_PROFILE) grants[name] = false;
  const dropped = Object.entries(stored).filter(([name, on]) => on === true && name !== MAINTENANCE_PROFILE).map(([name]) => name).sort();
  return { grants, dropped };
}

/**
 * (T-095 part 7) For the level menu of each of the person's accesses: how many actions it allows now (`before`) and how many it would allow after a change to each level
 * this person may give (`after`), computed exactly as `setOwnAccessLevel` would write them (same model, same preset, the owner's ceiling as seen now). Counted by name, on
 * the tools not withdrawn from MCP.
 */
export async function levelChangePreviews(userId: string): Promise<Map<string, { before: number; after: Partial<Record<AccessLevel, number>>; dropped: number }>> {
  const out = new Map<string, { before: number; after: Partial<Record<AccessLevel, number>>; dropped: number }>();
  const levels = await levelsFor(userId);
  const catalogue = await listMcpToolCatalogue();
  const owner = await resolvePersonalOwner(userId);
  const shown = catalogue.filter((t) => !t.instanceOptedOut);
  const count = (token: AccessToken) => new Set(shown.filter((t) => canUse(t, token)).map((t) => t.name)).size;
  const cache = new Map<string, LevelRights>();
  for (const row of await ownedAccesses(userId)) {
    const now = await getTokenGrants(row.id);
    if (!now) continue;
    const byArea = row.categoryLevels !== null;
    const after: Partial<Record<AccessLevel, number>> = {};
    for (const level of levels) {
      const key = `${level}:${byArea ? "areas" : "old"}`;
      if (!cache.has(key)) cache.set(key, await rightsForLevel(userId, level, { model: byArea ? "areas" : "old" }));
      const preset = cache.get(key)!;
      // Exactly what `setOwnAccessLevel` writes: for an access set by area, the refusals it already has are kept.
      const next = byArea && preset.categoryLevels ? { ...preset, grants: keepRefusals(parseGrants(row.grants), preset.grants).grants } : preset;
      after[level] = count({ scope: next.scope, grants: next.grants, personal: owner, coarse: row.coarseCeiling, ...(next.categoryLevels ? { categoryLevels: next.categoryLevels } : {}), ...(row.kind === KEY_KIND ? {} : { oauth: true }) });
    }
    out.set(row.id, { before: count(now), after, dropped: byArea ? keepRefusals(parseGrants(row.grants), {}).dropped.length : 0 });
  }
  return out;
}

/** Pause (no password needed: stopping is always safe). */
export async function pauseOwnPersonalAccess(userId: string, tokenId: string): Promise<PersonalResult> {
  const user = await prisma.user.findUnique({ where: { id: String(userId ?? "") }, select: { id: true, email: true } });
  const row = user ? await ownAccess(user.id, tokenId) : null;
  if (!user || !row) return { ok: false, reason: "missing" };
  if (!row.pausedAt) await prisma.apiToken.update({ where: { id: row.id }, data: { pausedAt: new Date() } });
  await journal(user.email, "mcp.personal.pause", row.name);
  return { ok: true };
}

/** Resume: needs the password again (a pause may come from a compromise signal) and an owner who is still allowed. */
export async function resumeOwnPersonalAccess(userId: string, tokenId: string, password: unknown): Promise<PersonalResult> {
  const user = await prisma.user.findUnique({ where: { id: String(userId ?? "") } });
  const row = user ? await ownAccess(user.id, tokenId) : null;
  if (!user || !row) return { ok: false, reason: "missing" };
  if (!(await resolvePersonalOwner(user.id)).active) return { ok: false, reason: "not_allowed" };
  const pw = await checkPassword(user, password);
  if (pw !== "ok") return { ok: false, reason: pw };
  await prisma.apiToken.update({ where: { id: row.id }, data: { pausedAt: null } });
  await journal(user.email, "mcp.personal.resume", row.name);
  return { ok: true };
}

/**
 * The person changes the rights of one of their own accesses: clipped to what they can do now. Returns how many are on after clipping.
 * (T-095 part 5) For an access set BY AREA (`categoryLevels`), `grants` holds exceptions, so the boxes sent are applied ON TOP of the stored ones instead of replacing
 * them: a `false` is written (and an existing one is never dropped, condition C3), a `true` is written only when the owner may give it, and a box that is not sent
 * keeps following its area. Replacing the whole map would remove refusals and hand those tools back to their area.
 */
export async function setOwnPersonalGrants(userId: string, tokenId: string, grants: Grants): Promise<PersonalResult<{ on: number }>> {
  const user = await prisma.user.findUnique({ where: { id: String(userId ?? "") }, select: { id: true, email: true } });
  const row = user ? await ownAccess(user.id, tokenId) : null;
  if (!user || !row) return { ok: false, reason: "missing" };
  if (!(await resolvePersonalOwner(user.id)).active) return { ok: false, reason: "not_allowed" };
  const clean = Object.fromEntries(Object.entries(grants ?? {}).slice(0, 500).filter(([, v]) => typeof v === "boolean")) as Grants;
  const clipped = await clipGrantsToOwner(user.id, clean, row.scope === "write" ? "write" : "read");
  if (row.categoryLevels !== null) {
    const next: Grants = { ...parseGrants(row.grants), ...clipped };
    await saveTokenGrants(row.id, next);
    await journal(user.email, "mcp.personal.rights", `${row.name}: ${Object.values(clipped).filter(Boolean).length} on`);
    return { ok: true, on: Object.values(clipped).filter(Boolean).length };
  }
  await saveTokenGrants(row.id, clipped);
  await journal(user.email, "mcp.personal.rights", `${row.name}: ${Object.values(clipped).filter(Boolean).length} on`);
  return { ok: true, on: Object.values(clipped).filter(Boolean).length };
}

/**
 * "Ask me first" (default) or "act without asking" for one of the person's own accesses. "Act without asking" needs ALL of: the site switch is on (`allowDirect`, set only by the
 * owner of the site: ./direct.ts), the access is a KEY (an OAuth connection always asks: `direct_oauth`), and the person is
 * still allowed to have one (an inert access changes nothing). "Ask first" is always possible for an active access.
 */
export async function setOwnPersonalApproval(userId: string, tokenId: string, mode: "human" | "direct"): Promise<PersonalResult> {
  const user = await prisma.user.findUnique({ where: { id: String(userId ?? "") }, select: { id: true, name: true, email: true } });
  const row = user ? await ownAccess(user.id, tokenId) : null;
  if (!user || !row) return { ok: false, reason: "missing" };
  if (!(await resolvePersonalOwner(user.id)).active) return { ok: false, reason: "not_allowed" };
  if (mode === "direct") {
    const refusal = directRefusal(await approvalSubject(row.id), (await getPersonalPolicy()).allowDirect);
    if (refusal) return { ok: false, reason: refusal };
  }
  await setApprovalMode(row.id, mode === "direct" ? "direct" : "human");
  await journal(user.email, "mcp.personal.approval", `${user.name}: ${row.name} ${mode === "direct" ? "now acts without asking" : "now asks first"}`);
  return { ok: true };
}

/**
 * What a person's accesses are, for a screen or a test: no secret. `state`: the plain-word state (paused, inert when the owner may no longer have one, or active).
 * (T-022 part 3) A connection made without an access code (kind "oauth") also carries `connection` (the assistant from the allow-list, the end at the latest); one that
 * can no longer be used (its grant revoked or past its end) is not listed: nothing can bring it back, the person connects the assistant again. Keys are listed as before.
 */
export async function ownAccessStates(userId: string) {
  const rows = await ownedAccesses(userId);
  const owner = await resolvePersonalOwner(userId);
  const connections = await connectionsOf(rows);
  const powers = new Set(await fullPowersIds());
  const modes = await getApprovalModes();
  return rows
    .filter((row) => row.kind === KEY_KIND || connections.get(row.id)?.live === true)
    .map((row) => {
      const c = connections.get(row.id);
      return {
        id: row.id, name: row.name, level: levelOfRow(row), paused: !!row.pausedAt, active: owner.active && !row.pausedAt, state: row.pausedAt ? ("paused" as const) : owner.active ? ("active" as const) : ("inert" as const), lastUsedAt: row.lastUsedAt, createdAt: row.createdAt,
        // (T-038) What the screens need to draw the choice and the full powers pill: only a KEY that is not a legacy access can choose, and full powers are shown to the person they belong to.
        key: row.kind === KEY_KIND, strict: !row.coarseCeiling, fullPowers: row.kind === KEY_KIND && row.scope === "write" && powers.has(row.coarseCeiling ? row.id : `pk:${row.id}`), approval: modes[row.id] === "direct" ? ("direct" as const) : ("human" as const),
        ...(c ? { connection: { identity: c.identity, endsAt: c.endsAt } } : {}),
      };
    });
}

/** A grant is "on" for the tool by default or explicitly (used by tests and screens to list what the AI really has). */
export const grantedOn = isGranted;

/** Journal: the owner of each assistant name, resolved from the access ROW (never from text sent by a client). Names that belong to no personal access are absent. */
export async function ownersOfAssistantNames(names: string[]): Promise<Map<string, string>> {
  const rows = await prisma.apiToken.findMany({ where: { name: { in: [...new Set(names)].slice(0, 200) }, ownerId: { not: null } }, select: { name: true, ownerId: true } });
  return new Map(rows.map((r) => [r.name, r.ownerId!]));
}

/** A holder of `core:mcp.tokens` pauses an owned access (stopping is always safe). Resuming stays with the owner, who types the password again. */
export async function pausePersonalAccessById(tokenId: string, actorEmail: string): Promise<boolean> {
  const row = await prisma.apiToken.findUnique({ where: { id: String(tokenId ?? "") } });
  if (!row || !row.ownerId || row.revokedAt) return false;
  if (!row.pausedAt) await prisma.apiToken.update({ where: { id: row.id }, data: { pausedAt: new Date() } });
  await journal(actorEmail, "mcp.personal.pause", row.name);
  return true;
}

/** An owner or an administrator holding `core:mcp.tokens` removes a personal access by its id (the caller checked who is asking). */
export async function revokePersonalAccessById(tokenId: string, actorEmail: string): Promise<boolean> {
  const row = await prisma.apiToken.findUnique({ where: { id: String(tokenId ?? "") } });
  if (!row || !row.ownerId || row.revokedAt) return false;
  await revokeAccess(row.id);
  await journal(actorEmail, "mcp.personal.revoke", row.name);
  return true;
}
