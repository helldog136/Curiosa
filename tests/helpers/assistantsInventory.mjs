// What the area "AI assistants" offers, person by person: every link, button, column and text of each view, read from the REAL pages (real gate, real database).
// tests/fixtures/assistants-inventory.json is this inventory computed on dev aa2e9a88, when the four views were tabs of one page (`?tab=`) and the list of the accesses
// was drawn twice ("By person" and "Who decides for each Maintenance assistant?"). The tests compare it with today's pages: something may move, nothing may get lost, and
// nobody may see more. To compute it elsewhere: call `assistantsInventory(db)` on a checkout of that commit.
import fs from "node:fs";
import { renderToReadableStream } from "react-dom/server";
import { accessOfKind, people, signedIn } from "./approvalTable.mjs";

const PANEL = "src/app/admin/(panel)/assistants";
export const OLD_TABS = ["access", "owners", "requests", "history"];
export const NEW_VIEWS = { list: "page.tsx", requests: "requests/page.tsx", history: "history/page.tsx", settings: "settings/page.tsx" };
const isNew = () => fs.existsSync(`${PANEL}/requests/page.tsx`);

/** Renders a tree that contains async server components (the real page parts). */
export async function renderAsync(element) {
  const stream = await renderToReadableStream(element, { onError: () => {} });
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "");
}

/** The HTML of a view, or `{ to }` when the page sends the person elsewhere (a refusal, a redirection). */
export async function open(file, query = {}, params) {
  const { default: Page } = await import(`../../${PANEL}/${file}`);
  try {
    const element = await Page({ searchParams: Promise.resolve(query), ...(params ? { params: Promise.resolve(params) } : {}) });
    return { html: await renderAsync(element) };
  } catch (e) {
    // The stub of next/navigation throws `NEXT_REDIRECT <url>` and `NEXT_NOT_FOUND`.
    if (!String(e?.message).startsWith("NEXT_")) throw e;
    return { to: e.url ?? e.message };
  }
}

/** Everything the area can hold: one access of each kind, one paused, one of a person who lost the right, one that only writes content, one removed, one ended connection, requests. */
export async function seedAssistants(db, U0) {
  const S = await import("@/core/maintenance/settings");
  const T = await import("@/core/services/mcp/tokens");
  const POL = await import("@/core/personalAi/policy");
  const Roles = await import("@/core/auth/roles");
  const { columnsOf } = await import("@/core/auth/rights");
  const { createRequest, denyRequest } = await import("@/core/maintenance/requests");
  const U = U0 ?? await people(db);
  const withRole = async (name, right) => {
    const u = await db.prisma.user.create({ data: { email: `${name}@example.org`, name, passwordHash: "x", ...columnsOf("editor") } });
    const role = await Roles.createRole(U.owner.id, { name: `Only ${right}`, description: "", rights: [right] });
    if (!role.ok) throw new Error(role.reason);
    await Roles.setUserRoles(U.owner.id, u.id, [role.id]);
    return db.prisma.user.findUnique({ where: { id: u.id } });
  };
  U.oneRight = await withRole("vent_leger", "core:entries.edit");
  U.holder = await withRole("brume_claire", "core:ai.personal");
  await POL.setPersonalPolicy({ allowDirect: true });
  const id = {
    matin: await accessOfKind(db, "personal", U.owner, "Matin"),
    atelier: await accessOfKind(db, "personal", U.coordinator, "Atelier"),
    pouvoirs: await accessOfKind(db, "personal_full_powers", U.owner, "Pouvoirs"),
    nuit: await accessOfKind(db, "legacy", U.owner, "Nuit"),
    seul: await accessOfKind(db, "independent", U.owner, "Seul"),
    connexion: await accessOfKind(db, "oauth", U.owner, "oauthone"),
    fini: await accessOfKind(db, "oauth", U.coordinator, "ended"),
    pause: await accessOfKind(db, "personal", U.holder, "Pause"),
    perdu: await accessOfKind(db, "personal", U.admin, "Perdu"),
    retire: await accessOfKind(db, "personal_revoked", U.owner, "Jadis"),
  };
  id.contenu = await T.findTokenId(await T.createToken("Contenu seul", "write", U.owner.email, { ownerId: U.owner.id, categoryLevels: { content: "prepare" } }));
  id.veille = await T.findTokenId(await T.createToken("Veille", "write", U.owner.email, { ownerId: U.owner.id, categoryLevels: { upkeep: "read" } }));
  await db.prisma.apiToken.update({ where: { id: id.pause }, data: { pausedAt: new Date() } });
  await db.prisma.apiToken.update({ where: { id: id.fini }, data: { name: "Connexion finie" } });
  await db.prisma.oAuthGrant.updateMany({ where: { apiTokenId: id.fini }, data: { absoluteExpiresAt: new Date(Date.now() - 1000) } });
  await db.prisma.user.update({ where: { id: U.admin.id }, data: { personalAi: "deny" } });
  await S.setApprovalMode(id.nuit, "direct");
  await S.setApprovalMode(id.atelier, "direct");
  await createRequest({ action: "core_update", plan: { from: "0.1.14", to: "0.1.15" }, tokenId: id.matin, tokenName: "Matin", ownerId: U.owner.id });
  const done = await createRequest({ action: "core_update", plan: { from: "0.1.13", to: "0.1.14" }, tokenId: id.nuit, tokenName: "Nuit" });
  await denyRequest(done.request.id);
  return { U, id };
}

const decode = (s) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;|\u00a0/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const plain = (html) => decode(html.replace(/<(style|script|template)[^]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " "));
const all = (html, re, f) => [...new Set([...html.matchAll(re)].map(f).filter(Boolean))].sort();

/** Links (name and address), buttons (accessible name), columns, headings and texts of a view. Identifiers and dates are replaced: the inventory is the same at every run. */
export function inventoryOf(page, ids = {}) {
  const html = page.replace(/<li class="space-y-0\.5[^]*?<\/li>/g, ""); // the list of every action of the modules (advanced mode): data of the catalogue, not of this area
  const names = Object.entries(ids).map(([k, v]) => [v, `<${k}>`]);
  const stable = (s) => names.reduce((a, [v, k]) => a.split(v).join(k), s).replace(/\d{1,2}\/\d{1,2}\/\d{4}(, \d{1,2}:\d{2}:\d{2} [AP]M)?/g, "<date>");
  const attr = (tag, name) => decode(tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] ?? "");
  return {
    headings: all(html, /<h([123])[^>]*>([^]*?)<\/h\1>/g, (m) => plain(m[2])),
    links: all(html, /<a\b([^>]*)>([^]*?)<\/a>/g, (m) => stable(`${plain(m[2])} -> ${attr(m[1], "href")}`)),
    buttons: all(html, /<(button|summary)\b([^>]*)>([^]*?)<\/\1>/g, (m) => stable(attr(m[2], "aria-label") || plain(m[3]))),
    fields: all(html, /<(input|select|textarea)\b([^>]*)>/g, (m) => attr(m[2], "name") || attr(m[2], "placeholder")),
    columns: all(html, /<th[^>]*>([^]*?)<\/th>/g, (m) => plain(m[1])),
    texts: all(html.replace(/<(style|script|template)[^]*?<\/\1>/g, " "), />([^<>]+)</g, (m) => { const s = stable(decode(m[1])); return /\p{L}{2}/u.test(s) ? s : ""; }),
    tips: all(html, /<[a-z]+\b[^>]*\btitle="([^"]*)"/g, (m) => stable(decode(m[1]))),
  };
}

export const WHO = ["owner", "ownerAdvanced", "coordinator", "admin", "editor", "oneRight", "holder"];

/** Person by person, view by view: the inventory, or where the page sends the person. `empty`: the owner of a site with no assistant yet; `ownerAdvanced`: the owner in advanced mode. */
export async function assistantsInventory(db) {
  const views = isNew() ? Object.entries(NEW_VIEWS).map(([v, f]) => [v, f, {}]) : OLD_TABS.map((tab) => [tab, "page.tsx", { tab }]);
  const read = async (userId, ids) => {
    signedIn(await db.prisma.user.findUnique({ where: { id: userId } }));
    const seen = {};
    for (const [view, file, query] of views) {
      const r = await open(file, query);
      seen[view] = r.html === undefined ? { refused: r.to } : inventoryOf(r.html, ids);
    }
    return seen;
  };
  const everyone = await people(db);
  const out = { empty: await read(everyone.owner.id) };
  const { U, id } = await seedAssistants(db, everyone);
  for (const who of WHO) {
    if (who === "ownerAdvanced") await db.prisma.user.update({ where: { id: U.owner.id }, data: { advanced: true } });
    out[who] = await read((U[who] ?? U.owner).id, id);
    if (who === "ownerAdvanced") await db.prisma.user.update({ where: { id: U.owner.id }, data: { advanced: false } });
  }
  signedIn(null);
  return out;
}
