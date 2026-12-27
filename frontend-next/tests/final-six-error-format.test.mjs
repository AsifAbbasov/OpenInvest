import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { httpErrorMessage, fallbackErrorMessage } from '../src/common/api/error-message.ts';
import { listPortfolios } from '../src/common/api/openinvest.ts';
import { formatMoney, formatQuantityForDisplay, formatExactRatioAsPercent, formatRatioAsPercent, formatSystemTimestampForDisplay } from '../src/common/presentation/format.ts';
const locale=fs.readFileSync(new URL('../src/features/locale/LocaleProvider.tsx',import.meta.url),'utf8');
const map=Object.fromEntries([...locale.matchAll(/^  ("(?:[^"\\]|\\.)*"): ("(?:[^"\\]|\\.)*"),?$/gm)].map(m=>[JSON.parse(m[1]),JSON.parse(m[2])]));
const cases=[
 [401,'UNAUTHORIZED','Session expired. Sign in again.'],[403,'FORBIDDEN','Forbidden'],
 [409,'VALUATION_COMMAND_FENCED','Valuation command fenced'],[409,'VALUATION_COMMAND_CANCELLED','Valuation command cancelled'],
 [409,'IDEMPOTENCY_CONFLICT','Idempotency-Key is already bound to another request'],[410,'VALUATION_REPLAY_EXPIRED','Valuation replay expired'],
 [429,'RATE_LIMITED','Too many requests'],[500,'INTERNAL_ERROR','Internal server error'],
 [503,'SERVICE_NOT_READY','Service unavailable'],[400,'VALIDATION_ERROR','Check the entered values and try again.'],
 [500,'FUTURE_UNKNOWN_CODE',fallbackErrorMessage],[409,'toString',fallbackErrorMessage],
];
for(const [status,code,expected] of cases)test(`typed HTTP message ${code} (${status})`,()=>{
 const message=httpErrorMessage(code,status,'/api/v1/portfolios');assert.equal(message,expected);assert.ok(map[message]);assert.notEqual(map[message],message);
});
test('real adapter rejects arbitrary server prose while preserving metadata',async t=>{
 const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);
 const meta={requestId:'10000000-0000-4000-8000-000000000010',traceId:'10000000000000000000000000000010',generatedAt:'2026-12-22T00:00:00Z'};
 globalThis.fetch=async()=>new Response(JSON.stringify({meta,error:{code:'FUTURE_UNKNOWN_CODE',message:'private database diagnostic 123',details:[]}}),{status:500,headers:{'Content-Type':'application/json'}});
 const r=await listPortfolios({accessToken:'test-token'});assert.equal(r.ok,false);assert.equal(r.code,'FUTURE_UNKNOWN_CODE');assert.equal(r.message,fallbackErrorMessage);assert.equal(r.status,500);assert.equal(r.requestId,meta.requestId);assert.equal(r.traceId,meta.traceId);
});
test('CSV validation is contextual and translated',()=>{const m=httpErrorMessage('VALIDATION_ERROR',400,'/api/v1/portfolios/a/imports/review');assert.equal(m,'Check the CSV file and approved rows.');assert.ok(map[m]);});
test('login has a distinct authentication presentation',()=>{assert.equal(httpErrorMessage('UNAUTHORIZED',401,'/api/v1/auth/login'),'Invalid email or password');});
test('UTC timestamp presentation preserves day, time and fractional precision',()=>{
 const value='2026-12-31T23:59:59.123456789Z';assert.equal(formatSystemTimestampForDisplay(value,'en'),value);assert.equal(formatSystemTimestampForDisplay(value,'ru'),'31.12.2026 23:59:59,123456789 UTC');
});

test('large, negative and zero decimal presentation does not lose precision',()=>{assert.equal(formatMoney({amount:'900719925474099312345.125',currency:'RUB'},'en'),'900 719 925 474 099 312 345.12 ₽');assert.equal(formatMoney({amount:'-900719925474099312345.135',currency:'RUB'},'ru'),'-900 719 925 474 099 312 345,14 ₽');assert.equal(formatMoney({amount:'0',currency:'RUB'},'ru'),'0,00 ₽');assert.equal(formatQuantityForDisplay('1234567890123456789.00000001','ru'),'1 234 567 890 123 456 789,00000001');assert.equal(formatExactRatioAsPercent('-0.0000000001','en'),'-0.00000001%');assert.equal(formatRatioAsPercent(null,'ru'),'Не определено');});
