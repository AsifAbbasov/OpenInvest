'use strict';
// Actual Node HTTP sockets + actual fetch to mock private Go. NOT a Next.js wire-path proof.
const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const path=require('node:path');
const {handleDemoGateway}=require(path.join(process.env.OPENINVEST_A32_TEST_DIST || path.resolve(__dirname,'../../.a32-testdist'),'serverGateway.js'));
const {createRawIngress}=require('../demo/raw-ingress.cjs');
const KEY='b'.repeat(64);
const ID='11111111-1111-4111-8111-111111111111';
const PUBLIC='https://demo.example.invalid';

async function listen(server){await new Promise((resolve,reject)=>server.listen(0,'127.0.0.1',err=>err?reject(err):resolve()));return server.address().port;}
async function stop(server){await new Promise(resolve=>server.close(resolve));}
function rawCall(port,method,target,headers={},data){return new Promise((resolve,reject)=>{
  const req=http.request({hostname:'127.0.0.1',port,method,path:target,headers},res=>{
    const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(chunks).toString(),headers:res.headers}));
  });req.on('error',reject);req.end(data);
});}

test('real local Node HTTP ingress: allow GET, deny writes, reject traversal pre-Request',async()=>{
 let upstreamCount=0;
 const upstream=http.createServer((req,res)=>{
   upstreamCount++;
   if(req.url==='/api/v1/assets/SBER'){
     res.writeHead(302,{Location:'http://private-server/secret','content-type':'application/json'});res.end('{}');return;
   }
   res.writeHead(200,{'content-type':'application/json','x-request-id':'12345678-1234-4123-8123-123456789012'});
   res.end(JSON.stringify({meta:{requestId:crypto.randomUUID(),traceId:'a'.repeat(32),generatedAt:new Date().toISOString()},data:{items:[]}}));
 });
 const goPort=await listen(upstream);
 const env={NEXT_PUBLIC_OPENINVEST_DEMO_BUILD:'1',OPENINVEST_DEMO_GATE_ENABLED:'1',OPENINVEST_DEMO_EXISTING_INGRESS_RAW_TARGET_VERIFIED:'1',
   OPENINVEST_DEMO_PUBLIC_ORIGIN:PUBLIC,OPENINVEST_DEMO_PRIVATE_GO_ORIGIN:`http://127.0.0.1:${goPort}`,
   OPENINVEST_DEMO_SEEDED_EMAIL:'demo@openinvest.invalid',OPENINVEST_DEMO_DATABASE_ID:'oi_demo_synthetic_01',OPENINVEST_DEMO_RAW_INGRESS_KEY:KEY};
 let receivedRaw='';let userlandUrl='';
 const guardedHandler=createRawIngress(async(req,res)=>{
   receivedRaw=req.url;
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   const body=Buffer.concat(chunks);
   const method=req.method;
   const options={method,headers:req.headers};
   if(body.length>0 && !['HEAD','GET'].includes(method))options.body=body;
   const normalized=new Request(PUBLIC+req.url,options);
   userlandUrl=normalized.url;
   const result=await handleDemoGateway(normalized,{env,send:fetch});
   const outgoing={};for(const [k,v] of result.headers)outgoing[k]=v;
   if(result.headers.getSetCookie().length)outgoing['set-cookie']=result.headers.getSetCookie();
   res.writeHead(result.status,outgoing);res.end(Buffer.from(await result.arrayBuffer()));
 },{publicOrigin:PUBLIC,privateProofKey:KEY});
 const gateway=http.createServer(guardedHandler);
 const gatewayPort=await listen(gateway);
 try{
   const headers={Host:'demo.example.invalid',Accept:'application/json',Authorization:'Bearer '+'a'.repeat(64)};
   const ok=await rawCall(gatewayPort,'GET','/api/v1/portfolios',headers);
   assert.equal(ok.status,200);assert.equal(upstreamCount,1);
   const denied=await rawCall(gatewayPort,'POST','/api/v1/portfolios',{...headers,Origin:PUBLIC,'Content-Type':'application/json'},JSON.stringify({name:'malicious'}));
   assert.equal(denied.status,403);assert.equal(upstreamCount,1);
   const badMethod=await rawCall(gatewayPort,'OPTIONS','/api/v1/portfolios',headers);
   assert.equal(badMethod.status,405);assert.equal(upstreamCount,1);
   const redirect=await rawCall(gatewayPort,'GET','/api/v1/assets/SBER',{Host:'demo.example.invalid',Accept:'application/json'});
   assert.equal(redirect.status,502);assert.equal(upstreamCount,2);assert.equal(redirect.headers.location,undefined);
   const raw=await rawCall(gatewayPort,'GET','/api/v1/assets/../portfolios',headers);
   assert.equal(raw.status,400); // Raw Node guard rejects BEFORE the Request object is created.
   assert.equal(receivedRaw,'/api/v1/assets/SBER');
   assert.equal(upstreamCount,2);
 }finally{await stop(gateway);await stop(upstream);}
});

test('raw Node ingress rejects traversal, encodings, repeated slashes, overrides, HEAD and OPTIONS with zero upstream',async()=>{
 let reached=0;
 const front=http.createServer(createRawIngress((_req,res)=>{reached++;res.end('SENT');},{publicOrigin:PUBLIC,privateProofKey:KEY}));
 const port=await listen(front);
 try{
   const bad=[
    ['GET','/api/v1/assets/../portfolios',{}],
    ['GET','/unrelated/../api/v1/portfolios',{}],
    ['GET','/api/v1/assets/%2fsearch',{}],
    ['GET','/api/v1/assets/%252fsearch',{}],
    ['GET','/api/v1//portfolios',{}],
    ['GET','/api/v1/assets/./SBER',{}],
    ['HEAD','/api/v1/portfolios',{}],
    ['OPTIONS','/api/v1/portfolios',{}],
    ['GET','/api/v1/portfolios',{'X-HTTP-Method-Override':'POST'}],
    ['GET','/api/v1/portfolios',{'X-OpenInvest-Demo-Raw-Ingress':'fake'}],
    ['GET','/api/v1/portfolios',{'Host':'evil.example.invalid'}],
   ];
   for(const [method,target,extra] of bad){const res=await rawCall(port,method,target,{Host:'demo.example.invalid',...extra});assert(res.status>=400,`${method} ${target}`);}
   assert.equal(reached,0);
 }finally{await stop(front);}
});
