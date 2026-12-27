// @ts-nocheck

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { contractExample as ex, positions as positionsFixture } from "./fixtures/response-contract.mjs";

import { JSDOM } from "jsdom";

// React DOM's change-event feature detection runs when react-dom/client is imported.
// Install one stable JSDOM environment first so controlled input onChange events behave
// the same way for every test in this file.
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost" });
for (const [name, value] of Object.entries({
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  HTMLSelectElement: dom.window.HTMLSelectElement,
  HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
  Event: dom.window.Event,
  InputEvent: dom.window.InputEvent,
  MouseEvent: dom.window.MouseEvent,
})) {
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const heldValuationLocks = new Set();
Object.defineProperty(navigator, "locks", { configurable: true, value: { async request(name, options, work) {
  assert.equal(options.mode, "exclusive");
  assert.equal(options.ifAvailable, true);
  if (heldValuationLocks.has(name)) return work(null);
  heldValuationLocks.add(name);
  try { return await work({ name }); } finally { heldValuationLocks.delete(name); }
} } });


const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AddTransactionForm } = await import(
  "../src/features/portfolio/components/AddTransactionForm.tsx"
);

const principalId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const portfolioId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function apiResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify({
    data,
    meta: {
      requestId: "10000000-0000-4000-8000-000000000010",
      traceId: "10000000000000000000000000000010",
      generatedAt: "2026-09-01T00:00:00Z",
    },
  }), { status, headers: { "Content-Type": "application/json" } });
}

function apiError(message: string, status = 500, code = "TEST_ERROR") {
  return new Response(JSON.stringify({
    error: {
      code,
      message,
      details: [],
    },
    meta: {
      requestId: "11111111-1111-4111-8111-111111111111",
      traceId: "22222222222222222222222222222222",
      generatedAt: "2026-11-11T00:00:00Z",
    },
  }), { status, headers: { "Content-Type": "application/json" } });
}

function mountForm() {
  dom.window.sessionStorage.clear();
  dom.window.document.body.innerHTML = '<div id="root"></div>';
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  return { container, root };
}

function controlFor(container: HTMLElement, labelText: string) {
  const label = [...container.querySelectorAll("label")].find((candidate) =>
    (candidate.textContent ?? "").trim().startsWith(labelText),
  );
  assert.ok(label, `missing label: ${labelText}`);
  const control = label.querySelector("input, select, textarea");
  assert.ok(control, `missing control for: ${labelText}`);
  return control as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
}

async function setControl(container: HTMLElement, labelText: string, value: string) {
  const control = controlFor(container, labelText);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), "value")?.set;
  assert.ok(setter, `missing native value setter for: ${labelText}`);

  await act(async () => {
    setter.call(control, value);
    control.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    control.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  assert.equal(control.value, value, `${labelText} DOM value did not update`);
}

async function renderForm(root: ReturnType<typeof createRoot>, onSaved = () => {}) {
  await act(async () => {
    root.render(
      <AddTransactionForm
        accessToken="access-token"
        principalId={principalId}
        portfolioId={portfolioId}
        onSaved={onSaved}
      />,
    );
  });
}

async function submit(container: HTMLElement) {
  const previousStatus = container.querySelector(".form-status")?.textContent ?? null;

  await act(async () => {
    container.querySelector("form")!.dispatchEvent(
      new dom.window.Event("submit", { bubbles: true, cancelable: true }),
    );
  });

  for (let attempt = 0; attempt < 200; attempt += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    const currentStatus = container.querySelector(".form-status")?.textContent ?? null;
    if (currentStatus !== null && currentStatus !== previousStatus) {
      return;
    }
  }

  assert.fail("form submit did not settle with a new status");
}

async function submitUntilRequestCount(container: HTMLElement, requests: unknown[], expectedCount: number) {
  await act(async () => {
    container.querySelector("form")!.dispatchEvent(
      new dom.window.Event("submit", { bubbles: true, cancelable: true }),
    );
  });

  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (requests.length >= expectedCount) {
      return;
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }

  assert.fail(`form submit did not issue request ${expectedCount}`);
}

function requestBody(init?: RequestInit) {
  assert.equal(typeof init?.body, "string");
  return JSON.parse(init!.body as string);
}

function transactionResponse(init: RequestInit | undefined, id: string, status = 201) {
  const body = requestBody(init);
  const scale8 = (value: string) => { const [whole, fraction = ""] = value.split("."); return BigInt(whole + fraction.padEnd(8, "0")); };
  const product = body.quantity && body.unitPrice ? scale8(body.quantity) * scale8(body.unitPrice.amount) : 0n;
  const divisor = 100000000n;
  const q = product / divisor, remainder = product % divisor;
  const rounded = q + (remainder * 2n > divisor || (remainder * 2n === divisor && q % 2n === 1n) ? 1n : 0n);
  const grossAmount = body.grossAmount ?? { amount: `${rounded / divisor}.${String(rounded % divisor).padStart(8, "0")}`, currency: "RUB" };
  return apiResponse({ ...ex("transactions", "createResponse"), ...body, grossAmount, id, portfolioId, status: "ACTIVE", revision: 1 }, status);
}

function idempotencyKey(init?: RequestInit) {
  return new Headers(init?.headers).get("Idempotency-Key");
}

test("initial production form has no fixture-derived business values", { concurrency: false }, async (t) => {
  const { container, root } = mountForm();
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
  });

  await renderForm(root);

  assert.equal((controlFor(container, "Transaction type") as HTMLSelectElement).value, "BUY");
  const transactionOptions = [...(controlFor(container, "Transaction type") as HTMLSelectElement).options].map(
    (option) => option.value,
  );
  assert.deepEqual(transactionOptions, ["BUY", "SELL", "DIVIDEND", "COUPON", "FEE", "TAX", "DEPOSIT", "WITHDRAWAL"]);
  for (const label of ["Ticker", "Quantity", "Unit price", "Commission", "Tax", "Trade date", "Settlement date", "Note"]) {
    assert.equal(controlFor(container, label).value, "", `${label} must start empty`);
  }

  await setControl(container, "Transaction type", "DEPOSIT");
  assert.equal(controlFor(container, "Gross amount").value, "", "Gross amount must start empty");

  const source = await readFile(
    new URL("../src/features/portfolio/components/AddTransactionForm.tsx", import.meta.url),
    "utf8",
  );
  for (const fixture of [
    "\"SBER\"",
    "\"10.00000000\"",
    "\"280.00000000\"",
    "\"2800.00000000\"",
    "\"2.80000000\"",
    "\"2026-01-10\"",
    "\"2026-01-13\"",
    "\"Stage 3.3 Web presentation slice\"",
  ]) {
    assert.equal(source.includes(fixture), false, `production source retains fixture literal ${fixture}`);
  }
  assert.match(source, /useState<TransactionType>\("BUY"\)/);
  assert.match(source, /currency: "RUB"/);
  assert.match(source, /isExpense \|\| isCashFlow \? "0\.00000000" : commission/);
  assert.match(source, /isExpense \|\| isCashFlow \? "0\.00000000" : tax/);
});

test("BUY submission uses only user-entered values and preserves null semantics", { concurrency: false }, async (t) => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
  let saved = 0;
  globalThis.fetch = async (input, init) => {
    requests.push({ input, init });
    return transactionResponse(init, "10000000-0000-4000-8000-000000000011");
  };
  const { container, root } = mountForm();
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
    globalThis.fetch = originalFetch;
  });

  await renderForm(root, () => { saved += 1; });
  await setControl(container, "Ticker", "sber");
  await setControl(container, "Quantity", "3.00000000");
  await setControl(container, "Unit price", "301.25000000");
  await setControl(container, "Commission", "1.25000000");
  await setControl(container, "Tax", "0.00000000");
  await setControl(container, "Trade date", "2026-09-01");
  await setControl(container, "Settlement date", "");
  await setControl(container, "Note", "  user supplied note  ");
  await submit(container);

  assert.equal(requests.length, 1);
  assert.equal(saved, 1);
  const payload = requestBody(requests[0].init);
  assert.deepEqual(payload, {
    transactionType: "BUY",
    ticker: "SBER",
    quantity: "3.00000000",
    unitPrice: { amount: "301.25000000", currency: "RUB" },
    grossAmount: null,
    commission: { amount: "1.25000000", currency: "RUB" },
    tax: { amount: "0.00000000", currency: "RUB" },
    tradeDate: "2026-09-01",
    settlementDate: null,
    note: "user supplied note",
  });
  assert.match(idempotencyKey(requests[0].init) ?? "", /^[A-Za-z0-9._:-]{16,128}$/);
});

test("SELL is exposed for manual entry and preserves trade payload semantics", { concurrency: false }, async (t) => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ input, init });
    return transactionResponse(init, "10000000-0000-4000-8000-000000000014", 201);
  };
  const { container, root } = mountForm();
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
    globalThis.fetch = originalFetch;
  });

  await renderForm(root);
  await setControl(container, "Transaction type", "SELL");
  await setControl(container, "Ticker", "sber");
  await setControl(container, "Quantity", "1.25000000");
  await setControl(container, "Unit price", "325.50000000");
  await setControl(container, "Commission", "1.00000000");
  await setControl(container, "Tax", "0.50000000");
  await setControl(container, "Trade date", "2026-09-02");
  await setControl(container, "Settlement date", "2026-09-04");
  await setControl(container, "Note", "manual sell");
  await submit(container);

  assert.equal(requests.length, 1);
  assert.deepEqual(requestBody(requests[0].init), {
    transactionType: "SELL",
    ticker: "SBER",
    quantity: "1.25000000",
    unitPrice: { amount: "325.50000000", currency: "RUB" },
    grossAmount: null,
    commission: { amount: "1.00000000", currency: "RUB" },
    tax: { amount: "0.50000000", currency: "RUB" },
    tradeDate: "2026-09-02",
    settlementDate: "2026-09-04",
    note: "manual sell",
  });
});

test("type switch prevents stale trade values from leaking into cash-flow payload", { concurrency: false }, async (t) => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ input, init });
    return transactionResponse(init, "10000000-0000-4000-8000-000000000012");
  };
  const { container, root } = mountForm();
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
    globalThis.fetch = originalFetch;
  });

  await renderForm(root);
  await setControl(container, "Ticker", "GAZP");
  await setControl(container, "Quantity", "7.00000000");
  await setControl(container, "Unit price", "150.00000000");

  await setControl(container, "Transaction type", "DEPOSIT");
  await setControl(container, "Gross amount", "1000.00000000");
  await setControl(container, "Trade date", "2026-09-01");
  await setControl(container, "Settlement date", "");
  await setControl(container, "Note", "");
  await submit(container);

  assert.equal(requests.length, 1);
  const payload = requestBody(requests[0].init);
  assert.equal(payload.transactionType, "DEPOSIT");
  assert.equal(payload.ticker, null);
  assert.equal(payload.quantity, null);
  assert.equal(payload.unitPrice, null);
  assert.deepEqual(payload.grossAmount, { amount: "1000.00000000", currency: "RUB" });
  assert.deepEqual(payload.commission, { amount: "0.00000000", currency: "RUB" });
  assert.deepEqual(payload.tax, { amount: "0.00000000", currency: "RUB" });
  assert.equal(payload.settlementDate, null);
  assert.equal(payload.note, null);
});

test("DIVIDEND preserves asset identity and optional quantity with recorded deductions", { concurrency: false }, async (t) => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ input, init });
    return transactionResponse(init, "10000000-0000-4000-8000-000000000015", 201);
  };
  const { container, root } = mountForm();
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
    globalThis.fetch = originalFetch;
  });

  await renderForm(root);
  await setControl(container, "Transaction type", "DIVIDEND");
  await setControl(container, "Ticker", "sber");
  await setControl(container, "Quantity", "10.00000000");
  await setControl(container, "Gross amount", "350.00000000");
  await setControl(container, "Commission", "1.00000000");
  await setControl(container, "Tax", "45.50000000");
  await setControl(container, "Trade date", "2026-09-05");
  await submit(container);

  assert.equal(requests.length, 1);
  assert.deepEqual(requestBody(requests[0].init), {
    transactionType: "DIVIDEND",
    ticker: "SBER",
    quantity: "10.00000000",
    unitPrice: null,
    grossAmount: { amount: "350.00000000", currency: "RUB" },
    commission: { amount: "1.00000000", currency: "RUB" },
    tax: { amount: "45.50000000", currency: "RUB" },
    tradeDate: "2026-09-05",
    settlementDate: null,
    note: null,
  });
});

test("FEE uses standalone gross amount and prevents nested commission or tax double counting", { concurrency: false }, async (t) => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ input, init });
    return transactionResponse(init, "10000000-0000-4000-8000-000000000016", 201);
  };
  const { container, root } = mountForm();
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
    globalThis.fetch = originalFetch;
  });

  await renderForm(root);
  await setControl(container, "Transaction type", "FEE");
  await setControl(container, "Gross amount", "25.00000000");
  await setControl(container, "Trade date", "2026-09-06");
  await submit(container);

  assert.equal(requests.length, 1);
  assert.deepEqual(requestBody(requests[0].init), {
    transactionType: "FEE",
    ticker: null,
    quantity: null,
    unitPrice: null,
    grossAmount: { amount: "25.00000000", currency: "RUB" },
    commission: { amount: "0.00000000", currency: "RUB" },
    tax: { amount: "0.00000000", currency: "RUB" },
    tradeDate: "2026-09-06",
    settlementDate: null,
    note: null,
  });
});

test("same failed intent reuses the same Idempotency-Key on retry", { concurrency: false }, async (t) => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
  let call = 0;
  globalThis.fetch = async (input, init) => {
    requests.push({ input, init });
    call += 1;
    if (call === 1) {
      return apiError("temporary failure", 500);
    }
    return transactionResponse(init, "10000000-0000-4000-8000-000000000013");
  };
  const { container, root } = mountForm();
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
    globalThis.fetch = originalFetch;
  });

  await renderForm(root);
  await setControl(container, "Ticker", "LKOH");
  await setControl(container, "Quantity", "1.00000000");
  await setControl(container, "Unit price", "7000.00000000");
  await setControl(container, "Commission", "5.00000000");
  await setControl(container, "Tax", "0.00000000");
  await setControl(container, "Trade date", "2026-09-01");

  await submit(container);
  await submit(container);

  assert.equal(requests.length, 2);
  const firstKey = idempotencyKey(requests[0].init);
  const secondKey = idempotencyKey(requests[1].init);
  assert.match(firstKey ?? "", /^[A-Za-z0-9._:-]{16,128}$/);
  assert.equal(secondKey, firstKey);
});

test("oversell 409 preserves the same Idempotency-Key for exact retry", { concurrency: false }, async (t) => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ input, init });
    return apiError("Transaction would make the position quantity negative", 409, "INSUFFICIENT_POSITION_QUANTITY");
  };
  const { container, root } = mountForm();
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
    globalThis.fetch = originalFetch;
  });

  await renderForm(root);
  await setControl(container, "Transaction type", "SELL");
  await setControl(container, "Ticker", "SBER");
  await setControl(container, "Quantity", "999.00000000");
  await setControl(container, "Unit price", "300.00000000");
  await setControl(container, "Commission", "0.00000000");
  await setControl(container, "Tax", "0.00000000");
  await setControl(container, "Trade date", "2026-09-03");

  await submit(container);
  await submitUntilRequestCount(container, requests, 2);

  assert.equal(requests.length, 2);
  assert.equal(idempotencyKey(requests[1].init), idempotencyKey(requests[0].init));
  assert.match(container.textContent ?? "", /Transaction would make the position quantity negative/);
});

test("ill-formed Unicode note is rejected before any request", { concurrency: false }, async (t) => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return apiResponse({});
  };
  const { container, root } = mountForm();
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
    globalThis.fetch = originalFetch;
  });

  await renderForm(root);
  await setControl(container, "Ticker", "SBER");
  await setControl(container, "Quantity", "1.00000000");
  await setControl(container, "Unit price", "300.00000000");
  await setControl(container, "Commission", "0.00000000");
  await setControl(container, "Tax", "0.00000000");
  await setControl(container, "Trade date", "2026-09-01");
  await setControl(container, "Note", "\ud800");
  await submit(container);

  assert.equal(calls, 0);
  assert.match(container.textContent ?? "", /Transaction note contains invalid Unicode/);
});


test("QA-06 duplicate submit events dispatch one financial command", async (t) => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  let saved = 0;

  globalThis.fetch = async (input, init) => {
    requests.push({ input, init });
    return transactionResponse(init, "10000000-0000-4000-8000-000000000017", 201);
  };

  const { container, root } = mountForm();

  t.after(async () => {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
  });

  await renderForm(root, () => { saved += 1; });
  await setControl(container, "Transaction type", "DEPOSIT");
  await setControl(container, "Gross amount", "1000.00000000");
  await setControl(container, "Trade date", "2026-06-01");

  await act(async () => {
    const form = container.querySelector("form");

    for (let attempt = 0; attempt < 2; attempt += 1) {
      form.dispatchEvent(
        new dom.window.Event("submit", {
          bubbles: true,
          cancelable: true,
        }),
      );
    }

    await new Promise(resolve => setTimeout(resolve, 150));
  });

  assert.equal(requests.length, 1);
  assert.equal(saved, 1);
});


let valuationFixtureSequence = 0;
const qaAsset = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const qaFence = "v2:0:1";
const qaCutover = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
function qaValuationPortfolio() { return "bbbbbbbb-bbbb-4bbb-8bbb-" + (++valuationFixtureSequence).toString(16).padStart(12,"0"); }
function qaStateReply() { return apiResponse({assetId:qaAsset,fence:qaFence,legacyCutoverId:qaCutover}); }
function qaReceiptReply(input, committed=true) {
  const id=String(input).split("/commands/")[1];
  const storage=dom.window.localStorage;
  const pending=Object.keys(storage).filter(k=>k.startsWith("oi:manual-valuation:v2:")).map(k=>JSON.parse(storage.getItem(k))).find(j=>j.commandId===id);
  assert.ok(pending,"receipt lookup must match the saved journal");
  return apiResponse(committed?{...pending,status:"COMMITTED",advancedRevision:"1",terminalAt:"2026-12-22T00:00:00Z",replayAvailable:true}:{status:"UNKNOWN",commandId:id,advancedRevision:null,terminalAt:null,replayAvailable:false});
}
async function mountQAValuation(root) {
  const { ManualValuationCell } = await import(
    "../src/features/portfolio/components/ManualValuationCell.tsx"
  );

  await act(async () => {
    root.render(
      <ManualValuationCell
        principalId={principalId}
        accessToken="access-token"
        portfolioId={qaValuationPortfolio()}
        item={{
          ticker: "SBER",
          marketValuation: { status: "UNAVAILABLE" },
        }}
        viewMode="current"
        onChanged={async () => {}}
      />,
    );
  });
}

function qaButton(container, text) {
  const button = [...container.querySelectorAll("button")]
    .find(candidate => candidate.textContent.trim() === text);

  assert.ok(button, `Missing button: ${text}`);
  return button;
}

async function prepareQAValuation(container, root) {
  await mountQAValuation(root);

  await act(async () => {
    qaButton(container, "Add manual price").click();
  });

  await setControl(container, "Manual price (RUB)", "400.00000000");
  await setControl(container, "Price date", "2026-06-01");
}


test("QA-05 duplicate manual valuation clicks dispatch one PUT", async (t) => {
  const originalFetch = globalThis.fetch;
  const requests = [];

  globalThis.fetch = async (input, init) => {
    requests.push({ input, init });
    if (String(input).endsWith("/command-state")) return qaStateReply();
    if (String(input).includes("/commands/")) return qaReceiptReply(input);
    return apiResponse(positionsFixture());
  };

  const { container, root } = mountForm();

  t.after(async () => {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
  });

  await prepareQAValuation(container, root);

  await act(async () => {
    const button = qaButton(container, "Save manual price");

    for (let attempt = 0; attempt < 2; attempt += 1) {
      button.dispatchEvent(
        new dom.window.MouseEvent("click", {
          bubbles: true,
          cancelable: true,
        }),
      );
    }

    await new Promise(resolve => setTimeout(resolve, 150));
  });

  const writes = requests.filter(
    request => request.init?.method === "PUT"
  );

  assert.equal(writes.length, 1);
});


test("QA-05 unknown valuation outcome is explicitly distinguished from rejection", async (t) => {
  const originalFetch = globalThis.fetch;
  const requests = [];

  globalThis.fetch = async (input, init) => {
    requests.push({ input, init });
    if (String(input).endsWith("/command-state")) return qaStateReply();
    if (String(input).includes("/commands/")) return qaReceiptReply(input);
    return apiError("temporary failure", 500);
  };

  const { container, root } = mountForm();

  t.after(async () => {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
  });

  await prepareQAValuation(container, root);

  await act(async () => {
    qaButton(container, "Save manual price").click();
    await new Promise(resolve => setTimeout(resolve, 150));
  });

  assert.equal(
    requests.filter(request => request.init?.method === "PUT").length,
    1
  );

  assert.match(
    container.textContent ?? "",
    /unknown|not confirmed|could not confirm|may have been saved|uncertain/i
  );
});

test("QA-C2 duplicate portfolio creation submits one command", async (t) => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const { container, root } = mountForm();
  t.after(async () => { await act(async () => root.unmount()); globalThis.fetch = originalFetch; });
  globalThis.fetch = async (input, init) => { requests.push(init); return apiResponse({ ...ex("portfolios", "createResponse"), id: portfolioId }, 201); };
  const { CreatePortfolioForm } = await import("../src/features/portfolio/components/CreatePortfolioForm.tsx");
  let created = 0;
  await act(async () => root.render(<CreatePortfolioForm accessToken="access-token" principalId={principalId} onCreated={() => {created++;}} />));
  await act(async () => {
    const form = container.querySelector("form");
    for (let i = 0; i < 2; i++) form.dispatchEvent(new dom.window.Event("submit", {bubbles:true,cancelable:true}));
    await new Promise(resolve => setTimeout(resolve, 150));
  });
  assert.equal(requests.length, 1);
  assert.equal(created, 1);
});

for (const matched of [true, false]) {
  test(`QA-C2 matching or differing price cannot resolve ambiguous valuation (matched=${matched})`, async (t) => {
    const originalFetch = globalThis.fetch; const requests = [];
    const { container, root } = mountForm();
    t.after(async () => { await act(async () => root.unmount()); globalThis.fetch = originalFetch; });
    globalThis.fetch = async (input, init) => {
      requests.push(init?.method ?? "GET");
      if (String(input).endsWith("/command-state")) return qaStateReply();
      if (init?.method === "PUT") return apiError("response lost", 500);
      if (String(input).includes("/commands/")) return apiResponse({items:[{ticker:"SBER",marketValuation:{status:"AVAILABLE",source:"USER_SUPPLIED",asOf:"2026-06-01",marketPrice:{amount:matched?"400":"400.00000001",currency:"RUB"}}}]});
      assert.fail("unexpected canonical price read");
    };
    await prepareQAValuation(container, root);
    await act(async () => { qaButton(container, "Save manual price").click(); await new Promise(resolve => setTimeout(resolve, 150)); });
    assert.deepEqual(requests,["GET","PUT"]);
    await act(async () => { qaButton(container,"Check command result").click(); await new Promise(resolve => setTimeout(resolve,150)); });
    assert.deepEqual(requests,["GET","PUT","GET"]);
    assert.match(container.textContent,/outcome unknown/);
    assert.equal(qaButton(container,"Save manual price").disabled,true);
  });
}

test("GK-001 confirmed submit stays closed until explicit next transaction", async (t) => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  let saved = 0;
  globalThis.fetch = async (input, init) => {
    requests.push({ input, init });
    return transactionResponse(init, `10000000-0000-4000-8000-${String(requests.length).padStart(12, "0")}`, 201);
  };
  const { container, root } = mountForm();
  t.after(async () => {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
  });
  await renderForm(root, () => { saved += 1; });
  async function enterDeposit() {
    await setControl(container, "Transaction type", "DEPOSIT");
    await setControl(container, "Gross amount", "1000.00000000");
    await setControl(container, "Trade date", "2026-12-18");
  }
  await enterDeposit();
  await submit(container);
  assert.equal(saved, 1);
  // A separate submit AFTER confirmed success, not two events in the same tick.
  await act(async () => {
    container.querySelector("form").dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
    await new Promise(resolve => setTimeout(resolve, 150));
  });
  assert.equal(requests.length, 1, "completed intent dispatched another financial command");
  assert.equal(saved, 1);
  assert.equal(container.querySelector('button[type="submit"]'), null);
  const success = container.querySelector(".form-status--success");
  assert.ok(success);
  assert.equal(success.getAttribute("role"), "status");
  await act(async () => { qaButton(container, "Add another transaction").click(); });
  assert.equal(controlFor(container, "Gross amount").value, "");
  assert.equal(controlFor(container, "Trade date").value, "");
  await enterDeposit();
  await submit(container);
  assert.equal(requests.length, 2);
  assert.equal(saved, 2);
  assert.deepEqual(requestBody(requests[1].init), requestBody(requests[0].init));
  assert.notEqual(idempotencyKey(requests[1].init), idempotencyKey(requests[0].init));
});

for (const scenario of [
  { status: 409, kind: "error", role: "alert" },
  { status: 500, kind: "unknown", role: "status" },
]) {
  test(`GK-006 ${scenario.kind} notice preserves retry intent and accessibility`, async (t) => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    globalThis.fetch = async (input, init) => {
      requests.push({ input, init });
      return requests.length === 1
        ? apiError("Test financial command failure", scenario.status)
        : transactionResponse(init, "10000000-0000-4000-8000-000000000018", 201);
    };
    const { container, root } = mountForm();
    t.after(async () => {
      await act(async () => root.unmount());
      globalThis.fetch = originalFetch;
    });
    await renderForm(root);
    await setControl(container, "Transaction type", "DEPOSIT");
    await setControl(container, "Gross amount", "1000.00000000");
    await setControl(container, "Trade date", "2026-12-18");
    await submit(container);
    const notice = container.querySelector(`.form-status--${scenario.kind}`);
    assert.ok(notice, `missing ${scenario.kind} notice`);
    assert.equal(notice.getAttribute("role"), scenario.role);
    assert.equal(container.querySelector(".form-status--success"), null);
    assert.equal(controlFor(container, "Gross amount").value, "1000.00000000");
    assert.equal(controlFor(container, "Trade date").value, "2026-12-18");
    assert.equal(container.querySelector('button[type="submit"]').disabled, false);
    await submit(container);
    assert.equal(requests.length, 2);
    assert.equal(idempotencyKey(requests[0].init), idempotencyKey(requests[1].init));
    assert.ok(container.querySelector(".form-status--success"));
  });
}


// Both responsive controls have the same business identity. A viewport switch
// can expose either one while the earlier request is still in flight.
test("GK-002 sibling valuation controls and remount share pending command", { timeout: 5000 }, async t => {
  const originalFetch = globalThis.fetch;
  const { container, root } = mountForm();
  const { ManualValuationCell } = await import("../src/features/portfolio/components/ManualValuationCell.tsx");
  const id = qaValuationPortfolio();
  const requests = [];
  let release; const gate = new Promise(r => { release = r; });
  const item = { ticker: "SBER", marketValuation: { status: "UNAVAILABLE" } };
  const refresh = async () => {};
  globalThis.fetch = async (url, init) => { requests.push(init?.method ?? "GET"); if(String(url).endsWith("/command-state"))return qaStateReply(); if(String(url).includes("/commands/"))return qaReceiptReply(url); await gate; return apiResponse(positionsFixture()); };
  t.after(async () => { await act(async () => { release(); root.unmount(); }); globalThis.fetch = originalFetch; });
  const cell = key => <div data-view={key} key={key}><ManualValuationCell principalId={principalId} portfolioId={id} item={item} accessToken="access-token" viewMode="current" onChanged={refresh} /></div>;
  await act(async () => { root.render(<>{cell("desktop")}{cell("mobile")}</>); });
  const view = name => container.querySelector(`[data-view="${name}"]`);
  await act(async () => { qaButton(view("desktop"), "Add manual price").click(); });
  await setControl(view("desktop"), "Manual price (RUB)", "400");
  await setControl(view("desktop"), "Price date", "2026-06-01");
  await act(async () => { qaButton(view("desktop"), "Save manual price").click(); await new Promise(r => setTimeout(r, 80)); });
  assert.deepEqual(requests, ["GET","PUT"], "first command must actually dispatch");
  assert.equal(qaButton(view("mobile"), "Add manual price").disabled, true, "sibling allowed an independent command while PUT pending");
  await act(async () => { root.render(<>{cell("replacement")}</>); });
  assert.equal(qaButton(view("replacement"), "Add manual price").disabled, true, "remount lost the pending command");
  await act(async () => { release(); await gate; await new Promise(r => setTimeout(r, 80)); });
  assert.equal(qaButton(view("replacement"), "Add manual price").disabled, false);
  assert.deepEqual(requests, ["GET","PUT","GET"]);
});

test("GK-002 unknown valuation survives unmount and rechecks without replay", { timeout: 5000 }, async t => {
  const originalFetch = globalThis.fetch;
  const { container, root } = mountForm();
  const { ManualValuationCell } = await import("../src/features/portfolio/components/ManualValuationCell.tsx");
  const id = qaValuationPortfolio();
  const item = { ticker: "SBER", marketValuation: { status: "UNAVAILABLE" } };
  const requests = []; let matched = false;
  globalThis.fetch = async (url, init) => {
    const method = init.method ?? "GET"; requests.push(method);
    if (String(url).endsWith("/command-state")) return qaStateReply();
    if (method === "PUT") return apiError("response lost", 500);
    if (String(url).includes("/commands/")) return qaReceiptReply(url,matched);
    assert.fail("unexpected read");
  };
  t.after(async () => { await act(async () => root.unmount()); globalThis.fetch = originalFetch; });
  const render = async key => act(async () => { root.render(<ManualValuationCell key={key} principalId={principalId} portfolioId={id} item={item} accessToken="access-token" viewMode="current" onChanged={async()=>{}} />); });
  await render("desktop");
  await act(async () => { qaButton(container,"Add manual price").click(); });
  await setControl(container,"Manual price (RUB)","400");
  await setControl(container,"Price date","2026-06-01");
  await act(async () => { qaButton(container,"Save manual price").click(); await new Promise(r => setTimeout(r,150)); });
  assert.deepEqual(requests,["GET","PUT"]);
  await render("mobile");
  assert.equal(qaButton(container,"Add manual price").disabled,true,"remount forgot unknown outcome");
  assert.match(container.textContent,/outcome unknown/);
  matched = true;
  await act(async () => { qaButton(container,"Check command result").click(); await new Promise(r=>setTimeout(r,150)); });
  assert.deepEqual(requests,["GET","PUT","GET"]);
  assert.doesNotMatch(container.textContent,/outcome unknown/);
  assert.equal(qaButton(container,"Add manual price").disabled,false);
});

// G29: a legacy marker resolution must not strand the keyboard on BODY.
for (const language of ["en", "ru"]) {
  test(`legacy resolution restores originating trigger (${language})`, {timeout: 5000}, async t => {
    const originalFetch = globalThis.fetch;
    const originalConfirm = window.confirm;
    const {container, root} = mountForm();
    const {ManualValuationCell} = await import("../src/features/portfolio/components/ManualValuationCell.tsx");
    const {LocaleProvider} = await import("../src/features/locale/LocaleProvider.tsx");
    const id = qaValuationPortfolio();
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([principalId,id,"SBER"])));
    const key = "oi:manual-valuation:v1:" + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("");
    window.localStorage.setItem(key,"a".repeat(64));
    window.localStorage.setItem("openinvest.ui.language", language);
    const resolve = language === "en" ? "Resolve legacy marker after cutover" : "Разрешить старую отметку после перехода";
    const add = language === "en" ? "Add manual price" : "Добавить ручную цену";
    const requests = []; let confirm = false; let refreshes = 0;
    let release; const gate = new Promise(r => {release=r;});
    window.confirm=()=>confirm;
    globalThis.fetch=async (url,init)=>{
      requests.push([init.method??"GET",String(url)]);
      if(String(url).endsWith("/command-state"))return qaStateReply();
      if(String(url).endsWith("/positions")){await gate;return apiResponse(positionsFixture());}
      assert.fail("Unexpected request");
    };
    t.after(async()=>{release();await act(async()=>root.unmount());window.confirm=originalConfirm;globalThis.fetch=originalFetch;window.localStorage.removeItem(key);window.localStorage.removeItem("openinvest.ui.language");});
    const item={ticker:"SBER",marketValuation:{status:"UNAVAILABLE"}};
    const cell=()=> <ManualValuationCell principalId={principalId} portfolioId={id} item={item} accessToken="access-token" viewMode="current" onChanged={async()=>{refreshes++;}}/>;
    await act(async()=>{root.render(<LocaleProvider><div data-view="origin">{cell()}</div><div data-view="sibling">{cell()}</div></LocaleProvider>);await new Promise(r=>setTimeout(r,100));});
    await act(async()=>{await new Promise(r=>setTimeout(r,100));});
    const view=container.querySelector('[data-view="origin"]');
    const trigger=qaButton(view,resolve);trigger.focus();
    await act(async()=>trigger.click());assert.equal(document.activeElement,trigger);assert.equal(requests.length,0);
    confirm=true;
    await act(async()=>{trigger.click();await new Promise(r=>setTimeout(r,100));});
    assert.equal(window.localStorage.getItem(key),"a".repeat(64));
    await act(async()=>{release();await new Promise(r=>setTimeout(r,100));});
    assert.equal(window.localStorage.getItem(key),null);
    assert.equal(document.activeElement,qaButton(view,add));
    assert.equal(qaButton(view,add).disabled,false);
    assert.equal(refreshes,1);assert.deepEqual(requests.map(x=>x[0]),["GET","GET"]);
    assert.ok(!view.textContent.includes(resolve));
  });
}

// Portfolio refresh can remove both responsive cells. The persistent control must
// already own focus when the refresh starts, not only when the local cell survives.
for (const language of ["en", "ru"]) {
  test(`legacy focus survives projection unmount (${language})`, {timeout: 5000}, async t => {
    const originalFetch = globalThis.fetch; const originalConfirm = window.confirm;
    const {container, root} = mountForm();
    const {ManualValuationCell} = await import("../src/features/portfolio/components/ManualValuationCell.tsx");
    const {LocaleProvider} = await import("../src/features/locale/LocaleProvider.tsx");
    const {useState, useRef} = await import("react");
    const id = qaValuationPortfolio();
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([principalId,id,"SBER"])));
    const key = "oi:manual-valuation:v1:" + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("");
    localStorageForTest().setItem(key,"b".repeat(64));
    localStorageForTest().setItem("openinvest.ui.language",language);
    function localStorageForTest(){ return window.localStorage; }
    const requests=[]; let refreshes=0;
    window.confirm=()=>true;
    globalThis.fetch=async (url,init)=>{ requests.push(init.method??"GET"); if(String(url).endsWith("/command-state"))return qaStateReply(); if(String(url).endsWith("/positions"))return apiResponse(positionsFixture()); assert.fail("Unexpected request"); };
    t.after(async()=>{await act(async()=>root.unmount());window.confirm=originalConfirm;globalThis.fetch=originalFetch;window.localStorage.removeItem(key);window.localStorage.removeItem("openinvest.ui.language");});
    const item={ticker:"SBER",marketValuation:{status:"UNAVAILABLE"}};
    function Projection(){
      const [present,setPresent]=useState(true);const anchor=useRef(null);
      return <section><button ref={anchor}>Current</button>{present?<ManualValuationCell principalId={principalId} portfolioId={id} item={item} accessToken="access-token" viewMode="current" restoreLegacyFocus={origin=>{if(document.activeElement===origin||document.activeElement===document.body)anchor.current.focus();}} onChanged={async()=>{refreshes++;assert.equal(document.activeElement,anchor.current);setPresent(false);}}/>:null}</section>;
    }
    await act(async()=>{root.render(<LocaleProvider><Projection/></LocaleProvider>);await new Promise(r=>setTimeout(r,100));});
    await act(async()=>{await new Promise(r=>setTimeout(r,100));});
    const trigger=qaButton(container,language==="en"?"Resolve legacy marker after cutover":"Разрешить старую отметку после перехода");trigger.focus();
    await act(async()=>{trigger.click();await new Promise(r=>setTimeout(r,200));});
    assert.equal(window.localStorage.getItem(key),null);assert.equal(refreshes,1);assert.equal(trigger.isConnected,false);assert.equal(document.activeElement,qaButton(container,"Current"));assert.deepEqual(requests,["GET","GET"]);
  });
}
