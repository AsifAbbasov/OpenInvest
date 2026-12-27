import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { summary, positions, contractExample } from "./fixtures/response-contract.mjs";
import * as api from "../src/common/api/openinvest.ts";
import { createAccessRecovery } from "../src/features/auth/access-recovery.ts";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const now = Date.parse("2026-12-17T12:00:00Z");
const user = { id: "qa-user", email: "qa@example.test", language: "en", theme: "system", timezone: "UTC", privacyMode: true, createdAt: "2026-01-01T00:00:00Z" };
const meta = { requestId: "11111111-1111-4111-8111-111111111111", traceId: "22222222222222222222222222222222", generatedAt: "2026-12-17T12:00:00Z" };
const session = (token, expiry = now + 900_000) => ({ accessToken: token, accessTokenExpiresAt: new Date(expiry).toISOString(), csrfToken: "test-proof" });
const stateFor = (token, expiry) => ({ status: "authenticated", user, session: session(token, expiry), message: null });
const ok = (data = contractExample("portfolio-returns", "unavailableResponse")) => new Response(JSON.stringify({ data, meta }), { status: 200, headers: { "Content-Type": "application/json" } });
const failure = (status, code) => new Response(JSON.stringify({ error: { code, message: code, details: [] }, meta }), { status, headers: { "Content-Type": "application/json" } });
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

function harness(expiry = now + 900_000) {
  let state = stateFor("old", expiry), epoch = 0, calls = 0;
  const wire = () => ({ ok: true, data: { user, session: session("new") }, requestId: meta.requestId });
  let bootstrap = async () => wire();
  const recovery = createAccessRecovery({
    getState: () => state, getEpoch: () => String(epoch), isBlocked: () => false,
    now: () => now, bootstrap: () => { calls++; return bootstrap(); },
    decodeBootstrap: r => r.ok ? { status: "authenticated", ...r.data, message: null } : { status: "anonymous", message: null },
    commit: next => { state = next; },
  });
  return { auth: { accessToken: "old", captureAccess: recovery.capture },
    get calls() { return calls; }, wire, respond(fn) { bootstrap = fn; },
    invalidate() { epoch++; state = stateFor("other"); } };
}
const bearer = init => new Headers(init.headers).get("Authorization");
const pid = contractExample("portfolios", "detailResponse").id;
const returnExample = contractExample("portfolio-returns", "unavailableResponse");
const cashPid = contractExample("cash-flow", "cashFlowResponse").portfolioId;
const returns = (h, signal) => api.getPortfolioReturns(returnExample.portfolioId, h.auth, { asOfDate: returnExample.asOfDate, signal });

test("expired bearer is renewed before any protected portfolio read is dispatched", async () => {
  const h = harness(now - 1), sent = [];
  globalThis.fetch = async (_url, init) => { sent.push(bearer(init)); return ok(); };
  assert.equal((await returns(h)).ok, true);
  assert.deepEqual(sent, ["Bearer new"]);
  assert.equal(h.calls, 1);
});

test("six protected read endpoints share one restoration and use only the new bearer", async () => {
  const h = harness(now - 1), sent = [];
  globalThis.fetch = async (url, init) => { sent.push([new URL(url, "http://localhost").pathname, bearer(init)]); const path = new URL(url, "http://localhost").pathname;
    return ok(path.endsWith("/summary") ? {...summary(),portfolioId:pid} : path.endsWith("/positions") ? positions() : path.endsWith("/cash-flow") ? contractExample("cash-flow", "cashFlowResponse") : path.endsWith("/transactions") ? contractExample("transactions", "listResponse") : path.endsWith("/portfolios") ? contractExample("portfolios", "listResponse") : contractExample("portfolios", "detailResponse")); };
  const results = await Promise.all([
    api.listPortfolios(h.auth), api.getPortfolio(pid, h.auth), api.getPortfolioSummary(pid, h.auth),
    api.getPortfolioPositions(pid, h.auth), api.getPortfolioCashFlow(cashPid, h.auth), api.listTransactions(pid, h.auth),
  ]);
  assert.ok(results.every(r => r.ok));
  assert.equal(h.calls, 1); assert.equal(sent.length, 6);
  assert.ok(sent.every(([, token]) => token === "Bearer new"));
  assert.equal(new Set(sent.map(([path]) => path)).size, 6);
});

test("validated 401 read is retried exactly once with a different bearer", async () => {
  const h = harness(), sent = [];
  globalThis.fetch = async (_url, init) => { sent.push(bearer(init)); return sent.length === 1 ? failure(401, "UNAUTHORIZED") : ok(); };
  assert.equal((await returns(h)).ok, true);
  assert.deepEqual(sent, ["Bearer old", "Bearer new"]); assert.equal(h.calls, 1);
});

test("second 401 stops the read retry loop", async () => {
  const h = harness(), sent = [];
  globalThis.fetch = async (_url, init) => { sent.push(bearer(init)); return failure(401, "UNAUTHORIZED"); };
  const r = await returns(h);
  assert.equal(r.ok, false); assert.equal(r.status, 401);
  assert.deepEqual(sent, ["Bearer old", "Bearer new"]); assert.equal(h.calls, 1);
});

test("malformed 401, forbidden and rate-limited reads never trigger access recovery", async () => {
  const h = harness(); let sent = 0;
  for (const response of [new Response("not JSON", { status: 401 }), failure(403, "FORBIDDEN"), failure(429, "RATE_LIMITED")]) {
    globalThis.fetch = async () => { sent++; return response; };
    assert.equal((await returns(h)).ok, false);
  }
  assert.equal(sent, 3); assert.equal(h.calls, 0);
});

test("account invalidation while bootstrap is pending prevents the protected read", async () => {
  const h = harness(now - 1), gate = deferred(), started = deferred(); let sent = 0;
  h.respond(() => { started.resolve(); return gate.promise; });
  globalThis.fetch = async () => { sent++; return ok(); };
  const work = returns(h);
  await Promise.race([started.promise, work]);
  assert.equal(h.calls, 1, "bootstrap must start before the protected read");
  h.invalidate(); gate.resolve(h.wire());
  assert.equal((await work).ok, false); assert.equal(sent, 0);
});

test("aborting while bootstrap is pending prevents a subsequent protected read", async () => {
  const h = harness(now - 1), gate = deferred(), started = deferred(); const controller = new AbortController(); let sent = 0;
  h.respond(() => { started.resolve(); return gate.promise; });
  globalThis.fetch = async () => { sent++; return ok(); };
  const work = returns(h, controller.signal);
  await Promise.race([started.promise, work]);
  assert.equal(h.calls, 1);
  controller.abort(); gate.resolve(h.wire());
  const result = await work;
  assert.equal(result.ok, false); assert.equal(result.failureKind, "CANCELLED"); assert.equal(sent, 0);
});

test("account invalidation during a read discards the stale success", async () => {
  const h = harness(), gate = deferred(), started = deferred();
  globalThis.fetch = async () => { started.resolve(); return gate.promise; };
  const work = returns(h); await started.promise;
  h.invalidate(); gate.resolve(ok());
  assert.equal((await work).ok, false);
});

test("an unknown bearer cannot dispatch a protected read when a recovery owner is supplied", async () => {
  const h = harness(); let sent = 0;
  globalThis.fetch = async () => { sent++; return ok(); };
  const r = await api.listPortfolios({ ...h.auth, accessToken: "unknown" });
  assert.equal(r.ok, false); assert.equal(sent, 0); assert.equal(h.calls, 0);
});

test("financial mutation is never replayed by the read-only recovery integration", async () => {
  const h = harness(); const sent = [];
  globalThis.fetch = async (_url, init) => { sent.push([init.method, bearer(init), new Headers(init.headers).get("Idempotency-Key")]); return failure(401, "UNAUTHORIZED"); };
  const key = "33333333-3333-4333-8333-333333333333";
  const result = await api.createPortfolio({ name: "Synthetic", baseCurrency: "RUB" }, { ...h.auth, idempotencyKey: key });
  assert.equal(result.ok, false); assert.equal(result.status, 401); assert.equal(result.completion, "REJECTED");
  assert.deepEqual(sent, [["POST", "Bearer old", key]]); assert.equal(h.calls, 0);
});

// QA-04: retry only a validated, explicitly throttled protected read.
function rateLimitedRead(retryAfter = "1") {
  const headers = { "Content-Type": "application/json" };
  if (retryAfter !== null) headers["Retry-After"] = retryAfter;
  return new Response(JSON.stringify({
    error: { code: "RATE_LIMITED", message: "Too many concurrent portfolio projection requests", details: [] }, meta,
  }), { status: 429, headers });
}

test("QA-04 cash-flow read honors Retry-After and succeeds on one retry", { timeout: 5000 }, async () => {
  const h = harness(), sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ at: performance.now(), path: new URL(url, "http://localhost").pathname, token: bearer(init) });
    return sent.length === 1 ? rateLimitedRead() : ok(contractExample("cash-flow", "cashFlowResponse"));
  };
  const result = await api.getPortfolioCashFlow(cashPid, h.auth);
  assert.equal(result.ok, true);
  assert.equal(sent.length, 2);
  assert.ok(sent[1].at - sent[0].at >= 990, "must respect the one-second server delay");
  assert.equal(sent[0].path, sent[1].path);
  assert.equal(sent[0].token, sent[1].token);
  assert.equal(h.calls, 0, "throttling is not an auth rejection");
});

test("QA-04 persistent throttling stops after one retry", { timeout: 5000 }, async () => {
  const h = harness(); let sent = 0;
  globalThis.fetch = async () => { sent++; return rateLimitedRead(); };
  const result = await returns(h);
  assert.equal(result.ok, false);
  assert.equal(result.status, 429);
  assert.equal(result.retryAfterSeconds, 1);
  assert.equal(sent, 2);
  assert.equal(h.calls, 0);
});

test("QA-04 cancelling during Retry-After prevents a second request", { timeout: 5000 }, async () => {
  const h = harness(), controller = new AbortController(); let sent = 0, timer;
  globalThis.fetch = async () => {
    sent++;
    timer = setTimeout(() => controller.abort(), 50);
    return rateLimitedRead();
  };
  try {
    const result = await returns(h, controller.signal);
    assert.equal(result.ok, false);
    assert.equal(result.failureKind, "CANCELLED");
    assert.equal(sent, 1);
    assert.equal(h.calls, 0);
  } finally { clearTimeout(timer); }
});

test("QA-04 session invalidation during Retry-After prevents retry", { timeout: 5000 }, async () => {
  const h = harness(); let sent = 0, timer;
  globalThis.fetch = async () => {
    sent++;
    timer = setTimeout(() => h.invalidate(), 50);
    return rateLimitedRead();
  };
  try {
    const result = await returns(h);
    assert.equal(result.ok, false);
    assert.equal(result.failureKind, "REQUEST_SETUP");
    assert.equal(sent, 1);
    assert.equal(h.calls, 0);
  } finally { clearTimeout(timer); }
});

test("QA-04 missing, malformed or excessive Retry-After does not start automatic retry", { timeout: 5000 }, async () => {
  const h = harness(); let sent = 0;
  for (const header of [null, "invalid", "120"]) {
    globalThis.fetch = async () => { sent++; return rateLimitedRead(header); };
    const result = await returns(h);
    assert.equal(result.ok, false);
    assert.equal(result.status, 429);
  }
  assert.equal(sent, 3);
  assert.equal(h.calls, 0);
});

// QA-04: one total retry budget across authentication and throttling.
for (const firstStatus of [401, 429]) {
  test(`QA-04 mixed ${firstStatus} and ${firstStatus === 401 ? 429 : 401} responses stop at two dispatches`, { timeout: 5000 }, async () => {
    const h = harness(); let sent = 0;
    const first = () => firstStatus === 401 ? failure(401, "UNAUTHORIZED") : rateLimitedRead();
    const second = () => firstStatus === 401 ? rateLimitedRead() : failure(401, "UNAUTHORIZED");
    globalThis.fetch = async () => ++sent === 1 ? first() : second();
    const result = await returns(h);
    assert.equal(result.ok, false);
    assert.equal(result.status, firstStatus === 401 ? 429 : 401);
    assert.equal(sent, 2);
    assert.equal(h.calls, firstStatus === 401 ? 1 : 0);
  });
}

test("QA-04 auth readSignal cancels an obsolete cash-flow retry", { timeout: 5000 }, async () => {
  const h = harness(), controller = new AbortController(); let sent = 0, timer;
  globalThis.fetch = async (_url, init) => {
    sent++;
    assert.equal(init.signal, controller.signal);
    timer = setTimeout(() => controller.abort(), 20);
    return rateLimitedRead();
  };
  try {
    const result = await api.getPortfolioCashFlow(cashPid, { ...h.auth, readSignal: controller.signal });
    assert.equal(result.ok, false);
    assert.equal(result.failureKind, "CANCELLED");
    assert.equal(sent, 1);
    assert.equal(h.calls, 0);
  } finally { clearTimeout(timer); }
});

test("QA-04 malformed 429 with Retry-After never starts a retry", { timeout: 5000 }, async () => {
  const h = harness(); let sent = 0;
  globalThis.fetch = async () => {
    sent++;
    return new Response("not JSON", { status: 429, headers: { "Retry-After": "1" } });
  };
  const result = await returns(h);
  assert.equal(result.ok, false);
  assert.equal(result.status, 429);
  assert.equal(sent, 1);
  assert.equal(h.calls, 0);
});


test("Retry-After HTTP-date is preserved as seconds without replaying a command", async () => {
  const h = harness();
  const clock = Date.now;
  Date.now = () => now;
  let sent = 0;
  globalThis.fetch = async () => { sent++; return rateLimitedRead(new Date(now + 2000).toUTCString()); };
  try {
    const result = await api.createPortfolio({ name: "Synthetic", baseCurrency: "RUB" }, { ...h.auth, idempotencyKey: "33333333-3333-4333-8333-333333333333" });
    assert.equal(result.ok, false);
    assert.equal(result.retryAfterSeconds, 2);
    assert.equal(sent, 1);
  } finally { Date.now = clock; }
});

for (const value of ["0", new Date(now - 1000).toUTCString()]) {
  test(`expired or zero Retry-After permits only one immediate safe-read retry: ${value}`, async () => {
    const h = harness(); let sent = 0;
    globalThis.fetch = async () => ++sent === 1 ? rateLimitedRead(value) : ok(contractExample("cash-flow", "cashFlowResponse"));
    const result = await api.getPortfolioCashFlow(cashPid, h.auth);
    assert.equal(result.ok, true);
    assert.equal(sent, 2);
  });
}
