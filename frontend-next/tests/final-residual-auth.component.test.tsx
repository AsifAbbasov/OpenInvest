// @ts-nocheck
import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
const dom = new JSDOM("<!doctype html><html><body></body></html>", {url:"https://localhost/auth/verify"});
for (const key of ["window","document","navigator","HTMLElement","HTMLInputElement","Event","MouseEvent"]) Object.defineProperty(globalThis,key,{value:dom.window[key],configurable:true,writable:true});
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const React=await import("react");
const {createRoot}=await import("react-dom/client");
const {LocaleProvider,translations}=await import("../src/features/locale/LocaleProvider.tsx");
const {AuthForm}=await import("../src/features/auth/components/AuthForm.tsx");
const {default:VerifyEmailPage}=await import("../src/app/auth/verify/page.tsx");
async function mount(Component, props={}) {
 dom.window.localStorage.clear();dom.window.document.body.innerHTML='<div id="root"></div>';
 const container=document.getElementById("root"),root=createRoot(container);
 await React.act(async()=>root.render(React.createElement(LocaleProvider,null,React.createElement(Component,props))));
 return {root,container};
}
async function click(el){assert.ok(el);await React.act(async()=>el.dispatchEvent(new dom.window.MouseEvent("click",{bubbles:true})));}
test("auth mode is an accessible group of pressed native buttons in both languages",async()=>{
 const {root,container}=await mount(AuthForm,{message:null,onLogin:async()=>{throw Error("unexpected login")},onRegister:async()=>{throw Error("unexpected registration")}});
 try{for(const lang of ["ru","en"]){await click([...container.querySelectorAll("button")].find(b=>b.textContent===lang.toUpperCase()));const group=[...container.querySelectorAll('[role="group"]')].find(g=>g.getAttribute("aria-label")===(lang==="ru"?translations["Authentication mode"]:"Authentication mode"));assert.ok(group);assert.equal(group.querySelectorAll("button").length,2);assert.equal(group.querySelectorAll('[aria-pressed="true"]').length,1);assert.equal(container.querySelector('[role="tablist"]'),null);await click(group.querySelectorAll("button")[1]);assert.equal(group.querySelectorAll('[aria-pressed="true"]').length,1);await click(group.querySelectorAll("button")[0]);}}
 finally{await React.act(async()=>root.unmount());}
});
test("verification route can change UI language without changing account preference or losing proof",async()=>{
 dom.window.history.replaceState(null,"","/auth/verify#"+"A".repeat(43));const {root,container}=await mount(VerifyEmailPage);
 try{assert.equal(dom.window.location.hash,"");const selects=container.querySelectorAll("select");assert.equal(selects[0].value,"en");for(const lang of ["en","ru"]){await click([...container.querySelectorAll("button")].find(b=>b.textContent===lang.toUpperCase()));assert.equal(document.documentElement.lang,lang);assert.equal(selects[0].value,"en");assert.equal(container.querySelector('form.form-grid button').disabled,false);assert.equal(container.querySelector("h1").textContent,lang==="ru"?translations["Complete email verification"]:"Complete email verification");}}
 finally{await React.act(async()=>root.unmount());}
});
