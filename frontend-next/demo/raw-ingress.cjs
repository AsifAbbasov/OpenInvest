"use strict";
/** Stage A.3.2: validate the *unparsed* HTTP request-target before Next.js. */
const { createHmac, randomBytes, timingSafeEqual } = require("node:crypto");
const { URL } = require("node:url");

const INTERNAL_HEADER = "x-openinvest-demo-raw-ingress";
const MAX_TARGET_BYTES = 2048;
const MAX_HEAD_BYTES = 16384;
const REJECTED_HEADER_NAMES = new Set([
  INTERNAL_HEADER, "x-http-method-override", "x-method-override", "x-http-method",
  "x-original-method", "x-rewrite-url", "x-original-url", "x-original-uri",
  "proxy-authorization", "upgrade", "content-encoding",
  "forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port", "x-real-ip",
]);
const UNIQUE = new Set(["host","origin","cookie","authorization","x-csrf-token",
  "x-openinvest-bootstrap","x-request-id","traceparent","content-type",
  "content-length","transfer-encoding","sec-fetch-site","sec-fetch-mode","sec-fetch-dest"]);

function reject(res, status=400, code="DEMO_RAW_TARGET_DENIED") {
  res.writeHead(status, {"content-type":"application/json; charset=utf-8",
    "cache-control":"no-store", "x-content-type-options":"nosniff", "connection":"close"});
  res.end(JSON.stringify({ error: {code, message:"Demonstration request denied",details:[]}}));
}
function canonicalRawTarget(raw) {
  if (typeof raw!=="string" || !raw.startsWith("/") || raw.length>MAX_TARGET_BYTES ||
      Buffer.byteLength(raw,"utf8")>MAX_TARGET_BYTES || /[\x00-\x20\x7f\\#]/.test(raw) || raw.startsWith("//")) return null;
  const idx=raw.indexOf("?");
  const pathname=idx===-1?raw:raw.slice(0,idx);
  const query=idx===-1?"":raw.slice(idx+1);
  // The demo paths are exclusively literal ASCII. No encoded delimiter, dot or double decoding.
  // Apply to EVERY path so /outside/../api/v1 cannot enter Next in normalized form.
  if (!/^\/[A-Za-z0-9_.\/-]*$/.test(pathname) || pathname.includes("//") || pathname.includes("%") ||
      (pathname!=="/" && pathname.split("/").some((x,i)=>i!==0 && (x==="." || x===".." || x==="")))) return null;
  if (query.length>1536 || /[\x00-\x1f\x7f#]/.test(query)) return null;
  return {pathname, query};
}
function checkRawHeaders(req, expectedHost) {
  const rawHeaders=req.rawHeaders;
  if(!Array.isArray(rawHeaders)||rawHeaders.length%2!==0)return false;
  let bytes=0;const seen=new Set();let host="", hasCL=false, hasTE=false;
  for(let i=0;i<rawHeaders.length;i+=2){
    const name=rawHeaders[i];const value=rawHeaders[i+1];
    bytes+=Buffer.byteLength(name)+Buffer.byteLength(value)+4;
    if(bytes>MAX_HEAD_BYTES)return false;
    if(!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || /[\r\n\x00]/.test(value))return false;
    const key=name.toLowerCase();
    if(REJECTED_HEADER_NAMES.has(key))return false;
    if(UNIQUE.has(key)&&seen.has(key))return false;
    seen.add(key);
    if(key==="host")host=value;
    if(key==="content-length")hasCL=true;
    if(key==="transfer-encoding")hasTE=true;
  }
  if(hasCL&&hasTE)return false;
  return host===expectedHost;
}
function makeProof(key,method,target,stamp,nonce) {
  return createHmac("sha256",Buffer.from(key,"hex")).update(`${method}\n${target}\n${stamp}\n${nonce}`,"utf8").digest("hex");
}
function issueProof(key,method,target,time=Date.now()) {
  const stamp=String(time);const nonce=randomBytes(16).toString("hex");
  return `${stamp}.${nonce}.${makeProof(key,method,target,stamp,nonce)}`;
}
function verifyProof(key,method,target,proof,time=Date.now()) {
  if(!/^[0-9]{13}\.[a-f0-9]{32}\.[a-f0-9]{64}$/.test(proof??""))return false;
  const [stamp,nonce,signature]=proof.split(".");
  if(Math.abs(time-Number(stamp))>20000)return false;
  const actual=Buffer.from(signature,"hex");
  const expected=Buffer.from(makeProof(key,method,target,stamp,nonce),"hex");
  return actual.length===expected.length && timingSafeEqual(actual,expected);
}
/** Returns a single invokable ingress wrapper. `nextHandler` receives only approved raw targets. */
function createRawIngress(nextHandler,{publicOrigin,privateProofKey}) {
  if(typeof nextHandler!=="function" || typeof privateProofKey!=="string" || !/^[a-f0-9]{64}$/.test(privateProofKey))throw Error("Invalid raw ingress setup");
  const host=new URL(publicOrigin).host;
  return function rawIngress(req,res){
    const parsed=canonicalRawTarget(req.url);
    if(!parsed || !checkRawHeaders(req,host))return reject(res);
    if(parsed.pathname==="/api/v1" || parsed.pathname.startsWith("/api/v1/")){
      if(!["GET","POST","PUT","PATCH","DELETE"].includes(req.method))return reject(res,405,"DEMO_METHOD_DENIED");
    }
    // Reject client-supplied attestation headers in rawHeaders, then add one
    // process-secret HMAC bound to the untouched target, method and timestamp.
    const attestation=issueProof(privateProofKey,req.method,req.url);
    req.headers[INTERNAL_HEADER]=attestation;
    // Scheme/host are asserted by this trusted edge adapter, never accepted from clients.
    req.headers["x-forwarded-proto"]="https";
    req.headers["x-forwarded-host"]=host;
    req.rawHeaders.push("X-OpenInvest-Demo-Raw-Ingress",attestation);
    req.rawHeaders.push("X-Forwarded-Proto","https","X-Forwarded-Host",host);
    try { const result=nextHandler(req,res); if(result&&typeof result.catch==="function")result.catch(()=>{if(!res.headersSent)reject(res,502,"DEMO_UPSTREAM_FAILURE");else res.destroy();}); }
    catch {if(!res.headersSent)reject(res,502,"DEMO_UPSTREAM_FAILURE");else res.destroy();}
  };
}
module.exports={INTERNAL_HEADER,canonicalRawTarget,checkRawHeaders,issueProof,verifyProof,createRawIngress};
