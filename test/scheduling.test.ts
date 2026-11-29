import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../src/runner.ts';
import type { WakeReason } from '../src/runner.ts';
import type { WakeSource } from '../src/realtime.ts';
import { isHeartbeat } from '../src/sse.ts';
import { readConfig } from '../src/main.ts';

const delay=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms));
async function until(fn:()=>boolean){const deadline=Date.now()+2000;while(!fn()&&Date.now()<deadline)await delay(2);assert.ok(fn(),'condition not reached');}
function fixture(){
 const stop=new AbortController(),reasons:WakeReason[]=[];
 let status:(v:boolean)=>void=()=>{},change:()=>void=()=>{},native:()=>void=()=>{};
 let active=false,fail=false;
 let hold:Promise<void>|undefined;
 const extra:WakeSource=async(wake,signal,onStatus)=>{
  status=v=>onStatus?.(v);change=()=>wake(true);
  await new Promise<void>(r=>{if(signal.aborted)r();else signal.addEventListener('abort',()=>r(),{once:true});});
 };
 const work=run({async tick(reason){reasons.push(reason);if(hold)await hold;if(fail)throw Error('db');return active;}},async signal=>{
  const stream=new ReadableStream<Uint8Array>({start(c){
   native=()=>{if(!signal.aborted)c.enqueue(new TextEncoder().encode('data: {}\n\n'));};
   signal.addEventListener('abort',()=>c.close(),{once:true});
  }});
  return new Response(stream,{headers:{'content-type':'text/event-stream'}});
 },stop.signal,25,()=>{},extra,{idlePollMs:180,nativeMinMs:20});
 return {stop,work,reasons,ready:(v:boolean)=>status(v),change:()=>change(),native:()=>native(),setActive:(v:boolean)=>{active=v;},setFail:(v:boolean)=>{fail=v;},hold:(p:Promise<void>|undefined)=>{hold=p;}};
}
test('confirmed idle and healthy Realtime suppress native noise, keep an idle poll',async()=>{
 const f=fixture();try{
  await until(()=>f.reasons.length>=1);f.ready(true);await until(()=>f.reasons.includes('realtime_connection'));await delay(5);
  const n=f.reasons.length;for(let i=0;i<5;i++)f.native();
  await delay(55);assert.equal(f.reasons.length,n);
  await until(()=>f.reasons.length>n);assert.equal(f.reasons.at(-1),'poll');
 }finally{f.stop.abort();await f.work;}
});
test('Realtime change wakes idle immediately; disconnect restores normal polling',async()=>{
 const f=fixture();try{
  await until(()=>f.reasons.length>=1);f.ready(true);await until(()=>f.reasons.includes('realtime_connection'));await delay(3);
  const n=f.reasons.length;f.change();await until(()=>f.reasons.length>n);assert.equal(f.reasons.at(-1),'realtime_change');
  f.ready(false);await until(()=>f.reasons.filter(x=>x==='realtime_connection').length>=2);
  const m=f.reasons.length;await until(()=>f.reasons.length>m);assert.equal(f.reasons.at(-1),'poll');
 }finally{f.stop.abort();await f.work;}
});
test('active and failed ticks never certify idle',async()=>{
 const f=fixture();try{
  await until(()=>f.reasons.length>=1);f.setActive(true);f.ready(true);
  await until(()=>f.reasons.includes('realtime_connection'));const n=f.reasons.length;
  await until(()=>f.reasons.length>n);assert.equal(f.reasons.at(-1),'poll');
  f.setActive(false);f.setFail(true);f.change();await until(()=>f.reasons.includes('realtime_change'));
  const m=f.reasons.length;await until(()=>f.reasons.length>m);assert.equal(f.reasons.at(-1),'poll');
 }finally{f.stop.abort();await f.work;}
});
test('Realtime change while busy survives coalescing',async()=>{
 const f=fixture();let release:()=>void=()=>{};try{
  await until(()=>f.reasons.length>=1);f.ready(true);await until(()=>f.reasons.includes('realtime_connection'));await delay(3);
  f.hold(new Promise<void>(r=>{release=r;}));
  const n=f.reasons.length;f.change();await until(()=>f.reasons.length>n);
  f.native();f.change();f.change();await delay(5);assert.equal(f.reasons.length,n+1);
  f.hold(undefined);release();await until(()=>f.reasons.length>n+1);assert.equal(f.reasons.at(-1),'realtime_change');
 }finally{f.hold(undefined);release();f.stop.abort();await f.work;}
});
test('heartbeat filtering is narrow',()=>{
 assert.equal(isHeartbeat({event:'message',data:'{"payload":{"type":"server.heartbeat"}}'}),true);
 assert.equal(isHeartbeat({event:'message',data:'{"type":"session.status"}'}),false);
 assert.equal(isHeartbeat({event:'message',data:'unknown'}),false);
});
test('config defaults and lease-safe bounds',()=>{
 const env={SUPABASE_URL:'https://test.supabase.co',OPENCODE_URL:'http://127.0.0.1:4097',BRIDGE_HOST_ID:'sv',BRIDGE_AUTO_APPROVE:'true',BRIDGE_REALTIME:'true',CREDENTIALS_DIRECTORY:'/test/creds'};
 const cfg=readConfig(env,()=> 'a.b.c');assert.equal(cfg.pollMs,15000);assert.equal(cfg.idlePollMs,60000);
 assert.equal(readConfig({...env,BRIDGE_IDLE_POLL_INTERVAL_MS:'15000'},()=> 'a.b.c').idlePollMs,15000);
 assert.throws(()=>readConfig({...env,BRIDGE_IDLE_POLL_INTERVAL_MS:'120000'},()=> 'a.b.c'));
});
