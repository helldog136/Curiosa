// An edit window of a module (`adminForm`, `presentation: "dialog"`) keeps ONE identity while it is open. A save that changes the page behind it (a setup step done, a
// banner added above) used to draw the window anew under another key: React then forgot the answer of the save, and the window stayed open with its address (`?payment=1`).
// Measured in a real Chromium on `next dev` with a module whose page changes after the save: before, the window stayed open after « Save » (keyboard and mouse);
// with a stable key, it closes and the address loses its parameter. This file checks the key the server gives the window.
import test from "node:test";
import assert from "node:assert/strict";
import { useTestDb } from "../helpers/db.mjs";

// eslint-disable-next-line react-hooks/rules-of-hooks -- useTestDb is not a React hook
await useTestDb();
const { Blocks } = await import("@/components/site/Blocks");
const kit = await import("@/components/site/adminKit");

const dialog = (action = "savePayment") => ({ type: "adminForm", presentation: "dialog", action, cancelHref: "?", title: "Payment method", submitLabel: "Save the payment method",
  fields: [{ name: "provider", label: "Payment method", kind: "select", value: "", options: [{ value: "", label: "Choose…" }, { value: "a", label: "Module A" }] }] });
const md = (text) => ({ type: "markdown", text });
const banner = { type: "banner", tone: "info", text: "The shop is open" };

/** The keys of the forms the server draws, in order (`dialog` for a window). */
async function formKeys(blocks, extra = {}) {
  const root = await Blocks({ blocks, locale: "en", adminInstanceId: "inst-1", kit, ...extra });
  const kids = [root.props.children].flat(Infinity).filter(Boolean);
  return kids.filter((k) => k.type === kit.AdminBlockForm).map((k) => `${k.props.block.presentation === "dialog" ? "dialog" : "page"}=${k.key}`);
}

test("the window keeps its key whatever the blocks above it become (before and after a save that changes the page)", async () => {
  const before = await formKeys([md("Set up the shop"), md("1. Seller"), md("2. Payment"), dialog()]);
  const after = await formKeys([banner, md("Products"), md("Orders"), md("Shipping"), md("Payment"), md("Legal pages"), dialog()]);
  assert.equal(before.length, 1);
  assert.deepEqual(after, before, "same identity: the answer of the save reaches the window, which closes");
  assert.deepEqual(await formKeys([dialog()]), before, "nothing above");
});

test("two windows keep their own keys; a form in the page keeps its key by position, as before", async () => {
  const inPage = { ...dialog("pause"), presentation: undefined };
  const keys = await formKeys([inPage, md("x"), dialog("a"), dialog("b")]);
  assert.deepEqual(keys, ["page=0", "dialog=dialog:0", "dialog=dialog:1"]);
  assert.deepEqual((await formKeys([md("y"), inPage, md("x"), dialog("a"), dialog("b")])).slice(1), ["dialog=dialog:0", "dialog=dialog:1"]);
});

test("a form with a file field (never a window) and a form of an entry editor keep their key by position", async () => {
  const withFile = { ...dialog(), fields: [{ name: "f", kind: "file", label: "File" }] };
  assert.deepEqual(await formKeys([md("x"), withFile]), ["dialog=1"]);
  assert.deepEqual(await formKeys([md("x"), dialog()], { adminEntry: { instanceId: "inst-1", panelId: "p", entryId: "e" } }), ["dialog=1"]);
});
