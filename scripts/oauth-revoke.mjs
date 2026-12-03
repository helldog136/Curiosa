// OAuth emergency exit OVER SSH (T-022), for the person who manages the SERVER. Run it BEFORE going back to an older core: there is no down-migration, and an older core
// knows nothing of OAuth. What `revoke-all` does, without the site running:
//   - turns OAuth off (`oauth.enabled` = false);
//   - revokes every AI access row that is not a key (`kind` <> 'key'), and expires the pending maintenance requests of those rows (an older core would otherwise still run
//     a request that an OAuth access made and the owner approved later);
//   - empties the OAuth tables (applications, codes, grants, access and refresh tokens).
// Keys (access codes made in the admin) are never touched. Idempotent: running it twice changes nothing more.
//
//   node scripts/oauth-revoke.mjs              state: switch, live OAuth accesses, applications
//   node scripts/oauth-revoke.mjs revoke-all   everything above
//
// Run it from the application folder (the one with .env), as the user of the service. Plain JavaScript: it works from the production archive.
// No journal line (only src/core/auditRecord.ts writes the journal): what was done is printed. The site itself does the same from a restore (src/core/oauth/revoke.ts).
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "./auth-recover.mjs";

const REQUESTS = "maintenance.requests";
const SWITCH = "oauth.enabled";

/** Pending requests of these accesses become "expired", with the same compare-and-swap as the site (src/core/maintenance/requests.ts). Returns how many. */
async function expirePending(prisma, ids) {
  if (ids.size === 0) return 0;
  for (let attempt = 0; attempt < 12; attempt++) {
    const row = await prisma.setting.findUnique({ where: { key_locale: { key: REQUESTS, locale: "" } } });
    if (!row) return 0;
    let list;
    try { list = JSON.parse(row.value); } catch { return 0; }
    if (!Array.isArray(list)) return 0;
    let n = 0;
    for (const r of list) if (r && r.status === "pending" && ids.has(r.tokenId)) { r.status = "expired"; n++; }
    if (n === 0) return 0;
    const saved = await prisma.setting.updateMany({ where: { key: REQUESTS, locale: "", value: row.value }, data: { value: JSON.stringify(list) } });
    if (saved.count === 1) return n;
  }
  throw new Error("the request queue is busy (is the site writing to it?), run the command again");
}

export async function oauthRevoke(args, { prisma, out = console.log, now = new Date() }) {
  const [cmd = "status"] = args;
  const switchRow = await prisma.setting.findUnique({ where: { key_locale: { key: SWITCH, locale: "" } } });
  const on = switchRow?.value === "true";
  const rows = await prisma.apiToken.findMany({ where: { kind: { not: "key" } }, select: { id: true, revokedAt: true } });
  const live = rows.filter((r) => !r.revokedAt);
  const clients = await prisma.oAuthClient.count();

  if (cmd === "status") {
    out(`OAuth: ${on ? "on" : "off"}. OAuth accesses in use: ${live.length}. Applications known: ${clients}.`);
    return 0;
  }
  if (cmd === "revoke-all") {
    await prisma.setting.upsert({ where: { key_locale: { key: SWITCH, locale: "" } }, create: { key: SWITCH, locale: "", value: "false" }, update: { value: "false" } });
    const revoked = (await prisma.apiToken.updateMany({ where: { kind: { not: "key" }, revokedAt: null }, data: { revokedAt: now } })).count;
    const ids = new Set(rows.map((r) => r.id));
    const expired = await expirePending(prisma, ids);
    if (ids.size) await prisma.setting.deleteMany({ where: { key: { in: [...ids].map((id) => `mcp.listSeen.${id}`) } } });
    await prisma.oAuthAccessToken.deleteMany({});
    await prisma.oAuthRefreshToken.deleteMany({});
    await prisma.oAuthCode.deleteMany({});
    await prisma.oAuthGrant.deleteMany({});
    await prisma.oAuthArm.deleteMany({}).catch(() => {});   // the table of part 2 (absent from a database still at part 1)
    await prisma.oAuthClient.deleteMany({});
    out(`OAuth is off. OAuth accesses revoked: ${revoked}. Pending requests expired: ${expired}. Applications forgotten: ${clients}. Access codes are unchanged.`);
    out("A running site reads the switch again within 15 seconds.");
    return 0;
  }
  out("Commands: status | revoke-all");
  return cmd === "help" || cmd === "--help" ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  loadEnv();
  const { openPrisma } = await import("./db-client.mjs");
  const prisma = openPrisma();
  try { process.exitCode = await oauthRevoke(process.argv.slice(2), { prisma }); }
  catch (e) { console.error("Failed:", e?.message ?? e); process.exitCode = 1; }
  finally { await prisma.$disconnect(); }
}
