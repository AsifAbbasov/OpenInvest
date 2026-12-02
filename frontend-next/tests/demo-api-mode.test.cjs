"use strict";
/**
 * Explicit API-client mode contract; execute this test in TWO SEPARATE Node processes.
 * Normal and demo environments must be set by the runner BEFORE process start.
 * Deliberately excluded from the existing tests/*.test.mjs glob.
 */
const assert = require("node:assert/strict");
const test = require("node:test");

const mode = process.env.OPENINVEST_TEST_API_MODE;
if (!new Set(["normal", "demo"]).has(mode)) {
  throw new Error("OPENINVEST_TEST_API_MODE must be explicitly normal or demo");
}
if (mode === "normal") {
  assert.notEqual(process.env.NEXT_PUBLIC_OPENINVEST_DEMO_BUILD, "1", "normal suite must not run in demo build mode");
  assert.equal(process.env.NEXT_PUBLIC_OPENINVEST_API_BASE_URL, undefined, "normal suite must cover the original localhost fallback");
} else {
  assert.equal(process.env.NEXT_PUBLIC_OPENINVEST_DEMO_BUILD, "1", "demo suite must use the exact build flag");
  assert.equal(process.env.OPENINVEST_DEMO_GATE_ENABLED, "1", "demo suite requires gateway identity");
  assert.equal(process.env.NEXT_PUBLIC_OPENINVEST_API_BASE_URL, "", "demo API base must be explicitly empty");
}
const prefix = mode === "demo" ? "" : "http://localhost:8080";
const apiPromise = import("../src/common/api/openinvest.ts");

function responseFor(url) {
  const path = String(url);
  let data = {};
  if (path.endsWith("/auth/login") || path.endsWith("/auth/bootstrap")) {
    data = {
      user: { id:"demo-subject", email:"demo@openinvest.invalid", language:"en", theme:"system", timezone:"UTC", privacyMode:true, createdAt:"2026-09-01T00:00:00Z" },
      session: { accessToken:"synthetic-access", accessTokenExpiresAt:"2026-09-01T00:15:00Z", csrfToken:"synthetic-csrf" }
    };
  } else if (path.endsWith("/auth/refresh")) {
    data = { accessToken:"rotated-access", accessTokenExpiresAt:"2026-09-01T00:30:00Z", csrfToken:"rotated-csrf" };
  } else if (path.endsWith("/auth/logout")) {
    data = { revoked:true };
  } else if (path.includes("/assets/search")) {
    data = { items:[], pagination:{nextCursor:null,hasMore:false,limit:20} };
  } else if (path.includes("/positions")) {
    data = { items:[], totalAcquisitionBasis:{amount:"0.00000000",currency:"RUB"}, calculation:{methodologyVersion:"portfolio-position-projection-v1",inputsAsOf:null} };
  } else if (path.endsWith("/portfolios")) {
    data = { items:[], pagination:{nextCursor:null,hasMore:false,limit:20} };
  } else if (path.endsWith("/summary")) {
    data = { portfolioId:"p", asOfDate:"2026-09-01" };
  }
  return new Response(JSON.stringify({
    data,
    meta:{ requestId:"11111111-1111-4111-8111-111111111111", traceId:"a".repeat(32), generatedAt:"2026-09-01T00:00:00Z" }
  }),{status:200,headers:{"Content-Type":"application/json"}});
}

async function capture(fn) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({url:String(url), init});
    return responseFor(url);
  };
  try { await fn(calls); }
  finally { globalThis.fetch = original; }
}

function assertUrl(actual, path) {
  assert.equal(actual, `${prefix}${path}`);
  if (mode === "demo") {
    assert(actual.startsWith("/api/v1/"), "demo URL must be same-origin");
    assert(!actual.includes("localhost:8080"), "demo must never use development origin");
    assert(!actual.startsWith("/api/v1/api/v1/"), "double API prefix is prohibited");
  } else {
    assert(actual.startsWith("http://localhost:8080/api/v1/"), "normal mode retains the original development origin");
  }
}

// The parent test intentionally serializes the subtests sharing the fetch stub.
test(`OpenInvest API client ${mode.toUpperCase()} mode contract`, async t => {
  const api = await apiPromise;
  await t.test("mode identity and exact API base", () => {
    assert.equal(api.openInvestApiBaseUrl(), prefix);
  });
  await t.test("login sends JSON and credentialed refresh-cookie request", async () => capture(async calls => {
    const result = await api.login({email:"demo@openinvest.invalid",password:"Synthetic123"});
    assert.equal(result.ok,true);
    assert.equal(calls.length,1);
    const {url,init}=calls[0]; assertUrl(url,"/api/v1/auth/login");
    assert.equal(init.method,"POST");assert.equal(init.credentials,"include");
    assert.equal(init.headers.Authorization,undefined);
    assert.equal(init.headers.Accept,"application/json");
    assert.equal(init.headers["Content-Type"],"application/json");
    assert.equal(init.cache,"no-store");
    assert.deepEqual(JSON.parse(init.body),{email:"demo@openinvest.invalid",password:"Synthetic123"});
  }));
  await t.test("bootstrap keeps cookie boundary and exact bootstrap proof", async () => capture(async calls => {
    const result = await api.bootstrapSession();assert.equal(result.ok,true);
    assert.equal(calls.length,1);const {url,init}=calls[0];assertUrl(url,"/api/v1/auth/bootstrap");
    assert.equal(init.method,"POST");assert.equal(init.credentials,"include");assert.equal(init.cache,"no-store");
    assert.equal(init.headers["X-OpenInvest-Bootstrap"],"1");
    assert.equal(init.headers.Accept,"application/json");
    assert.equal(init.headers.Authorization,undefined);assert.equal(init.headers["X-CSRF-Token"],undefined);
    assert.equal(init.body,undefined);
  }));
  await t.test("refresh and current-session logout preserve CSRF and credentials", async () => capture(async calls => {
    const refreshed=await api.refreshSession("original-csrf");assert.equal(refreshed.ok,true);
    const loggedOut=await api.logout({allSessions:false},"rotated-csrf");assert.equal(loggedOut.ok,true);
    assert.equal(calls.length,2);
    assertUrl(calls[0].url,"/api/v1/auth/refresh");assertUrl(calls[1].url,"/api/v1/auth/logout");
    for(const call of calls){assert.equal(call.init.method,"POST");assert.equal(call.init.credentials,"include");assert.equal(call.init.cache,"no-store");assert.equal(call.init.headers.Authorization,undefined);}
    assert.equal(calls[0].init.headers["X-CSRF-Token"],"original-csrf");
    assert.equal(calls[1].init.headers["X-CSRF-Token"],"rotated-csrf");
    assert.equal(calls[0].init.body,undefined);
    assert.deepEqual(JSON.parse(calls[1].init.body),{allSessions:false});
  }));
  await t.test("portfolio list, summary and historical positions use same bearer boundary", async () => capture(async calls => {
    const auth={accessToken:"synthetic-access"};
    assert.equal((await api.listPortfolios(auth)).ok,true);
    assert.equal((await api.getPortfolioSummary("portfolio-id",auth)).ok,true);
    assert.equal((await api.getPortfolioPositions("portfolio/id",auth,{asOfDate:"2026-09-03"})).ok,true);
    assert.equal(calls.length,3);
    assertUrl(calls[0].url,"/api/v1/portfolios");
    assertUrl(calls[1].url,"/api/v1/portfolios/portfolio-id/summary");
    assertUrl(calls[2].url,"/api/v1/portfolios/portfolio%2Fid/positions?asOfDate=2026-09-03");
    for(const call of calls){assert.equal(call.init.headers.Authorization,"Bearer synthetic-access");assert.equal(call.init.credentials,undefined);assert.equal(call.init.cache,"no-store");}
  }));
  await t.test("public asset search omits credentials and never changes API origin", async () => capture(async calls => {
    const result=await api.searchAssets({query:"SBER",assetType:"STOCK",limit:20});
    assert.equal(result.ok,true);assert.equal(calls.length,1);
    assertUrl(calls[0].url,"/api/v1/assets/search?query=SBER&assetType=STOCK&limit=20");
    assert.equal(calls[0].init.credentials,"omit");
    assert.equal(calls[0].init.headers.Authorization,undefined);
    assert.equal(calls[0].init.headers["X-CSRF-Token"],undefined);
    assert.equal(calls[0].init.cache,"no-store");
  }));
});
