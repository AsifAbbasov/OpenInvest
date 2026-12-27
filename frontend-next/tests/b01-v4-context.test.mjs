import test from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../src/common/api/openinvest.ts';
import {contractExample as ex,meta,uuid} from './fixtures/response-contract.mjs';
const div=ex('dividends','calculateResponse');
const {ticker,quantity,dividendPerUnit,positionCost}=div;
const input={ticker,quantity,dividendPerUnit,positionCost};
// Canonical inline OpenAPI example: validatedProviderProjection.
const corp={"calendar":[{"effectiveDate":"2026-10-10","event":{"eventId":"example-dividend-1","instrumentId":"SBER","kind":"DIVIDEND","status":"CONFIRMED","recordDate":"2026-10-10","paymentDate":"2026-10-20","amountPerUnit":{"amount":"12.34000000","currency":"RUB"},"supersedesEventId":null,"asOf":"2026-09-05T00:00:00Z","retrievedAt":"2026-09-05T00:01:00Z","provenance":{"provider":"EXAMPLE_CORPORATE_ACTIONS"}}}],"heatmap":[{"date":"2026-10-10","totalCount":1,"dividendCount":1,"couponCount":0,"announcedCount":0,"confirmedCount":1,"paidCount":0,"cancelledCount":0}],"coverage":{"inputMode":"PROVIDER","instrumentIds":["SBER"],"from":"2026-01-01","to":"2026-12-31"}};
const corporateInput={instrumentIds:corp.coverage.instrumentIds,from:corp.coverage.from,to:corp.coverage.to};
async function verify(invoke,data,ok,write=false){
 const old=globalThis.fetch;let calls=0;let key;
 try{globalThis.fetch=async(_url,init)=>{calls++;key=new Headers(init.headers).get('Idempotency-Key');return new Response(JSON.stringify({data,meta}),{status:200,headers:{'Content-Type':'application/json'}})};
 const result=await invoke();assert.equal(result.ok,ok);assert.equal(calls,1);
 if(!ok){assert.equal(result.failureKind,'INVALID_RESPONSE');assert.equal(result.completion,write?'UNKNOWN':undefined)}
 if(write)assert.equal(key,uuid);
 }finally{globalThis.fetch=old}
}
const dividend=(payload=input)=>api.calculateDividend(payload,{idempotencyKey:uuid});
const corporate=()=>api.getCorporateActionProjection(corporateInput);
const dividendCases=[
 ['exact decimal echoes',input,div,true],
 ['decimal spelling equivalence',{ticker,quantity:'1000',dividendPerUnit:{amount:'34.84',currency:'RUB'},positionCost:{amount:'280000.0',currency:'RUB'}},div,true],
 ['other quantity',input,{...div,quantity:'2000.00000000',grossDividend:{...div.grossDividend,amount:'69680.00000000'},grossYield:'0.24885714'},false],
 ['other position cost',input,{...div,positionCost:{...positionCost,amount:'560000.00000000'},grossYield:'0.06221429'},false],
 ['other dividend per unit',input,{...div,dividendPerUnit:{...dividendPerUnit,amount:'35.84'}},false],
 ['other currency',input,{...div,dividendPerUnit:{...dividendPerUnit,currency:'USD'}},false],
 ['other ticker',input,{...div,ticker:'GAZP'},false],
 ['omitted cost', {ticker,quantity,dividendPerUnit},{...div,positionCost:null,grossYield:null},true],
 ['explicit null cost',{ticker,quantity,dividendPerUnit,positionCost:null},{...div,positionCost:null,grossYield:null},true],
 ['unexpected cost',{ticker,quantity,dividendPerUnit},div,false],
 ['missing echoed cost',input,{...div,positionCost:null,grossYield:null},false],
 ['exact integer beyond Number precision',{...input,quantity:'9007199254740993'},{...div,quantity:'9007199254740993.00000000'},true],
 ['adjacent integer beyond Number precision',{...input,quantity:'9007199254740993'},{...div,quantity:'9007199254740992.00000000'},false],
 ['adjacent 8th decimal',{...input,quantity:'1.00000001'},{...div,quantity:'1.00000002'},false],
 ['negative zero echo',{...input,dividendPerUnit:{amount:'-0.00000000',currency:'RUB'}},{...div,dividendPerUnit:{amount:'0.00000000',currency:'RUB'}},true],
];
for(const [name,req,data,ok] of dividendCases)test('B01 V4 dividend: '+name,()=>verify(()=>dividend(req),data,ok,true));
const corporateCases=[
 ['canonical',corp,true],
 ['outside instrument',{...corp,calendar:corp.calendar.map(x=>({...x,event:{...x.event,instrumentId:'GAZP'}}))},false],
 ['calendar before window',{...corp,calendar:corp.calendar.map(x=>({...x,effectiveDate:'2025-12-31'}))},false],
 ['calendar after window',{...corp,calendar:corp.calendar.map(x=>({...x,effectiveDate:'2027-01-01'}))},false],
 ['heatmap before window',{...corp,heatmap:corp.heatmap.map(x=>({...x,date:'2025-12-31'}))},false],
 ['heatmap after window',{...corp,heatmap:corp.heatmap.map(x=>({...x,date:'2027-01-01'}))},false],
 ['inclusive from',{...corp,calendar:corp.calendar.map(x=>({...x,effectiveDate:corp.coverage.from})),heatmap:corp.heatmap.map(x=>({...x,date:corp.coverage.from}))},true],
 ['inclusive to',{...corp,calendar:corp.calendar.map(x=>({...x,effectiveDate:corp.coverage.to})),heatmap:corp.heatmap.map(x=>({...x,date:corp.coverage.to}))},true],
 ['empty valid projection',{...corp,calendar:[],heatmap:[]},true],
 ['other coverage',{...corp,coverage:{...corp.coverage,instrumentIds:['GAZP']}},false],
];
for(const [name,data,ok] of corporateCases)test('B01 V4 corporate: '+name,()=>verify(corporate,data,ok));
