// @ts-nocheck
import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://127.0.0.1:3001/portfolios" });
for (const [name, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { AuthShell, useAuth } = await import("../src/features/auth/components/AuthShell.tsx");
const user = { id: "11111111-1111-4111-8111-111111111111", email: "qa@example.test", language: "en", theme: "system", timezone: "UTC", privacyMode: true, createdAt: "2026-01-01T00:00:00Z" };
const meta = { requestId: "11111111-1111-4111-8111-111111111111", traceId: "22222222222222222222222222222222", generatedAt: "2026-12-17T00:00:00Z" };
const session = (token, offset = 900_000) => ({ accessToken: token, accessTokenExpiresAt: new Date(Date.now() + offset).toISOString(), csrfToken: "synthetic-csrf-token-only" });
const ok = data => new Response(JSON.stringify({ data, meta }), { status: 200, headers: { "Content-Type": "application/json" } });
const unauthorized = () => new Response(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Invalid or expired session", details: [] }, meta }), { status: 401, headers: { "Content-Type": "application/json" } });
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

async function mount(t, initialOffset = -1) {
  globalThis.__oiTestPathname = "/portfolios";
  const originalFetch = globalThis.fetch;
  const previousChannel = Object.getOwnPropertyDescriptor(globalThis, "BroadcastChannel");
  const previousLocks = Object.getOwnPropertyDescriptor(navigator, "locks");
  const channels = new Set();
  class Channel {
    constructor() { channels.add(this); }
    close() { channels.delete(this); }
    postMessage(message) { for (const channel of channels) if (channel !== this) channel.onmessage?.({ data: message }); }
  }
  Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, value: Channel });
  let tail = Promise.resolve();
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request(name, options, fn) {
    assert.equal(name, "openinvest-auth-session-v1"); assert.equal(options.mode, "exclusive");
    const task = tail.then(fn); tail = task.then(() => {}, () => {}); return task;
  } } });
  let count = 0;
  let revoked = false;
  let rejectedAfterLogout = 0;
  const renderedTokens = [];
  let nextBootstrap = () => ok({ user, session: session("synthetic-access-fresh-token") });
  let context = null;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    const path = new URL(url, "http://127.0.0.1:8081").pathname;
    requests.push(path);
    assert.equal(init.credentials, "include");
    if (path === "/api/v1/auth/bootstrap") {
      count++;
      // A revoked refresh session cannot issue another access token.
      // Keep the broadcast delivery intact: same-tab channel objects also receive it.
      if (revoked) { rejectedAfterLogout++; return unauthorized(); }
      return count === 1 ? ok({ user, session: session("synthetic-access-initial-token", initialOffset) }) : nextBootstrap();
    }
    if (path === "/api/v1/auth/logout") {
      assert.equal(revoked, false, "logout must execute only once");
      revoked = true;
      return ok({ revoked: true });
    }
    throw new Error(`unexpected test route: ${path}`);
  };
  function Probe() { context = useAuth(); renderedTokens.push(context.accessToken); return React.createElement("span", null, "authenticated"); }
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  let mounted = true;
  async function unmount() { if (mounted) { mounted = false; await React.act(async () => root.unmount()); } }
  t.after(async () => {
    await unmount(); container.remove(); globalThis.fetch = originalFetch; delete globalThis.__oiTestPathname;
    if (previousChannel) Object.defineProperty(globalThis, "BroadcastChannel", previousChannel); else delete globalThis.BroadcastChannel;
    if (previousLocks) Object.defineProperty(navigator, "locks", previousLocks); else delete navigator.locks;
  });
  async function render() { await React.act(async () => { root.render(React.createElement(React.StrictMode, null, React.createElement(AuthShell, null, globalThis.__oiTestPathname === "/auth/verify" ? React.createElement("span", null, "verification") : React.createElement(Probe)))); }); }
  await render();
  assert.equal(context?.accessToken, "synthetic-access-initial-token", "initial real bootstrap must complete");
  assert.equal(count, 1, "Strict Mode must share initial bootstrap");
  return { get context() { return context; }, get count() { return count; }, get revoked() { return revoked; }, get rejectedAfterLogout() { return rejectedAfterLogout; }, renderedTokens, requests, container, unmount,
    async navigate(path) { globalThis.__oiTestPathname = path; await render(); },
    respond(fn) { nextBootstrap = fn; },
    remote() { for (const channel of [...channels]) channel.onmessage?.({ data: { type: "session-changed" } }); },
    lease() { const lease = context.captureAccess(context.accessToken); assert.ok(lease); return lease; } };
}

test("real AuthShell shares recovery and publishes the new session without rotation", { timeout: 5000 }, async t => {
  const h = await mount(t);
  const initialGetter = h.context.getCurrentAccessToken;
  const initialCapture = h.context.captureAccess;
  const leases = Array.from({ length: 5 }, () => h.lease());
  await React.act(async () => {
    const results = await Promise.all(leases.map(lease => lease.authorize()));
    assert.deepEqual(results, Array(5).fill({ ok: true, accessToken: "synthetic-access-fresh-token" }));
  });
  assert.equal(h.count, 2);
  assert.equal(h.context.accessToken, "synthetic-access-fresh-token");
  assert.equal(h.context.getCurrentAccessToken, initialGetter);
  assert.equal(h.context.captureAccess, initialCapture);
  assert.equal(initialGetter(), "synthetic-access-fresh-token");
  assert.equal(h.context.captureAccess("synthetic-access-initial-token"), null);
  assert.ok(h.context.captureAccess("synthetic-access-fresh-token"));
  assert.ok(leases.every(lease => lease.isCurrent()));
  assert.deepEqual(h.requests, Array(2).fill("/api/v1/auth/bootstrap"));
});

test("real AuthShell rejects recovery after logout starts, without resurrecting session", { timeout: 5000 }, async t => {
  const h = await mount(t);
  const pending = deferred(); const started = deferred();
  h.respond(() => { started.resolve(); return pending.promise; });
  const lease = h.lease(); let recovery; let logout;
  await React.act(async () => { recovery = lease.authorize(); await started.promise; });
  await React.act(async () => { logout = h.context.signOut(); await Promise.resolve(); });
  assert.equal(lease.isCurrent(), false);
  h.respond(() => ok({ user, session: session("synthetic-access-logout-proof-token") }));
  await React.act(async () => {
    pending.resolve(ok({ user, session: session("synthetic-access-stale-recovery-token") }));
    assert.equal((await recovery).ok, false);
    assert.equal((await logout).ok, true);
  });
  assert.equal(h.container.textContent, "", "successful logout must remove authenticated UI");
  assert.equal(h.revoked, true);
  assert.equal(h.requests.filter(path => path === "/api/v1/auth/logout").length, 1);
  assert.equal(lease.isCurrent(), false);
  assert.equal(h.renderedTokens.includes("synthetic-access-stale-recovery-token"), false, "obsolete recovery must never render");
  const rejectedBefore = h.rejectedAfterLogout;
  await React.act(async () => { h.remote(); });
  assert.ok(h.rejectedAfterLogout > rejectedBefore, "post-logout notification must recheck the revoked session");
  assert.equal(h.container.textContent, "", "post-logout bootstrap must not restore authenticated UI");
  assert.equal((await lease.authorize()).ok, false);
});

test("cross-tab notification fences old leases while cookie identity is rechecked", { timeout: 5000 }, async t => {
  const h = await mount(t, 900_000);
  const oldGetter = h.context.getCurrentAccessToken;
  const oldCapture = h.context.captureAccess;
  const lease = h.lease(); const pending = deferred(); const started = deferred();
  h.respond(() => { started.resolve(); return pending.promise; });
  await React.act(async () => { h.remote(); await started.promise; });
  assert.equal(lease.isCurrent(), false);
  assert.equal(h.context.captureAccess("synthetic-access-initial-token"), null);
  await React.act(async () => {
    pending.resolve(ok({ user: { ...user, id: "22222222-2222-4222-8222-222222222222" }, session: session("synthetic-access-other-token-token") }));
    await pending.promise;
  });
  assert.equal(h.context.principalId, "22222222-2222-4222-8222-222222222222");
  assert.equal(h.context.accessToken, "synthetic-access-other-token-token");
  assert.equal(oldGetter(), "");
  assert.equal(oldCapture("synthetic-access-other-token-token"), null);
  assert.equal(h.context.getCurrentAccessToken(), "synthetic-access-other-token-token");
  assert.equal(lease.isCurrent(), false);
  assert.equal((await lease.authorize()).ok, false);
});

test("a committed remote session change invalidates old callbacks even with the same principal and bearer", { timeout: 5000 }, async t => {
  const h = await mount(t, 900_000);
  const oldGetter = h.context.getCurrentAccessToken;
  const oldCapture = h.context.captureAccess;
  const lease = h.lease();
  h.respond(() => ok({ user, session: session("synthetic-access-initial-token") }));
  await React.act(async () => { h.remote(); });
  assert.equal(h.count, 2);
  assert.equal(h.context.principalId, user.id);
  assert.equal(h.context.accessToken, "synthetic-access-initial-token");
  assert.equal(oldGetter(), "");
  assert.equal(oldCapture("synthetic-access-initial-token"), null);
  assert.equal(lease.isCurrent(), false);
  assert.equal(h.context.getCurrentAccessToken(), "synthetic-access-initial-token");
  assert.ok(h.context.captureAccess("synthetic-access-initial-token"));
});

test("unmount invalidates outstanding access leases", { timeout: 5000 }, async t => {
  const h = await mount(t, 900_000);
  const lease = h.lease();
  await h.unmount();
  assert.equal(lease.isCurrent(), false);
  assert.equal((await lease.authorize()).ok, false);
  assert.equal(h.count, 1);
});


test("GK-003 navigation cannot reopen old principal while remote bootstrap is pending", { timeout: 5000 }, async t => {
  const h = await mount(t, 900_000);
  const oldCapture = h.context.captureAccess;
  const oldGetter = h.context.getCurrentAccessToken;
  const oldLease = h.lease(); const pending = deferred(); const started = deferred();
  h.respond(() => { started.resolve(); return pending.promise; });
  await React.act(async () => { h.remote(); await started.promise; });
  await h.navigate("/assets");
  const prematureLease = h.context.captureAccess("synthetic-access-initial-token");
  const prematureToken = h.context.getCurrentAccessToken();
  await React.act(async () => { pending.resolve(ok({ user: {...user,id:"22222222-2222-4222-8222-222222222222"},session:session("synthetic-access-other-token-token") })); await pending.promise; });
  assert.equal(prematureLease,null,"navigation reopened old principal during pending remote recovery");
  assert.equal(prematureToken,"","old bearer remains available during identity recheck");
  assert.equal(h.context.principalId,"22222222-2222-4222-8222-222222222222");
  assert.equal(h.context.accessToken,"synthetic-access-other-token-token");
  assert.equal(oldGetter(),"");
  assert.equal(oldCapture("synthetic-access-other-token-token"),null);
  assert.equal(oldLease.isCurrent(),false);
  assert.equal(h.count,2,"navigation did not add another bootstrap");
});


test("GK-003 failed remote identity recheck does not reopen stale access", { timeout: 5000 }, async t => {
  const h = await mount(t, 900_000);
  const getter = h.context.getCurrentAccessToken;
  const capture = h.context.captureAccess;
  h.respond(() => new Response(JSON.stringify({error:{code:"TEMPORARILY_UNAVAILABLE",message:"Temporary failure",details:[]},meta}),{status:503,headers:{"Content-Type":"application/json"}}));
  await React.act(async () => { h.remote(); });
  assert.equal(getter(),"");
  assert.equal(capture("synthetic-access-initial-token"),null);
  assert.match(h.container.textContent,/Retry session restoration/);
});


test("GK-003 returning from verification requires a fresh bootstrap", { timeout: 5000 }, async t => {
  const h = await mount(t, 900_000);
  const oldGetter = h.context.getCurrentAccessToken;
  const oldCapture = h.context.captureAccess;
  await h.navigate("/auth/verify");
  assert.equal(h.container.textContent,"verification");
  assert.equal(oldGetter(),"");
  assert.equal(oldCapture("synthetic-access-initial-token"),null);
  h.respond(() => ok({user:{...user,id:"33333333-3333-4333-8333-333333333333"},session:session("synthetic-access-verified-other-token-token")}));
  await h.navigate("/assets");
  assert.equal(h.count,2);
  assert.equal(h.context.principalId,"33333333-3333-4333-8333-333333333333");
  assert.equal(h.context.accessToken,"synthetic-access-verified-other-token-token");
  assert.equal(oldCapture("synthetic-access-verified-other-token-token"),null);
});
