// THE GUARD of the core's neutrality: the core offers GENERIC mechanisms (services, topics, manifest); modules carry their own knowledge, never the other way round.
// This test fails when the core code (src/, scripts/ except the visual seeds) names a catalogue module, a platform or a third-party vendor that belongs to a module, or when a
// settings key / a translation key carries such a name. It is a RATCHET: the list below is frozen (T-019 inventory, equipe/dev/T-019-inventaire.md); a NEW occurrence fails, and
// so does a lower count (lower the number: the list never grows, it only shrinks). Each file is classified:
//   B  display vocabulary (labels, emoji) — to be declared by the manifest of each module, the core table staying a fallback
//   C  documented backward compatibility (deprecated RAWG relay, old backups) — nothing is removed without a decision of the project owner
//   D  real coupling (the core changes when a module is added) — to be replaced by a generic mechanism (none left in the list: the last one, the journal state codes, became C)
//   A  legitimate and generic (contracts of the platform: crawler lists, update source, examples in messages)
// Comments are ignored (an example in a comment couples nothing). Blind spot, known: a coupling that names no module, platform or vendor (for example a settings key
// without a module prefix) is not seen here; the registry of setting keys (T-015) will cover it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const VENDORS = ["twitch", "youtube", "kick(?![a-z])", "discord", "instagram", "tiktok", "steam(?![a-z])", "rawg(?!et)", "patreon", "ko-?fi", "spotify", "bluesky", "mastodon", "reddit", "telegram", "facebook", "bandcamp", "soundcloud", "pinterest", "snapchat", "linkedin", "vimeo", "whatsapp", "home-?assistant", "streamer\\.?bot"];
const MODULES = ["game-covers", "game-suggestions", "stream-story", "stream-goals", "alerts-overlay", "content-planner", "community-stats", "legal-pages", "live-status", "platform-links", "thanks-wall", "sponsor-ticker", "idea-box", "press-kit", "daily-game", "maze-overlay", "ticker-overlay", "contact-form", "calendar-ical", "calendar-manual", "discord-announcer", "youtube-channel", "youtube-connector", "youtube-live-actions", "twitch-bot", "twitch-events", "twitch-raid", "twitch-channel", "twitch-connector", "x-twitter", "discord-connector"];
const RE = new RegExp(`(?<![A-Za-z0-9])(?:${[...MODULES, ...VENDORS].join("|")})`, "gi");

function* files(dir, ext) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (p.split(path.sep).join("/") === "scripts/visual") continue; yield* files(p, ext); }
    else if (ext.test(e.name) && !/\.test\./.test(e.name)) yield p;
  }
}
const norm = (p) => p.split(path.sep).join("/");
const stripComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

function scan() {
  const found = {};
  for (const f of [...files("src", /\.(ts|tsx|mjs|json)$/), ...files("scripts", /\.(mjs|js|ts)$/)].map(norm)) {
    if (f.startsWith("src/locales/")) continue;
    const n = (stripComments(fs.readFileSync(f, "utf8")).match(RE) ?? []).length;
    if (n) found[f] = n;
  }
  return found;
}
function translationKeys() {
  return ["en", "fr"].flatMap((l) => Object.keys(JSON.parse(fs.readFileSync(`src/locales/${l}.json`, "utf8"))).filter((k) => new RegExp(RE.source, "i").test(k)).map((k) => `${l}:${k}`)).sort();
}

/** The frozen list: file -> number of occurrences in its code (comments excluded). */
const FILES = {
  "scripts/import-grav.mjs": 8,  // A
  "scripts/skin-module-census.mjs": 5,  // A
  "scripts/vocab-migrate.data.mjs": 1,  // A
  "src/app/admin/(panel)/entries/EntryForm.tsx": 16,  // B
  "src/app/admin/(panel)/settings/rawg-covers/page.tsx": 2,  // C
  "src/components/admin/RestorePanel.tsx": 5,  // C
  "src/components/admin/restoreKeys.ts": 4,  // C
  "src/core/agents.ts": 10,  // A
  "src/core/auditLabels.ts": 6,  // C
  "src/core/backup/conversion/coreConversions.ts": 13,  // C
  "src/core/backup/conversion/plan.ts": 10,  // C
  "src/core/backup/conversion/rawgApply.ts": 16,  // C
  "src/core/backup/export.ts": 1,  // C
  "src/core/backup/readme.ts": 1,  // C
  "src/core/backup/restore.ts": 6,  // C
  "src/core/journal/events.ts": 2,  // C since the generic service_down / service_busy (0.54.0): the legacy twitch_* codes stay for the journal lines already written and the modules not yet updated
  "src/core/maintenance/catalog.ts": 3,  // A
  "src/core/modules/api.ts": 7,  // C
  "src/core/modules/manifest.ts": 3,  // A
  "src/core/modules/menuPath.ts": 40,  // B
  "src/core/modules/platform.ts": 46,  // B
  "src/core/modules/shortLink.ts": 1,  // A
  "src/core/modules/types.ts": 2,  // A
  "src/core/platform.ts": 3,  // C
  "src/core/rawgMcp.ts": 5,  // C
  "src/core/redirectMcp.ts": 1,  // A
  "src/core/seo.ts": 1,  // A
  "src/core/services/index.ts": 6,  // C
  "src/core/services/rawgRelay.ts": 19,  // C
  "src/core/updates/migrations-registry.json": 4,  // C
};
/** The frozen list of translation keys that carry a module, platform or vendor name. */
const KEYS = [
  "en:audit.action.rawg.fix",
  "en:audit.action.rawg.fix.forget",
  "en:audit.action.rawg.fix.forgetAll",
  "en:audit.action.rawg.handover",
  "en:audit.action.settings.rawg",
  "en:audit.action.settings.rawg.import",
  "en:backup.plan.rawg",
  "en:backup.report.rawg",
  "en:backup.report.rawgInstall",
  "en:backup.report.rawgRefused",
  "en:journal.code.twitch_busy",
  "en:journal.code.twitch_down",
  "fr:audit.action.rawg.fix",
  "fr:audit.action.rawg.fix.forget",
  "fr:audit.action.rawg.fix.forgetAll",
  "fr:audit.action.rawg.handover",
  "fr:audit.action.settings.rawg",
  "fr:audit.action.settings.rawg.import",
  "fr:backup.plan.rawg",
  "fr:backup.report.rawg",
  "fr:backup.report.rawgInstall",
  "fr:backup.report.rawgRefused",
  "fr:journal.code.twitch_busy",
  "fr:journal.code.twitch_down",
];

test("core neutrality: no NEW file names a module, a platform or a vendor, and no frozen file names more (the list only shrinks)", () => {
  const now = scan();
  const problems = [];
  for (const [f, n] of Object.entries(now)) {
    if (!(f in FILES)) problems.push(`${f}: ${n} occurrence(s), the file is not in the frozen list: declare it in the module manifest or reach it through a generic service/topic`);
    else if (n > FILES[f]) problems.push(`${f}: ${n} occurrences, the frozen list allows ${FILES[f]}`);
  }
  for (const [f, n] of Object.entries(FILES)) {
    if (!(f in now)) problems.push(`${f}: no occurrence left, remove it from the frozen list`);
    else if (now[f] < n) problems.push(`${f}: ${now[f]} occurrences, lower the frozen number from ${n} (it never grows back)`);
  }
  assert.deepEqual(problems, []);
});

test("core neutrality: no NEW translation key carries a module, a platform or a vendor name (the frozen list only shrinks)", () => {
  const now = translationKeys();
  const added = now.filter((k) => !KEYS.includes(k));
  const gone = KEYS.filter((k) => !now.includes(k));
  assert.deepEqual(added, [], "a new translation key names a module, a platform or a vendor: name the thing generically (service, connection…)");
  assert.deepEqual(gone, [], "a frozen key is gone: remove it from the list");
});

test("core neutrality: the detector sees what it must (a vendor, a module id, a settings key) and ignores look-alikes", () => {
  const hit = (s) => (stripComments(s).match(RE) ?? []).length;
  assert.equal(hit('const a = "twitch_down";'), 1);
  assert.equal(hit('getSetting("rawg.key")'), 1);
  assert.equal(hit('const COVERS = "game-covers";'), 1, "a module id counts once");
  assert.equal(hit("const x = rawGet(url); // twitch in a comment"), 0, "rawGet and a comment are not couplings");
  assert.equal(hit("stream, kickoff, steaming, threads"), 0);
});
