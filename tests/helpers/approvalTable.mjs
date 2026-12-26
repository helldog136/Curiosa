// The approval decisions of the core, as a plain table: the kind of access x the mode stored for it x the site switch -> the level 3 actions that go without a person; and who can store
// "act without asking" for which access, through the two real server actions. tests/fixtures/approval-decisions.json is this table computed on dev b1e3a3a8 (before the
// screens of the AI assistants were unblocked): a change of either is a change of rights. To compute it elsewhere: call `approvalTable(db)` on a checkout of that commit.
const SCREEN = "../../src/app/admin/(panel)";

export async function people(db) {
  const { columnsOf } = await import("@/core/auth/rights");
  const Roles = await import("@/core/auth/roles");
  const mk = (name, level) => db.prisma.user.create({ data: { email: `${name}@example.org`, name, passwordHash: "x", ...columnsOf(level) } });
  const U = { owner: await mk("etoile_nord", "owner"), coordinator: await mk("lune_douce", "coordinator"), admin: await mk("camille", "admin"), editor: await mk("nuage_clair", "editor") };
  await Roles.syncSystemAssignments();
  return U;
}
export const signedIn = (user) => { globalThis.curiosaTestSession = user ? { user: { id: user.id, sv: user.sessionVersion } } : null; };

/** One access of each kind, all able to write; `holder` owns the ones that have an owner. */
export async function accessOfKind(db, kind, holder, name = kind) {
  const T = await import("@/core/services/mcp/tokens");
  const grants = { "@profile:maintenance": true, maintenance_core_update: true, site_settings_set: true };
  if (kind === "oauth") {
    const grantId = `Gr4nt${name.replace(/[^a-z0-9]/gi, "")}00000000`.slice(0, 24);
    const id = await T.createGrantAccessRow({ grantId, clientId: "client-1", identity: "claude.ai", ownerId: holder.id, ownerName: holder.name, scope: "write", grants, createdBy: holder.email });
    await db.prisma.oAuthGrant.create({ data: { id: grantId, clientId: "client-1", apiTokenId: id, userId: holder.id, identity: "claude.ai", resource: "https://site.example/api/mcp", scope: "mcp:write", absoluteExpiresAt: new Date(Date.now() + 86_400_000) } });
    return id;
  }
  const id = await T.findTokenId(await T.createToken(name, "write", holder.email, { grants, ...(kind === "independent" ? {} : { ownerId: holder.id }) }));
  if (kind.startsWith("legacy")) await db.prisma.apiToken.update({ where: { id }, data: { coarseCeiling: true } });
  if (kind === "personal_full_powers") await (await import("@/core/services/mcp/fullPowers")).setPersonalKeyFullPowers(id);
  if (kind.endsWith("_revoked")) await T.revokeToken(id);
  return id;
}

export const KINDS = ["independent", "legacy", "legacy_revoked", "personal", "personal_full_powers", "personal_revoked", "oauth"];

export async function approvalTable(db) {
  const AP = await import("@/core/maintenance/approval");
  const S = await import("@/core/maintenance/settings");
  const POL = await import("@/core/personalAi/policy");
  const OPS = await import("@/core/maintenance/operations");
  const { LEVEL3 } = await import("@/core/maintenance/level3Registry");
  const { isStrictPersonalToken } = await import("@/core/services/mcp/tokens");
  const { setApprovalAction } = await import(`${SCREEN}/assistants/requestsActions.ts`);
  const { setMyAccessApprovalAction } = await import(`${SCREEN}/account/actions.ts`);
  const U = await people(db);
  const table = { actions: LEVEL3.map((d) => d.name).sort(), decisions: {}, setters: {} };
  for (const kind of KINDS) {
    const id = await accessOfKind(db, kind, U.admin);
    for (const allowDirect of [false, true]) for (const stored of ["human", "direct"]) {
      await POL.setPersonalPolicy({ allowDirect });
      await S.setApprovalMode(id, stored);
      // The two lines of callLevel3 (maintenance/actions.ts) that decide.
      const strict = await isStrictPersonalToken(id);
      const direct = [];
      for (const action of table.actions) if (!AP.alwaysAsksFirst(action, strict) && (await AP.approvalContext(id)).mode === "direct") direct.push(action);
      table.decisions[`${kind} | switch ${allowDirect ? "on" : "off"} | stored ${stored}`] = { direct, described: await OPS.approvalOf({}, id) };
    }
  }
  for (const kind of KINDS) for (const allowDirect of [false, true]) {
    const id = await accessOfKind(db, kind, U.coordinator, `${kind} ${allowDirect ? "b" : "a"}`);
    await POL.setPersonalPolicy({ allowDirect });
    for (const who of Object.keys(U)) for (const [door, action] of [["assistants", setApprovalAction], ["account", setMyAccessApprovalAction]]) {
      const cell = [];
      for (const mode of ["direct", "human"]) {
        const other = mode === "direct" ? "human" : "direct";
        await S.setApprovalMode(id, other);
        signedIn(U[who]);
        await Promise.resolve().then(() => action(id, mode)).catch(() => {});
        if ((await S.getApprovalMode(id)) === mode) cell.push(mode);
      }
      table.setters[`${kind} of the coordinator | switch ${allowDirect ? "on" : "off"} | ${who} | ${door}`] = cell;
    }
  }
  signedIn(null);
  return table;
}

/**
 * T-161: the ONLY change of rights of this step. An older access (it has an owner but predates owners: kind "legacy") could be moved from "ask first" to "act" by the person it belongs to, through
 * the action of My account; the server now refuses it (`direct_old`). Everything else of the table `before` (dev b1e3a3a8, tests/fixtures/approval-decisions.json) is unchanged. Returns the
 * table expected now, and the keys that differ, so that a test says both at once.
 */
export const CLOSED_FOR_OLD_ACCESS = ["off", "on"].map((sw) => `legacy of the coordinator | switch ${sw} | coordinator | account`);
export function expectedAfterClosingOldAct(before) {
  const { actions, decisions, setters } = JSON.parse(JSON.stringify(before));
  const expected = { actions, decisions, setters };
  for (const key of CLOSED_FOR_OLD_ACCESS) {
    if (JSON.stringify(expected.setters[key]) !== JSON.stringify(["direct", "human"])) throw new Error(`the table before does not hold what T-161 closes: ${key}`);
    expected.setters[key] = ["human"];
  }
  return expected;
}
