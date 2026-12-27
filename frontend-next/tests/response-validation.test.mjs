import assert from "node:assert/strict";
import { test } from "node:test";
import * as api from "../src/common/api/openinvest.ts";
import { authData, summary, positions, unknownReceipt, committedReceipt, meta, uuid, money } from "./fixtures/response-contract.mjs";
const auth = { accessToken: "synthetic-access-token-only" };
const options = { commandId: uuid, fence: "v2:0:1" };
const input = { marketPrice: money("150.00000000"), asOfDate: "2026-07-11" };
const login = () => api.login({ email: "investor@example.test", password: "synthetic-password" });
const state = () => api.getValuationCommandState(uuid, "SBER", auth);
const receipt = () => api.getValuationCommandStatus(uuid, "SBER", uuid, auth);
const cancel = () => api.cancelValuationCommand(uuid, "SBER", { commandId: uuid, method: "PUT", baseFence: options.fence, intentHash: "a".repeat(64) }, auth);
async function wire(data, operation) {
  const before = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ data, meta }), { status: /\/auth\/(register|email\/resend)$/.test(new URL(url,"http://localhost").pathname) ? 202 : 200, headers: { "Content-Type": "application/json" } });
  };
  try { return { result: await operation(), calls }; } finally { globalThis.fetch = before; }
}
async function reject(data, operation, mutation = false) {
  const { result, calls } = await wire(data, operation);
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, "INVALID_RESPONSE");
  assert.equal(result.completion, mutation ? "UNKNOWN" : undefined);
  assert.equal(result.requestId, meta.requestId);
  assert.equal(result.traceId, meta.traceId);
  assert.equal(calls.length, 1);
  return calls[0];
}
async function accept(data, operation) {
  const { result, calls } = await wire(data, operation);
  assert.equal(result.ok, true);
  assert.deepEqual(result.data, data);
  assert.equal(calls.length, 1);
}
test("malformed auth success cannot enter a session: null, missing user, invalid identity, token and date", async () => {
  for (const data of [null, {}, { ...authData(), user: null }, { ...authData(), user: { ...authData().user, id: "bad" } }, { ...authData(), session: { ...authData().session, csrfToken: "short" } }, { ...authData(), session: { ...authData().session, accessTokenExpiresAt: "2026-02-30T00:00:00Z" } }]) {
    await reject(data, login, true);
    await reject(data, api.bootstrapSession, true);
  }
  await accept(authData(), login);
  await accept(authData(), api.bootstrapSession);
  await reject({ accessToken: "x" }, () => api.refreshSession("proof"), true);
  await accept(authData().session, () => api.refreshSession("proof"));
});
test("registration and email verification accept only their acknowledgment contract", async () => {
  const register = () => api.register({ email: "investor@example.test" });
  await reject(authData(), register, true);
  const acknowledgment = { status: "REQUEST_ACCEPTED", message: "If this address is eligible, instructions will be sent." };
  await accept(acknowledgment, register);
  const resend = () => api.resendVerification("investor@example.test");
  const verify = () => api.verifyEmailRegistration({ token: "synthetic-token", password: "synthetic-password", language: "en", theme: "system", timezone: "UTC" });
  await reject(authData(), resend, true);
  await accept(acknowledgment, resend);
  await reject({}, verify, true);
  await accept({ status: "ACCOUNT_READY" }, verify);
  await reject({ revoked: "true" }, () => api.logout({ allSessions: false }, "proof"), true);
  await accept({ revoked: true }, () => api.logout({ allSessions: false }, "proof"));
});
test("portfolio summary rejects malformed amounts, currency, date, omitted nested fields; signed decimal strings survive", async () => {
  const load = () => api.getPortfolioSummary(uuid, auth);
  for (const amount of ["not-a-decimal", 12, "1e3", "1.000000001", "100000000000000000000"]) await reject({ ...summary(), totalValue: money(amount) }, load);
  for (const data of [null, {}, { ...summary(), cashValue: { amount: "1", currency: "USD" } }, { ...summary(), stockValue: money("-1") }, { ...summary(), asOfDate: "2026-02-30" }, { ...summary(), purchasingPower: null }]) await reject(data, load);
  await accept({ ...summary(), totalValue: money("-1.12345678"), cashValue: money("-1.12345678") }, load);
});
test("malformed QA-05 projection preserves original command identity and never retries a write", async () => {
  const put = () => api.upsertManualValuation(uuid, "SBER", input, auth, options);
  const del = () => api.clearManualValuation(uuid, "SBER", auth, options);
  for (const operation of [put, del]) {
    for (const data of [null, {}, { ...positions(), valuationSummary: null }, { ...positions(), totalAcquisitionBasis: money("NaN") }]) {
      const call = await reject(data, operation, true);
      assert.equal(call.init.headers["Idempotency-Key"], uuid);
      assert.equal(call.init.headers["X-OpenInvest-Valuation-Fence"], options.fence);
    }
    await accept(positions(), operation);
  }
  await reject({ ...positions(), items: [{}] }, () => api.getPortfolioPositions(uuid, auth));
  await accept(positions(), () => api.getPortfolioPositions(uuid, auth));
});
test("QA-05 command state and receipts preserve UNKNOWN vs terminal distinctions", async () => {
  const validState = { assetId: uuid, fence: "v2:0:none", legacyCutoverId: null };
  await accept(validState, state);
  await reject({ ...validState, fence: "v2:9223372036854775808:1" }, state);
  await accept(unknownReceipt(), receipt);
  await accept(committedReceipt(), receipt);
  await accept({ ...committedReceipt(), terminalAt: "2026-07-11T04:00:00+04:00" }, receipt);
  for (const data of [{ ...unknownReceipt(), replayAvailable: true }, { ...committedReceipt(), intentHash: "bad" }, { ...committedReceipt(), terminalAt: null }, { ...committedReceipt(), advancedRevision: "0" }, { ...committedReceipt(), status: "FENCED" }]) {
    await reject(data, receipt);
    await reject(data, cancel, true);
  }
  await accept({ ...committedReceipt(), status: "CANCELLED", replayAvailable: false }, cancel);
});
