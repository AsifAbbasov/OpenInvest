import assert from "node:assert/strict";
import { test } from "node:test";
import * as api from "../src/common/api/openinvest.ts";
import { contractExample as ex, meta, uuid, money, committedReceipt, unknownReceipt } from "./fixtures/response-contract.mjs";
const auth = { accessToken: "synthetic-access-token-only", idempotencyKey: uuid };
const args = { name: "Synthetic", baseCurrency: "RUB" };
const tx = { transactionType: "DEPOSIT", ticker: null, quantity: null, unitPrice: null, grossAmount: money("1"), commission: money(), tax: money(), tradeDate: "2026-07-11", settlementDate: null };
const imp = { sourceAccountLabel: "Synthetic", csvPayload: "synthetic" };
const pid = ex("portfolios","detailResponse").id;
const rid = ex("portfolio-returns","availableResponse").portfolioId;
const returnDate = ex("portfolio-returns","availableResponse").asOfDate;
const tid = ex("transactions","patchResponse").id;
const {ticker: dividendTicker, quantity: dividendQuantity, dividendPerUnit, positionCost} = ex("dividends","calculateResponse");
const dividendInput = {ticker: dividendTicker, quantity: dividendQuantity, dividendPerUnit, positionCost};
const cases = [
  ["listPortfolios", () => api.listPortfolios(auth), ex("portfolios","listResponse"), false, "pagination"],
  ["createPortfolio", () => api.createPortfolio(args, auth), ex("portfolios","createResponse"), true, "version"],
  ["getPortfolio", () => api.getPortfolio(pid, auth), ex("portfolios","detailResponse"), false, "id"],
  ["getPortfolioReturns available", () => api.getPortfolioReturns(rid, auth, { asOfDate: returnDate }), ex("portfolio-returns","availableResponse"), false, "xirr"],
  ["getPortfolioReturns unavailable", () => api.getPortfolioReturns(rid, auth, { asOfDate: returnDate }), ex("portfolio-returns","unavailableResponse"), false, "reason"],
  ["getPortfolioCashFlow", () => api.getPortfolioCashFlow(ex("cash-flow","cashFlowResponse").portfolioId, auth), ex("cash-flow","cashFlowResponse"), false, "totals"],
  ["listTransactions", () => api.listTransactions(pid, auth), ex("transactions","listResponse"), false, "items"],
  ["appendTransaction", () => api.appendTransaction(pid, tx, auth), ex("transactions","createResponse"), true, "grossAmount"],
  ["correctTransaction", () => api.correctTransaction(pid, tid, { expectedRevision:1,reason:"test",corrected:tx }, auth), ex("transactions","patchResponse"), true, "revision"],
  ["reverseTransaction", () => api.reverseTransaction(pid, tid, { expectedRevision:1,reason:"test",effectiveDate:"2026-07-11" }, auth), ex("transactions","deleteResponse"), true, "reversalTransactionId"],
  ["reviewPortfolioImport", () => api.reviewPortfolioImport(pid, imp, auth), ex("imports","reviewResponse"), true, "reviewToken"],
  ["appendReviewedPortfolioImport", () => api.appendReviewedPortfolioImport(pid, {...imp, sourceFileHash:"a".repeat(64),reviewToken:"b".repeat(32),decisions:[]}, auth), ex("imports","appendResponse"), true, "appendedTransactionIds"],
  ["searchAssets", () => api.searchAssets({query:"SBER"}), ex("assets","searchResponse"), false, "items"],
  ["getAsset", () => api.getAsset("SBER"), ex("assets","assetResponse"), false, "source"],
  ["getCorporateActionProjection", () => api.getCorporateActionProjection({instrumentIds:["SBER"],from:"2026-07-01",to:"2026-07-31"}), {calendar:[],heatmap:[],coverage:{inputMode:"PROVIDER",instrumentIds:["SBER"],from:"2026-07-01",to:"2026-07-31"}}, false, "coverage"],
  ["calculateDividend", () => api.calculateDividend(dividendInput, {idempotencyKey:uuid}), ex("dividends","calculateResponse"), true, "grossDividend"],
];
async function wire(data, call) {
  const previous = globalThis.fetch, sent=[];
  globalThis.fetch = async (url, init) => { sent.push({url,init}); const path=new URL(url,"http://localhost").pathname; const status=init.method==="POST" && (/\/portfolios$|\/transactions$|\/imports\/append$/.test(path)) ? 201 : 200; return new Response(JSON.stringify({data,meta}), {status,headers:{"Content-Type":"application/json"}}); };
  try { const result = await call(); assert.equal(sent.length,1); return {result,sent}; } finally {globalThis.fetch=previous;}
}
async function reject(data, call, mutation) {
  const {result,sent}=await wire(data,call);
  assert.equal(result.ok,false); assert.equal(result.failureKind,"INVALID_RESPONSE");
  assert.equal(result.completion,mutation?"UNKNOWN":undefined);
  assert.equal(result.requestId,meta.requestId);
  return sent[0];
}
for(const [name,call,valid,mutation,field] of cases) test(`R03 ${name}: canonical success and malformed rejection`,async()=>{
  const {result}=await wire(valid,call); assert.equal(result.ok,true); assert.deepEqual(result.data,valid);
  const missing={...valid}; delete missing[field];
  for(const data of [{},missing,{...valid,[field]:false}]) await reject(data,call,mutation);
});
test("R03 QA05 terminal receipt cannot bind another command, revision or intent",async()=>{
  const status=()=>api.getValuationCommandStatus(uuid,"SBER",uuid,auth);
  const command={commandId:uuid,method:"PUT",baseFence:"v2:0:1",intentHash:"a".repeat(64)};
  const cancel=()=>api.cancelValuationCommand(uuid,"SBER",command,auth);
  for(const data of [{...committedReceipt(),commandId:"22222222-2222-4222-8222-222222222222"},{...committedReceipt(),advancedRevision:"2"}]){await reject(data,status,false);await reject(data,cancel,true);}
  for(const data of [unknownReceipt(),{...committedReceipt(),method:"DELETE"},{...committedReceipt(),baseFence:"v2:0:2"},{...committedReceipt(),intentHash:"b".repeat(64)}])await reject(data,cancel,true);
  for(const data of [committedReceipt(),{...committedReceipt(),status:"FENCED",advancedRevision:null,replayAvailable:false},{...committedReceipt(),status:"CANCELLED",replayAvailable:false},{...committedReceipt(),replayAvailable:false}])assert.equal((await wire(data,cancel)).result.ok,true);
});
test("R03 invalid mutation success with active access lease remains UNKNOWN and preserves key",async()=>{
  let authorized=0;const lease={isCurrent:()=>true,authorize:async()=>{authorized++;return {ok:true,accessToken:"renewed"};}};
  const call=()=>api.createPortfolio(args,{...auth,captureAccess:()=>lease});
  const sent=await reject({},call,true);assert.equal(authorized,1);assert.equal(new Headers(sent.init.headers).get("Idempotency-Key"),uuid);assert.equal(new Headers(sent.init.headers).get("Authorization"),"Bearer renewed");
});
