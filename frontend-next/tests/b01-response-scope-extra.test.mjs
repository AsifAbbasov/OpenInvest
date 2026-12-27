import test from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../src/common/api/openinvest.ts';
import {contractExample as ex,meta,uuid} from './fixtures/response-contract.mjs';
const auth={accessToken:'synthetic-token-only',idempotencyKey:uuid};
const cash=ex('cash-flow','cashFlowResponse');
const div=ex('dividends','calculateResponse');
const corp={calendar:[],heatmap:[],coverage:{inputMode:'PROVIDER',instrumentIds:['GAZP','SBER'],from:'2026-01-01',to:'2026-12-31'}};
const cashRequest=()=>api.getPortfolioCashFlow(cash.portfolioId,auth,{fromDate:cash.fromDate,toDate:cash.toDate});
const corpRequest=()=>api.getCorporateActionProjection({instrumentIds:['SBER','GAZP'],from:corp.coverage.from,to:corp.coverage.to});
const dividendRequest=()=>api.calculateDividend({ticker:div.ticker,quantity:div.quantity,dividendPerUnit:div.dividendPerUnit,positionCost:div.positionCost},{idempotencyKey:uuid});
const cases=[
 ['valid explicit cash-flow date bounds',cashRequest,cash,true],
 ['different cash-flow fromDate',cashRequest,{...cash,fromDate:'2020-01-01'},false],
 ['different cash-flow toDate',cashRequest,{...cash,toDate:'2030-01-01'},false],
 ['valid sorted corporate coverage',corpRequest,corp,true],
 ['different corporate instrument set',corpRequest,{...corp,coverage:{...corp.coverage,instrumentIds:['LKOH','SBER']}},false],
 ['different corporate date window',corpRequest,{...corp,coverage:{...corp.coverage,to:'2030-01-01'}},false],
 ['valid dividend identity',dividendRequest,div,true],
 ['different dividend ticker',dividendRequest,{...div,ticker:'GAZP'},false,'UNKNOWN'],
];
for(const [name,invoke,data,ok,completion] of cases)test(name,async()=>{
 const original=globalThis.fetch;let calls=0;try{globalThis.fetch=async()=>{calls++;return new Response(JSON.stringify({data,meta}),{status:200,headers:{'Content-Type':'application/json'}})};const result=await invoke();assert.equal(result.ok,ok);if(!ok)assert.equal(result.failureKind,'INVALID_RESPONSE');assert.equal(result.completion,completion);assert.equal(calls,1)}finally{globalThis.fetch=original;}
});
