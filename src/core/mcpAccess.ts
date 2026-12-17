import { audit } from "@/core/permissions";
import { prisma } from "@/core/db";
import { mayOwnAccess } from "@/core/personalAi/owners";
import { createToken, findTokenId, type TokenScope } from "@/core/services/mcp/tokens";
import { applyProfile, type AccessProfile, type ProfileTool } from "@/core/services/mcp/profiles";
import { MAINTENANCE_PROFILE, type Grants, type ToolAccessInfo } from "@/core/services/mcp/access";
import { buildPreset, type PresetResult, type PresetTool } from "@/core/services/mcp/presets";
import type { AreaLevels, AreaPreset } from "@/core/services/mcp/categories";
import { resolvePersonalOwner } from "@/core/personalAi/owner";

/**
 * The one way an AI access is created (used by the team page form and by the setup step). The clear text of the access code exists only in the
 * return value; the journal gets the access NAME and the profile, never the code or the secret address.
 */
export async function createAccess(input: {
  name: string; scope: TokenScope; actorEmail: string; /** (0.47.0) REQUIRED: every access belongs to a person who may own one. No secret address for a new access. */ ownerId: string; grants?: Grants; /** Extra note after the name in the journal line (a profile name…). */ note?: string;
  /** (T-095 part 7) Levels by area: the access is born in the NEW model (`grants` then holds its exceptions). */ categoryLevels?: AreaLevels;
}): Promise<{ token: string; id: string | null }> {
  if (!input.ownerId || typeof input.ownerId !== "string") throw new Error("an AI access must belong to a person");
  if (!(await mayOwnAccess(input.ownerId))) throw new Error("this person may not own an AI access");
  const token = await createToken(input.name, input.scope, input.actorEmail, { ownerId: input.ownerId, ...(input.grants ? { grants: input.grants } : {}), ...(input.categoryLevels ? { categoryLevels: input.categoryLevels } : {}) });
  await audit(input.actorEmail, "mcp.token.create", input.note ? `${input.name} (${input.note})` : input.name);
  // The owner is journalled by e-mail, like every other assignment (never by id).
  const ownerEmail = (await prisma.user.findUnique({ where: { id: input.ownerId }, select: { email: true } }))?.email ?? "unknown";
  await audit(input.actorEmail, "mcp.personal.assign", `${input.name} -> ${ownerEmail}`);
  return { token, id: await findTokenId(token) };
}

/**
 * (T-095 part 7) The preset of a creation choice for this owner, or null when the access must be created in the old model (the preset cannot keep its promise on
 * this catalogue: see presets.ts). `reference`: what the old model writes for the same choice.
 */
export async function presetFor(preset: AreaPreset, ownerId: string, catalogue: readonly PresetTool[], reference: Grants): Promise<PresetResult | null> {
  return buildPreset(preset, catalogue, reference, { personal: await resolvePersonalOwner(ownerId) });
}

/**
 * An access that starts from a profile: "read" is capped at reading (a second lock); the others can write, within the grants the profile gives.
 * (T-095 part 7) "read" and "assistant" are born BY AREA (presets.ts: the preset of the same name, never wider than the boxes the profile gave); "full" stays in the old
 * model, as before (its installs are tied to a reserved right that no area opens).
 */
export async function createProfileAccess(input: { name: string; profile: AccessProfile; actorEmail: string; ownerId: string; catalogue: (ProfileTool & ToolAccessInfo & { instanceOptedOut?: boolean })[] }) {
  const scope: TokenScope = input.profile === "read" ? "read" : "write";
  const { grants } = applyProfile(input.profile, input.catalogue, {}, scope);
  const built = input.profile === "full" ? null : await presetFor(input.profile, input.ownerId, input.catalogue, grants);
  if (built) return createAccess({ name: input.name, scope: built.scope, actorEmail: input.actorEmail, ownerId: input.ownerId, grants: built.grants, categoryLevels: built.levels, note: `profile ${input.profile}, by area` });
  return createAccess({ name: input.name, scope, actorEmail: input.actorEmail, ownerId: input.ownerId, grants, note: `profile ${input.profile}` });
}

/** (T-095 part 7) The « Maintenance » access of the team page: born by area (preset `maintenance`, the old marker kept), or in the old model when the preset cannot be kept. */
export async function maintenanceAccessRights(ownerId: string, catalogue: readonly PresetTool[]): Promise<{ grants: Grants; categoryLevels?: AreaLevels }> {
  const reference: Grants = { [MAINTENANCE_PROFILE]: true };
  const built = await presetFor("maintenance", ownerId, catalogue, reference);
  return built ? { grants: built.grants, categoryLevels: built.levels } : { grants: reference };
}
