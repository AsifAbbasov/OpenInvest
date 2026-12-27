import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { positions, contractExample } from "./fixtures/response-contract.mjs";
import * as api from "../src/common/api/openinvest.ts";
import { createAccessRecovery } from "../src/features/auth/access-recovery.ts";

// Synthetic responses only: no database, real cookies or real financial requests.
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const now = Date.parse("2026-12-17T12:00:00Z");
const user = { id: "qa-user", email: "qa@example.test", language: "en", theme: "system", timezone: "UTC", privacyMode: true, createdAt: "2026-01-01T00:00:00Z" };
const meta = { requestId: "11111111-1111-4111-8111-111111111111", traceId: "22222222222222222222222222222222", generatedAt: "2026-12-17T12:00:00Z" };
const session = (accessToken, expiry = now + 900_000) => ({ accessToken, accessTokenExpiresAt: new Date(expiry).toISOString(), csrfToken: "synthetic-proof" });
const stateFor = (token, expiry) => ({ status: "authenticated", user, session: session(token, expiry), message: null });
const ok = (data = contractExample("portfolios", "createResponse"), status = 201) => new Response(JSON.stringify({ data, meta }), { status, headers: { "Content-Type": "application/json" } });
const failure = (status, code) => new Response(JSON.stringify({ error: { code, message: code, details: [] }, meta }), { status, headers: { "Content-Type": "application/json" } });
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const key = "33333333-3333-4333-8333-333333333333";
const money = { amount: "400.00000000", currency: "RUB" };
const portfolio = { name: "Synthetic portfolio", baseCurrency: "RUB" };
const valuation = { marketPrice: money, asOfDate: "2026-06-01" };
const transaction = { transactionType: "DEPOSIT", ticker: null, quantity: null, unitPrice: null, grossAmount: money, tradeDate: "2026-06-01" };
const correction = { expectedRevision: 1, reason: "Synthetic correction", corrected: transaction };
const reversal = { expectedRevision: 1, reason: "Synthetic reversal", effectiveDate: "2026-06-01" };
const review = { sourceAccountLabel: "Synthetic", csvPayload: "synthetic CSV" };
const append = { ...review, sourceFileHash: "synthetic-hash", reviewToken: "synthetic-review", decisions: [{ rowNumber: 1, rowHash: "synthetic-row", action: "APPROVE" }] };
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
  return { auth: { accessToken: "old", captureAccess: recovery.capture, idempotencyKey: key },
    get calls() { return calls; }, wire, respond(fn) { bootstrap = fn; },
    invalidate() { epoch++; state = { ...stateFor("other"), user: { ...user, id: "other-user" } }; } };
}
const pid = contractExample("portfolios", "detailResponse").id;
const tid = contractExample("transactions", "patchResponse").id;
const create = h => api.createPortfolio(portfolio, h.auth);
const inspect = (url, init) => {
  const headers = new Headers(init.headers);
  return { path: new URL(url, "http://localhost").pathname, method: init.method, bearer: headers.get("Authorization"), key: headers.get("Idempotency-Key"), body: init.body === undefined ? undefined : JSON.parse(init.body) };
};

test("all eight protected commands renew expired access before dispatch and preserve request identity and payload", async () => {
  const h = harness(now - 1), sent = [];
  globalThis.fetch = async (url, init) => { sent.push(inspect(url, init)); const path = String(url);
    return ok(path.includes("/valuations/") ? positions() : path.endsWith("/imports/review") ? contractExample("imports", "reviewResponse") : path.endsWith("/imports/append") ? contractExample("imports", "appendResponse") : path.includes("/transactions") ? contractExample("transactions", init.method === "DELETE" ? "deleteResponse" : init.method === "PATCH" ? "patchResponse" : "createResponse") : undefined, init.method === "POST" && /\/portfolios$|\/transactions$|\/imports\/append$/.test(path) ? 201 : 200); };
  const results = await Promise.all([
    create(h), api.appendTransaction(pid, transaction, h.auth),
    api.correctTransaction(pid, tid, correction, h.auth), api.reverseTransaction(pid, tid, reversal, h.auth),
    api.upsertManualValuation(pid, "SBER", valuation, h.auth, {commandId:key,fence:"v2:0:1"}), api.clearManualValuation(pid, "SBER", h.auth, {commandId:key,fence:"v2:0:1"}),
    api.reviewPortfolioImport(pid, review, h.auth), api.appendReviewedPortfolioImport(pid, append, h.auth),
  ]);
  assert.ok(results.every(r => r.ok));
  assert.equal(h.calls, 1, "one shared bootstrap before commands");
  assert.equal(sent.length, 8, "exactly one dispatch per command");
  const expected = [
    ["/api/v1/portfolios", "POST", key, portfolio],
    [`/api/v1/portfolios/${pid}/transactions`, "POST", key, transaction],
    [`/api/v1/portfolios/${pid}/transactions/${tid}`, "PATCH", key, correction],
    [`/api/v1/portfolios/${pid}/transactions/${tid}`, "DELETE", key, reversal],
    [`/api/v1/portfolios/${pid}/valuations/SBER`, "PUT", key, valuation],
    [`/api/v1/portfolios/${pid}/valuations/SBER`, "DELETE", key, undefined],
    [`/api/v1/portfolios/${pid}/imports/review`, "POST", null, review],
    [`/api/v1/portfolios/${pid}/imports/append`, "POST", key, append],
  ];
  for (const [path, method, expectedKey, body] of expected) {
    assert.deepEqual(sent.find(s => s.path === path && s.method === method), { path, method, bearer: "Bearer new", key: expectedKey, body });
  }
});

test("failed bootstrap is a rejected unsent financial command, even if bootstrap outcome is unknown", async () => {
  for (const problem of [
    { ok: false, failureKind: "NETWORK", completion: "UNKNOWN", message: "synthetic loss" },
    { ok: false, status: 429, failureKind: "RATE_LIMITED", retryAfterSeconds: 60, message: "synthetic limit" },
    { ok: false, status: 401, failureKind: "AUTHENTICATION", message: "synthetic expired session" },
  ]) {
    const h = harness(now - 1); let sent = 0;
    h.respond(async () => problem);
    globalThis.fetch = async () => { sent++; return ok(); };
    const r = await create(h);
    assert.equal(r.ok, false); assert.equal(r.completion, "REJECTED");
    assert.equal(r.failureKind, problem.failureKind);
    assert.equal(r.retryAfterSeconds, problem.retryAfterSeconds);
    assert.equal(sent, 0); assert.equal(h.calls, 1);
  }
});

test("account invalidation while bootstrap is pending prevents financial dispatch", async () => {
  const h = harness(now - 1), gate = deferred(), started = deferred(); let sent = 0;
  h.respond(() => { started.resolve(); return gate.promise; });
  globalThis.fetch = async () => { sent++; return ok(); };
  const work = create(h);
  try {
    await Promise.race([started.promise, work]);
    assert.equal(h.calls, 1);
    h.invalidate(); gate.resolve(h.wire());
    const r = await work;
    assert.equal(r.ok, false); assert.equal(r.completion, "REJECTED"); assert.equal(sent, 0);
  } finally { gate.resolve(h.wire()); await work; }
});

test("abort during bootstrap rejects unsent manual valuation", async () => {
  const h = harness(now - 1), gate = deferred(), started = deferred(), controller = new AbortController(); let sent = 0;
  h.respond(() => { started.resolve(); return gate.promise; });
  globalThis.fetch = async () => { sent++; return ok(); };
  const work = api.upsertManualValuation(pid, "SBER", valuation, h.auth, { signal: controller.signal, commandId:key, fence:"v2:0:1" });
  try {
    await Promise.race([started.promise, work]); assert.equal(h.calls, 1);
    controller.abort(); gate.resolve(h.wire());
    const r = await work;
    assert.equal(r.ok, false); assert.equal(r.failureKind, "CANCELLED"); assert.equal(r.completion, "REJECTED"); assert.equal(sent, 0);
  } finally { gate.resolve(h.wire()); await work; }
});

test("unknown bearer is rejected before any financial command", async () => {
  const h = harness(); let sent = 0;
  globalThis.fetch = async () => { sent++; return ok(); };
  const r = await api.createPortfolio(portfolio, { ...h.auth, accessToken: "unknown" });
  assert.equal(r.ok, false); assert.equal(r.completion, "REJECTED"); assert.equal(sent, 0); assert.equal(h.calls, 0);
});

test("account invalidation after dispatch never publishes obsolete success or replays a financial write", async () => {
  const h = harness(), gate = deferred(), started = deferred(); let sent = 0;
  globalThis.fetch = async () => { sent++; started.resolve(); return gate.promise; };
  const work = create(h);
  try {
    await Promise.race([started.promise, work]); assert.equal(sent, 1);
    h.invalidate(); gate.resolve(ok());
    const r = await work;
    assert.equal(r.ok, false); assert.equal(r.completion, "UNKNOWN"); assert.equal(r.requestId, meta.requestId); assert.equal(sent, 1);
  } finally { gate.resolve(ok()); await work; }
});

test("validated rejection, throttling, server failure and network loss never replay a financial command", async () => {
  for (const [respond, completion] of [
    [async () => failure(401, "UNAUTHORIZED"), "REJECTED"],
    [async () => failure(429, "RATE_LIMITED"), "REJECTED"],
    [async () => failure(503, "SERVICE_UNAVAILABLE"), "UNKNOWN"],
    [async () => { throw new Error("synthetic network loss"); }, "UNKNOWN"],
  ]) {
    const h = harness(), sent = [];
    globalThis.fetch = async (url, init) => { sent.push(inspect(url, init)); return respond(); };
    const r = await create(h);
    assert.equal(r.ok, false); assert.equal(r.completion, completion);
    assert.equal(sent.length, 1); assert.equal(sent[0].key, key); assert.equal(h.calls, 0);
  }
});

test("missing idempotency key is rejected before bootstrap or financial dispatch", async () => {
  const h = harness(now - 1); let sent = 0;
  globalThis.fetch = async () => { sent++; return ok(); };
  const r = await api.createPortfolio(portfolio, { ...h.auth, idempotencyKey: undefined });
  assert.equal(r.ok, false); assert.equal(r.code, "CLIENT_IDEMPOTENCY_KEY_REQUIRED");
  assert.equal(r.completion, "REJECTED"); assert.equal(h.calls, 0); assert.equal(sent, 0);
});

test("valid bearer dispatches exactly once without changing financial payload or key", async () => {
  const h = harness(), sent = [];
  globalThis.fetch = async (url, init) => { sent.push(inspect(url, init)); return ok(); };
  assert.equal((await create(h)).ok, true);
  assert.deepEqual(sent, [{ path: "/api/v1/portfolios", method: "POST", bearer: "Bearer old", key, body: portfolio }]);
  assert.equal(h.calls, 0);
});
