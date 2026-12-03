import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { NextURL } from "next/dist/server/web/next-url.js";
import { proxy } from "../../src/proxy.ts";

// Next's proxy adapter reads a response's Location with `new NextURL(location, { … })` and NO base: a path-only value throws "Invalid URL" and the visitor gets a 500.
const asAdapterReads = (location) => new NextURL(location, { forceLocale: false, headers: {}, nextConfig: {} });

for (const [from, to] of [
  ["http://localhost:3000/?vl=default", "/"],
  ["http://localhost:3000/blog?vl=default", "/blog"],
  ["http://localhost:3000/blog?vl=default&page=2", "/blog?page=2"],
  ["http://localhost:3000/blog/a-post?x=1&vl=default", "/blog/a-post?x=1"],
]) {
  test(`proxy : ${from} → redirection lisible par Next, cookie posé, « vl » retiré`, async () => {
    const res = await proxy(new NextRequest(from));
    assert.equal(res.status, 307);
    const location = res.headers.get("location");
    assert.ok(location, "Location présent");
    const read = asAdapterReads(location); // throws (→ HTTP 500 in production) on a path-only value
    assert.equal(`${read.pathname}${read.search}`, to);
    assert.match(res.headers.get("set-cookie") ?? "", /curiosa_locale=default/);
  });
}
