import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import * as mod from '../src/features/portfolio/manual-valuation-coordinator.ts';

const principal='11111111-1111-4111-8111-111111111111',portfolio='22222222-2222-4222-8222-222222222222';
const scope = mod.manualValuationScope(principal,portfolio,'SBER');
const state={assetId:'33333333-3333-4333-8333-333333333333',fence:'v2:0:1',legacyCutoverId:'44444444-4444-4444-8444-444444444444'};
const proof=async j=>({ok:true,data:{...j,status:'COMMITTED',advancedRevision:'1',terminalAt:'2026-12-22T00:00:00Z'}});
const expected = mod.canonicalValuationPayload('160', '2026-01-04');
const noop = async () => {};
const hash = async value => createHash('sha256').update(value).digest('hex');
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  const listeners = new Set(); const events = []; const journal = new Map();
  let nonce = 0;
  const invalidation = mod.createManualValuationInvalidation({
    fingerprint: hash,
    emit(key) { const event = { key, newValue: String(++nonce) }; events.push(event); for (const cb of listeners) cb(event); },
    subscribe(cb) { listeners.add(cb); return () => listeners.delete(cb); },
  });
  const runtime = {
    fingerprint: hash, lock: async (_key, work) => work(),
    journal: () => ({ getItem: k => journal.get(k) ?? null, setItem: (k,v) => journal.set(k,v), removeItem: k => journal.delete(k) }),
    notifyChanged: invalidation.notify,
  };
  return { invalidation, events, listeners, journal, runtime };
}

test('confirmed valuation invalidates only the matching portfolio and principal', async () => {
  const f = fixture(); let matching = 0, foreign = 0;
  const unsub = [f.invalidation.subscribe(principal,portfolio,()=>{matching++;}), f.invalidation.subscribe('principal-b',portfolio,()=>{foreign++;}), f.invalidation.subscribe(principal,'portfolio-b',()=>{foreign++;})];
  try {
    const a = mod.createManualValuationCoordinator(f.runtime);
    assert.equal(await a.mutate(scope,state,"PUT",expected,async()=>({ok:true}),proof,noop),'confirmed');
    await tick(); assert.equal(matching,1); assert.equal(foreign,0);
    assert.equal(f.events.length,1); assert.match(f.events[0].key,/^oi:manual-valuation-change:v1:[a-f0-9]{64}$/);
    assert.doesNotMatch(JSON.stringify(f.events),/11111111-1111|22222222-2222|SBER|160/);
  } finally { unsub.forEach(fn=>fn()); }
});

test('generic rejection and unknown do not broadcast; matching receipt does',async()=>{
  const f=fixture(); const a=mod.createManualValuationCoordinator(f.runtime);
  assert.equal(await a.mutate(scope,state,"PUT",expected,async()=>({ok:false,completion:'REJECTED',message:'denied'}),proof,noop),'unknown');
  assert.equal(f.events.length,0);
  assert.equal(await a.mutate(scope,state,"PUT",expected,async()=>{assert.fail('unexpected dispatch');},proof,noop),'blocked');
  assert.equal(f.events.length,0); assert.equal(f.journal.size,1);
  assert.equal(await a.check(scope,proof,noop),'confirmed');
  assert.equal(f.events.length,1); assert.equal(f.journal.size,0);
  assert.equal(await a.check(scope,async()=>expected,noop),'matched'); assert.equal(f.events.length,1);
});

test('notification failure never turns confirmed command into retry or unknown', async()=>{
  const f=fixture(); let commands=0, refresh=0;
  const a=mod.createManualValuationCoordinator({...f.runtime,notifyChanged:async()=>{throw Error('storage unavailable');}});
  assert.equal(await a.mutate(scope,state,"PUT",expected,async()=>{commands++;return {ok:true};},proof,async()=>{refresh++;}),'confirmed');
  assert.equal(commands,1); assert.equal(refresh,1); assert.equal(f.journal.size,0); assert.equal(a.snapshot(scope).unknown,false);
});

test('unsubscribed or unrelated storage events cannot trigger reads', async()=>{
  const f=fixture(); let calls=0;
  const unsubscribe=f.invalidation.subscribe(principal,portfolio,()=>{calls++;});
  for (const cb of f.listeners) cb({key:'unrelated',newValue:'1'});
  const key='oi:manual-valuation-change:v1:'+await hash(JSON.stringify([principal,portfolio]));
  for (const cb of f.listeners) cb({key,newValue:null});
  await tick(); assert.equal(calls,0);
  for (const cb of f.listeners) cb({key,newValue:'2'});
  unsubscribe(); await tick(); assert.equal(calls,0); assert.equal(f.listeners.size,0);
});

test('success with failed local projection refresh still notifies peer',async()=>{
  const f=fixture(); const a=mod.createManualValuationCoordinator(f.runtime);
  assert.equal(await a.mutate(scope,state,"PUT",expected,async()=>({ok:true}),proof,async()=>{throw Error('GET failed');}),'confirmed');
  assert.equal(f.events.length,1); assert.equal(a.snapshot(scope).unknown,false); assert.match(a.snapshot(scope).message,/reload/i);
});


test('peer invalidations coalesce during in-flight refresh without losing a later change', async()=>{
  const f=fixture(); let calls=0; let release;
  const hold=new Promise(resolve=>{release=resolve;});
  const unsubscribe=f.invalidation.subscribe(principal,portfolio,async()=>{calls++;if(calls===1) await hold;});
  try {
    await f.invalidation.notify(scope); await tick(); assert.equal(calls,1);
    await Promise.all([f.invalidation.notify(scope),f.invalidation.notify(scope),f.invalidation.notify(scope)]);
    await tick(); assert.equal(calls,1);
    release(); await tick(); assert.equal(calls,2);
  } finally { release(); unsubscribe(); }
});
