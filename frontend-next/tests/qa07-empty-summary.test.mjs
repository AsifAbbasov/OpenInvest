import assert from "node:assert/strict";
import test from "node:test";
import { isExpectedEmptySummary } from "../src/features/portfolio/empty-summary.ts";
const ok = data => ({ ok: true, data, requestId: "fixture" });
const empty = () => ({
  portfolio: ok({ id: "A" }),
  summary: { ok: false, status: 404, code: "NOT_FOUND", message: "Resource not found" },
  positions: ok({ items: [], calculation: { inputsAsOf: null } }),
  cashFlow: ok({ portfolioId: "A", periods: [], calculation: { inputsAsOf: null } }),
  transactions: ok({ items: [], pagination: { hasMore: false, nextCursor: null } }),
});
test("QA-07 only expected empty snapshot absence is informational", () => {
  assert.equal(isExpectedEmptySummary(empty(), "A"), true);
});
for (const [name, mutate] of [
  ["different portfolio", s => { s.portfolio.data.id = "B"; }],
  ["different cash-flow portfolio", s => { s.cashFlow.data.portfolioId = "B"; }],
  ["successful summary", s => { s.summary = ok({}); }],
  ["different 404 code", s => { s.summary.code = "OTHER"; }],
  ...[401, 403, 429, 500].map(status => [String(status), s => { s.summary.status = status; }]),
  ...["portfolio", "positions", "cashFlow", "transactions"].map(key => [key + " failed", s => { s[key] = { ok: false, status: 500 }; }]),
  ["existing transaction", s => { s.transactions.data.items = [{}]; }],
  ["open position", s => { s.positions.data.items = [{}]; }],
  ["recorded cash flow", s => { s.cashFlow.data.periods = [{}]; }],
  ["position ledger date", s => { s.positions.data.calculation.inputsAsOf = "2026-01-01"; }],
  ["cash flow ledger date", s => { s.cashFlow.data.calculation.inputsAsOf = "2026-01-01"; }],
  ["more transactions", s => { s.transactions.data.pagination.hasMore = true; }],
  ["transaction cursor", s => { s.transactions.data.pagination.nextCursor = "next"; }],
  ["absent metadata", s => { delete s.positions.data.calculation; }],
]) test("QA-07 retains summary error: " + name, () => {
  const s = empty(); mutate(s); assert.equal(isExpectedEmptySummary(s, "A"), false);
});
test("QA-07 no state is not empty evidence", () => assert.equal(isExpectedEmptySummary(null, "A"), false));
