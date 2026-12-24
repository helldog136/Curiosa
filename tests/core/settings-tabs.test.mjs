import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");
const { Tabs } = await import("@/components/admin/Tabs");
const page = fs.readFileSync("src/app/admin/(panel)/settings/page.tsx", "utf8");
const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8"));
const fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));

test("site settings : no game covers tab any more (handled by the module); the tabs are identity, languages, privacy, search, mail", () => {
  assert.ok(!/id: "services"|data-tab="services"|rawg-moved-card|rawg-pending-card|rawgHandover|retryRawgHandover/.test(page));
  const ids = [...page.matchAll(/\{ id: "(\w+)", label: t\("settings\.\w+"\) \}/g)].map((m) => m[1]);
  assert.deepEqual(ids, ["site", "languages", "privacy", "search", "sound", "ai", "mail", "address"]);
  assert.ok(!fs.existsSync("src/app/admin/(panel)/settings/rawg-actions.ts"));
  for (const dict of [en, fr]) assert.deepEqual(Object.keys(dict).filter((k) => /^settings\.(services|servicesHelp|rawg\w*)$/.test(k)), []);
});

test("site settings : an old #services bookmark falls back to the first tab (no error), and the old cover-fix address still redirects to the module", () => {
  // The real component, rendered (no address fragment on the server): an unknown tab (« services », gone) never errors and never shows nothing.
  const defs = ["site", "languages", "privacy", "search", "mail"].map((id) => ({ id, label: id.toUpperCase() }));
  const active = (initial) => renderToStaticMarkup(React.createElement(Tabs, { tabs: defs, initial }, React.createElement("div", { "data-tab": "site" }, "x"))).match(/data-active="([^"]*)"/)[1];
  assert.equal(active("services"), "site", "unknown tab: the first one");
  assert.equal(active(undefined), "site", "no tab asked: the first one");
  assert.equal(active("mail"), "mail", "a known tab asked: that one");
  assert.equal(renderToStaticMarkup(React.createElement(Tabs, { tabs: defs, initial: "services" }, null)).match(/aria-selected="true"/g).length, 1, "exactly one selected tab");
  // The address fragment (#services) is read in the browser only (useSyncExternalStore, empty on the server): the rule that it comes first stays a text check.
  assert.match(fs.readFileSync("src/components/admin/Tabs.tsx", "utf8"), /known\(hash\) \? hash : known\(initial\) \? initial : tabs\[0\]!\.id/);
  const old = fs.readFileSync("src/app/admin/(panel)/settings/rawg-covers/page.tsx", "utf8");
  assert.match(old, /redirect\(instanceHref\(provider\.instance\.id/);
  assert.match(old, /redirect\(`\$\{EXTENSIONS_ADD_DETAILS_HREF\}\?id=\$\{COVERS_MODULE\}`\)/);
});
