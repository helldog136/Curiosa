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
  assert.equal(keys[0], "page=0");
  assert.equal(new Set(keys).size, 3, "no two forms share a key");
  assert.deepEqual((await formKeys([md("y"), inPage, md("x"), dialog("a"), dialog("b")])).slice(1), keys.slice(1));
  const twins = await formKeys([dialog("a"), dialog("a")]);
  assert.equal(new Set(twins).size, 2, "two windows that are the same thing still get two keys");
});

// Review of #427: a key by rank among the windows let a window B drawn in the place of a window A (same rank, no step without a window in between) reuse A's React
// instance: A's fields, answer and state showed in B. The key now says what the window is (its action and the item it edits).
test("another window drawn in the place of the open one (same rank) gets another key; the same window keeps its key", async () => {
  const [a] = await formKeys([md("List"), dialog("editProduct")]);
  const [b] = await formKeys([md("List"), dialog("editShipping")]);
  assert.notEqual(b, a, "another action at the same rank: a new window, nothing of A carried into B");
  const item = (id) => ({ ...dialog("editProduct"), fields: [{ name: "id", kind: "hidden", value: id }, ...dialog().fields] });
  const [one] = await formKeys([md("List"), item("p1")]);
  const [two] = await formKeys([md("List"), item("p2")]);
  assert.notEqual(two, one, "the same action on another item: a new window");
  const [oneAfterSave] = await formKeys([banner, md("List"), md("Saved"), item("p1")]);
  assert.equal(oneAfterSave, one, "the same window, blocks above changed by its save: same key (#427)");
  const [, aWithOther] = await formKeys([dialog("editShipping"), dialog("editProduct")]);
  assert.equal(aWithOther, a, "another window appearing beside it does not move its key");
});

test("a form with a file field (never a window) and a form of an entry editor keep their key by position", async () => {
  const withFile = { ...dialog(), fields: [{ name: "f", kind: "file", label: "File" }] };
  assert.deepEqual(await formKeys([md("x"), withFile]), ["dialog=1"]);
  assert.deepEqual(await formKeys([md("x"), dialog()], { adminEntry: { instanceId: "inst-1", panelId: "p", entryId: "e" } }), ["dialog=1"]);
});
