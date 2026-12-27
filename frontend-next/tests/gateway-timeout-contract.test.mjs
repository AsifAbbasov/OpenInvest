import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { searchAssets, calculateDividend } from "../src/common/api/openinvest.ts";
import { fallbackErrorMessage, httpErrorMessage } from "../src/common/api/error-message.ts";

const timeoutMessage = "The request timed out. Its outcome could not be confirmed.";
const meta = {
  requestId: "10000000-0000-4000-8000-000000000001",
  traceId: "10000000000000000000000000000001",
  generatedAt: "2026-01-01T00:00:00Z",
};

test("G28 real HTTP gateway timeout is explicit; unknown statuses retain conservative semantics", async () => {
  const requests = [];
  let reply = { status: 504, code: "DEMO_UPSTREAM_TIMEOUT" };
  const server = createServer((request, response) => {
    requests.push({ method: request.method, url: request.url, key: request.headers["idempotency-key"] });
    request.resume();
    response.writeHead(reply.status, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ meta, error: { code: reply.code, message: "private diagnostic: never display", details: [] } }));
  });
  const oldBase = process.env.NEXT_PUBLIC_OPENINVEST_API_BASE_URL;
  const oldDemo = process.env.NEXT_PUBLIC_OPENINVEST_DEMO_BUILD;
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    delete process.env.NEXT_PUBLIC_OPENINVEST_DEMO_BUILD;
    process.env.NEXT_PUBLIC_OPENINVEST_API_BASE_URL = `http://127.0.0.1:${server.address().port}`;
    const result = await searchAssets({ query: "SBER" });
    assert.equal(result.ok, false);
    assert.equal(result.failureKind, "TIMEOUT");
    assert.equal(result.message, timeoutMessage);
    assert.equal(result.status, 504);
    assert.equal(result.code, "DEMO_UPSTREAM_TIMEOUT");
    assert.equal(result.requestId, meta.requestId);
    assert.equal(result.traceId, meta.traceId);
    assert.equal(requests.length, 1);
    // Synthetic POST to a local HTTP fixture only: the existing ambiguous-completion rule is retained.
    const idempotencyKey = "22222222-2222-4222-8222-222222222222";
    const command = await calculateDividend({ ticker: "SBER", quantity: "1", dividendPerUnit: { amount: "1", currency: "RUB" } }, { idempotencyKey });
    assert.equal(command.ok, false);
    assert.equal(command.failureKind, "TIMEOUT");
    assert.equal(command.completion, "UNKNOWN");
    assert.equal(command.message, timeoutMessage);
    assert.equal(requests.length, 2);
    assert.equal(requests[1].key, idempotencyKey);
    // Only the exact validated status/code pair changes. Unfamiliar 504s and mismatched codes are not reinterpreted.
    for (const candidate of [{ status: 504, code: "FUTURE_UNKNOWN_CODE" }, { status: 500, code: "DEMO_UPSTREAM_TIMEOUT" }]) {
      reply = candidate;
      const other = await searchAssets({ query: "SBER" });
      assert.equal(other.ok, false);
      assert.equal(other.failureKind, "SERVER");
      assert.equal(other.message, fallbackErrorMessage);
      assert.equal(other.status, candidate.status);
      assert.equal(other.code, candidate.code);
    }
    assert.equal(requests.length, 4);
    assert.equal(httpErrorMessage("DEMO_UPSTREAM_TIMEOUT", 403, "/api/v1/assets/search"), "Forbidden");
  } finally {
    if (oldBase === undefined) delete process.env.NEXT_PUBLIC_OPENINVEST_API_BASE_URL;
    else process.env.NEXT_PUBLIC_OPENINVEST_API_BASE_URL = oldBase;
    if (oldDemo === undefined) delete process.env.NEXT_PUBLIC_OPENINVEST_DEMO_BUILD;
    else process.env.NEXT_PUBLIC_OPENINVEST_DEMO_BUILD = oldDemo;
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
});
