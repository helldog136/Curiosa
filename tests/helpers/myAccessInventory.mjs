import { renderToStaticMarkup } from "react-dom/server";
import { accessOfKind, people } from "./approvalTable.mjs";

// What « My account › My AI accesses » offers, person by person and access by access: every control of the card with its accessible name and destination. The kinds of access, the
// people and the two positions of the site switch are the whole matrix. tests/fixtures/my-accesses-before.json is this inventory computed on dev aa2e9a88 (0.67.0, before the state of an
// older access was shown). To compute it elsewhere: call `myAccessInventory(db)` on a checkout of that commit.
const { MyAccessesCard } = await import("../../src/app/admin/(panel)/account/MyAccessesCard.tsx");
const { getAdminTranslator } = await import("@/core/i18n/request");

const plain = (s) => s.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
export const cardOf = async (user, locale = "en") => renderToStaticMarkup(await MyAccessesCard({ t: (await getAdminTranslator(locale)).t, userId: user.id, locale }));
export const rowOf = (html, name) => (html.match(/<li[^>]*data-testid="my-access-row"[^]*?<\/li>/g) ?? []).find((r) => plain(r).includes(name));

/** `tag | accessible name | destination or state` of each control, in the order of the page; access ids are replaced by « ID ». */
export function controlsOf(html) {
  const attr = (tag, name) => tag.match(new RegExp(` ${name}="([^"]*)"`))?.[1];
  return [...html.matchAll(/<(a|button|summary|select|input)\b([^>]*)>(?:([^]*?)<\/\1>)?/g)].map(([, tag, attrs, inner = ""]) => {
    const name = attr(attrs, "aria-label") ?? (tag === "select" || tag === "input" ? attr(attrs, "name") : plain(inner));
    const more = tag === "a" ? attr(attrs, "href") : tag === "select" ? [...inner.matchAll(/value="(\w+)"/g)].map((m) => m[1]).join(",") : attr(attrs, "role") ? `${attr(attrs, "role")} ${attr(attrs, "aria-checked")}` : "";
    return `${tag} | ${plain(name ?? "")} | ${more ?? ""}`.replace(/c[a-z0-9]{24}/g, "ID");
  });
}

export async function myAccessInventory(db) {
  const POL = await import("@/core/personalAi/policy");
  const S = await import("@/core/maintenance/settings");
  const Roles = await import("@/core/auth/roles");
  const U = await people(db);
  const { columnsOf } = await import("@/core/auth/rights");
  const mk = (name) => db.prisma.user.create({ data: { email: `${name}@example.org`, name, passwordHash: "x", ...columnsOf("editor") } });
  const oneRight = async (person, right) => {
    const role = await Roles.createRole(U.owner.id, { name: `Only ${right}`, description: "", rights: [right] });
    await Roles.setUserRoles(U.owner.id, person.id, [role.id]);
    return person;
  };
  const allowedEditor = await mk("allowed"), lost = await mk("lost");
  for (const p of [allowedEditor, lost]) await POL.setPersonOverride(p.id, "allow");
  const persons = { owner: U.owner, coordinator: U.coordinator, admin: U.admin, editor: U.editor, "editor allowed": allowedEditor, "only core:ai.personal": await oneRight(await mk("onlyai"), "core:ai.personal"), "only core:entries.edit": await oneRight(await mk("onlyentries"), "core:entries.edit"), "lost the right": lost };
  // Nobody holds the independent access: it belongs to no one, so no account page shows it.
  await S.setApprovalMode(await accessOfKind(db, "independent", U.owner, "Independent acts"), "direct");
  const holders = Object.entries(persons).filter(([who]) => who !== "editor" && who !== "only core:entries.edit");
  const n = { i: 0 };
  for (const [, person] of holders) {
    for (const kind of ["legacy", "personal"]) for (const mode of ["human", "direct"]) for (const paused of [false, true]) {
      const id = await accessOfKind(db, kind, person, `${kind} ${mode}${paused ? " paused" : ""}`);
      await S.setApprovalMode(id, mode);
      if (paused) await db.prisma.apiToken.update({ where: { id }, data: { pausedAt: new Date() } });
    }
    await accessOfKind(db, "oauth", person, `oauth${n.i++}`);
  }
  await POL.setPersonOverride(lost.id, "deny");
  const out = {};
  for (const allowDirect of [false, true]) {
    await POL.setPersonalPolicy({ allowDirect });
    for (const [who, person] of Object.entries(persons)) {
      const html = await cardOf(person);
      const cell = (out[`${who} | switch ${allowDirect ? "on" : "off"}`] = { rows: {}, around: controlsOf(html.replace(/<li[^>]*data-testid="my-access-row"[^]*?<\/li>/g, "")) });
      for (const row of html.match(/<li[^>]*data-testid="my-access-row"[^]*?<\/li>/g) ?? []) cell.rows[plain(row.match(/data-testid="my-access-name"[^>]*>([^<]*)/)[1]).replace(/oauth\d/, "oauth")] = { state: row.match(/data-state="(\w+)"/)[1], controls: controlsOf(row) };
    }
  }
  return out;
}
