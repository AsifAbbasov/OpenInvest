/** Stage A.3.2 gateway core. No Go financial behavior or session algorithm changed. */
import { isForwardable, matchRegisteredRoute, validateCanonicalPath, validateQuery, type RoutePolicy } from "./serverRoutePolicy";
import { readDemoConfig, type DemoConfig, type DemoEnv } from "./serverDemoConfig";

const UPSTREAM_TIMEOUT_MS=4500;
const MAX_URL_BYTES=2048;
const MAX_REQUEST_BYTES=4096;
const MAX_RESPONSE_BYTES=1048576;
const MAX_CONCURRENT_PER_PROCESS=8;
let inFlight=0;

export type GatewayDependencies = { env: DemoEnv; send?: typeof fetch };

/** Return exclusively owned ArrayBuffer bytes; never expose a pooled/shared view.
 * Copy respects the source view's byteOffset and byteLength, including subarrays.
 */
function ownedArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

/** A private HMAC emitted by the raw Node IncomingMessage guard before Next.js parsing.
 * The marker is not browser authentication, and the environment flag is NOT evidence.
 * A request entering a Next.js instance directly, without the raw wrapper, must fail.
 */
async function trustedRawIngress(request: Request, env: DemoEnv): Promise<boolean> {
  const key = env.OPENINVEST_DEMO_RAW_INGRESS_KEY;
  const proof = request.headers.get("x-openinvest-demo-raw-ingress");
  if (!key || !/^[a-f0-9]{64}$/.test(key) ||
      !proof || !/^[0-9]{13}\.[a-f0-9]{32}\.[a-f0-9]{64}$/.test(proof)) return false;
  const [stamp, nonce, signature] = proof.split(".");
  if (Math.abs(Date.now() - Number(stamp)) > 20000) return false;
  const decode = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g)!, part => parseInt(part, 16));
  try {
    const url = new URL(request.url);
    const boundTarget = url.pathname + url.search;
    const hmacKey = await crypto.subtle.importKey("raw", ownedArrayBuffer(decode(key)), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    return await crypto.subtle.verify("HMAC", hmacKey, ownedArrayBuffer(decode(signature)),
      ownedArrayBuffer(new TextEncoder().encode(`${request.method}\n${boundTarget}\n${stamp}\n${nonce}`)));
  } catch { return false; }
}

function errorResponse(status: number, code: string, message: string): Response {
  const meta = {
    requestId: crypto.randomUUID(),
    traceId: Array.from(crypto.getRandomValues(new Uint8Array(16)), n=>n.toString(16).padStart(2,"0")).join(""),
    generatedAt: new Date().toISOString(),
  };
  return new Response(JSON.stringify({meta,error:{code,message,details:[]}}),{
    status, headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}
  });
}

function rejectBadRequest(): Response { return errorResponse(400,"DEMO_GATEWAY_INVALID_REQUEST","Invalid demonstration request"); }
function noPrivateDetails(): Response { return errorResponse(502,"DEMO_UPSTREAM_FAILURE","Demonstration service unavailable"); }

/** request.url may ALREADY be normalized by Next; this is not a raw wire-level ingress proof. */
function inspectEffectiveUrl(request: Request, config: DemoConfig): {path:string,query:string}|null {
  const original=request.url;
  if (original.length>MAX_URL_BYTES || /[\r\n\t#]/.test(original)) return null;
  const match=/^(https?:\/\/[^/?#]+)(\/[^?#]*)(?:\?([^#]*))?$/.exec(original);
  if (!match) return null;
  try {
    const url=new URL(original);
    // Behind a trusted HTTPS-terminating edge the private Node listener uses HTTP.
    // The preceding raw-ingress HMAC already bound method + target + canonical public Host.
    // Next.js self-hosted Route Handlers may construct request.url from the
    // internal custom-server hostname (localhost), not the original Host.
    // The verified raw-ingress HMAC is bound to method + raw target; the raw
    // guard has already checked the public Host BEFORE passing the request
    // to Next. Check its retained Host here, never infer the browser's Host
    // from the internal URL's authority.
    const publicHost = new URL(config.publicOrigin).host;
    if (request.headers.get("host") !== publicHost) return null;
    const internalLoopback = (url.hostname === "localhost" || url.hostname === "127.0.0.1") &&
      /^[1-9][0-9]{0,4}$/.test(url.port) && Number(url.port) <= 65535;
    if ((url.host !== publicHost && !internalLoopback) ||
        !["http:", "https:"].includes(url.protocol) ||
        match[1] !== url.origin || url.pathname !== match[2]) return null;
  } catch { return null; }
  if (!validateCanonicalPath(match[2])) return null;
  return {path:match[2],query:match[3] ?? ""};
}

/** Parse strictly flat JSON, rejecting duplicate keys and nested values, preserving password escapes. */
function strictFlatJSON(input: string): Record<string,string|boolean> | null {
  let i=0;
  const skip=()=>{while (i<input.length && /[ \t\r\n]/.test(input[i])) i++;};
  const parseString=(): string | null => {
    if (input[i] !== '"') return null;
    const start=i++;
    while (i<input.length) {
      if (input[i]==="\\") { i+=2; continue; }
      if (input[i]==='"') {i++; try {const parsed:unknown=JSON.parse(input.slice(start,i));return typeof parsed==="string"?parsed:null;}catch{return null;}}
      i++;
    }
    return null;
  };
  const result: Record<string,string|boolean>=Object.create(null) as Record<string,string|boolean>;
  skip();if (input[i++]!=="{") return null; skip();
  if (input[i]==="}") return null;
  while (i<input.length) {
    skip();const key=parseString();if (key===null || Object.hasOwn(result,key))return null;
    skip();if(input[i++]!==":")return null;skip();
    let value:string|boolean|null;
    if(input[i]==='"') value=parseString();
    else if(input.slice(i,i+4)==="true") {value=true;i+=4;}
    else if(input.slice(i,i+5)==="false") {value=false;i+=5;}
    else return null;
    if(value===null)return null;
    result[key]=value;skip();
    if(input[i]==="}") {i++;skip();return i===input.length ? result:null;}
    if(input[i++]!==",")return null;
  }
  return null;
}

function singleHeader(headers: Headers, name: string, max=4096): string|null {
  const value=headers.get(name);
  if(value===null || value.length===0 || value.length>max || /[\r\n\u0000-\u001f\u007f]/.test(value))return null;
  return value;
}
function bearer(headers: Headers): string|null {
  const value=singleHeader(headers,"authorization",4096);
  return value && /^Bearer [A-Za-z0-9._~-]{16,4096}$/.test(value)?value:null;
}
function authCookie(headers: Headers): string|null {
  const raw=singleHeader(headers,"cookie",4096);
  if(!raw)return null;
  const owned=raw.split(";").map(part=>part.trim()).filter(part=>part.startsWith("oi_refresh="));
  if(owned.length!==1)return null;
  const value=owned[0].slice("oi_refresh=".length);
  if(!/^[A-Za-z0-9._~+\/=-]{20,512}$/.test(value))return null;
  // Forward ONLY the existing Go-owned auth cookie, never unrelated browser cookies.
  return `oi_refresh=${value}`;
}
function csrf(headers: Headers): string|null {
  const value=singleHeader(headers,"x-csrf-token",512);
  return value && /^[A-Za-z0-9_\-+=/.]{16,512}$/.test(value)?value:null;
}

function forwardingHeaders(request:Request,policy:RoutePolicy,config:DemoConfig):Headers|null {
  const incoming=request.headers;
  for(const k of ["x-http-method-override","x-method-override","x-http-method","x-original-method","x-rewrite-url","x-original-url","x-original-uri","content-encoding","transfer-encoding","upgrade","proxy-authorization"]){if(incoming.has(k))return null;}
  const len=incoming.get("content-length");
  if(len!==null && (!/^\d{1,7}$/.test(len) || Number(len)>MAX_REQUEST_BYTES))return null;
  const accept=singleHeader(incoming,"accept",80);
  if(accept!=="application/json")return null;
  const origin=incoming.get("origin");
  if(origin!==null && origin!==config.publicOrigin)return null;
  if(policy.category==="ALLOW-S" && origin!==config.publicOrigin)return null;
  const contentType=incoming.get("content-type");
  if(contentType!==null && !/^application\/json(?:;\s*charset=utf-8)?$/i.test(contentType))return null;
  if(policy.body!=="none" && !contentType)return null;
  // Next.js may expose a non-null POST body stream even when the HTTP body is
   // exactly zero bytes. A stream object is not proof of payload bytes.
   // The async bounded reader below checks actual bytes before any forwarding.
   if(policy.body==="none" && Number(len??"0")>0)return null;
  const headers=new Headers({Accept:"application/json"});
  if(contentType)headers.set("Content-Type",contentType);
  if(origin!==null)headers.set("Origin",config.publicOrigin);
  if(policy.auth==="bearer") {const token=bearer(incoming);if(!token)return null;headers.set("Authorization",token);}
  if(policy.auth==="cookie") {
    const cookie=authCookie(incoming);
    if(cookie)headers.set("Cookie",cookie);
    else {
      // A fresh browser has no Go refresh cookie. Preserve the anonymous
      // bootstrap contract without forwarding a request without credentials.
      // Malformed/duplicate owned cookies remain invalid requests.
      if(policy.template!=="/api/v1/auth/bootstrap")return null;
      if(incoming.has("cookie")) {
        const raw=singleHeader(incoming,"cookie",4096);
        if(!raw || !raw.split(";").every(part=>{
          const match=/^([!#$%&'*+.^_`|~0-9A-Za-z-]+)=/.exec(part.trim());
          return match!==null && match[1]!=="oi_refresh";
        }))return null;
      }
    }
  }
  if(policy.template==="/api/v1/auth/bootstrap"){
    if(singleHeader(incoming,"x-openinvest-bootstrap",20)!=="1")return null;
    headers.set("X-OpenInvest-Bootstrap","1");
  }
  if(policy.template==="/api/v1/auth/refresh" || policy.template==="/api/v1/auth/logout") {
    const proof=csrf(incoming);if(!proof)return null;headers.set("X-CSRF-Token",proof);
  }
  // Preserve the browser's fetch metadata for Go's own bootstrap validation.
  for(const [key,valid] of [["sec-fetch-site",/^(same-origin|same-site)$/],["sec-fetch-mode",/^cors$/],["sec-fetch-dest",/^empty$/]] as const){
    const value=incoming.get(key);
    if(value!==null){if(!valid.test(value))return null;headers.set(key,value);}
  }
  // No caller-supplied Host, forwarded-client headers or upstream routing headers.
  const requestId=incoming.get("x-request-id");
  if(requestId!==null){if(!/^[0-9a-f-]{36}$/i.test(requestId))return null;headers.set("X-Request-ID",requestId);}
  const traceparent=incoming.get("traceparent");
  if(traceparent!==null){if(!/^00-[0-9a-f]{32}-[0-9a-f]{16}-0[0-9a-f]$/.test(traceparent))return null;headers.set("traceparent",traceparent);}
  return headers;
}

type BodyReadResult = { status: "complete"; bytes: Uint8Array } |
  { status: "cancelled" | "timeout" | "stream-error" | "too-large" | "length-mismatch" };

/** Cancellation is not EOF. Race a separate terminal signal before cancelling the reader. */
async function readRequestBody(request: Request, maxBytes: number): Promise<BodyReadResult> {
  if (request.signal.aborted) return {status:"cancelled"};
  const declared = request.headers.get("content-length");
  if (!request.body) return declared !== null && Number(declared) !== 0
    ? {status:"length-mismatch"} : {status:"complete",bytes:new Uint8Array()};
  const reader = request.body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop!: (reason: "cancelled" | "timeout") => void;
  const stopped = new Promise<"cancelled" | "timeout">(resolve => { stop = resolve; });
  const abort = () => stop("cancelled");
  request.signal.addEventListener("abort",abort,{once:true});
  timer=setTimeout(()=>stop("timeout"),2500);
  const parts: Uint8Array[]=[];
  let size=0, emptyChunks=0;
  let complete=false;
  try {
    if(request.signal.aborted)return {status:"cancelled"};
    while(true){
      const chunk=await Promise.race([reader.read(),stopped]);
      if(typeof chunk==="string")return {status:chunk};
      if(request.signal.aborted)return {status:"cancelled"};
      if(chunk.done)break;
      if(chunk.value.byteLength===0){
        if(++emptyChunks>8)return {status:"stream-error"};
        continue;
      }
      emptyChunks=0;
      size+=chunk.value.byteLength;
      if(size>maxBytes)return {status:"too-large"};
      parts.push(chunk.value);
    }
    if(declared!==null && Number(declared)!==size)return {status:"length-mismatch"};
    const bytes=new Uint8Array(size);let offset=0;
    for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
    complete=true;
    return {status:"complete",bytes};
  } catch { return {status:request.signal.aborted?"cancelled":"stream-error"}; }
  finally {
    if(timer!==undefined)clearTimeout(timer);
    request.signal.removeEventListener("abort",abort);
    if(!complete)void reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

async function limitedBody(request:Request,policy:RoutePolicy,config:DemoConfig):Promise<string|null> {
  if(policy.body==="none" && request.body!==null && request.method!=="POST")return null;
  const result=await readRequestBody(request,policy.body==="none"?0:MAX_REQUEST_BYTES);
  if(result.status!=="complete")return null;
  if(policy.body==="none")return "";
  if(result.bytes.byteLength===0)return null;
  let body:string;
  try {body=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(result.bytes);}
  catch{return null;}
  const value=strictFlatJSON(body);if(!value)return null;
  if(policy.body==="login"){
    if(Object.keys(value).length!==2 || typeof value.email!=="string" || typeof value.password!=="string")return null;
    if(value.email.trim().toLowerCase()!==config.seededEmail || value.email.length>254 || value.password.length>256 || value.password.length===0)return null;
  }else if(policy.body==="logout"){
    if(Object.keys(value).length!==1 || value.allSessions!==false)return null;
  }
  return body;
}

async function boundedJSON(response:Response,signal:AbortSignal):Promise<Uint8Array|null>{
  if (!/^application\/(?:[A-Za-z0-9.-]+\+)?json(?:;\s*charset=utf-8)?$/i.test(response.headers.get("content-type")??""))return null;
  if(response.body===null)return null;
  const reader=response.body.getReader();
  const pieces:Uint8Array[]=[];let size=0;
  try{
    while(true){const {done,value}=await reader.read();if(done)break;if(signal.aborted)return null;size+=value.byteLength;if(size>MAX_RESPONSE_BYTES)return null;pieces.push(value);}
    const result=new Uint8Array(size);let offset=0;
    for(const part of pieces){result.set(part,offset);offset+=part.byteLength;}
    JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(result));
    return result;
  }catch{return null;}finally{try{await reader.cancel();}catch{/* already closed */}}
}

export async function handleDemoGateway(request:Request,dependencies:GatewayDependencies):Promise<Response>{
  const config=readDemoConfig(dependencies.env);
  if(!config)return errorResponse(503,"DEMO_GATEWAY_NOT_CONFIGURED","Demonstration is unavailable");
  if(!await trustedRawIngress(request,dependencies.env))
    return errorResponse(403,"DEMO_UNTRUSTED_INGRESS","Demonstration gateway ingress verification failed");
  const target=inspectEffectiveUrl(request,config);
  if(!target)return rejectBadRequest();
  const method=request.method;
  if(!["GET","POST","PUT","PATCH","DELETE"].includes(method))return errorResponse(405,"DEMO_METHOD_DENIED","Method is not available");
  const policy=matchRegisteredRoute(method,target.path);
  if(!isForwardable(policy))return errorResponse(policy?403:404,policy?"DEMO_ROUTE_DENIED":"DEMO_ROUTE_UNKNOWN","Route is not available in demonstration mode");
  if(!validateQuery(policy,target.query))return rejectBadRequest();
  const headers=forwardingHeaders(request,policy,config);
  if(!headers)return rejectBadRequest();
  const body=await limitedBody(request,policy,config);
  if(body===null || request.signal.aborted)return rejectBadRequest();
  if(policy.template==="/api/v1/auth/bootstrap" && !headers.has("Cookie"))
    return errorResponse(401,"SESSION_INVALID","Authentication session is invalid");
  if(inFlight>=MAX_CONCURRENT_PER_PROCESS)return errorResponse(429,"DEMO_GATEWAY_BUSY","Demonstration is busy");
  const destination=`${config.privateOrigin}${target.path}${target.query?`?${target.query}`:""}`;
  const timeout=AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
  const combined=AbortSignal.any([timeout,request.signal]);
  inFlight++;
  try{
    const upstream=await (dependencies.send??fetch)(destination,{
      method,headers,body:policy.body==="none"?undefined:body,redirect:"manual",cache:"no-store",signal:combined,
    });
    if(upstream.status>=300 && upstream.status<400)return noPrivateDetails();
    if(upstream.status<200 || upstream.status>599)return noPrivateDetails();
    const responseBody=await boundedJSON(upstream,combined);
    if(responseBody===null)return noPrivateDetails();
    const responseHeaders=new Headers({"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
    for(const h of ["x-request-id","x-trace-id","retry-after","vary"]){const value=upstream.headers.get(h);if(value && !/[\r\n]/.test(value))responseHeaders.set(h,value);}
    const cookies=upstream.headers.getSetCookie();
    if(cookies.length && policy.category!=="ALLOW-S")return noPrivateDetails();
    if(policy.template==="/api/v1/auth/bootstrap" && cookies.length)return noPrivateDetails();
    for(const cookie of cookies){
      if(cookie.length>4096 || /[\r\n]/.test(cookie) || !/^oi_refresh=/.test(cookie) || !/;\s*HttpOnly(?:;|$)/i.test(cookie) || !/;\s*Secure(?:;|$)/i.test(cookie) || !/;\s*SameSite=Strict(?:;|$)/i.test(cookie) || !/;\s*Path=\/api\/v1\/auth(?:;|$)/i.test(cookie))return noPrivateDetails();
      responseHeaders.append("Set-Cookie",cookie);
    }
    return new Response(ownedArrayBuffer(responseBody),{status:upstream.status,headers:responseHeaders});
  }catch{
    return timeout.aborted?errorResponse(504,"DEMO_UPSTREAM_TIMEOUT","Demonstration timed out"):noPrivateDetails();
  }finally{inFlight--;}
}
