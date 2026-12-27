// @ts-nocheck
import { contractExample as ex, summary as summaryFixture, positions as positionsFixture } from "./fixtures/response-contract.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://127.0.0.1:3001/portfolios" });
for (const [name, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, Event: dom.window.Event, HTMLInputElement: dom.window.HTMLInputElement, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { AuthShell } = await import("../src/features/auth/components/AuthShell.tsx");
const { PortfolioListSlice } = await import("../src/features/portfolio/components/PortfolioListSlice.tsx");
const { PortfolioDetailSlice } = await import("../src/features/portfolio/components/PortfolioDetailSlice.tsx");
const user = { id: "11111111-1111-4111-8111-111111111111", email: "qa@example.test", language: "en", theme: "system", timezone: "UTC", privacyMode: true, createdAt: "2026-01-01T00:00:00Z" };
const meta = { requestId: "11111111-1111-4111-8111-111111111111", traceId: "22222222222222222222222222222222", generatedAt: "2026-12-17T00:00:00Z" };
const session = (token, offset) => ({ accessToken: token, accessTokenExpiresAt: new Date(Date.now() + offset).toISOString(), csrfToken: "synthetic-csrf-token-only" });
const wire = (value, status = 200) => new Response(JSON.stringify({ ...value, meta }), { status, headers: { "Content-Type": "application/json" } });
const money = amount => ({ amount, currency: "RUB" });
const portfolio = { id: "44444444-4444-4444-8444-444444444444", name: "QA restored portfolio", baseCurrency: "RUB", version: 1, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
const empty = { items: [], pagination: { nextCursor: null, hasMore: false, limit: 20 } };
const summary = { ...summaryFixture(), portfolioId: portfolio.id, asOfDate: "2026-06-01", totalValue: money("103750.00000000"), cashValue: money("62500.00000000"), stockValue: money("41250.00000000"), bondValue: money("0.00000000"), investedCapital: money("55000.00000000"), dividendsReceived: money("0.00000000"), couponsReceived: money("0.00000000") };
const deny = () => wire({ error: { code: "UNAUTHORIZED", message: "Invalid or expired session", details: [] } }, 401);

async function mount(t, Component, initialOffset, rejectOldReturns = false, failTransactions = false) {
  const originalFetch = globalThis.fetch;
  const oldLocks = Object.getOwnPropertyDescriptor(navigator, "locks");
  const oldChannel = Object.getOwnPropertyDescriptor(globalThis, "BroadcastChannel");
  Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, value: undefined });
  let tail = Promise.resolve();
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request(name, options, fn) {
    assert.equal(name, "openinvest-auth-session-v1"); assert.equal(options.mode, "exclusive");
    const task = tail.then(fn); tail = task.then(() => {}, () => {}); return task;
  } } });
  let bootstraps = 0;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    const parsed = new URL(url, "http://127.0.0.1:8081");
    const path = parsed.pathname;
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    if (path === "/api/v1/auth/bootstrap") {
      assert.equal(method, "POST"); assert.equal(init.credentials, "include");
      bootstraps++;
      return wire({ data: { user, session: bootstraps === 1 ? session("synthetic-access-initial-token", initialOffset) : session("synthetic-access-fresh-token", 900_000) } });
    }
    requests.push({ path, method, token: headers.get("Authorization"), date: parsed.searchParams.get("asOfDate") });
    if (method !== "GET") throw new Error("Unexpected mutation: " + path);
    if (headers.get("Authorization") !== "Bearer synthetic-access-fresh-token" && (initialOffset < 0 || (rejectOldReturns && path.endsWith("/returns")))) return deny();
    if (path === "/api/v1/portfolios") return wire({ data: { ...empty, items: [portfolio] } });
    if (path === "/api/v1/portfolios/44444444-4444-4444-8444-444444444444") return wire({ data: portfolio });
    if (path.endsWith("/summary")) return wire({ data: summary });
    if (failTransactions && path.endsWith("/transactions")) {
      return wire({
        error: {
          code: "NOT_FOUND",
          message: "Resource not found",
          details: [],
        },
      }, 404);
    }
    if (path.endsWith("/positions")) return wire({ data: positionsFixture() });
    if (path.endsWith("/cash-flow")) { const sample = ex("cash-flow", "cashFlowResponse"); return wire({ data: { ...sample, portfolioId: portfolio.id, fromDate: null, toDate: null, periods: [], totals: Object.fromEntries(Object.keys(sample.totals).map(key => [key, money("0.00000000")])) } }); }
    if (path.endsWith("/transactions")) return wire({ data: empty });
    if (path.endsWith("/returns")) return wire({ data: { ...ex("portfolio-returns", "availableResponse"), portfolioId: portfolio.id, status: "AVAILABLE", xirr: "0.63321811", terminalPortfolioValue: money("122500.00000000"), asOfDate: parsed.searchParams.get("asOfDate") } });
    throw new Error("Unexpected route: " + path);
  };
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await React.act(async () => root.unmount()); container.remove(); globalThis.fetch = originalFetch;
    if (oldLocks) Object.defineProperty(navigator, "locks", oldLocks); else delete navigator.locks;
    if (oldChannel) Object.defineProperty(globalThis, "BroadcastChannel", oldChannel); else delete globalThis.BroadcastChannel;
  });
  await React.act(async () => root.render(React.createElement(React.StrictMode, null,
    React.createElement(AuthShell, null, React.createElement(Component, { portfolioId: portfolio.id })))));
  return { container, requests, get bootstraps() { return bootstraps; } };
}

test("real portfolio list renews expired access before its GET", { timeout: 5000 }, async t => {
  const h = await mount(t, PortfolioListSlice, -1000);
  assert.equal(h.bootstraps, 2, "one initial bootstrap plus one recovery");
  assert.ok(h.requests.length > 0, "portfolio list must actually load");
  assert.ok(h.requests.every(r => r.method === "GET" && r.token === "Bearer synthetic-access-fresh-token"));
  assert.match(h.container.textContent, /QA restored portfolio/);
});

test("real portfolio detail recovers before the initial five read endpoints", { timeout: 5000 }, async t => {
  const h = await mount(t, PortfolioDetailSlice, -1000);
  assert.equal(h.bootstraps, 2, "one initial bootstrap plus one recovery");
  const expected = ["", "/summary", "/positions", "/cash-flow", "/transactions"].map(s => "/api/v1/portfolios/44444444-4444-4444-8444-444444444444" + s);
  for (const path of expected) assert.ok(h.requests.some(r => r.path === path), `missing ${path}`);
  assert.ok(h.requests.every(r => r.method === "GET" && r.token === "Bearer synthetic-access-fresh-token"));
  assert.match(h.container.textContent, /QA restored portfolio/);
  assert.match(h.container.textContent, /103 750\.00/);
});

test("real portfolio XIRR recovers after validated 401 without page reload", { timeout: 5000 }, async t => {
  const h = await mount(t, PortfolioDetailSlice, 900_000, true);
  assert.equal(h.bootstraps, 1, "fresh initial session must not recover");
  const date = h.container.querySelector('input[aria-label="XIRR date"]');
  assert.ok(date, "real PerformanceBlock date input is required");
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
  await React.act(async () => {
    setter.call(date, "2026-06-01");
    date.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    date.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
  const returns = h.requests.filter(r => r.path.endsWith("/returns"));
  assert.ok(returns.some(r => r.token === "Bearer synthetic-access-initial-token"), "negative control: rejected XIRR read must occur");
  assert.equal(h.bootstraps, 2);
  assert.ok(returns.some(r => r.token === "Bearer synthetic-access-fresh-token" && r.date === "2026-06-01"));
  assert.match(h.container.textContent, /63\.321811%/);
  assert.doesNotMatch(h.container.textContent, /Invalid or expired session/);
  assert.ok(h.requests.every(r => r.method === "GET"));
});

// QA-03: exact dispatch count under real React Strict Mode.
test("QA-03 list mount sends one GET despite Strict Mode effect replay", { timeout: 5000 }, async t => {
  const h = await mount(t, PortfolioListSlice, 900_000);
  assert.equal(h.bootstraps, 1);
  assert.match(h.container.textContent, /QA restored portfolio/);
  assert.deepEqual(h.requests.map(r => r.path), ["/api/v1/portfolios"]);
});

for (const offset of [900_000, -1000]) {
  test(`QA-03 detail mount sends exactly five GETs with ${offset < 0 ? "expired" : "synthetic-access-fresh-token"} access`, { timeout: 5000 }, async t => {
    const h = await mount(t, PortfolioDetailSlice, offset);
    assert.equal(h.bootstraps, offset < 0 ? 2 : 1);
    assert.match(h.container.textContent, /103 750\.00/);
    const expected = ["", "/summary", "/positions", "/cash-flow", "/transactions"]
      .map(s => "/api/v1/portfolios/44444444-4444-4444-8444-444444444444" + s).sort();
    assert.deepEqual(h.requests.map(r => r.path).sort(), expected);
    assert.ok(h.requests.every(r => r.method === "GET"));
  });
}


test("QA-D empty history requires successful response", async t => {
  const h = await mount(t, PortfolioDetailSlice, 900_000);
  assert.match(h.container.textContent, /No transactions yet/);
});

test("QA-D history failure is not rendered as empty history", async t => {
  const h = await mount(t, PortfolioDetailSlice, 900_000, false, true);
  assert.match(h.container.textContent, /Resource not found/);
  assert.doesNotMatch(h.container.textContent, /No transactions yet/);
});

test("QA-D portfolio cards hide technical version and retain navigation", async t => {
  const h = await mount(t, PortfolioListSlice, 900_000);
  assert.doesNotMatch(h.container.textContent, /Version/);
  assert.ok(h.container.querySelector('a[href="/portfolios/44444444-4444-4444-8444-444444444444"]'));
});


test("GK-002 peer valuation notification revalidates exactly five authenticated reads without page reload", { timeout: 5000 }, async t => {
  const h = await mount(t, PortfolioDetailSlice, 900_000);
  const { createHash } = await import("node:crypto");
  const prefix = "oi:manual-valuation-change:v1:";
  const key = (principal, id) => prefix + createHash("sha256").update(JSON.stringify([principal, id])).digest("hex");
  const signal = (key, newValue) => window.dispatchEvent(new dom.window.StorageEvent("storage", { key, newValue, storageArea: window.localStorage }));
  assert.equal(h.requests.length, 5);
  await React.act(async () => {
    signal(key("22222222-2222-4222-8222-222222222222", portfolio.id), "foreign");
    signal(key(user.id, "other-portfolio"), "foreign");
    signal(key(user.id, portfolio.id), null);
    await new Promise(resolve => setTimeout(resolve, 30));
  });
  assert.equal(h.requests.length, 5);
  await React.act(async () => {
    signal(key(user.id, portfolio.id), "change");
    for (let i=0; i<100 && h.requests.length<10; i++) await new Promise(resolve => setTimeout(resolve, 10));
  });
  assert.equal(h.requests.length,10);
  assert.deepEqual(h.requests.slice(5).map(r=>r.path).sort(),h.requests.slice(0,5).map(r=>r.path).sort());
  assert.ok(h.requests.every(r=>r.method==="GET" && r.token==="Bearer synthetic-access-initial-token"));
  assert.equal(h.bootstraps,1);
  assert.match(h.container.textContent,/QA restored portfolio/);
});

// Real mounted page, real API client; fetch transport held after its first dispatch.
// No sleeps determine the ordering of the overlapping manual load.
test("QA-03 overlapping manual reload joins the pending five-read flight", { timeout: 5000 }, async t => {
  const h = await mount(t, PortfolioDetailSlice, 900_000);
  const reload = () => Array.from(h.container.querySelectorAll('button')).find(b => b.textContent === 'Reload');
  const originalFetch = globalThis.fetch;
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  let allStarted;
  const started = new Promise(resolve => { allStarted = resolve; });
  let dispatched = 0;
  globalThis.fetch = async (url, init) => {
    const result = await originalFetch(url, init);
    if ((init.method ?? 'GET') === 'GET') {
      if (++dispatched === 5) allStarted();
      await hold;
    }
    return result;
  };
  try {
    assert.equal(h.requests.length, 5);
    await React.act(async () => { reload().click(); await started; });
    assert.equal(h.requests.length, 10);
    await React.act(async () => { reload().click(); });
    assert.equal(h.requests.length, 10, 'second reload must join, not dispatch another five GETs');
    await React.act(async () => { release(); });
    assert.match(h.container.textContent, /103 750\.00/);
    await React.act(async () => { reload().click(); });
    assert.equal(h.requests.length, 15, 'a completed flight must not be a response cache');
  } finally {
    await React.act(async () => { release(); });
    globalThis.fetch = originalFetch;
  }
});

test("QA-04 manual reload during Retry-After shares the original retry budget", { timeout: 7000 }, async t => {
  const h = await mount(t, PortfolioDetailSlice, 900_000);
  const reload = () => Array.from(h.container.querySelectorAll('button')).find(b => b.textContent === 'Reload');
  const originalFetch = globalThis.fetch;
  const attempts = [];
  let seen429;
  const throttled = new Promise(resolve => { seen429 = resolve; });
  let retried;
  const retry = new Promise(resolve => { retried = resolve; });
  globalThis.fetch = async (url, init) => {
    const path = new URL(url, 'http://localhost').pathname;
    attempts.push({ path, time: performance.now() });
    if (path.endsWith('/cash-flow')) {
      if (attempts.filter(a => a.path === path).length === 1) {
        seen429();
        return new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Too many concurrent portfolio projection requests', details: [] }, meta }), { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '1' } });
      }
      retried();
    }
    return originalFetch(url, init);
  };
  try {
    await React.act(async () => { reload().click(); await throttled; });
    await React.act(async () => { reload().click(); });
    await React.act(async () => { await retry; });
    assert.equal(attempts.length, 6, 'five initial GETs plus one bounded retry');
    const cash = attempts.filter(a => a.path.endsWith('/cash-flow'));
    assert.equal(cash.length, 2);
    assert.ok(cash[1].time - cash[0].time >= 990, 'Retry-After must be respected');
    assert.match(h.container.textContent, /103 750\.00/);
  } finally { globalThis.fetch = originalFetch; }
});
