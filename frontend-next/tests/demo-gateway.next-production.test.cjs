"use strict";
/** Requires a real `next build`; boots `node demo-server.cjs` and a synthetic *HTTP mock* for Go.
 * No real Go, PostgreSQL or external provider is used in this stage.
 */
const assert=require("node:assert/strict");
const test=require("node:test");
const http=require("node:http");
const {spawn}=require("node:child_process");
const {join}=require("node:path");
const FRONTEND=join(__dirname,"..");
const ID="11111111-1111-4111-8111-111111111111";
const ORIGIN="https://demo.example.invalid";
async function listen(server){await new Promise((resolve,reject)=>server.listen(0,"127.0.0.1",e=>e?reject(e):resolve()));return server.address().port;}
function httpCall(port,method,path,headers={},body){return new Promise((resolve,reject)=>{
 const req=http.request({hostname:"127.0.0.1",port,path,method,
   headers:{Host:"demo.example.invalid",Accept:"application/json",...headers},agent:false},res=>{
   const chunks=[];res.on("data",chunk=>chunks.push(chunk));res.on("end",()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()}));
 });req.on("error",reject);req.setTimeout(9000,()=>req.destroy(Error("client timeout")));req.end(body);
});}
function sleep(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
async function waitFor(port,child){
 for(let i=0;i<90;i++){
   if(child.exitCode!==null)throw Error(`next exited with ${child.exitCode}`);
   try{const r=await httpCall(port,"GET","/api/v1/portfolios");if(r.status)return;}catch{}
   await sleep(250);
 }
 throw Error("Next production server did not accept connections in 22.5 seconds");
}

// Serial test owns both processes, makes exact wire-level requests over TCP.
test("real Next.js production ingress enforces raw-target policy and auth transport",{timeout:120000},async()=>{
 const seen=[];
 const go=http.createServer(async(req,res)=>{
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   seen.push({method:req.method,url:req.url,headers:req.headers,body:Buffer.concat(chunks).toString()});
   if(req.url==="/api/v1/assets/SBER"){res.writeHead(302,{Location:"http://127.0.0.1/private", "Content-Type":"application/json"});res.end("{}");return;}
   if(req.url==="/api/v1/auth/login" || req.url==="/api/v1/auth/refresh")res.setHeader("Set-Cookie","oi_refresh=rotated; Path=/api/v1/auth; Secure; HttpOnly; SameSite=Strict");
   res.setHeader("Content-Type","application/json");
   res.end(JSON.stringify({meta:{requestId:"11111111-1111-4111-8111-111111111111",traceId:"a".repeat(32),generatedAt:new Date().toISOString()},data:{status:"OK"}}));
 });
 const goPort=await listen(go);
 const reserving=http.createServer((_,res)=>res.end());
 const nextPort=await listen(reserving);await new Promise(resolve=>reserving.close(resolve));
 const env={...process.env,NEXT_PUBLIC_OPENINVEST_DEMO_BUILD:"1",OPENINVEST_DEMO_GATE_ENABLED:"1",
   NEXT_PUBLIC_OPENINVEST_API_BASE_URL:"",OPENINVEST_DEMO_EXISTING_INGRESS_RAW_TARGET_VERIFIED:"1",
   OPENINVEST_DEMO_PUBLIC_ORIGIN:ORIGIN,OPENINVEST_DEMO_PRIVATE_GO_ORIGIN:`http://127.0.0.1:${goPort}`,
   OPENINVEST_DEMO_SEEDED_EMAIL:"demo@openinvest.invalid",OPENINVEST_DEMO_DATABASE_ID:"oi_demo_synthetic_01",
   PORT:String(nextPort),OPENINVEST_DEMO_LISTEN_HOST:"127.0.0.1"};
 const child=spawn(process.execPath,["demo-server.cjs"],{cwd:FRONTEND,env,stdio:["ignore","pipe","pipe"]});
 let processOutput="";for(const stream of [child.stdout,child.stderr])stream.on("data",chunk=>{processOutput+=chunk.toString();});
 try{
   await waitFor(nextPort,child);
   // Exercise the real document, not just an API readiness endpoint.
   const beforeRoot=seen.length;
   for(const target of ["/","/?lang=en"]){
     const root=await httpCall(nextPort,"GET",target,{Accept:"text/html"});
     assert.equal(root.status,200,`root document ${target}: ${root.status}`);
     assert.match(root.headers["content-type"]??"",/text\/html/);
     assert.match(root.body,/<html[\s>]/i);
   }
   assert.equal(seen.length,beforeRoot,"root document must not dispatch a financial API request");
   const anonymous=await httpCall(nextPort,"POST","/api/v1/auth/bootstrap",{Origin:ORIGIN,"X-OpenInvest-Bootstrap":"1"});
   assert.equal(anonymous.status,401);assert.equal(JSON.parse(anonymous.body).error.code,"SESSION_INVALID");
   assert.equal(anonymous.headers["set-cookie"],undefined);assert.equal(seen.length,beforeRoot);

   const bearer={Authorization:"Bearer "+"a".repeat(64)};
   const read=await httpCall(nextPort,"GET","/api/v1/portfolios",bearer);
   assert.equal(read.status,200,`read: ${read.status} ${read.body} ${processOutput.slice(-1200)}`);
   assert.equal(seen.length,1);
   const blocked=[
     ["POST","/api/v1/portfolios",{...bearer,Origin:ORIGIN,"Content-Type":"application/json"},'{}'],
     ["GET","/api/v1/assets/../portfolios",bearer],
     ["GET","/outside/../api/v1/portfolios",bearer],
     ["GET","/api/v1/assets/%2fsearch",bearer],
     ["GET","/api/v1/assets/%252fsearch",bearer],
     ["GET","/api/v1//portfolios",bearer],
     ["HEAD","/api/v1/portfolios",bearer],
     ["OPTIONS","/api/v1/portfolios",bearer],
     ["GET","/api/v1/portfolios",{...bearer,"X-HTTP-Method-Override":"POST"}],
     ["GET","/api/v1/unknown",bearer],
   ];
   for(const [method,target,headers,body] of blocked){
     const before=seen.length;const response=await httpCall(nextPort,method,target,headers,body);
     assert(response.status>=400,`${method} ${target}: ${response.status}`);
     assert.equal(seen.length,before,`Go received rejected ${method} ${target}`);
     assert.equal(response.headers.location,undefined);
   }
   const login=await httpCall(nextPort,"POST","/api/v1/auth/login",{Origin:ORIGIN,"Content-Type":"application/json"},JSON.stringify({email:"demo@openinvest.invalid",password:"TestOnly123"}));
   assert.equal(login.status,200,`login ${login.body}`);
   assert.match(login.headers["set-cookie"]?.[0]??"",/SameSite=Strict/);
   // R44 real ingress, including a valid-looking JSON prefix without EOF.
   const r44Body=JSON.stringify({email:"demo@openinvest.invalid",password:"SyntheticOnly123"});
   const r44Headers={Origin:ORIGIN,"Content-Type":"application/json"};
   for(const invalid of [r44Body.replace(":","\u00a0:"),r44Body.replace(":","\u000b:"),r44Body.slice(0,-1),r44Body.replace("}",',"password":"duplicate"}')]){
     const before=seen.length;const rejected=await httpCall(nextPort,"POST","/api/v1/auth/login",r44Headers,invalid);
     assert.equal(rejected.status,400);assert.equal(seen.length,before);
   }
   const legal=await httpCall(nextPort,"POST","/api/v1/auth/login",r44Headers," \r\n\t"+r44Body);assert.equal(legal.status,200);
   const beforePartial=seen.length;
   const partial=await new Promise((resolve,reject)=>{
     const req=http.request({hostname:"127.0.0.1",port:nextPort,path:"/api/v1/auth/login",method:"POST",headers:{Host:"demo.example.invalid",...r44Headers,"Content-Length":Buffer.byteLength(r44Body)+8},agent:false},res=>{res.resume();res.on("end",()=>resolve(res.statusCode));});
     const timer=setTimeout(()=>{req.destroy();reject(Error("R44 partial ingress did not reject in time"));},8000);
     req.on("close",()=>clearTimeout(timer));req.on("error",reject);req.write(r44Body);
   });
   assert.equal(partial,400);assert.equal(seen.length,beforePartial);
   const cookie="oi_refresh="+"a".repeat(48);
   const bootstrap=await httpCall(nextPort,"POST","/api/v1/auth/bootstrap",{Origin:ORIGIN,Cookie:cookie,"X-OpenInvest-Bootstrap":"1"});
   assert.equal(bootstrap.status,200,`bootstrap ${bootstrap.body}`);
   assert.equal(bootstrap.headers["set-cookie"],undefined);
   const refresh=await httpCall(nextPort,"POST","/api/v1/auth/refresh",{Origin:ORIGIN,Cookie:cookie,"X-CSRF-Token":"c".repeat(48)});
   assert.equal(refresh.status,200,`refresh ${refresh.body}`);
   assert.match(refresh.headers["set-cookie"]?.[0]??"",/HttpOnly/);
   const beforeLogout=seen.length;
   const denyAll=await httpCall(nextPort,"POST","/api/v1/auth/logout",{Origin:ORIGIN,Cookie:cookie,"X-CSRF-Token":"c".repeat(48),"Content-Type":"application/json"},'{"allSessions":true}');
   assert.equal(denyAll.status,400);assert.equal(seen.length,beforeLogout);
   const logout=await httpCall(nextPort,"POST","/api/v1/auth/logout",{Origin:ORIGIN,Cookie:cookie,"X-CSRF-Token":"c".repeat(48),"Content-Type":"application/json"},'{"allSessions":false}');
   assert.equal(logout.status,200);
   assert.equal(seen.at(-1).body,'{"allSessions":false}');
   const beforeRedirect=seen.length;
   const redirect=await httpCall(nextPort,"GET","/api/v1/assets/SBER");
   assert.equal(redirect.status,502);assert.equal(redirect.headers.location,undefined);
   assert.equal(seen.length,beforeRedirect+1);
   console.log("REAL_NEXT_INGRESS_PROOF=PASS");
   console.log("NEXT_UPSTREAM_DENIAL=ZERO");
   console.log("NEXT_AUTH_TRANSPORT_MOCK=PASS");
   console.log(`REAL_NEXT_GO_MOCK_REQUESTS=${seen.length}`);
 }finally{
   child.kill("SIGTERM");
   await Promise.race([new Promise(resolve=>child.once("exit",resolve)),sleep(3000)]);
   if(child.exitCode===null)child.kill("SIGKILL");
   await new Promise(resolve=>go.close(resolve));
   if(child.exitCode!==0&&child.exitCode!==null)console.log(`NEXT_LOG_TAIL=${processOutput.slice(-1000)}`);
 }
});
