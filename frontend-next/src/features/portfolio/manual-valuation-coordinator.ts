// One mutation owner per principal / portfolio / instrument. View components may
// mount and unmount independently; a financial request must outlive that UI.
export type ValuationCommandResult = { ok: true } | { ok: false; completion?: "UNKNOWN" | "REJECTED"; message: string; code?: string };
export type ValuationSnapshot = Readonly<{ busy: boolean; unknown: boolean; message: string | null; detail?: string }>;
const idle: ValuationSnapshot = { busy: false, unknown: false, message: null };
const unknownMessage = "Manual valuation outcome unknown. Check the command result before retrying.";
const unavailableMessage = "Manual valuation coordination is unavailable. No new valuation request was sent.";
const concurrentMessage = "Another manual valuation operation is in progress. Check the recorded valuation before editing.";
const refreshMessage = "Manual valuation saved. Reload the portfolio to check the updated valuation.";

type Runtime = {
  fingerprint(value: string): Promise<string>;
  lock<T>(name: string, work: () => Promise<T>): Promise<T | null>;
  journal(): Pick<Storage, "getItem" | "setItem" | "removeItem">;
  notifyChanged?(scope: string): Promise<void>;
};
type Outcome = "confirmed" | "matched" | "unknown" | "rejected" | "blocked";

export function manualValuationScope(principalId: string, portfolioId: string, ticker: string): string {
  return principalId && portfolioId && ticker ? JSON.stringify([principalId, portfolioId, ticker]) : "";
}

// Canonical state identity, not a calculation or a quote. Never use Number.
export function manualValuationIdentity(price: string, asOfDate: string): string | null {
  if (typeof price !== "string" || !/^\d+(?:\.\d+)?$/.test(price) || !/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) return null;
  const [integer, fraction = ""] = price.split(".");
  return JSON.stringify(["USER_SUPPLIED", "RUB", integer.replace(/^0+(?=\d)/, ""), fraction.replace(/0+$/, ""), asOfDate]);
}
export const clearedValuationIdentity = "UNAVAILABLE";

export type ValuationJournal = { commandId: string; method: "PUT" | "DELETE"; baseFence: string; intentHash: string };
type Receipt = { status: string; commandId: string; method?: string; baseFence?: string; intentHash?: string; advancedRevision?: string | null; terminalAt?: string | null };
type ReceiptResult = { ok: true; data: Receipt } | { ok: false; code?: string };
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fencePattern = /^v2:(0|[1-9][0-9]*):(none|[1-9][0-9]*)$/;
function validUUID(value: unknown): value is string { return typeof value === "string" && uuidPattern.test(value) && value !== "00000000-0000-0000-0000-000000000000"; }
function validFence(value: unknown): value is string {
  if (typeof value !== "string" || !fencePattern.test(value)) return false;
  const [,revision,generation] = value.split(":");
  return BigInt(revision) <= BigInt("9223372036854775807") && (generation === "none" || BigInt(generation) <= BigInt("9223372036854775807"));
}
export function canonicalValuationPayload(price: string, date: string): [string,"RUB",string] | null {
  if (!/^\d+(?:\.\d{1,8})?$/.test(price) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const [raw, fraction=""] = price.split("."); const integer=raw.replace(/^0+(?=\d)/, "");
  if (integer.length>20 || !/[1-9]/.test(integer+fraction)) return null;
  const parsed = new Date(date+"T00:00:00Z"); if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10)!==date || date.startsWith("0000")) return null;
  return [integer+"."+fraction.padEnd(8,"0"),"RUB",date];
}
export function valuationIntentBytes(scope: string, assetId: string, method: "PUT"|"DELETE", fence: string, payload: [string,"RUB",string]|null): string {
  const [principal,portfolio] = JSON.parse(scope) as string[];
  if (![principal,portfolio,assetId].every(validUUID) || !validFence(fence) || (method==="PUT")!==(payload!==null)) throw Error("Invalid valuation binding");
  return JSON.stringify(["qa05-v2",principal,portfolio,assetId,method,fence,payload]);
}
function parseJournal(raw: string): ValuationJournal {
  const j = JSON.parse(raw) as ValuationJournal;
  if (!j || !validUUID(j.commandId) || !["PUT","DELETE"].includes(j.method) || !validFence(j.baseFence) || typeof j.intentHash !== "string" || !/^[0-9a-f]{64}$/.test(j.intentHash)) throw Error("Invalid durable valuation journal");
  return j;
}
function terminalMatches(j:ValuationJournal, r:Receipt): boolean {
  if (!r || r.commandId!==j.commandId || r.method!==j.method || r.baseFence!==j.baseFence || r.intentHash!==j.intentHash || typeof r.terminalAt!=="string" || !Number.isFinite(Date.parse(r.terminalAt))) return false;
  if (r.status==="FENCED") return r.advancedRevision===null;
  if (r.status!=="COMMITTED" && r.status!=="CANCELLED") return false;
  return typeof r.advancedRevision==="string" && r.advancedRevision===(BigInt(j.baseFence.split(":")[1])+BigInt(1)).toString();
}
export function createManualValuationCoordinator(runtime: Runtime & { uuid?:()=>string }) {
  const states = new Map<string, ValuationSnapshot>();
  const listeners = new Map<string, Set<() => void>>();
  const snapshot = (scope: string) => states.get(scope) ?? idle;
  function publish(scope: string, next: ValuationSnapshot) {
    if (!next.busy && !next.unknown && next.message === null) states.delete(scope); else states.set(scope,next);
    listeners.get(scope)?.forEach(listener => listener());
  }
  function subscribe(scope:string,listener:()=>void){const set=listeners.get(scope)??new Set();set.add(listener);listeners.set(scope,set);return ()=>{set.delete(listener);if(!set.size)listeners.delete(scope);};}
  const keys = async(scope:string)=> {const h=await runtime.fingerprint(scope);return {legacy:`oi:manual-valuation:v1:${h}`,current:`oi:manual-valuation:v2:${h}`};};
  // A failed envelope is never terminal proof. Details are stable presentation keys,
  // not server prose, and the unknown-outcome warning always remains visible.
  const unknown=(scope:string,code?:string):Outcome=>{const detail=code==="VALUATION_COMMAND_FENCED"?"Valuation command fenced":code==="VALUATION_COMMAND_CANCELLED"?"Valuation command cancelled":code==="VALUATION_REPLAY_EXPIRED"?"Valuation replay expired":code==="IDEMPOTENCY_CONFLICT"?"Idempotency-Key is already bound to another request":undefined;publish(scope,{busy:false,unknown:true,message:unknownMessage,...(detail?{detail}:{})});return "unknown";};
  const blocked=(scope:string,message:string):Outcome=>{publish(scope,{busy:false,unknown:snapshot(scope).unknown,message});return "blocked";};
  async function inspect(scope:string){if(!scope||snapshot(scope).busy)return;const before=snapshot(scope);try{const k=await keys(scope);if(snapshot(scope)!==before||snapshot(scope).busy)return;const store=runtime.journal();const pending=store.getItem(k.current)!==null||store.getItem(k.legacy)!==null;if(pending!==before.unknown)publish(scope,{busy:false,unknown:pending,message:pending?unknownMessage:null});}catch{if(snapshot(scope)===before)unknown(scope);}}
  async function finished(scope:string,refresh:()=>Promise<void>,terminal?:string){const message=terminal==="CANCELLED"?"Valuation command cancelled":terminal==="FENCED"?"Valuation command fenced":null;try{await runtime.notifyChanged?.(scope);}catch{};try{await refresh();publish(scope,message?{busy:false,unknown:false,message}:idle);}catch{publish(scope,{busy:false,unknown:false,message:refreshMessage,...(message?{detail:message}:{})});}return "confirmed" as const;}
  async function mutate(scope:string, state:{assetId:string;fence:string;legacyCutoverId:string|null}, method:"PUT"|"DELETE", payload:[string,"RUB",string]|null, dispatch:(j:ValuationJournal)=>Promise<ValuationCommandResult>, receipt:(j:ValuationJournal)=>Promise<ReceiptResult>, refresh:()=>Promise<void>):Promise<Outcome>{
    if(!scope||snapshot(scope).busy||snapshot(scope).unknown)return "blocked";
    publish(scope,{busy:true,unknown:false,message:null});let persisted=false;
    try{const k=await keys(scope);const outcome=await runtime.lock<Outcome>(k.legacy,async()=>{
      const storage=runtime.journal();if(storage.getItem(k.legacy)!==null||storage.getItem(k.current)!==null)return unknown(scope);
      if(!state.legacyCutoverId)return blocked(scope,unavailableMessage);
      const j:ValuationJournal={commandId:runtime.uuid?.()??globalThis.crypto.randomUUID(),method,baseFence:state.fence,intentHash:await runtime.fingerprint(valuationIntentBytes(scope,state.assetId,method,state.fence,payload))};
      parseJournal(JSON.stringify(j));storage.setItem(k.current,JSON.stringify(j));persisted=true;
      const r=await dispatch(j);
      // No generic rejection, matching price, timeout or read is terminal proof.
      if(!r.ok)return unknown(scope,r.code);
      const proof=await receipt(j);if(!proof.ok)return unknown(scope,proof.code);if(proof.data.status!=="COMMITTED"||!terminalMatches(j,proof.data)||storage.getItem(k.current)!==JSON.stringify(j))return unknown(scope);
      storage.removeItem(k.current);persisted=false;return finished(scope,refresh);
    });return outcome??blocked(scope,concurrentMessage);}catch{return persisted?unknown(scope):blocked(scope,unavailableMessage);}
  }
  async function resolve(scope:string, get:(j:ValuationJournal)=>Promise<ReceiptResult>, refresh:()=>Promise<void>):Promise<Outcome>{
    if(!scope||snapshot(scope).busy)return "blocked";publish(scope,{busy:true,unknown:true,message:null});
    try{const k=await keys(scope);const outcome=await runtime.lock<Outcome>(k.legacy,async()=>{
      const storage=runtime.journal();const raw=storage.getItem(k.current);if(raw===null){if(storage.getItem(k.legacy)!==null)return unknown(scope);publish(scope,idle);return "matched";}
      const j=parseJournal(raw);const result=await get(j);if(!result.ok)return unknown(scope,result.code);if(!terminalMatches(j,result.data)||storage.getItem(k.current)!==raw)return unknown(scope);
      storage.removeItem(k.current);if(storage.getItem(k.legacy)!==null)return unknown(scope);return finished(scope,refresh,result.data.status);
    });return outcome??unknown(scope);}catch{return unknown(scope);}
  }
  async function resolveLegacy(scope:string, read:()=>Promise<{attested:boolean;canonical:boolean}>, refresh:()=>Promise<void>):Promise<Outcome>{
    if(!scope||snapshot(scope).busy)return "blocked";publish(scope,{busy:true,unknown:true,message:null});
    try{const k=await keys(scope);const outcome=await runtime.lock<Outcome>(k.legacy,async()=>{
      const storage=runtime.journal();if(storage.getItem(k.current)!==null)return unknown(scope);const old=storage.getItem(k.legacy);if(old===null){publish(scope,idle);return "matched";}
      if(!/^[0-9a-f]{64}$/.test(old))return unknown(scope);const proof=await read();if(!proof.attested||!proof.canonical||storage.getItem(k.legacy)!==old)return unknown(scope);storage.removeItem(k.legacy);return finished(scope,refresh);
    });return outcome??unknown(scope);}catch{return unknown(scope);}
  }
  return {snapshot,subscribe,inspect,mutate,check:resolve,cancel:resolve,resolveLegacy};
}

// A best-effort, read-only invalidation signal. No financial values, raw
// identifiers, authorization data or pending command are sent to other tabs.
type InvalidationEvent = { key: string | null; newValue: string | null };
type InvalidationRuntime = {
  fingerprint(value: string): Promise<string>;
  emit(key: string): void;
  subscribe(listener: (event: InvalidationEvent) => void): () => void;
};
const changePrefix = "oi:manual-valuation-change:v1:";

export function createManualValuationInvalidation(runtime: InvalidationRuntime) {
  const keyFor = async (principalId: string, portfolioId: string) =>
    changePrefix + await runtime.fingerprint(JSON.stringify([principalId, portfolioId]));
  return {
    async notify(scope: string): Promise<void> {
      const parts: unknown = JSON.parse(scope);
      if (!Array.isArray(parts) || parts.length !== 3 || !parts.every(part => typeof part === "string" && part !== "")) return;
      runtime.emit(await keyFor(parts[0], parts[1]));
    },
    subscribe(principalId: string, portfolioId: string, refresh: () => void | Promise<void>): () => void {
      if (!principalId || !portfolioId) return () => {};
      let active = true;
      let pending = false;
      let running = false;
      async function drain() {
        if (!active || running) return;
        running = true;
        try {
          while (active && pending) {
            pending = false;
            try { await refresh(); } catch { /* The regular authenticated read path owns errors. */ }
          }
        } finally { running = false; }
      }
      const expectedKey = keyFor(principalId, portfolioId).catch(() => null);
      const unsubscribe = runtime.subscribe(event => {
        // Storage removal and the separate durable unknown-outcome journal are not signals.
        if (event.newValue === null || !event.key?.startsWith(changePrefix)) return;
        void expectedKey.then(key => {
          if (active && key !== null && event.key === key) {
            pending = true;
            void drain(); // At most one in-flight refresh, with a trailing read if invalidated again.
          }
        });
      });
      return () => { active = false; unsubscribe(); };
    },
  };
}

async function fingerprint(value: string): Promise<string> {
  const bytes = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

const manualValuationInvalidation = createManualValuationInvalidation({
  fingerprint,
  emit(key) {
    const storage = window.localStorage;
    storage.setItem(key, globalThis.crypto.randomUUID());
    storage.removeItem(key); // transient pulse, no persistent portfolio-change history
  },
  subscribe(listener) {
    const handler = (event: StorageEvent) => {
      try { if (event.storageArea === window.localStorage) listener(event); } catch { /* Storage unavailable. */ }
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  },
});
export const subscribeManualValuationChanges = manualValuationInvalidation.subscribe;

export const manualValuationCoordinator = createManualValuationCoordinator({
  fingerprint,
  notifyChanged: manualValuationInvalidation.notify,
  async lock(name, work) {
    // No unsafe per-tab fallback. Do not queue a stale user intention.
    if (typeof navigator === "undefined" || typeof navigator.locks?.request !== "function") throw new Error("Web Locks unavailable");
    return navigator.locks.request(name, { mode: "exclusive", ifAvailable: true }, lock => lock ? work() : null);
  },
  journal: () => window.localStorage,
});
