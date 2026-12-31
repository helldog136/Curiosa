// THE ADMINISTRATION AS AN APP (core/pwa.ts, core/appIcon.ts): the manifest, the icons, the service worker. The worker keeps NOTHING: that is what these tests hold on to.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { useTestDb } from "../helpers/db.mjs";

const db = await useTestDb();
const P = await import("@/core/pwa");
const Icon = await import("@/core/appIcon");
const { adminTokens } = await import("@/core/adminTheme");
const { setSetting } = await import("@/core/settings");
const manifestRoute = await import("@/app/manifest.webmanifest/route");
const workerRoute = await import("@/app/app-sw.js/route");
const iconRoute = await import("@/app/app-icon/[file]/route");
const sharp = (await import("sharp")).default;

beforeEach(() => db.reset());
after(() => db.close());

const call = (file, init) => iconRoute.GET(new Request(`https://example.org/app-icon/${file}`, init), { params: Promise.resolve({ file }) });

test("the short name: the site name cut at a word, 12 characters at most", () => {
  assert.equal(P.shortNameOf("Camille"), "Camille");
  assert.equal(P.shortNameOf("Atelier de Camille"), "Atelier de");
  assert.equal(P.shortNameOf("Supercalifragilistic"), "Supercalifra");
  assert.equal(P.shortNameOf("  Mon   site  "), "Mon site");
  assert.ok(["Un tout petit nom très long", "Éàïöüçñ très long"].every((n) => P.shortNameOf(n).length <= 12));
});

test("the manifest: the administration only, standalone, the administration's own colours, three icons", () => {
  const m = P.buildManifest({ name: "Site de Camille", lang: "fr" });
  assert.deepEqual([m.id, m.start_url, m.scope, m.display, m.lang], ["/admin", "/admin", "/admin", "standalone", "fr"]);
  assert.ok(m.start_url.startsWith(m.scope), "the start address is inside the scope");
  assert.deepEqual([m.name, m.short_name], ["Site de Camille", "Site de"]);
  assert.equal(m.theme_color, adminTokens("light")["--cur-bg"]);
  assert.equal(m.background_color, m.theme_color);
  assert.match(m.theme_color, /^#[0-9a-f]{6}$/i);
  assert.deepEqual(m.icons.map((i) => [i.sizes, i.purpose]), [["192x192", "any"], ["512x512", "any"], ["512x512", "maskable"]]);
  assert.ok(m.icons.every((i) => i.type === "image/png" && i.src.startsWith("/app-icon/")));
  assert.equal(P.buildManifest({ name: "", lang: "" }).name, "Admin", "a site with no name still has one");
  assert.equal(P.buildManifest({ name: "x".repeat(200), lang: "en" }).name.length, 60);
  assert.notEqual(P.appColors().light, P.appColors().dark);
});

test("the manifest route: JSON, asked again every time, the name and language of the site", async () => {
  await setSetting("site.name", "Atelier de Camille", "en");
  const r = await manifestRoute.GET();
  assert.match(r.headers.get("content-type"), /^application\/manifest\+json/);
  assert.equal(r.headers.get("cache-control"), "no-cache");
  const m = await r.json();
  assert.equal(m.name, "Atelier de Camille");
  assert.equal(m.start_url, "/admin");
});

test("the service worker keeps NOTHING: no fetch handler, no cache, and it throws away what a former one kept", async () => {
  const src = P.SERVICE_WORKER_SOURCE;
  assert.doesNotMatch(src, /["']fetch["']/, "no fetch listener: every request goes to the network");
  assert.doesNotMatch(src, /caches\.(open|match|add|addAll|put)|\.addAll\(|\.put\(/, "nothing is ever stored");
  assert.match(src, /caches\.delete/, "an old copy is deleted");
  assert.match(src, /skipWaiting/); assert.match(src, /clients\.claim/);
  assert.doesNotMatch(src, /https?:\/\/|importScripts|eval\(|new Function/, "fixed text, nothing fetched, nothing evaluated");
  const r = workerRoute.GET();
  assert.equal(await r.text(), src);
  assert.match(r.headers.get("content-type"), /^text\/javascript/);
  assert.match(r.headers.get("cache-control"), /no-cache/, "a new version reaches the phone at its next visit");
  assert.equal(r.headers.get("service-worker-allowed"), "/admin", "it may control the administration and nothing else");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
});

test("nothing else in the code of the site stores pages: only the worker text knows the cache API", () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
  const hits = walk("src").filter((f) => /\.(ts|tsx)$/.test(f)).filter((f) => /\bcaches\.(open|match|put)|serviceWorker\b.*\bfetch\b|addEventListener\(["']fetch["']/.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(hits, []);
});

test("the icons: PNG of the right size; the usual ones stay transparent, the maskable and the iPhone ones sit on the site colour; a bad name is a 404; ETag answers 304", async () => {
  await setSetting("theme.background", "#102030");
  for (const [file, size] of [["180.png", 180], ["192.png", 192], ["512.png", 512], ["512-maskable.png", 512]]) {
    const r = await call(file);
    assert.equal(r.status, 200, file);
    assert.equal(r.headers.get("content-type"), "image/png");
    const body = Buffer.from(await r.arrayBuffer());
    const meta = await sharp(body).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ["png", size, size], file);
    const corner = await sharp(body).ensureAlpha().extract({ left: 1, top: 1, width: 1, height: 1 }).raw().toBuffer();
    const solid = file === "180.png" || file.includes("maskable");
    assert.equal(corner[3], solid ? 255 : 0, `${file}: corner ${solid ? "filled" : "transparent"}`);
    if (solid) assert.deepEqual([...corner].slice(0, 3), [0x10, 0x20, 0x30], `${file}: the site's background colour`);
  }
  for (const bad of ["64.png", "192.svg", "..%2Fx.png", "192.png/x"]) assert.equal((await call(bad)).status, 404, bad);
  const first = await call("192.png");
  const again = await call("192.png", { headers: { "if-none-match": first.headers.get("etag") } });
  assert.equal(again.status, 304);
  assert.equal(first.headers.get("cache-control"), "public, max-age=300");
});

test("a drawing that does more than draw is never rendered: the generated icon takes its place", () => {
  assert.equal(Icon.isPlainSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#123456"/></svg>'), true);
  for (const bad of ['<svg><image href="file:///etc/hostname"/></svg>', '<svg><script>1</script></svg>', '<svg><foreignObject/></svg>', '<svg><use href="other.svg#a"/></svg>',
    '<svg><style>@import url(https://example.org/a.css)</style></svg>', '<svg><rect fill="url(https://example.org/a)"/></svg>', "not a drawing"]) assert.equal(Icon.isPlainSvg(bad), false, bad);
});

test("the administration declares the app: manifest, name, iPhone icon, bar colour in each mode; the public site does not", () => {
  const layout = fs.readFileSync("src/app/admin/layout.tsx", "utf8");
  assert.match(layout, /manifest: APP_MANIFEST_PATH/);
  assert.match(layout, /appleWebApp: \{ capable: true/);
  assert.match(layout, /apple: \[\{ url: appIconPath\("180\.png"\)/);
  assert.match(layout, /themeColor: theme === "light"/);
  for (const f of ["src/app/[lang]/layout.tsx", "src/app/(site)/layout.tsx"]) if (fs.existsSync(f)) assert.doesNotMatch(fs.readFileSync(f, "utf8"), /APP_MANIFEST_PATH|app-sw|serviceWorker/, `${f}: the public site is not an app`);
  const panel = fs.readFileSync("src/app/admin/(panel)/layout.tsx", "utf8");
  assert.match(panel, /<AppWorker \/>/, "the worker is registered inside the administration, once signed in");
  const worker = fs.readFileSync("src/components/admin/AppWorker.tsx", "utf8");
  assert.match(worker, /register\(APP_SW_PATH, \{ scope: APP_SCOPE \}\)/);
  assert.match(worker, /isSecureContext/, "no https, no worker");
});

test("the proxy leaves these addresses alone (they carry a dot, or live under /admin): no language prefix, no rewrite", () => {
  const ignored = /^\/(?:_next|api|admin|m\/|overlays\/|uploads\/)|\./;
  for (const path of [P.APP_MANIFEST_PATH, P.APP_SW_PATH, P.appIconPath("192.png"), P.appIconPath("512-maskable.png")]) assert.ok(ignored.test(path), path);
  assert.match(fs.readFileSync("src/proxy.ts", "utf8"), /const IGNORED = \/\^\\\/\(\?:_next\|api\|admin\|m\\\/\|overlays\\\/\|uploads\\\/\)\|\\\./);
});

test("the install card exists only when there is something to do: no 'installed' sentence, nothing without https, one button or the three iPhone steps", () => {
  const src = fs.readFileSync("src/components/admin/InstallApp.tsx", "utf8");
  assert.match(src, /if \(isStandalone\(\) \|\| !window\.isSecureContext\) return;/);
  assert.match(src, /if \(mode === "none"\) return null;/);
  assert.match(src, /beforeinstallprompt/); assert.match(src, /appinstalled/);
  const en = JSON.parse(fs.readFileSync("src/locales/en.json", "utf8")), fr = JSON.parse(fs.readFileSync("src/locales/fr.json", "utf8"));
  for (const k of ["title", "button", "ios1", "ios2", "ios3"]) { assert.ok(en[`app.install.${k}`] && fr[`app.install.${k}`], k); assert.notEqual(en[`app.install.${k}`], fr[`app.install.${k}`]); }
  assert.ok(Object.keys(en).filter((k) => k.startsWith("app.install.")).every((k) => !/installed|installée/i.test(en[k] + fr[k])), "no sentence that says it is installed");
});

test("an icon's ETag carries the way it is drawn: a fix to the drawing is never hidden behind a 304", () => {
  const bytes = Buffer.from("<svg/>");
  const a = Icon.iconKey(bytes, "192.png", "#102030", 1), b = Icon.iconKey(bytes, "192.png", "#102030", 2);
  assert.notEqual(a, b, "another version of the drawing, another ETag");
  assert.equal(a, Icon.iconKey(bytes, "192.png", "#102030", 1), "the same inputs, the same ETag");
  assert.notEqual(a, Icon.iconKey(bytes, "512.png", "#102030", 1));
  assert.notEqual(a, Icon.iconKey(bytes, "192.png", "#203040", 1));
  assert.equal(typeof Icon.ICON_RENDER_VERSION, "number");
});
