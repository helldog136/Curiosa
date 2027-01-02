// SETTINGS > E-MAIL, read as a person who sets it up for the first time: what a failed test says, what a refused field says, what each field shows.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { useTestDb } from "../helpers/db.mjs";

const db = await useTestDb();
const M = await import("@/core/services/mail");
beforeEach(() => db.reset());
after(() => { M.setMailTransportFactory(); return db.close(); });

const actions = fs.readFileSync("src/app/admin/(panel)/settings/mail-actions.ts", "utf8");
const service = fs.readFileSync("src/core/services/mail.ts", "utf8");
const page = fs.readFileSync("src/app/admin/(panel)/settings/MailSection.tsx", "utf8");
const settingsPage = fs.readFileSync("src/app/admin/(panel)/settings/page.tsx", "utf8");
const dict = Object.fromEntries(["en", "fr"].map((l) => [l, JSON.parse(fs.readFileSync(`src/locales/${l}.json`, "utf8"))]));

test("a failed test e-mail names its cause: the service answers the word, the action maps each word to its own sentence", async () => {
  await M.saveMailConfig({ host: "smtp.example.com", port: 587, secure: false, user: "u", pass: "p", from: "Mon site <contact@example.org>" });
  const failWith = (error) => M.setMailTransportFactory(() => ({ sendMail: async () => { throw Object.assign(new Error("secret server text"), error); } }));
  const cause = async () => { const r = await M.sendCoreMail({ to: "a@example.org", subject: "s", text: "t" }, "notice"); assert.equal(r.ok, false); return r.cause; };
  failWith({ code: "EAUTH", responseCode: 535 }); assert.equal(await cause(), "login");
  failWith({ code: "ECONNREFUSED" }); assert.equal(await cause(), "unreachable");
  failWith({ code: "EENVELOPE", responseCode: 550 }); assert.equal(await cause(), "refused");
  failWith({}); assert.equal(await cause(), "unknown");
  // The action turns each word into a different sentence (never the server's own text), in both languages.
  const keys = ["settings.mailTestFailLogin", "settings.mailTestFailUnreachable", "settings.mailTestFailRefused", "settings.mailTestFail", "settings.mailTestFailRate"];
  for (const k of keys) { assert.ok(service.includes(`"${k}"`), k); assert.notEqual(dict.fr[k], dict.en[k], k); }
  assert.equal(new Set(keys.map((k) => dict.en[k])).size, keys.length, "five different sentences");
  assert.doesNotMatch(actions, /mailCause|\.message/, "the server's text is never shown");
});

test("a refused field is written under its field, above the example line", () => {
  assert.match(actions, /errors\.mailHost = t\("settings\.mailHostError"\)/);
  assert.match(actions, /errors\.mailFrom = t\("settings\.mailFromError"\)/);
  assert.doesNotMatch(actions, /settings\.mailInvalid/, "no more one banner for two fields");
  for (const l of ["en", "fr"]) {
    // The example is the line written right under the field (said once: the error does not repeat it).
    assert.match(dict[l]["settings.mailHostExample"], /smtp\.example\.com/);
    assert.doesNotMatch(dict[l]["settings.mailHostError"], /example/);
    assert.doesNotMatch(dict[l]["settings.mailFromError"], /example/);
    assert.equal(dict[l]["settings.mailInvalid"], undefined);
  }
});

test("every free field has an example; the saved password is never an unexplained empty field", () => {
  for (const f of ["mailHost", "mailUser", "mailFrom"]) assert.match(page, new RegExp(`name="${f}"[^>]*(example|help)=`), f);
  assert.match(page, /name="mailUser"[^>]*example=\{t\("settings\.mailUserExample"\)\}/);
  assert.match(page, /name="mailPass"[^>]*help=\{mail\?\.pass \? t\("settings\.mailPassHelp"\) : undefined\}[^>]*placeholder=\{mail\?\.pass \? "••••••••" : undefined\}/, "the keep-the-current-one line and the dots exist only when a password is saved");
  for (const l of ["en", "fr"]) for (const k of ["settings.mailHostExample", "settings.mailUserExample"]) assert.match(dict[l][k], /example\./, k);
});

test("the e-mail tab writes \"e-mail\" the same way everywhere in English", () => {
  for (const [k, v] of Object.entries(dict.en)) if (/^settings\.mail/.test(k)) assert.doesNotMatch(v.replace(/\{\w+\}/g, ""), /(?<![-\w])email(?![-\w])/i, `${k}: ${v}`);
});

// ── The state in the person's words: Configured / Degraded / Not configured ─────────────────────────────────────────────────────────────────

const setUp = () => M.saveMailConfig({ host: "smtp.example.com", port: 587, secure: false, user: "u", pass: "p", from: "Mon site <contact@example.org>" });

test("state: not configured without a server; configured with one; degraded only while the last test failed", async () => {
  assert.equal(M.mailState(false, null), "notConfigured");
  assert.equal(M.mailState(false, { ok: false, cause: "login", at: 1 }), "notConfigured", "a stale failure never turns a missing server into degraded");
  assert.equal(M.mailState(true, null), "configured");
  assert.equal(M.mailState(true, { ok: true, at: 1 }), "configured");
  assert.equal(M.mailState(true, { ok: false, cause: "unreachable", at: 1 }), "degraded");
});

test("the last test is remembered in ONE setting: a failure makes it degraded, the next success brings configured back, saving the server forgets it", async () => {
  await setUp();
  assert.equal(await M.getMailTest(), null);
  await M.recordMailTest({ ok: false, cause: "login" }, 1000);
  assert.deepEqual(await M.getMailTest(), { ok: false, cause: "login", at: 1000 });
  assert.equal(M.mailState(await M.isMailConfigured(), await M.getMailTest()), "degraded");
  await M.recordMailTest({ ok: true }, 2000);
  assert.deepEqual(await M.getMailTest(), { ok: true, at: 2000 });
  assert.equal(M.mailState(await M.isMailConfigured(), await M.getMailTest()), "configured", "a successful test replaces the failure");
  await M.recordMailTest({ ok: false, cause: "refused" }, 3000);
  await setUp();
  assert.equal(await M.getMailTest(), null, "new settings: the old answer is about the old ones");
  assert.equal(M.mailState(await M.isMailConfigured(), await M.getMailTest()), "configured", "settings changed: no more degraded");
});

test("an unreadable or unknown stored answer is ignored (never a wrong state); a real send by a module never writes it", async () => {
  await setUp();
  const { setSetting } = await import("@/core/settings");
  for (const bad of ["x", 3, { ok: false, cause: "boom", at: 1 }, { ok: false, at: 1 }, { ok: true }, null]) { await setSetting(M.LAST_TEST_KEY, bad); assert.equal(await M.getMailTest(), null, JSON.stringify(bad)); }
  M.setMailTransportFactory(() => ({ sendMail: async () => { throw Object.assign(new Error("x"), { code: "EAUTH" }); } }));
  await M.sendMail({ to: "a@example.org", subject: "s", text: "t" }, "some-module");
  assert.equal(await M.getMailTest(), null, "only the test button records");
});

test("the page: one card with the state, the summary, one Edit button that opens the window; the fields live in the window, the first set-up keeps them inline", () => {
  assert.match(page, /data-testid="mail-card"/);
  assert.match(page, /<Badge tone=\{STATE_TONE\[state\]\}/);
  assert.match(page, /DialogLink href=\{MAIL_EDIT_HREF\}/);
  assert.equal((page.match(/DialogLink href/g) ?? []).length, 1, "ONE edit button");
  assert.match(settingsPage, /<ActionForm action=\{saveMail\} floating=/, "first set-up: inline form");
  assert.match(settingsPage, /<AccountDialog [^>]*closeHref=\{MAIL_CLOSE_HREF\}[\s\S]*action=\{saveMail\}/, "configured: the same save in the window");
  assert.match(settingsPage, /\(await searchParams\)\?\.edit === "mail"/);
  assert.doesNotMatch(page, /settings\.mailStatus/, "no sentence that says all is well");
});

test("the test e-mail has its own hourly allowance: repeating it never uses up the share of a security message", async () => {
  await setUp();
  M.resetMailLimits();
  const outbox = [];
  M.setMailTransportFactory(() => ({ sendMail: async (m) => { outbox.push(m); } }));
  const mail = { to: "a@example.org", subject: "s", text: "t" };
  for (let i = 0; i < 10; i++) assert.equal((await M.sendCoreMail(mail, "test")).ok, true, `test ${i + 1}`);
  const eleventh = await M.sendCoreMail(mail, "test");
  assert.deepEqual([eleventh.ok, eleventh.reason], [false, "rate_limited"], "the 11th test of the hour is refused");
  // The security kinds are untouched: their own per-kind allowance (30) and the shared core allowance (60) are still whole.
  for (let i = 0; i < 30; i++) assert.equal((await M.sendCoreMail(mail, "reset")).ok, true, `reset ${i + 1}`);
  for (let i = 0; i < 29; i++) assert.equal((await M.sendCoreMail(mail, "notice")).ok, true, `notice ${i + 1}`);
  assert.equal((await M.sendCoreMail(mail, "onboarding")).ok, true, "all 60 security messages were possible after 10 tests");
  assert.equal((await M.sendCoreMail(mail, "notice")).ok, false, "the shared core cap (60) still holds for them");
  assert.match(fs.readFileSync("src/app/admin/(panel)/settings/mail-actions.ts", "utf8"), /\}, "test"\);/, "the button uses the test kind");
});

test("a failed test is said ONCE: the button says it failed, the card says why (never the same sentence twice)", () => {
  assert.match(actions, /await recordMailTestFor\(sentWith, \{ ok: false, cause \}\);[\s\S]*return \{ error: t\("settings\.mailTestFailed"\) \}/, "recorded failure: short word on the button");
  assert.match(actions, /cause === "rate_limited"\) return \{ error: t\(MAIL_TEST_FAIL_KEY\.rate_limited\) \}/, "not recorded (limit): the sentence stays on the button, the card shows nothing");
  for (const l of ["en", "fr"]) for (const k of ["login", "unreachable", "refused"]) assert.notEqual(dict[l]["settings.mailTestFailed"], dict[l][`settings.mailTestFail${k[0].toUpperCase()}${k.slice(1)}`]);
  assert.match(page, /MAIL_TEST_FAIL_KEY\[degraded\.cause\]/, "the card carries the reason");
});

test("the line under a form with several wrong fields does not count them", () => {
  for (const l of ["en", "fr"]) assert.doesNotMatch(dict[l]["progress.fixFields"], /\b(un|one|a)\b/i, l);
});

test("a successful test is recorded: the next card reads Configured again (the action writes the success before answering)", () => {
  assert.match(actions, /if \(result\.ok\) \{\s*await recordMailTestFor\(sentWith, \{ ok: true \}\);\s*revalidatePath\(SETTINGS_HREF\);\s*return \{ ok: t\("settings\.mailTestOk"/, "success: recorded, page refreshed, then the answer");
  // And what is recorded does bring the page back: a success replaces the failure that made it degraded (the same two calls the action makes).
  return (async () => {
    await setUp();
    await M.recordMailTest({ ok: false, cause: "login" }, 1);
    assert.equal(M.mailState(true, await M.getMailTest()), "degraded");
    await M.recordMailTest({ ok: true }, 2);
    assert.equal(M.mailState(true, await M.getMailTest()), "configured");
  })();
});

test("a test answered after the settings were saved is not recorded (its answer is about the old settings)", async () => {
  await setUp();
  const sentWith = await M.getMailConfig();
  // The settings change while the test is on its way: saving erased the former answer…
  await M.saveMailConfig({ host: "other.example.com", port: 587, secure: false, user: "u", pass: "p", from: "Mon site <contact@example.org>" });
  // …and the late answer must not come back.
  assert.equal(await M.recordMailTestFor(sentWith, { ok: false, cause: "login" }, 5), false);
  assert.equal(await M.getMailTest(), null);
  assert.equal(M.mailState(true, await M.getMailTest()), "configured");
  // Settings unchanged: recorded as before.
  assert.equal(await M.recordMailTestFor(await M.getMailConfig(), { ok: false, cause: "login" }, 6), true);
  assert.deepEqual(await M.getMailTest(), { ok: false, cause: "login", at: 6 });
  assert.notEqual(M.mailFingerprint(sentWith), M.mailFingerprint(await M.getMailConfig()));
  assert.equal(M.mailFingerprint(null), "");
  // Each setting counts by itself: a new password alone, or a new sender alone, is another server as far as a late answer is concerned.
  const same = { host: "smtp.example.com", port: 587, secure: false, user: "u", pass: "p", from: "Mon site <contact@example.org>" };
  const print = (c) => M.mailFingerprint(c);
  assert.equal(print(same), print({ ...same }));
  for (const [key, value] of [["host", "other.example.com"], ["port", 465], ["secure", true], ["user", "v"], ["pass", "q"], ["from", "Autre <autre@example.org>"]]) {
    assert.notEqual(print(same), print({ ...same, [key]: value }), `changing only ${key} changes the fingerprint`);
  }
  assert.ok(!M.mailFingerprint(sentWith).includes(sentWith.pass), "the fingerprint never carries the password");
});

test("saving the server is all or nothing: a failure half-way keeps the former settings whole", async () => {
  await setUp();
  const before = await M.getMailConfig();
  // A port that cannot be written makes the third write fail: nothing of the new host may remain.
  const { setSettingsTogether } = await import("@/core/settings");
  await assert.rejects(setSettingsTogether([{ key: "mail.host", value: "half.example.com" }, { key: "mail.port", value: 465 }, { key: null, value: 1 }]));
  assert.deepEqual(await M.getMailConfig(), before);
  await M.recordMailTest({ ok: false, cause: "login" }, 1);
  await assert.rejects(setSettingsTogether([{ key: "mail.host", value: "half.example.com" }, { key: null, value: 1 }], [M.LAST_TEST_KEY]));
  assert.notEqual(await M.getMailTest(), null, "the erasure goes with the writes: not done either");
});
