'use strict';
// Run only after compiling src/features/demo/*.ts to ../../.a32-testdist using TypeScript.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {ROUTE_POLICY,matchRegisteredRoute,validateCanonicalPath,validateQuery}=require(path.join(process.env.OPENINVEST_A32_TEST_DIST || path.resolve(__dirname,'../../.a32-testdist'),'serverRoutePolicy.js'));
const {readDemoConfig,validateDemoBuildEnvironment}=require(path.join(process.env.OPENINVEST_A32_TEST_DIST || path.resolve(__dirname,'../../.a32-testdist'),'serverDemoConfig.js'));
const {handleDemoGateway}=require(path.join(process.env.OPENINVEST_A32_TEST_DIST || path.resolve(__dirname,'../../.a32-testdist'),'serverGateway.js'));
const {issueProof,verifyProof,canonicalRawTarget,createRawIngress}=require('../demo/raw-ingress.cjs');
const KEY='b'.repeat(64);

const BASE='https://demo.example.invalid';
const COOKIE='oi_refresh='+'a'.repeat(48);
const ENV={
  NEXT_PUBLIC_OPENINVEST_DEMO_BUILD:'1',OPENINVEST_DEMO_GATE_ENABLED:'1',OPENINVEST_DEMO_EXISTING_INGRESS_RAW_TARGET_VERIFIED:'1',
  OPENINVEST_DEMO_PUBLIC_ORIGIN:BASE,OPENINVEST_DEMO_PRIVATE_GO_ORIGIN:'http://127.0.0.1:45001',
  OPENINVEST_DEMO_SEEDED_EMAIL:'demo@openinvest.invalid',OPENINVEST_DEMO_DATABASE_ID:'oi_demo_synthetic_01',OPENINVEST_DEMO_RAW_INGRESS_KEY:KEY,
};
const ID='11111111-1111-4111-8111-111111111111';
const TXID='22222222-2222-4222-8222-222222222222';
function urlFor(template){return template.replace(':portfolioId',ID).replace(':transactionId',TXID).replace(':commandId',TXID).replace(':ticker','SBER')+(template==='/api/v1/assets/search'?'?query=SBER':template.endsWith('/returns')?'?asOfDate=2026-11-24':'');}
function validReq(method,path,extra={}){
 const headers={Accept:'application/json',Host:new URL(BASE).host,...extra.headers};
 if(['POST','PUT','PATCH','DELETE'].includes(method))headers.Origin=BASE;
 if(path.includes('/auth/')){
   if(!path.endsWith('/login'))headers.Cookie=COOKIE;
   if(path.endsWith('/bootstrap'))headers['X-OpenInvest-Bootstrap']='1';
   if(path.endsWith('/refresh')||path.endsWith('/logout'))headers['X-CSRF-Token']='c'.repeat(48);
 }
 if(path.startsWith('/api/v1/portfolios'))headers.Authorization='Bearer '+ 'a'.repeat(64);
 const request=new Request(BASE+path,{method,headers,body:extra.body});
 const url=new URL(request.url);
 request.headers.set('x-openinvest-demo-raw-ingress',issueProof(KEY,request.method,url.pathname+url.search));
 return request;
}
function upstreamResponse(status=200,additionalHeaders={}){
 return new Response(JSON.stringify({meta:{requestId:crypto.randomUUID(),traceId:'a'.repeat(32),generatedAt:'2026-11-24T06:00:00Z'},data:{status:'OK'}}),{status,headers:{'content-type':'application/json','x-request-id':crypto.randomUUID(),...additionalHeaders}});
}
function mock(){let sent=0,options=[];return {get sent(){return sent;},get options(){return options;},send:async (url,init)=>{sent++;options.push({url,init});return upstreamResponse();}};}

// 31/31 is checked against independently supplied pinned source in the separate Python verifier.
test('all 31 CSV rows equal the executable registry; exact policy categories and routes',()=>{
 const csv=fs.readFileSync(path.resolve(__dirname,'./fixtures/demo-route-policy.csv'),'utf8').trim().split(/\r?\n/);
 assert.equal(csv.length,32);
 assert.equal(ROUTE_POLICY.length,31);
 const pairs=new Set();const counts={};
 for(let i=0;i<ROUTE_POLICY.length;i++){
   const r=ROUTE_POLICY[i];const cols=csv[i+1].split(',');
   assert.equal(cols[1],r.method,`method on CSV row ${i+1}`);
   assert.equal(cols[2],r.template,`template on CSV row ${i+1}`);
   assert.equal(cols.at(-1),r.category,`policy category on CSV row ${i+1}`);
   const pair=`${r.method} ${r.template}`;assert(!pairs.has(pair),pair);pairs.add(pair);
   assert.equal(matchRegisteredRoute(r.method,urlFor(r.template).split('?')[0])?.template,r.template);
   counts[r.category]=(counts[r.category]??0)+1;
 }
 assert.deepEqual(counts,{'INTERNAL':2,'DENY-A':3,'ALLOW-S':4,'ALLOW-R':9,'DENY-U':2,'DENY-F':11});
});

test('all 18 denied/internal routes dispatch ZERO requests to Go',async()=>{
 const m=mock();let n=0;
 for(const r of ROUTE_POLICY.filter(r=>!['ALLOW-R','ALLOW-S'].includes(r.category))){
   const response=await handleDemoGateway(validReq(r.method,urlFor(r.template)),{env:ENV,send:m.send});
   assert.equal(response.status,403,`${r.method} ${r.template}`);n++;
 }
 assert.equal(n,18);assert.equal(m.sent,0);
});

test('all nine approved read route matchers forward once; fixed server-controlled origin',async()=>{
 const m=mock();
 for(const r of ROUTE_POLICY.filter(r=>r.category==='ALLOW-R')){
   const response=await handleDemoGateway(validReq(r.method,urlFor(r.template)),{env:ENV,send:m.send});
   assert.equal(response.status,200,r.template);
 }
 assert.equal(m.sent,9);
 for(const {url,init} of m.options){assert(url.startsWith('http://127.0.0.1:45001/api/v1/'));assert.equal(init.redirect,'manual');assert.equal(init.cache,'no-store');}
});

test('invalid, unknown and method-override requests never reach Go',async()=>{
 const m=mock();
 for(const [method,path,headers] of [
   ['GET','/api/v1/assets/%2Fsearch',{}],['GET','/api/v1/portfolios//',{}],
   ['GET','/api/v1/portfolios/'+ID+'/positions?asOfDate=2026-02-30',{}],
   ['GET','/api/v1/portfolios/'+ID+'/returns',{}],
   ['GET','/api/v1/portfolios/'+ID+'/positions?asOfDate=2026-01-02&asOfDate=2026-01-03',{}],
   ['GET','/api/v1/portfolios/'+ID+'/transactions?limit=1000',{}],
   ['GET','/api/v1/portfolios/'+ID+'/transactions?undocumented=foo',{}],
   ['GET','/api/v1/portfolios/'+ID+'/transactions?cursor=%252f',{}],
   ['GET','/api/v1/portfolios/'+ID+'/summary',{ 'X-HTTP-Method-Override':'POST' }],
   ['HEAD','/api/v1/portfolios',{}],['OPTIONS','/api/v1/portfolios',{}],
   ['GET','/api/v1/unknown',{ }],['GET','/api/v1/health',{}],
   ['GET','/api/v1/portfolios/NOT-A-UUID',{}],
 ]){
   const res=await handleDemoGateway(validReq(method,path,{headers}),{env:ENV,send:m.send});
   assert(res.status>=400,`${method} ${path}`);
 }
 assert.equal(m.sent,0);
});

test('login requires exactly seeded identity and flat non-duplicate JSON keys',async()=>{
 const m=mock();const url='/api/v1/auth/login';
 const cases=[
   '{"email":"someone@other.invalid","password":"abc123456789"}',
   '{"email":"demo@openinvest.invalid","password":"p","password":"p"}',
   '{"email":"demo@openinvest.invalid","password":"p","isAdmin":true}',
   '{"email":"demo@openinvest.invalid","password":false}',
 ];
 for(const body of cases){const response=await handleDemoGateway(validReq('POST',url,{body,headers:{'Content-Type':'application/json'}}),{env:ENV,send:m.send});assert.equal(response.status,400);}
 assert.equal(m.sent,0);
 const response=await handleDemoGateway(validReq('POST',url,{body:JSON.stringify({email:'demo@openinvest.invalid',password:'secret123'}),headers:{'Content-Type':'application/json'}}),{env:ENV,send:m.send});
 assert.equal(response.status,200);assert.equal(m.sent,1);
});

test('bootstrap forwards unchanged CSRF-relevant headers and only oi_refresh cookie',async()=>{
 const m=mock();const r=validReq('POST','/api/v1/auth/bootstrap',{headers:{Cookie:'tracking=foo; '+COOKIE,'Sec-Fetch-Site':'same-origin','Sec-Fetch-Mode':'cors','Sec-Fetch-Dest':'empty'}});
 const res=await handleDemoGateway(r,{env:ENV,send:m.send});
 assert.equal(res.status,200);assert.equal(m.sent,1);
 assert.equal(m.options[0].init.headers.get('cookie'),COOKIE);
 assert.equal(m.options[0].init.headers.get('origin'),BASE);
 assert.equal(m.options[0].init.headers.get('x-openinvest-bootstrap'),'1');
});

test('refresh forwards CSRF and returns strict multi-cookie Set-Cookie without coalescing',async()=>{
 let dispatched=0;
 const send=async (_url,init)=>{dispatched++;assert.equal(init.headers.get('x-csrf-token'),'c'.repeat(48));const h=new Headers({'content-type':'application/json'});
   h.append('set-cookie','oi_refresh=abc; Path=/api/v1/auth; Secure; HttpOnly; SameSite=Strict');
   h.append('set-cookie','oi_refresh=def; Path=/api/v1/auth; Secure; HttpOnly; SameSite=Strict');
   return new Response(JSON.stringify({data:{csrfToken:'new'}}),{status:200,headers:h});
 };
 const res=await handleDemoGateway(validReq('POST','/api/v1/auth/refresh'),{env:ENV,send});
 assert.equal(res.status,200);assert.equal(dispatched,1);
 assert.equal(res.headers.getSetCookie().length,2);
});

test('logout only allows false; true / duplicate / missing / malformed bodies dispatch ZERO',async()=>{
 const m=mock();const p='/api/v1/auth/logout';
 for(const body of ['{"allSessions":true}','{}','{"allSessions":false,"allSessions":false}','{"allSessions":"false"}','{"allSessions":false,"oops":false}']){
   const res=await handleDemoGateway(validReq('POST',p,{body,headers:{'Content-Type':'application/json'}}),{env:ENV,send:m.send});assert.equal(res.status,400,body);
 }
 assert.equal(m.sent,0);
 const res=await handleDemoGateway(validReq('POST',p,{body:'{"allSessions":false}',headers:{'Content-Type':'application/json'}}),{env:ENV,send:m.send});
 assert.equal(res.status,200);assert.equal(m.sent,1);
});

test('misconfigured build/runtime env fails closed before upstream',async()=>{
 const m=mock();
 for(const env of [{...ENV,OPENINVEST_DEMO_GATE_ENABLED:'0'},{...ENV,NEXT_PUBLIC_OPENINVEST_API_BASE_URL:'http://localhost:8080'},{...ENV,NEXT_PUBLIC_OPENINVEST_DEMO_BUILD:'0'},{...ENV,OPENINVEST_DEMO_PRIVATE_GO_ORIGIN:'http://8.8.8.8:8080'}]){
   assert.equal(readDemoConfig(env),null);
   assert.throws(()=>validateDemoBuildEnvironment(env));
   const res=await handleDemoGateway(validReq('GET','/api/v1/portfolios'),{env,send:m.send});assert.equal(res.status,503);
 }
 assert.equal(m.sent,0);
});

test('upstream redirect, HTML and oversized payloads become generic gateway errors with no redirect',async()=>{
 const r=validReq('GET','/api/v1/portfolios');
 for(const send of [
   async()=>new Response('',{status:302,headers:{location:'http://internal/secret','content-type':'application/json'}}),
   async()=>new Response('<html>secret</html>',{status:200,headers:{'content-type':'text/html'}}),
   async()=>new Response('x'.repeat(1048600),{status:200,headers:{'content-type':'application/json'}}),
 ]){
   const res=await handleDemoGateway(r,{env:ENV,send});assert.equal(res.status,502);assert(!res.headers.get('location'));assert(!(await res.text()).includes('internal'));
 }
});

test('timeout returns 504 without retry',async()=>{
 let dispatched=0;
 const send=async (_url,init)=>{dispatched++;await new Promise((resolve,reject)=>{const guard=setTimeout(()=>reject(new Error('abort missing')),4800);init.signal.addEventListener('abort',()=>{clearTimeout(guard);reject(new Error('aborted'));},{once:true});});throw new Error('unreachable');};
 const res=await handleDemoGateway(validReq('GET','/api/v1/portfolios'),{env:ENV,send});
 assert.equal(res.status,504);assert.equal(dispatched,1);
});

test('Node Request normalizes dot segments BEFORE userland: raw guard is mandatory',()=>{
 const wireTarget='/api/v1/assets/../portfolios';
 const parsed=new Request(BASE+wireTarget);
 assert.equal(parsed.url,BASE+'/api/v1/portfolios');
 assert.equal(validateCanonicalPath(wireTarget),false);
 // This test documents the missing raw target on the Request object: not an ingress PASS.
});

test('forged, missing and altered ingress HMAC fail closed before any Go dispatch',async()=>{
 const m=mock();
 for(const alter of [req=>req.headers.delete('x-openinvest-demo-raw-ingress'),
   req=>req.headers.set('x-openinvest-demo-raw-ingress','0'.repeat(32)),
   req=>req.headers.set('x-openinvest-demo-raw-ingress',issueProof('a'.repeat(64),req.method,new URL(req.url).pathname))]){
   const req=validReq('GET','/api/v1/portfolios');alter(req);
   const result=await handleDemoGateway(req,{env:ENV,send:m.send});
   assert.equal(result.status,403);
 }
 assert.equal(m.sent,0);
});

test('TypeScript 5.9 BufferSource fix retains exact HMAC verification semantics',async()=>{
 const m=mock();
 const positive=validReq('GET','/api/v1/portfolios');
 assert.equal((await handleDemoGateway(positive,{env:ENV,send:m.send})).status,200);
 assert.equal(m.sent,1);
 // Valid syntax, invalid MAC: payload, signed target and signature must all remain bound.
 for(const change of [
   req=>{const h=req.headers.get('x-openinvest-demo-raw-ingress');const p=h.split('.');p[1]='f'.repeat(32);req.headers.set('x-openinvest-demo-raw-ingress',p.join('.'));},
   req=>{const h=req.headers.get('x-openinvest-demo-raw-ingress');const p=h.split('.');p[2]=p[2].slice(0,-1)+(p[2].at(-1)==='0'?'1':'0');req.headers.set('x-openinvest-demo-raw-ingress',p.join('.'));},
   req=>req.headers.set('x-openinvest-demo-raw-ingress',issueProof(KEY,'GET','/api/v1/assets/search?query=SBER')),
 ]){
   const req=validReq('GET','/api/v1/portfolios');change(req);
   const result=await handleDemoGateway(req,{env:ENV,send:m.send});
   assert.equal(result.status,403);assert.equal(m.sent,1,'bad proof reached Go');
 }
});

test('typed ArrayBuffer response preserves exact UTF-8 JSON bytes, offsets, status, no-store and separate cookies',async()=>{
 const json='{"meta":{"requestId":"11111111-1111-4111-8111-111111111111"},"data":{"note":"Купон 🔐","sum":"108350.00000000","escaped":"\\u003c"}}';
 const body=Buffer.from(json,'utf8');
 const padded=Buffer.alloc(body.length+23,0x7f);
 body.copy(padded,11);
 let dispatches=0;
 const cookie1='oi_refresh=a; Path=/api/v1/auth; Secure; HttpOnly; SameSite=Strict';
 const cookie2='oi_refresh=b; Path=/api/v1/auth; Secure; HttpOnly; SameSite=Strict';
 const send=async()=>{
   dispatches++;
   const upstreamHeaders=new Headers({'content-type':'application/json','x-request-id':'11111111-1111-4111-8111-111111111111','x-trace-id':'a'.repeat(32)});
   upstreamHeaders.append('set-cookie',cookie1);
   upstreamHeaders.append('set-cookie',cookie2);
   const half=Math.floor(body.length/2);
   const stream=new ReadableStream({start(controller){
     controller.enqueue(padded.subarray(11,11+half));
     controller.enqueue(padded.subarray(11+half,11+body.length));
     controller.close();
   }});
   return new Response(stream,{status:200,headers:upstreamHeaders});
 };
 const result=await handleDemoGateway(validReq('POST','/api/v1/auth/refresh'),{env:ENV,send});
 assert.equal(result.status,200);
 assert.equal(dispatches,1);
 assert.deepEqual(Buffer.from(await result.arrayBuffer()),body,'response bytes changed');
 assert.equal(result.headers.get('cache-control'),'no-store');
 assert.equal(result.headers.get('x-request-id'),'11111111-1111-4111-8111-111111111111');
 assert.equal(result.headers.get('x-trace-id'),'a'.repeat(32));
 assert.deepEqual(result.headers.getSetCookie(),[cookie1,cookie2]);
});


test('Next internal localhost URL is accepted ONLY with raw HMAC and the public Host',async()=>{
 const path='/api/v1/portfolios';
 const m=mock();
 for(const internalOrigin of ['http://localhost:3000','https://localhost:3000','http://127.0.0.1:3000']){
   const req=new Request(internalOrigin+path,{headers:{
     Host:new URL(BASE).host,Accept:'application/json',Authorization:'Bearer '+'a'.repeat(64)
   }});
   req.headers.set('x-openinvest-demo-raw-ingress',issueProof(KEY,'GET',path));
   const res=await handleDemoGateway(req,{env:ENV,send:m.send});
   assert.equal(res.status,200,`valid attested Next internal URL ${internalOrigin}: ${await res.text()}`);
 }
 assert.equal(m.sent,3);
});

test('Next URL host compatibility must not permit an untrusted Host or outside origin',async()=>{
 const path='/api/v1/portfolios';
 const m=mock();
 for(const [origin,host,expected] of [
   ['http://localhost:3000','evil.invalid',400],
   ['https://evil.invalid','demo.example.invalid',400],
   ['http://192.0.2.1:3000','demo.example.invalid',400],
   ['http://localhost:3000',null,400],
 ]){
   const headers={Accept:'application/json',Authorization:'Bearer '+'a'.repeat(64)};
   if(host!==null)headers.Host=host;
   const req=new Request(origin+path,{headers});
   req.headers.set('x-openinvest-demo-raw-ingress',issueProof(KEY,'GET',path));
   const res=await handleDemoGateway(req,{env:ENV,send:m.send});
   assert.equal(res.status,expected,`Unexpected result for ${origin} Host=${host}`);
 }
 assert.equal(m.sent,0,'Host or authority mismatch reached mock Go');
});


function streamedSessionRequest(path, chunks=[]) {
 const headers={Accept:'application/json',Host:new URL(BASE).host,Origin:BASE,Cookie:COOKIE};
 if(path.endsWith('/bootstrap'))headers['X-OpenInvest-Bootstrap']='1';
 if(path.endsWith('/refresh'))headers['X-CSRF-Token']='c'.repeat(48);
 const stream=new ReadableStream({start(controller){for(const b of chunks)controller.enqueue(b);controller.close();}});
 const request=new Request(BASE+path,{method:'POST',headers,body:stream,duplex:'half'});
 request.headers.set('x-openinvest-demo-raw-ingress',issueProof(KEY,'POST',path));
 return request;
}

test('Next-style POST stream with zero bytes is valid for bootstrap and refresh',async()=>{
 const m=mock();
 for(const path of ['/api/v1/auth/bootstrap','/api/v1/auth/refresh']){
   const req=streamedSessionRequest(path,[]);
   assert.notEqual(req.body,null,'regression requires non-null empty Request.body');
   const res=await handleDemoGateway(req,{env:ENV,send:m.send});
   assert.equal(res.status,200,`zero-byte stream rejected for ${path}: ${await res.text()}`);
 }
 assert.equal(m.sent,2);
 for(const {init} of m.options)assert.equal(init.body,undefined,'Go must not receive empty session body');
});

test('Next-style POST stream with any bytes is rejected before mock Go dispatch',async()=>{
 const m=mock();
 for(const path of ['/api/v1/auth/bootstrap','/api/v1/auth/refresh']){
   for(const chunk of [new Uint8Array([32]),new TextEncoder().encode('{}')]){
     const req=streamedSessionRequest(path,[chunk]);
     const res=await handleDemoGateway(req,{env:ENV,send:m.send});
     assert.equal(res.status,400,`nonempty POST unexpectedly accepted ${path}`);
   }
 }
 assert.equal(m.sent,0);
});

// R44: bytes that look like a complete JSON object are not EOF evidence.
test('R44 distinguishes EOF, timeout, abort, stream failure and size limit',async()=>{
 const p='/api/v1/auth/login', body=JSON.stringify({email:ENV.OPENINVEST_DEMO_SEEDED_EMAIL,password:'synthetic-only'});
 const bytes=new TextEncoder().encode(body);
 const scenarios=[
  ['EOF',c=>{c.enqueue(bytes);c.close();},200,1],
  ['timeout after valid prefix',c=>c.enqueue(bytes),400,0],
  ['stream failure',c=>{c.enqueue(bytes);c.error(Error('synthetic stream error'));},400,0],
  ['oversize',c=>{c.enqueue(new Uint8Array(4097));c.close();},400,0],
  ['short declared length',c=>{c.enqueue(bytes);c.close();},400,0,bytes.length+1],
 ];
 await Promise.all(scenarios.map(async ([label,start,status,sent,len])=>{
  const m=mock();const headers={Accept:'application/json','Content-Type':'application/json',Origin:BASE,Host:new URL(BASE).host,'x-openinvest-demo-raw-ingress':issueProof(KEY,'POST',p)};
  if(len)headers['Content-Length']=String(len);
  const req=new Request(BASE+p,{method:'POST',headers,body:new ReadableStream({start}),duplex:'half'});
  assert.equal((await handleDemoGateway(req,{env:ENV,send:m.send})).status,status,label);assert.equal(m.sent,sent,label);
 }));
 const m=mock(),ac=new AbortController();const req=new Request(BASE+p,{method:'POST',headers:{Accept:'application/json','Content-Type':'application/json',Origin:BASE,Host:new URL(BASE).host,'x-openinvest-demo-raw-ingress':issueProof(KEY,'POST',p)},body:new ReadableStream({start(c){c.enqueue(bytes)}}),duplex:'half',signal:ac.signal});
 const pending=handleDemoGateway(req,{env:ENV,send:m.send});setTimeout(()=>ac.abort(),20);
 assert.equal((await pending).status,400);assert.equal(m.sent,0);
});
test('R44 JSON whitespace is limited to space, tab, LF and CR; invalid JSON never dispatched',async()=>{
 const p='/api/v1/auth/login', m=mock(),body=JSON.stringify({email:ENV.OPENINVEST_DEMO_SEEDED_EMAIL,password:'synthetic-only'});
 for(const invalid of [body.replace(':','\u00a0:'),body.replace(':','\u000b:'),body.replace(':','\u000c:'),'\ufeff'+body,body.slice(0,-1),body.replace('}',',"password":"again"}')]){
  assert.equal((await handleDemoGateway(validReq('POST',p,{body:invalid,headers:{'Content-Type':'application/json'}}),{env:ENV,send:m.send})).status,400);assert.equal(m.sent,0);
 }
 const legal=' \r\n\t'+body.replace(':',' \r\n\t:')+'\t\n';
 assert.equal((await handleDemoGateway(validReq('POST',p,{body:legal,headers:{'Content-Type':'application/json'}}),{env:ENV,send:m.send})).status,200);assert.equal(m.sent,1);
});


// The canonical root is the actual Next.js landing document, not a trailing slash alias.
test('raw ingress accepts the exact root and preserves rejection of ambiguous targets',()=>{
  const rootCases=['/','/?lang=en'];
  const rejected=['//','///','/api/v1/','/api/v1//portfolios','/outside/../api/v1/portfolios','/./','/%2f','/%252f','/\\','/?bad=#fragment'];
  let forwarded=0;
  const ingress=createRawIngress((req)=>{
    forwarded++;
    assert.equal(verifyProof(KEY,'GET',req.url,req.headers['x-openinvest-demo-raw-ingress']),true);
  },{publicOrigin:BASE,privateProofKey:KEY});
  function invoke(url,extra=[]){
    let status=null;
    const req={url,method:'GET',headers:{host:new URL(BASE).host},rawHeaders:['Host',new URL(BASE).host,...extra]};
    ingress(req,{writeHead(s){status=s;},end(){}});
    return status;
  }
  for(const url of rootCases){assert.notEqual(canonicalRawTarget(url),null,url);assert.equal(invoke(url),null,url);}
  assert.equal(forwarded,rootCases.length);
  for(const url of rejected){assert.equal(canonicalRawTarget(url),null,url);assert.equal(invoke(url),400,url);}
  assert.equal(invoke('/', ['X-OpenInvest-Demo-Raw-Ingress','forged']),400);
  assert.equal(invoke('/', ['X-Forwarded-Host','attacker.invalid']),400);
  assert.equal(invoke('/', ['Host','attacker.invalid']),400);
  assert.equal(forwarded,rootCases.length);
});


// Go bootstrap returns 401 SESSION_INVALID for a well-formed request without a refresh cookie.
// The gateway must retain zero dispatch, distinguish anonymous from malformed, and allow the login UI.
test('anonymous bootstrap has the Go session-invalid contract without dispatch',async()=>{
  const m=mock();const target='/api/v1/auth/bootstrap';
  function req(cookie,overrides={},body){
    const headers={Accept:'application/json',Host:new URL(BASE).host,Origin:BASE,'X-OpenInvest-Bootstrap':'1',...overrides};
    if(cookie!==undefined)headers.Cookie=cookie;
    const r=new Request(BASE+target,{method:'POST',headers,body});
    r.headers.set('x-openinvest-demo-raw-ingress',issueProof(KEY,'POST',target));return r;
  }
  for(const cookie of [undefined,'tracking=only']){
    const res=await handleDemoGateway(req(cookie),{env:ENV,send:m.send});
    assert.equal(res.status,401);const envelope=await res.json();assert.equal(envelope.error.code,'SESSION_INVALID');
    assert.equal(res.headers.get('set-cookie'),null);assert.equal(envelope.data,undefined);
    assert.equal(res.headers.get('cache-control'),'no-store');assert.ok(envelope.meta.requestId);
  }
  for(const invalid of [req('oi_refresh=short'),req(COOKIE+'; '+COOKIE),req(undefined,{'X-OpenInvest-Bootstrap':'0'}),req(undefined,{Origin:'https://other.invalid'}),req(undefined,{'Content-Type':'application/json'},'{}')]){
    const res=await handleDemoGateway(invalid,{env:ENV,send:m.send});assert.equal(res.status,400);
  }
  for(const target of ['/api/v1/auth/refresh','/api/v1/auth/logout']){
    const r=validReq('POST',target,{headers:{'Content-Type':'application/json'},body:target.endsWith('/logout')?' {"allSessions":false} ':undefined});r.headers.delete('Cookie');
    assert.equal((await handleDemoGateway(r,{env:ENV,send:m.send})).status,400);
  }
  assert.equal(m.sent,0);
});
