import assert from 'node:assert/strict';
import test from 'node:test';
import { startPortfolioReadFlight } from '../src/features/portfolio/loadGuard.ts';
const defer = () => { let resolve, reject; const promise = new Promise((r,j) => { resolve=r; reject=j; }); return {promise,resolve,reject}; };
const identity = () => ({principalId:'A',portfolioId:'P',accessToken:'token',sessionOwner:{}});
const tick = () => Promise.resolve();

test('QA-03 manual reload joins the same pending five-read flight; completion permits a fresh reload', async () => {
  const key=identity(), slot={current:null}, hold=defer(); let calls=0;
  const start=async()=>{calls++; await hold.promise;};
  const first=startPortfolioReadFlight(slot,key,false,start);
  assert.equal(startPortfolioReadFlight(slot,key,true,start),first);
  await tick(); assert.equal(calls,1);
  assert.equal(startPortfolioReadFlight(slot,key,true,start),first);
  hold.resolve(); await first.promise; assert.equal(slot.current,null);
  await startPortfolioReadFlight(slot,key,true,start).promise; assert.equal(calls,2);
});
for (const field of ['principalId','portfolioId','accessToken','sessionOwner']) {
  test(`QA-03 changed ${field} cannot share a flight or clear its replacement`,async()=>{
    const key=identity(), slot={current:null}, a=defer(), b=defer();
    const first=startPortfolioReadFlight(slot,key,false,()=>a.promise); await tick();
    const next=startPortfolioReadFlight(slot,{...key,[field]:field==='sessionOwner'?{}:'other'},true,()=>b.promise);
    assert.notEqual(first,next); assert.equal(first.controller.signal.aborted,true);
    await tick(); a.resolve(); await first.promise; assert.equal(slot.current,next);
    b.resolve(); await next.promise; assert.equal(slot.current,null);
  });
}
test('QA-03 post-mutation read deliberately supersedes a pre-mutation snapshot',async()=>{
  const key=identity(), slot={current:null}, a=defer(), b=defer();
  const first=startPortfolioReadFlight(slot,key,false,()=>a.promise); await tick();
  const fresh=startPortfolioReadFlight(slot,key,false,()=>b.promise); await tick();
  assert.equal(first.controller.signal.aborted,true); assert.notEqual(first,fresh);
  assert.equal(startPortfolioReadFlight(slot,key,true,()=>{throw Error('duplicate');}),fresh);
  b.resolve(); await fresh.promise; a.resolve(); await first.promise; assert.equal(slot.current,null);
});
test('QA-03 logout or cleanup before dispatch prevents the request and disallows joining an aborted flight',async()=>{
  const key=identity(), slot={current:null}; let calls=0;
  const first=startPortfolioReadFlight(slot,key,false,async()=>{calls++;});
  first.controller.abort(); await first.promise; assert.equal(calls,0);
  const second=startPortfolioReadFlight(slot,key,true,async()=>{calls++;});
  assert.notEqual(first,second); await second.promise; assert.equal(calls,1);
});
test('QA-03 rejected old flight cannot clear a newer one; terminal failure permits explicit reload',async()=>{
  const key=identity(), slot={current:null}, a=defer(), b=defer();
  const first=startPortfolioReadFlight(slot,key,false,()=>a.promise); await tick();
  const next=startPortfolioReadFlight(slot,key,false,()=>b.promise); await tick();
  a.reject(Error('old')); await assert.rejects(first.promise,/old/); assert.equal(slot.current,next);
  b.reject(Error('new')); await assert.rejects(next.promise,/new/); assert.equal(slot.current,null);
  await startPortfolioReadFlight(slot,key,true,async()=>{}).promise; assert.equal(slot.current,null);
});
test('QA-04 a pending bounded retry is still one shared logical flight; no additional retry owner',async()=>{
  const key=identity(), slot={current:null}, backoff=defer(); let dispatches=0;
  const read=async()=>{dispatches++; await backoff.promise; dispatches++;};
  const first=startPortfolioReadFlight(slot,key,false,read); await tick(); assert.equal(dispatches,1);
  assert.equal(startPortfolioReadFlight(slot,key,true,read),first);
  backoff.resolve(); await first.promise; assert.equal(dispatches,2);
});
