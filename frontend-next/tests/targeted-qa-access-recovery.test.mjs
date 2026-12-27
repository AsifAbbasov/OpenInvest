import assert from "node:assert/strict";
import test from "node:test";
import { createAccessRecovery } from "../src/features/auth/access-recovery.ts";

const start = Date.parse("2026-12-17T12:00:00Z");
const account = { id: "qa-principal", email: "qa@example.test", language: "en", theme: "system", timezone: "UTC", privacyMode: true, createdAt: "2026-01-01T00:00:00Z" };
const session = (accessToken, expires = start + 900_000) => ({ accessToken, accessTokenExpiresAt: new Date(expires).toISOString(), csrfToken: "test-proof" });
const auth = (accessToken, expires, user = account) => ({ status: "authenticated", user, session: session(accessToken, expires), message: null });
const wire = (accessToken, expires, user) => ({ ok: true, requestId: "test-request", data: { user: user ?? account, session: session(accessToken, expires) } });
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

function harness(initial = auth("expired", start - 1)) {
  let state = initial;
  let epoch = 0;
  let blocked = false;
  let clock = start;
  let calls = 0;
  let commits = 0;
  let bootstrap = async () => wire("fresh");
  const recovery = createAccessRecovery({
    getState: () => state,
    getEpoch: () => String(epoch),
    isBlocked: () => blocked,
    now: () => clock,
    bootstrap: () => { calls++; return bootstrap(); },
    decodeBootstrap: result => result.ok
      ? { status: "authenticated", ...result.data, message: null }
      : { status: "anonymous", message: "expired" },
    commit: next => { state = next; commits++; },
  });
  return { recovery, get state() { return state; }, get calls() { return calls; }, get commits() { return commits; },
    change(next) { epoch++; state = next; }, block() { blocked = true; }, advance(ms) { clock += ms; },
    respond(fn) { bootstrap = fn; }, lease() { const lease = recovery.capture(state.session.accessToken); assert.ok(lease); return lease; } };
}

test("fresh access token is used without bootstrap", async () => {
  const h = harness(auth("valid"));
  assert.deepEqual(await h.lease().authorize(), { ok: true, accessToken: "valid" });
  assert.equal(h.calls, 0);
});

test("expired and near-expiry access tokens renew before the request", async () => {
  for (const expires of [start - 1, start + 15_000]) {
    const h = harness(auth("old", expires));
    assert.deepEqual(await h.lease().authorize(), { ok: true, accessToken: "fresh" });
    assert.equal(h.state.session.accessToken, "fresh");
    assert.equal(h.calls, 1);
    assert.equal(h.commits, 1);
  }
});

test("five concurrent requests share exactly one bootstrap", async () => {
  const h = harness();
  const pending = deferred(); h.respond(() => pending.promise);
  const all = Array.from({ length: 5 }, () => h.lease().authorize());
  await Promise.resolve(); assert.equal(h.calls, 1);
  pending.resolve(wire("fresh"));
  assert.deepEqual(await Promise.all(all), Array(5).fill({ ok: true, accessToken: "fresh" }));
  assert.equal(h.commits, 1);
});

test("validated rejected token triggers one recovery; a late rejection reuses the newer token", async () => {
  const h = harness(auth("old"));
  const first = h.lease(); const second = h.lease();
  assert.equal((await first.authorize()).accessToken, "old");
  assert.equal((await first.authorize("old")).accessToken, "fresh");
  assert.equal((await second.authorize("old")).accessToken, "fresh");
  assert.equal(h.calls, 1);
});

test("the same rejected token is never offered for replay", async () => {
  const h = harness(auth("old")); h.respond(async () => wire("old"));
  const result = await h.lease().authorize("old");
  assert.equal(result.ok, false); assert.equal(result.status, 401); assert.equal(h.calls, 1);
});

test("logout or re-login fences pending restoration even for the same principal", async () => {
  for (const next of [{ status: "anonymous", message: null }, auth("new-login")]) {
    const h = harness(); const pending = deferred(); h.respond(() => pending.promise);
    const lease = h.lease(); const work = lease.authorize(); await Promise.resolve();
    h.change(next); pending.resolve(wire("stale-response"));
    assert.equal((await work).ok, false); assert.equal(lease.isCurrent(), false);
    assert.equal(h.commits, 0); assert.deepEqual(h.state, next);
  }
});

test("a changed cookie principal cannot receive the old request", async () => {
  const h = harness(); h.respond(async () => wire("other-token", undefined, { ...account, id: "other-principal" }));
  const lease = h.lease(); assert.equal((await lease.authorize()).ok, false);
  assert.equal(lease.isCurrent(), false); assert.equal(h.state.status, "anonymous");
});

test("validated 401 clears the invalid session; malformed 401 does not", async () => {
  for (const kind of ["AUTHENTICATION", "INVALID_RESPONSE"]) {
    const h = harness(); h.respond(async () => ({ ok: false, status: 401, failureKind: kind, message: "failure" }));
    assert.equal((await h.lease().authorize()).ok, false);
    assert.equal(h.state.status, kind === "AUTHENTICATION" ? "anonymous" : "authenticated");
  }
});

test("network failure preserves session and permits later recovery", async () => {
  const h = harness(); h.respond(async () => { throw new Error("offline"); });
  assert.equal((await h.lease().authorize()).failureKind, "NETWORK");
  assert.equal(h.state.status, "authenticated"); assert.equal(h.commits, 0);
  h.respond(async () => wire("fresh")); assert.equal((await h.lease().authorize()).accessToken, "fresh");
});

test("429 backoff is shared and does not schedule an automatic retry", async () => {
  const h = harness(); h.respond(async () => ({ ok: false, status: 429, failureKind: "RATE_LIMITED", retryAfterSeconds: 13, message: "limited" }));
  assert.equal((await h.lease().authorize()).status, 429);
  h.advance(12_999); assert.equal((await h.lease().authorize()).status, 429); assert.equal(h.calls, 1);
  h.advance(1); h.respond(async () => wire("fresh"));
  assert.equal((await h.lease().authorize()).accessToken, "fresh"); assert.equal(h.calls, 2);
});

test("invalid expiry does not permit access; unusable bootstrap response is not committed", async () => {
  const h = harness({ ...auth("old"), session: { ...session("old"), accessTokenExpiresAt: "bad" } });
  h.respond(async () => wire("expired-again", start - 1));
  assert.equal((await h.lease().authorize()).failureKind, "INVALID_RESPONSE"); assert.equal(h.commits, 0);
});

test("unknown bearer or a blocked session cannot acquire authorization", async () => {
  const h = harness(auth("current")); assert.equal(h.recovery.capture("old-account"), null);
  const lease = h.lease(); h.block();
  assert.equal(h.recovery.capture("current"), null); assert.equal((await lease.authorize()).ok, false);
  assert.equal(h.calls, 0);
});
