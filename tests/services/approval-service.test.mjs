import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { useTestDb } from "../helpers/db.mjs";
import { accessOfKind, KINDS, people, signedIn } from "../helpers/approvalTable.mjs";

// ADR 0013, step 2: ONE DOOR to the setting "ask me first / act without asking" (personalAi/approvalService.ts), and texts that say exactly what it covers. No right changes: the
// frozen table of decisions and writes stays in ai-approval-screens.test.mjs; here the service itself is asked directly, person by person, with what it writes and what it journals.
// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const SV = await import("@/core/personalAi/approvalService").catch(() => null); // absent before the change
const S = await import("@/core/maintenance/settings");
const AP = await import("@/core/maintenance/approval");
const POL = await import("@/core/personalAi/policy");
const DIR = await import("@/core/personalAi/direct");
const { LEVEL3, ALWAYS_HUMAN } = await import("@/core/maintenance/level3Registry");
const { SITE_SETTINGS_INPUT, LOGO_SLOTS } = await import("@/core/maintenance/siteSettings");
const { setApprovalAction } = await import("../../src/app/admin/(panel)/assistants/requestsActions.ts");

const KEY = "maintenance.approval";
let U;
beforeEach(async () => { await db.reset(); U = await people(db); });
after(() => { signedIn(null); return db.close(); });

const locale = (l) => JSON.parse(fs.readFileSync(`src/locales/${l}.json`, "utf8"));
const TEXTS = { en: locale("en"), fr: locale("fr") };
const storeRaw = (value) => db.prisma.setting.upsert({ where: { key_locale: { key: KEY, locale: "" } }, create: { key: KEY, locale: "", value }, update: { value } });
const lines = (action) => db.prisma.auditLog.findMany({ where: { action }, orderBy: { createdAt: "asc" } });

/* ───────────── The service: the same answers as before ───────────── */

test("the service answers as the two server actions always did: every person x kind of access x mode x site switch, and a refusal writes neither the setting nor the journal", async () => {
  for (const kind of KINDS) for (const on of [false, true]) {
    const id = await accessOfKind(db, kind, U.coordinator, `${kind} ${on ? "b" : "a"}`);
    await POL.setPersonalPolicy({ allowDirect: on });
    const strict = !["independent", "legacy", "legacy_revoked"].includes(kind), revoked = kind.endsWith("_revoked");
    for (const who of Object.keys(U)) for (const mode of ["direct", "human"]) {
      const label = `${kind} | switch ${on} | ${who} | ${mode}`;
      const mine = who === "coordinator" && kind !== "independent" && !revoked;
      const older = kind === "legacy";
      const own = !mine ? { ok: false, reason: "missing" }
        : mode === "human" ? { ok: true }
        : older ? { ok: false, reason: "direct_old" }   // T-161: an older access never goes from "ask first" to "act" by its person
        : !strict ? { ok: true }
        : kind === "oauth" ? { ok: false, reason: "direct_oauth" }
        : on ? { ok: true } : { ok: false, reason: "direct_off" };
      const manager = revoked ? { ok: false, reason: "missing" }
        : mode === "human" ? { ok: true }
        : strict ? { ok: false, reason: "owner_chooses" }
        : who === "owner" || (who === "coordinator" && kind === "legacy") ? { ok: true } : { ok: false, reason: "raise" };
      for (const [door, expected, action, run] of [
        ["own", own, "mcp.personal.approval", () => SV.setOwnPersonalApproval(U[who].id, id, mode)],
        ["manager", manager, "mcp.maintenance.mode", () => SV.setApprovalAsManager(U[who], id, mode)],
      ]) {
        const other = mode === "direct" ? "human" : "direct";
        await S.setApprovalMode(id, other);
        const n = (await lines(action)).length;
        assert.deepEqual(await run(), expected, `${label} | ${door}`);
        assert.equal(await SV.getApprovalMode(id), expected.ok ? mode : other, `${label} | ${door}: stored`);
        // A refusal writes no setting and no journal line, except the one of an older access: it is written in plain words (T-161).
        assert.equal((await lines(action)).length, n + (expected.ok || (door === "own" && expected.reason === "direct_old") ? 1 : 0), `${label} | ${door}: journal`);
      }
    }
  }
});

test("the journal lines are the ones of before, word for word, and an unknown mode is \"ask first\"", async () => {
  await POL.setPersonalPolicy({ allowDirect: true });
  const id = await accessOfKind(db, "personal", U.coordinator, "Atelier"), old = await accessOfKind(db, "legacy", U.owner, "Nuit");
  await SV.setOwnPersonalApproval(U.coordinator.id, id, "direct");
  await SV.setOwnPersonalApproval(U.coordinator.id, id, "anything");
  signedIn(U.owner);
  await setApprovalAction(old, "direct").catch((e) => { if (!/static generation store/.test(String(e))) throw e; });
  await SV.setApprovalAsManager(U.owner, old, "anything");
  assert.deepEqual((await lines("mcp.personal.approval")).map((l) => [l.actor, l.actorKind, l.target]), [
    ["lune_douce@example.org", "person", "lune_douce: Atelier now acts without asking"], ["lune_douce@example.org", "person", "lune_douce: Atelier now asks first"]]);
  assert.deepEqual((await lines("mcp.maintenance.mode")).map((l) => [l.actor, l.actorKind, l.target]), [
    ["etoile_nord@example.org", "person", "Nuit: direct"], ["etoile_nord@example.org", "person", "Nuit: human"]]);
  assert.equal(await SV.getApprovalMode(id), "human");
});

test("the refusals of the page of an access are the words of before", async () => {
  const id = await accessOfKind(db, "personal", U.coordinator, "Atelier"), alone = await accessOfKind(db, "independent", U.owner, "Seul");
  signedIn(U.coordinator);
  await assert.rejects(async () => setApprovalAction(id, "direct"), /^Error: Only the person this access belongs to can let it act without asking, from their own account\.$/);
  await assert.rejects(async () => setApprovalAction(alone, "direct"), /^Error: Only the owner of this access, or the owner of the site, can let it act without asking\.$/);
  await assert.rejects(async () => setApprovalAction("no-such-access", "human"), /^Error: unknown access$/);
  signedIn(U.editor);
  await assert.rejects(async () => setApprovalAction(alone, "human"), undefined, "without core:mcp.tokens: stopped before the service");
});

test("fail closed: an unreadable or odd stored setting is \"ask first\" for every kind of access, in the rule the run reads too", async () => {
  await POL.setPersonalPolicy({ allowDirect: true });
  const ids = {};
  for (const kind of KINDS) ids[kind] = await accessOfKind(db, kind, U.admin, `x ${kind}`);
  const each = (v) => JSON.stringify(Object.fromEntries(Object.values(ids).map((id) => [id, v])));
  for (const raw of ["{", "", "null", "[]", '"direct"', "42", JSON.stringify(Object.values(ids)), each("DIRECT"), each(true), each(["direct"]), each({ mode: "direct" }), each("all")]) {
    await storeRaw(raw);
    for (const [kind, id] of Object.entries(ids)) {
      assert.equal(await SV.getApprovalMode(id), "human", `${kind}: ${raw.slice(0, 40)}`);
      assert.equal((await AP.approvalContext(id)).mode, "human", `${kind}: ${raw.slice(0, 40)}`);
    }
  }
  // the control: the one readable value does count, so the loop above proves something
  await storeRaw(each("direct"));
  assert.equal((await AP.approvalContext(ids.legacy)).mode, "direct");
  assert.equal((await AP.approvalContext(ids.oauth)).mode, "human", "a connection never acts alone");
  for (const none of [undefined, "", "no-such-access"]) assert.equal(await SV.getApprovalMode(none), "human");
  // an unreadable site switch is off
  await db.prisma.setting.update({ where: { key_locale: { key: "mcp.personalPolicy", locale: "" } }, data: { value: "{" } });
  assert.equal((await AP.approvalContext(ids.personal)).mode, "human");
  assert.deepEqual(await SV.setOwnPersonalApproval(U.admin.id, ids.personal, "direct"), { ok: false, reason: "direct_off" });
});

test("turning the switch off resets the strict personal accesses only; an older access and one without an owner keep acting, as before", async () => {
  await POL.setPersonalPolicy({ allowDirect: true });
  const mine = await accessOfKind(db, "personal", U.admin, "Matin"), old = await accessOfKind(db, "legacy", U.owner, "Nuit"), alone = await accessOfKind(db, "independent", U.owner, "Seul");
  for (const id of [mine, old, alone]) await S.setApprovalMode(id, "direct");
  assert.deepEqual(await DIR.turnActWithoutAskingOff(U.owner.id), { ok: true, reset: 1 });
  assert.deepEqual(await Promise.all([mine, old, alone].map(async (id) => (await AP.approvalContext(id)).mode)), ["human", "direct", "direct"]);
});

/* ───────────── Nobody goes round the door ───────────── */

test("one door: no other file of src writes the setting, names its key or imports the raw writer", () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const code = (f) => fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const files = [...walk("src"), ...walk("scripts")].filter((f) => /\.(ts|tsx|mjs|js|cjs)$/.test(f));
  assert.ok(files.length > 500);
  const holders = (re) => files.filter((f) => re.test(code(f))).map((f) => f.split(path.sep).join("/")).sort();
  const STORE = "src/core/maintenance/settings.ts", DOOR = "src/core/personalAi/approvalService.ts", RULE = "src/core/maintenance/approval.ts";
  assert.deepEqual(holders(/maintenance\.approval\b/), [STORE], "the key");
  assert.deepEqual(holders(/\bsetApprovalMode\b/), [STORE, DOOR], "the raw writer");
  assert.deepEqual(holders(/import[^;]*\bgetApprovalModes?\b[^;]*maintenance\/settings"|import[^;]*\bgetApprovalModes?\b[^;]*"\.\/settings"/), [RULE, DOOR].sort(), "reading: the service, and the rule itself");
  assert.deepEqual(holders(/import \* as \w+ from "[^"]*maintenance\/settings"|import\("[^"]*maintenance\/settings"\)/), [], "no import that hides what it takes");
  // the raw writer does not leave the service by another name
  assert.ok(!Object.keys(SV).includes("setApprovalMode"));
  assert.deepEqual(Object.keys(SV).sort(), ["askFirstForNewOwner", "getApprovalMode", "getApprovalModes", "resetPersonalApprovals", "resetPersonalApprovalsIn", "setApprovalAsManager", "setOwnPersonalApproval", "startAskingFirst"]);
  assert.deepEqual(holders(/\bsetApprovalAsManager\b/), ["src/app/admin/(panel)/assistants/requestsActions.ts", DOOR]);
  assert.deepEqual(holders(/\bresetPersonalApprovals\b/), [DOOR, "src/core/personalAi/direct.ts"].sort());
  // (step 3c) the same reset when the switch is turned on, and an access that is given an owner; the part of the store they use only takes an "act" away
  assert.deepEqual(holders(/\bresetPersonalApprovalsIn\b/), [DOOR, "src/core/personalAi/direct.ts"].sort());
  assert.deepEqual(holders(/\baskFirstForNewOwner\b/), [DOOR, "src/core/personalAi/owners.ts"].sort());
  assert.deepEqual(holders(/\baskFirstIn\b/), [STORE, DOOR]);
  // the switch goes on by one way only, the one that resets
  assert.deepEqual(holders(/\bturnAllowDirectOn\b/), ["src/core/personalAi/direct.ts", "src/core/personalAi/policy.ts"]);
  assert.deepEqual(holders(/setPersonalPolicy\(\{[^}]*allowDirect: (?!false)/), []);
  assert.deepEqual(holders(/\bstartAskingFirst\b/), ["src/core/oauth/grants.ts", DOOR].sort());
});

/* ───────────── The texts say exactly what the setting covers ───────────── */

/** Every field that `site_settings_set` accepts, in the words of Admin > Settings. A new field of the schema has no words here: the test fails until the texts name it. */
const FIELD_WORDS = {
  en: { name: ["name"], tagline: ["tagline"], presentation: ["presentation"], contactEmail: ["contact e-mail"], logos: ["logos", "browser tab icon", "share image"], animations: ["animations"], backgroundSound: ["background sound"] },
  fr: { name: ["nom"], tagline: ["accroche"], presentation: ["présentation"], contactEmail: ["courriel de contact"], logos: ["logos", "icône de l'onglet", "image de partage"], animations: ["animations"], backgroundSound: ["son de fond"] },
};
const TOOL_WORDS = { en: ["menu", "home page"], fr: ["menu", "accueil"] };
/** The texts by which someone consents to, or reads, the reach of a strict personal access. `short`: read by an assistant or in a list of tools, "logos" stands for the six slots. */
const REACH = ["actalone.help", "actalone.dialog.body", "myai.approval.confirm", "myai.approval.askHelp", "aim.approval.personalAct", "myai.fullpowers.why", "grants.risky.approval.personalDirect"];
const SHORT = ["aim.my.approval.personalDirect", "aim.my.approval.direct", "aim.my.approval.ask", "aim.my.fullPowers.personal"];

test("the consent and every text of the reach name each field of site_settings_set, the menu and the home page (FR and EN)", () => {
  assert.deepEqual([...AP.PERSONAL_DIRECT_ALLOWED].sort(), ["home_sections_set", "navigation_set", "site_settings_set"], "another tool in the white list needs its words here");
  assert.deepEqual([...LOGO_SLOTS].sort(), ["favicon", "share", "square", "squareDark", "wide", "wideDark"], "another image slot needs its words here");
  for (const l of ["en", "fr"]) {
    assert.deepEqual(Object.keys(FIELD_WORDS[l]).sort(), Object.keys(SITE_SETTINGS_INPUT.properties).sort(), "a field of site_settings_set has no words");
    for (const k of [...REACH, ...SHORT, "aim.tool.site_settings_set", "aim.setup.help"]) {
      const text = TEXTS[l][k].toLowerCase();
      const words = Object.values(FIELD_WORDS[l]).flatMap((w) => (REACH.includes(k) ? w : w.slice(0, 1)));
      for (const w of [...words, ...(k === "aim.tool.site_settings_set" || k === "aim.setup.help" ? [] : TOOL_WORDS[l])]) assert.ok(text.includes(w), `${l} ${k}: "${w}" is missing`);
    }
  }
});

/** The texts by which someone CONSENTS to an access acting without asking, and what each says about the contact e-mail. ADR 0013, lock 1: the field is named AND said to be the public address. */
const CONSENT = ["actalone.dialog.body", "myai.approval.confirm", "aim.approval.directConfirm"];
const PUBLIC_ADDRESS = { en: /contact e-mail is the public address of the site\. [^\n]*privacy page[^\n]*llms\.txt/, fr: /courriel de contact est l'adresse publique du site\. [^\n]*page de confidentialité[^\n]*llms\.txt/ };
const ALL_PUBLIC = { en: /All of this is public: visitors see it on the site\./, fr: /Tout ceci est public : les personnes qui visitent le site le voient\./ };

test("the consent says the contact e-mail is the PUBLIC address of the site, where it is shown, in FR and EN (ADR 0013, lock 1)", () => {
  for (const l of ["en", "fr"]) {
    for (const k of CONSENT) {
      assert.match(TEXTS[l][k], PUBLIC_ADDRESS[l], `${l} ${k}: the contact e-mail is not said to be the public address, with where it is shown`);
      // the line sits right after the list it comments on, never before the name of the field
      assert.ok(TEXTS[l][k].indexOf(FIELD_WORDS[l].contactEmail[0]) < TEXTS[l][k].search(PUBLIC_ADDRESS[l]), `${l} ${k}: order`);
    }
    // every field of the two switch and personal dialogs is shown to the public: one sentence for all of them
    for (const k of ["actalone.dialog.body", "myai.approval.confirm"]) assert.match(TEXTS[l][k], ALL_PUBLIC[l], `${l} ${k}`);
    // the older-access confirmation also lists updates, uninstalls and deletions: it never says that "all" of it is public
    assert.doesNotMatch(TEXTS[l]["aim.approval.directConfirm"], ALL_PUBLIC[l]);
  }
  // the parity of the lines: the same number of lines and bullets in both languages
  for (const k of CONSENT) assert.deepEqual(TEXTS.en[k].split("\n").map((x) => x.startsWith("•")), TEXTS.fr[k].split("\n").map((x) => x.startsWith("•")), k);
});

test("what the consent announces is what the code does: the privacy page, llms.txt and the module brand read the contact e-mail; nothing else shows it to the public", () => {
  const src = (f) => fs.readFileSync(f, "utf8");
  assert.match(src("src/app/(site)/privacy/page.tsx"), /contactEmail: config\.contactEmail/);
  assert.match(src("src/core/privacy.ts"), /privacy\.whoContact/);
  assert.match(src("src/core/llms.ts"), /config\.contactEmail/);
  assert.match(src("src/core/brand.ts"), /contactEmail: config\.contactEmail/);
  assert.match(src("src/core/services/mail.ts"), /site\.contactEmail/);
  // the only readers of the setting in the core: a new place that shows it must be listed in the texts first
  const readers = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.(ts|tsx)$/.test(e.name) && /\bcontactEmail\b|site\.contactEmail/.test(src(f))) readers.push(f.split(path.sep).join("/")); } };
  walk("src");
  assert.deepEqual(readers.filter((f) => !f.startsWith("src/app/admin/")).sort(), ["src/app/(site)/privacy/page.tsx", "src/core/brand.ts", "src/core/llms.ts", "src/core/maintenance/content/scan.ts", "src/core/maintenance/siteSettings.ts", "src/core/modules/coreSections.ts", "src/core/modules/types.ts", "src/core/privacy.ts", "src/core/services/mail.ts", "src/core/settings.ts"].sort(), "a file now reads the contact e-mail: say in the consent if it shows it to the public");
});

/** Every level 3 action that an older access, or one without an owner, runs alone when it is set to act. A new action has no words: the test fails until the texts name it. */
const ACTION_WORDS = {
  core_update: [/updates? (of )?the site|site and (the |of )?modules/i, /jour (le|du) site/i], module_update: [/and (the |of )?modules/i, /et (les|des) modules/i], modules_update_all: [/and (the |of )?modules/i, /et (les|des) modules/i],
  module_uninstall: [/uninstall/i, /désinstall/i], skin_remove: [/skin/i, /skin/i], skin_activate: [/skin/i, /skin/i], skin_customize: [/skin/i, /skin/i],
  skin_set_options: [/colors/i, /couleurs/i], font_set: [/fonts/i, /polices/i], entry_publish: [/publish/i, /publi/i], entry_unpublish: [/publish/i, /publi/i],
  entry_delete: [/delet/i, /suppr/i], overlay_rule_delete: [/delet/i, /suppr/i], site_settings_set: [/site settings|tagline/i, /réglages du site|accroche/i],
  navigation_set: [/menu/i, /menu/i], home_sections_set: [/home page/i, /page d'accueil/i], module_admin_action: [/actions of modules/i, /actions (d'administration )?des modules/i],
};

test("the page of an older access set to act says its exact reach: its 17 actions, what still waits, and that the site switch does not stop it", () => {
  const alone = LEVEL3.map((d) => d.name).filter((a) => !AP.alwaysAsksFirst(a, false));
  assert.equal(alone.length, 17);
  assert.deepEqual(alone.sort(), Object.keys(ACTION_WORDS).sort(), "an action that runs alone has no words");
  for (const [i, l] of ["en", "fr"].entries()) {
    const d = TEXTS[l];
    for (const k of ["aim.approval.actHelp", "aim.approval.directConfirm"]) for (const a of alone) assert.match(d[k], ACTION_WORDS[a][i], `${l} ${k}: ${a}`);
    assert.ok(d["aim.approval.actHelp"].includes(d["actalone.label"]), `${l}: names the switch by its own label`);
    assert.match(d["aim.approval.actHelp"], [/does not stop this access/, /n'arrête pas cet accès/][i]);
    for (const w of [["skin", "module", "copy", "updating a skin"], ["skin", "module", "exemplaire", "Mettre à jour un skin"]][i]) assert.ok(d["aim.approval.installNote"].includes(w), `${l} installNote: ${w}`);
  }
  assert.deepEqual([...ALWAYS_HUMAN].sort(), ["instance_add", "module_install", "skin_install", "skin_update", "skins_update_all"], "installNote names these");
});

test("the switch promises nothing it does not do: on or off, an older access or one without an owner set to act is said to act, as the rule decides", async () => {
  const old = await accessOfKind(db, "legacy", U.owner, "Nuit"), alone = await accessOfKind(db, "independent", U.owner, "Seul"), mine = await accessOfKind(db, "personal", U.admin, "Matin"), oauth = await accessOfKind(db, "oauth", U.admin, "oauthone");
  for (const id of [old, alone, mine, oauth]) await S.setApprovalMode(id, "direct");
  const acts = async (id) => (await AP.approvalContext(id)).mode === "direct";
  for (const on of [true, false]) {
    await POL.setPersonalPolicy({ allowDirect: on });
    assert.deepEqual([await acts(old), await acts(alone), await acts(mine), await acts(oauth)], [true, true, on, false], `switch ${on}`);
  }
  const { en, fr } = TEXTS;
  for (const [d, says] of [[en, { all: /every assistant|all assistants|each assistant/i, exception: /older access or one without an owner, set to act, still acts/, help: [/older access and an access without an owner do not follow this switch/, /update, uninstall, delete and publish without asking, even with the switch off/, /connection without an access code always asks first/, /When off, every request of these accesses waits/], scope: /personal accesses/i }],
    [fr, { all: /chaque assistant|tous les assistants/i, exception: /ancien accès ou un accès sans propriétaire, réglé sur « agir », agit toujours/, help: [/ancien accès et un accès sans propriétaire ne suivent pas cet interrupteur/, /mettent à jour, désinstallent, suppriment et publient sans demander, même interrupteur éteint/, /connexion sans code d'accès demande toujours d'abord/, /Éteint : toutes les demandes de ces accès attendent/], scope: /accès personnels/i }]]) {
    for (const k of ["actalone.label", "actalone.dialog.title", "actalone.done.off", "actalone.off.state", "myai.approval.err.off"]) assert.match(d[k], says.scope, k);
    for (const k of Object.keys(d).filter((x) => x.startsWith("actalone."))) assert.doesNotMatch(d[k], says.all, k);
    assert.match(d["actalone.done.off"], says.exception);
    for (const re of says.help) assert.match(d["actalone.help"], re);
  }
});

test("what an assistant reads of its own setting is true for its kind of access", async () => {
  const src = fs.readFileSync("src/core/maintenance/myAccess.ts", "utf8");
  assert.match(src, /approval !== "direct" \? "aim\.my\.approval\.ask" : isStrictPersonal\(token\) \? "aim\.my\.approval\.personalDirect" : "aim\.my\.approval\.direct"/);
  assert.match(TEXTS.en["aim.my.approval.personalDirect"], /Any other request \(update, uninstall, deletion, publishing, look, module action\) waits for approval/);
  assert.match(TEXTS.fr["aim.my.approval.personalDirect"], /Toute autre demande \(.*\) attend un accord/);
});

test("the texts keep the rules of the admin: same variables in both languages, sentences of 20 words at most, no jargon, no reassurance, neutral", () => {
  const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
  const keys = [...REACH, ...CONSENT, "actalone.label", "actalone.dialog.title", "actalone.done.on", "actalone.done.off", "aim.approval.directConfirm", "aim.approval.actHelp", "aim.approval.installNote", "myai.approval.group", "myai.approval.actHelp", "myai.approval.installNote", "myai.approval.err.off", ...SHORT];
  for (const k of keys) {
    assert.ok(TEXTS.en[k] && TEXTS.fr[k] && TEXTS.en[k] !== TEXTS.fr[k], k);
    assert.equal(vars(TEXTS.en[k]), vars(TEXTS.fr[k]), k);
    if (SHORT.includes(k)) continue; // read by an assistant, not on a screen
    for (const [l, d] of Object.entries(TEXTS)) {
      // a list line is one sentence
      for (const sentence of d[k].split(/(?<=[.?])\s+|\n/)) assert.ok(sentence.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length <= 20, `${l} ${k}: "${sentence}"`);
      assert.doesNotMatch(d[k].replace(/\{\w+\}/g, ""), /!|\btoken\b|\bjeton\b|\bclé\b|\bAPI\b|\bOAuth\b|veuillez|please|don't worry|ne vous inquiétez|rien n'est perdu|normalement|normally|en principe|prévenu\b/i, `${l} ${k}`);
    }
  }
  for (const d of Object.values(TEXTS)) for (const k of ["actalone.label", "myai.approval.group"]) assert.ok(d[k].length <= 60 && !/[:.]$/.test(d[k]), k);
});

test("T-161: an older access that already acts is not touched by the door of its person, one that asks first cannot be moved to act, and the refusal is in the journal in plain words", async () => {
  const id = await accessOfKind(db, "legacy", U.coordinator, "Atelier ancien");
  await POL.setPersonalPolicy({ allowDirect: true });
  const text = async () => (await lines("mcp.personal.approval")).map((l) => `${l.target}`);
  // asks first: refused, nothing written, one line
  await S.setApprovalMode(id, "human");
  const before = (await text()).length;
  assert.deepEqual(await SV.setOwnPersonalApproval(U.coordinator.id, id, "direct"), { ok: false, reason: "direct_old" });
  assert.equal(await SV.getApprovalMode(id), "human");
  const after = await text();
  assert.equal(after.length, before + 1);
  assert.match(after.at(-1), /Atelier ancien is an older access: it cannot be set to act without asking/);
  // already acts: nothing is taken away, nothing is written, no line
  await S.setApprovalMode(id, "direct");
  assert.deepEqual(await SV.setOwnPersonalApproval(U.coordinator.id, id, "direct"), { ok: true });
  assert.equal(await SV.getApprovalMode(id), "direct");
  assert.equal((await text()).length, before + 1);
  // and "ask first" still works for it, as before
  assert.deepEqual(await SV.setOwnPersonalApproval(U.coordinator.id, id, "human"), { ok: true });
  assert.equal(await SV.getApprovalMode(id), "human");
});
