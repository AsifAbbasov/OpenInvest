"use strict";
/** Standalone Next.js production entrypoint with the raw-target guard *before* Next. */
const http = require("node:http");
const {randomBytes} = require("node:crypto");
const {createRawIngress} = require("./demo/raw-ingress.cjs");

async function main(){
  if(process.env.NEXT_PUBLIC_OPENINVEST_DEMO_BUILD!=="1" || process.env.OPENINVEST_DEMO_GATE_ENABLED!=="1")throw Error("Explicit demo build and gateway selectors required");
  if(process.env.OPENINVEST_DEMO_EXISTING_INGRESS_RAW_TARGET_VERIFIED!=="1")throw Error("Demo ingress gate not configured");
  const publicOrigin=new URL(process.env.OPENINVEST_DEMO_PUBLIC_ORIGIN??"").origin;
  if(publicOrigin!==(process.env.OPENINVEST_DEMO_PUBLIC_ORIGIN??"") || !publicOrigin.startsWith("https://"))throw Error("Invalid public origin");
  // Always generate a new private transport attestation key in this process.
  // No user identity, token or refresh-cookie scheme is changed.
  const privateProofKey=randomBytes(32).toString("hex");
  process.env.OPENINVEST_DEMO_RAW_INGRESS_KEY=privateProofKey;
  const next=require("next");
  const app=next({dev:false,dir:__dirname});
  await app.prepare();
  const handler=createRawIngress(app.getRequestHandler(),{publicOrigin,privateProofKey});
  const host=process.env.OPENINVEST_DEMO_LISTEN_HOST??"127.0.0.1";
  const port=Number(process.env.PORT??"3000");
  if(!Number.isInteger(port)||port<1||port>65535)throw Error("Invalid port");
  // Public TLS/edge is a separately gated deployment proof; localhost default is deliberate.
  if(host!=="127.0.0.1")throw Error("Non-loopback binding requires separately reviewed deployment configuration");
  http.createServer({maxHeaderSize:16384,requestTimeout:10000,headersTimeout:8000},handler)
    .listen(port,host,()=>process.stdout.write("DEMO_RAW_INGRESS_READY=YES\\n"));
}
if(require.main===module){main().catch(err=>{process.stderr.write(`DEMO_RAW_INGRESS_STARTUP_FAILED=${err.message}\n`);process.exitCode=1;});}
module.exports={main};
