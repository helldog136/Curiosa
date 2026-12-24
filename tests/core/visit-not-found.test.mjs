// A page that does not exist is not a page view: the 404 page and the "gone link" page carry `data-not-found`, and the visit beacon sends nothing when it is in the document.
// Everything else keeps its behaviour: the beacon still reports an ordinary page with the same message, the server counts exactly as before.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
const db = await useTestDb();
const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");
const { GoneLinkPage } = await import("@/components/site/GoneLinkPage");
const { recordVisit } = await import("@/core/stats");
const { setSetting } = await import("@/core/settings");
const { default: SiteNotFound } = await import("../../src/app/(site)/not-found.tsx");
import { after } from "node:test";
after(() => db.close());

const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36";

test("the 404 page and the gone-link page are marked; the beacon looks for the mark", async () => {
  await setSetting("i18n.default", "fr");
  const gone = renderToStaticMarkup(React.createElement(GoneLinkPage, { view: { title: "t", message: "m", button: null, href: "/" } }));
  assert.match(gone, /data-not-found/);
  // The 404 page is an async server component: its markup is asserted on the source (the rendering needs a request).
  const src = fs.readFileSync("src/app/(site)/not-found.tsx", "utf8");
  assert.match(src, /data-not-found=""/);
  assert.equal(typeof SiteNotFound, "function");
  const beacon = fs.readFileSync("src/components/site/VisitBeacon.tsx", "utf8");
  assert.match(beacon, /document\.querySelector\(`\[\$\{NOT_FOUND_MARK\}\]`\)\) return;/);
  assert.match(beacon, /NOT_FOUND_MARK = "data-not-found"/);
  // The existing guard (Do Not Track) and the message sent are untouched.
  assert.match(beacon, /nav\.doNotTrack === "1" \|\| nav\.globalPrivacyControl/);
  assert.match(beacon, /JSON\.stringify\(\{ p: path, r: document\.referrer \}\)/);
});

test("the server counting is unchanged: an ordinary page is counted once per visitor and day, site total included", async () => {
  const hit = { path: "/partners", referrer: "https://example.org/x", ip: "203.0.113.5", userAgent: UA, ownHost: "site.example" };
  assert.equal(await recordVisit(hit), "counted");
  assert.equal(await recordVisit(hit), "counted");
  const rows = await db.prisma.visitDaily.findMany({ orderBy: [{ kind: "asc" }, { key: "asc" }] });
  assert.deepEqual(rows.map((r) => [r.kind, r.key, r.views, r.visitors]), [["page", "/partners", 2, 1], ["ref", "example.org", 2, 1], ["site", "", 2, 1]]);
});
