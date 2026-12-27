// @ts-nocheck
import { contractExample as ex, summary as summaryFixture, positions as positionsFixture } from "./fixtures/response-contract.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://127.0.0.1:3001/portfolios" });
for (const [name, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, HTMLInputElement: dom.window.HTMLInputElement, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { AuthShell } = await import("../src/features/auth/components/AuthShell.tsx");
const { PortfolioListSlice } = await import("../src/features/portfolio/components/PortfolioListSlice.tsx");
const { PortfolioDetailSlice } = await import("../src/features/portfolio/components/PortfolioDetailSlice.tsx");
const user = { id: "11111111-1111-4111-8111-111111111111", email: "qa@example.test", language: "en", theme: "system", timezone: "UTC", privacyMode: true, createdAt: "2026-01-01T00:00:00Z" };
const meta = { requestId: "11111111-1111-4111-8111-111111111111", traceId: "22222222222222222222222222222222", generatedAt: "2026-12-17T00:00:00Z" };
const session = token => ({ accessToken: token, accessTokenExpiresAt: new Date(Date.now() + 900_000).toISOString(), csrfToken: "synthetic-csrf-token-only" });
const wire = (value, status = 200) => new Response(JSON.stringify({ ...value, meta }), { status, headers: { "Content-Type": "application/json" } });
const deny = () => wire({ error: { code: "UNAUTHORIZED", message: "Invalid or expired session", details: [] } }, 401);
const money = amount => ({ amount, currency: "RUB" });
const portfolio = { id: "44444444-4444-4444-8444-444444444444", name: "QA synthetic portfolio", baseCurrency: "RUB", version: 1, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
const empty = { items: [], pagination: { nextCursor: null, hasMore: false, limit: 20 } };
const summary = { ...summaryFixture(), portfolioId: portfolio.id, asOfDate: "2026-06-01", totalValue: money("0"), cashValue: money("0"), stockValue: money("0"), bondValue: money("0"), investedCapital: money("0"), dividendsReceived: money("0"), couponsReceived: money("0") };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const originalNow = Date.now;

async function settleUntil(predicate, description) {
  // Real clock: Date.now is deliberately advanced in the auth expiry test.
  const until = performance.now() + 3000;
  while (!predicate() && performance.now() < until) {
    await React.act(async () => { await new Promise(r => setTimeout(r, 5)); });
  }
  assert.ok(predicate(), `Timed out awaiting ${description}`);
}

async function mount(t, kind) {
  const originalFetch = globalThis.fetch;
  const oldLocks = Object.getOwnPropertyDescriptor(navigator, "locks");
  const oldChannel = Object.getOwnPropertyDescriptor(globalThis, "BroadcastChannel");
  Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, value: undefined });
  let tail = Promise.resolve();
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request(name, options, fn) {
    assert.equal(name, "openinvest-auth-session-v1"); assert.equal(options.mode, "exclusive");
    const task = tail.then(fn); tail = task.then(() => {}, () => {}); return task;
  } } });
  dom.window.sessionStorage.clear();
  let bootstraps = 0, expired = false, created = false, released = false;
  // The recovery owner captures its clock when AuthShell mounts. Install
  // this adjustable clock before mounting, not after expiry.
  Date.now = () => originalNow() + (expired ? 901_000 : 0);
  const commands = [], reads = [], unexpected = [];
  const responseGate = deferred();
  const readGate = deferred();
  const target = kind === "create" ? "/api/v1/portfolios" : "/api/v1/portfolios/44444444-4444-4444-8444-444444444444/imports/review";
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url, "http://127.0.0.1:8081").pathname;
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    if (path === "/api/v1/auth/bootstrap") {
      assert.equal(method, "POST"); assert.equal(init.credentials, "include");
      bootstraps++;
      return wire({ data: { user, session: session(bootstraps === 1 ? "synthetic-access-initial-token" : "synthetic-access-fresh-token") } });
    }
    const token = headers.get("Authorization");
    if (method === "POST" && path === target) {
      commands.push({ token, key: headers.get("Idempotency-Key"), body: JSON.parse(init.body) });
      if (expired && token !== "Bearer synthetic-access-fresh-token") return deny();
      await responseGate.promise;
      if (kind === "create") { created = true; return wire({ data: portfolio }, 201); }
      return wire({ data: { ...ex("imports", "reviewResponse"), portfolioId: portfolio.id, rows: [], summary: { totalRows: 0, appendableRows: 0, duplicateRows: 0, conflictRows: 0, invalidRows: 0 } } });
    }
    if (method !== "GET") { unexpected.push(`${method} ${path}`); return deny(); }
    reads.push({ path, token });
    if (expired && token !== "Bearer synthetic-access-fresh-token") return deny();
    // Keep a replacement read pending while the write/review is pending.
    // A token update must not unmount an in-progress form or erase its draft.
    if (expired && !released) await readGate.promise;
    if (path === "/api/v1/portfolios") return wire({ data: { ...empty, items: created ? [portfolio] : [] } });
    if (path === "/api/v1/portfolios/44444444-4444-4444-8444-444444444444") return wire({ data: portfolio });
    if (path.endsWith("/summary")) return wire({ data: summary });
    if (path.endsWith("/positions")) return wire({ data: positionsFixture() });
    if (path.endsWith("/cash-flow")) { const sample = ex("cash-flow", "cashFlowResponse"); return wire({ data: { ...sample, portfolioId: portfolio.id, fromDate: null, toDate: null, periods: [], totals: Object.fromEntries(Object.keys(sample.totals).map(key => [key, money("0.00000000")])) } }); }
    if (path.endsWith("/transactions")) return wire({ data: empty });
    unexpected.push(`${method} ${path}`); return deny();
  };
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  function release() { released = true; responseGate.resolve(); readGate.resolve(); }
  t.after(async () => {
    try {
      await React.act(async () => { release(); root.unmount(); });
    } finally {
      container.remove(); globalThis.fetch = originalFetch; Date.now = originalNow;
      dom.window.sessionStorage.clear();
      if (oldLocks) Object.defineProperty(navigator, "locks", oldLocks); else delete navigator.locks;
      if (oldChannel) Object.defineProperty(globalThis, "BroadcastChannel", oldChannel); else delete globalThis.BroadcastChannel;
    }
  });
  const Page = kind === "create" ? PortfolioListSlice : PortfolioDetailSlice;
  await React.act(async () => root.render(React.createElement(React.StrictMode, null,
    React.createElement(AuthShell, null, React.createElement(Page, { portfolioId: portfolio.id })))));
  return { container, commands, reads, unexpected, release, get bootstraps() { return bootstraps; },
    expire() { expired = true; } };
}

async function submit(form) {
  assert.ok(form, "real financial form must be mounted");
  await React.act(async () => { form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); });
}

function findButton(form, text) { return [...form.querySelectorAll("button")].find(button => button.textContent?.trim() === text); }

test("real create-portfolio form survives renewal while its command is pending", { timeout: 8000 }, async t => {
  const h = await mount(t, "create");
  await settleUntil(() => !!h.container.querySelector("form"), "initial empty portfolio form");
  const form = h.container.querySelector("form");
  assert.ok(findButton(form, "Create portfolio"));
  const input = form.querySelector("input");
  assert.ok(input);
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
  await React.act(async () => { setter.call(input, "QA synthetic portfolio"); input.dispatchEvent(new dom.window.Event("input", { bubbles: true })); input.dispatchEvent(new dom.window.Event("change", { bubbles: true })); });
  assert.equal(h.bootstraps, 1);
  const readsBeforeRenewal = h.reads.length;
  h.expire();
  await submit(form);
  await settleUntil(() => h.commands.length > 0, "create-portfolio request");
  assert.equal(h.bootstraps, 2, "expired access must recover before the command");
  assert.equal(h.commands.length, 1);
  assert.equal(h.commands[0].token, "Bearer synthetic-access-fresh-token");
  assert.equal(h.reads.length, readsBeforeRenewal, "automatic renewal must not trigger a replacement load");
  assert.match(h.commands[0].key ?? "", /^[A-Za-z0-9._:-]{16,128}$/);
  assert.deepEqual(h.commands[0].body, { name: "QA synthetic portfolio", baseCurrency: "RUB" });
  assert.ok(input.isConnected && h.container.contains(form), "renewal must not unmount the pending create form");
  assert.equal(input.value, "QA synthetic portfolio");
  assert.ok(form.querySelector('button[type="submit"]').disabled, "pending command must keep submit disabled");
  await React.act(async () => h.release());
  await settleUntil(() => !!h.container.querySelector('a[href="/portfolios/44444444-4444-4444-8444-444444444444"]'), "confirmed portfolio list refresh");
  assert.equal(h.commands.length, 1, "no automatic replay");
  assert.deepEqual(h.unexpected, []);
});

test("real CSV review retains selected file and result across access renewal", { timeout: 8000 }, async t => {
  const h = await mount(t, "review");
  await settleUntil(() => !!h.container.querySelector('input[type="file"]'), "CSV form");
  const input = h.container.querySelector('input[type="file"]');
  const form = input.closest("form");
  const csv = "type,ticker,amount\nDEPOSIT,,100\n";
  const file = { name: "synthetic.csv", size: csv.length, text: async () => csv };
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await React.act(async () => input.dispatchEvent(new dom.window.Event("change", { bubbles: true })));
  assert.match(form.textContent, /synthetic\.csv ready for review/);
  assert.equal(h.bootstraps, 1);
  const readsBeforeRenewal = h.reads.length;
  h.expire();
  await submit(form);
  await settleUntil(() => h.commands.length > 0, "CSV review request");
  assert.equal(h.bootstraps, 2, "expired access must recover before review");
  assert.equal(h.commands.length, 1);
  assert.equal(h.commands[0].token, "Bearer synthetic-access-fresh-token");
  assert.equal(h.reads.length, readsBeforeRenewal, "automatic renewal must not trigger a replacement load");
  assert.equal(h.commands[0].body.csvPayload, csv);
  assert.ok(input.isConnected && h.container.contains(form));
  assert.match(form.textContent, /synthetic\.csv ready for review/, "token renewal must not reset the selected CSV");
  assert.ok(form.querySelector('button[type="submit"]').disabled);
  await React.act(async () => h.release());
  await settleUntil(() => /Review complete\. Select only the rows/.test(h.container.textContent), "CSV review result");
  assert.match(form.textContent, /synthetic\.csv ready for review/);
  assert.equal(h.commands.length, 1);
  assert.deepEqual(h.unexpected, []);
});
