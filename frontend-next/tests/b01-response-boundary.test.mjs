import test from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../src/common/api/openinvest.ts';
import {contractExample as ex,meta,uuid,positions} from './fixtures/response-contract.mjs';
const auth={accessToken:'synthetic-token-only',idempotencyKey:uuid};
const portfolio=ex('portfolios','detailResponse');
const create=ex('portfolios','createResponse');
const read=()=>api.getPortfolio(portfolio.id,auth);
const write=()=>api.createPortfolio({name:'Synthetic',baseCurrency:'RUB'},auth);
const cases=[
 ['valid portfolio',read,{data:portfolio},200,true],
 ['wrong portfolio ID',read,{data:{...portfolio,id:'22222222-2222-4222-8222-222222222222'}},200,false],
 ['extra property',read,{data:{...portfolio,unexpected:true}},200,false],
 ['nonexistent calendar date',read,{data:portfolio,meta:{...meta,generatedAt:'2026-02-31T00:00:00Z'}},200,false],
 ['mixed envelope',read,{data:portfolio,error:{code:'UNKNOWN',message:'synthetic',details:[]}},200,false],
 ['unexpected success status',write,{data:create},200,false,'UNKNOWN'],
 ['valid creation',write,{data:create},201,true],
 ['inconsistent complete valuation',()=>api.getPortfolioPositions(uuid,auth),{data:{...positions(),valuationSummary:{...positions().valuationSummary,currentPortfolioValue:null}}},200,false],
 ['valid empty complete valuation',()=>api.getPortfolioPositions(uuid,auth),{data:positions()},200,true],
 ['unknown nested valuation property',()=>api.getPortfolioPositions(uuid,auth),{data:{...positions(),valuationSummary:{...positions().valuationSummary,unexpected:true}}},200,false],
];
for(const [label,call,payload,status,ok,completion] of cases)test(label,async()=>{const original=globalThis.fetch;let calls=0;try{globalThis.fetch=async()=>{calls++;return new Response(JSON.stringify({meta,...payload}),{status,headers:{'Content-Type':'application/json'}})};const result=await call();assert.equal(result.ok,ok);if(completion)assert.equal(result.completion,completion);assert.equal(calls,1);}finally{globalThis.fetch=original;}});
