// Ports of the fake sites (tests/helpers/fake-site.mjs) never collide with the ports other test files get from `listen(0)`.
// Regression for a CI failure of update-safe-restart.test.mjs: while the fake site was stopped (its supervisor restarts it after 1 s),
// the installer test's own site, started on a port it had drawn from `listen(0)`, bound the same number. `stopSite` then rightly
// reported "the port is held by another site", and the test failed although the update code was correct.
import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";

import { findServerPid, stopSite, systemProc } from "../../scripts/update-proc.mjs";
import { setup } from "../helpers/update-harness.mjs";
import { ephemeralLow, freePort, health, installFakeSite, killAllUnder, startSupervised, until } from "../helpers/fake-site.mjs";

const listenAny = () => new Promise((resolve) => { const s = net.createServer().listen(0, "127.0.0.1", () => resolve(s)); });

test("a fake site's port is free and outside the ephemeral range that listen(0) hands to every other test", async () => {
  const low = ephemeralLow();
  for (let i = 0; i < 20; i++) {
    const port = await freePort();
    assert.ok(port >= 1024 && port < low, `${port} is below ${low}`);
  }
});

test("forced race: other tests grab ports with listen(0) while the site is stopped; none of them can take the site's port", async () => {
  const s = setup(); installFakeSite(s.app);
  const sys = systemProc();
  const others = [];
  try {
    const port = await freePort();
    const sup = startSupervised({ unit: "curiosa.service", rootDir: s.root, appDir: s.app, port, delay: 1000, tree: "direct" });
    assert.ok(await until(() => health(port)), "the site starts");
    const lines = [];
    const stopping = stopSite({ appDir: s.app, port, sys, log: (l) => lines.push(l), serverPid: findServerPid({ appDir: s.app, port, sys }),
      timeouts: { stopMs: 10_000, portMs: 2500, siteMs: 60_000, killMs: 5000, settleMs: 300 } });
    // Many "other tests" binding whatever listen(0) gives them, during the window in which the site's port is free.
    for (let i = 0; i < 300; i++) others.push(await listenAny());
    const r = await stopping;
    assert.equal(r.ok, true, lines.join("\n"));
    assert.ok(!others.some((o) => o.address().port === port), "listen(0) never returned the site's port");
    sup.stop();
  } finally {
    for (const o of others) o.close();
    killAllUnder(s.root, sys.procs()); s.cleanup();
  }
});
