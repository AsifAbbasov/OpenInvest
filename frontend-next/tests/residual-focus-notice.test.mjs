import test from "node:test";
import assert from "node:assert/strict";
import { handoffOwnedFocus, restoreReplacedFocus } from "../src/common/presentation/focus-handoff.ts";
import { preserveConfirmedRefreshNotice } from "../src/features/auth/session.ts";

function dom() {
  const doc = { body: {}, documentElement: {} };
  const make = () => ({ ownerDocument: doc, isConnected: true, disabled: false, inert: false,
    matches() { return this.disabled; }, closest() { return this.inert ? this : null; },
    focus() { doc.activeElement = this; }, contains(node) { return node === this; } });
  return { doc, make };
}
test("handoff transfers only owned focus before disabling", () => {
  const { doc, make } = dom(); const from = make(), to = make(), unrelated = make();
  doc.activeElement = from; assert.equal(handoffOwnedFocus(from, to), true); assert.equal(doc.activeElement, to);
  doc.activeElement = unrelated; assert.equal(handoffOwnedFocus(from, to), false); assert.equal(doc.activeElement, unrelated);
  doc.activeElement = from; to.disabled = true; assert.equal(handoffOwnedFocus(from, to), false);
  to.disabled = false; to.inert = true; assert.equal(handoffOwnedFocus(from, to), false);
});
test("replacement restores lost focus without stealing from another control", () => {
  const { doc, make } = dom(); const origin = make(), target = make(), other = make();
  doc.activeElement = doc.body; assert.equal(restoreReplacedFocus(origin, target), false);
  origin.isConnected = false; doc.activeElement = other; assert.equal(restoreReplacedFocus(origin, target), false);
  doc.activeElement = doc.body; assert.equal(restoreReplacedFocus(origin, target), true); assert.equal(doc.activeElement, target);
  target.isConnected = false; doc.activeElement = doc.body; assert.equal(restoreReplacedFocus(origin, target), false);
});
test("confirmed refresh notice survives a same-account server recheck only", () => {
  const before = { status: "authenticated", user: { id: "a" }, session: { accessToken: "old" }, message: "Session refreshed." };
  const next = { status: "authenticated", user: { id: "a" }, session: { accessToken: "new" }, message: null };
  assert.deepEqual(preserveConfirmedRefreshNotice(before,next), { ...next, message: before.message });
  assert.equal(preserveConfirmedRefreshNotice(before,{ ...next, user: { id: "b" } }).message, null);
  const rejected = { status: "anonymous", message: "Session ended in another tab." };
  assert.equal(preserveConfirmedRefreshNotice(before,rejected), rejected);
  const failed = { status: "temporarily_unavailable", message: "Service unavailable" };
  assert.equal(preserveConfirmedRefreshNotice(before,failed), failed);
  assert.equal(preserveConfirmedRefreshNotice({ ...before, message: "Service unavailable" },next),next);
});
