import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { realpathSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { OpenCodeClient, ApiError } from '../../src/client.ts';
import { ExecutionAdapter, list } from '../../src/execution.ts';
import { Approvals } from '../../src/approval.ts';
import type { ApprovalStore } from '../../src/approval.ts';
import type { Task } from '../../src/state.ts';

// Only disposable, explicitly provisioned fixtures. No raw model or permission payloads in logs.
const directory=realpathSync(process.env.LIVE_WORKSPACE ?? '/nonexistent');
assert.equal(readFileSync(directory+'/.bridge-live-fixture','utf8').trim(),'disposable-opencode-bridge');
assert.notEqual(process.getuid?.(),0,'Do not run this fixture as root');
const url=process.env.LIVE_URL ?? '';
const password=readFileSync(process.env.LIVE_PASSWORD_FILE ?? '/nonexistent','utf8').trim();
const client=new OpenCodeClient(url,password);
const adapter=new ExecutionAdapter(client);
const audit=new Map<string,string>();
let active:Task|undefined;
const store:ApprovalStore={
 async begin(t,a){if(t.id!==active?.id||audit.has(a.request)||a.action!=='shell')return false;audit.set(a.request,'intent');return true;},
 async guard(t,a){return t.id===active?.id&&audit.get(a.request)==='intent';},
 async finish(_t,a,outcome){audit.set(a.request,outcome);},
};
const approvals=new Approvals(adapter,store,true);
const pass=(label:string)=>console.log('PASS: '+label);
let stage='health';
async function waitFor(t:Task, mode:'text'|'permission'|'interrupt') {
 const deadline=Date.now()+90_000;
 let asked=false, interrupted=false;
 while(Date.now()<deadline){
  const snap=await adapter.snapshot(t);
  if(snap.evidence.outcome==='unknown'){await sleep(500);continue;}
  if(snap.evidence.outcome!=='pending')return {evidence:snap.evidence,asked,interrupted};
  if(mode!=='text'){
   const pending=list(await client.permissions(t.session));
   if(pending.length){
    assert.equal(pending.length,1,'Unexpected permission count');
    assert.equal(pending[0].action,'shell','Unexpected permission action');
    const allowed=mode==='permission'?'echo QJAI_LIVE_TOOL':'sleep 30';
    assert.deepEqual(pending[0].resources,[allowed],'Unexpected permission resource');
    asked=true;await approvals.sweep(t);
   }
   if(mode==='interrupt'&&asked&&!interrupted&&[...audit.values()].includes('applied')){
    interrupted=await adapter.interrupt(t);assert.equal(interrupted,true,'Native active interrupt not accepted');
   }
  }
  await sleep(500);
 }
 throw new Error('Live timeout');
}
function task(session:string,text:string):Task{const id=randomUUID();return {id,host:'ci-live',worker:randomUUID(),session,message:'msg_'+id.replaceAll('-',''),directory,text,status:'running'};}
try{
 await client.health();pass('native version');
 stage='model_readiness';
 // Model discovery may lag server readiness. Only retry safe GETs before any mutation.
 let ready=false;
 for(let attempt=0;attempt<15;attempt++){
  try{await client.checkDefaultModel(directory);await client.checkDefaultModel();ready=true;break;}catch{await sleep(1000);}
 }
 if(!ready){
  for(const path of ['/api/model/default','/api/model/default?'+new URLSearchParams({'location[directory]':directory}),'/api/model?'+new URLSearchParams({'location[directory]':directory}),'/api/plugin?'+new URLSearchParams({'location[directory]':directory})]){
   try{
    const r=await fetch(new URL(path,url),{redirect:'error',signal:AbortSignal.timeout(5000),headers:{authorization:'Basic '+Buffer.from('opencode:'+password).toString('base64'),accept:'application/json'}});
    const v=await r.json(),d=v?.data??v;
    const candidates=Array.isArray(d)?d:Array.isArray(d?.models)?d.models:[d];
    console.log('DIAG '+path.split('?')[0]+' status='+r.status+' shape='+JSON.stringify({topKeys:Object.keys(v??{}),count:candidates.length,free:candidates.some(x=>x?.providerID==='opencode'&&(x?.modelID??x?.id)==='hy4-flash-free'),firstKeys:Object.keys(candidates[0]??{}),firstEnabled:candidates[0]?.enabled===true,firstActive:candidates[0]?.status==='active',costKeys:Object.keys(candidates[0]?.cost??{})}));
   }catch{console.log('DIAG '+path.split('?')[0]+' unavailable');}
  }
  throw new Error('Approved model readiness failed');
 }
 pass('approved free model readiness');
 stage='create_session';const session=await adapter.create(directory);pass('session model and location');
 stage='first_prompt';active=task(session,'Reply with exactly QJAI_LIVE_OK. Do not use tools.');await adapter.submit(active);
 const first=await waitFor(active,'text');assert.equal(first.evidence.outcome,'succeeded');assert.match(first.evidence.finalMessage??'',/QJAI_LIVE_OK/);pass('real prompt and correlated completion');
 stage='second_prompt';active=task(session,'Repeat the exact marker from my prior message. Do not use tools.');await adapter.submit(active);
 const second=await waitFor(active,'text');assert.equal(second.evidence.outcome,'succeeded');assert.match(second.evidence.finalMessage??'',/QJAI_LIVE_OK/);pass('multi-turn');
 stage='approval';audit.clear();active=task(session,'Use the shell tool to run exactly: echo QJAI_LIVE_TOOL . Then report the result. Do not use any other tool.');await adapter.submit(active);
 const tool=await waitFor(active,'permission');assert.equal(tool.asked,true);assert.equal(tool.evidence.outcome,'succeeded');assert.ok([...audit.values()].includes('applied'));pass('native permission round trip through approval engine (in-memory audit fixture)');
 stage='interrupt';audit.clear();active=task(session,'Use the shell tool to execute exactly: sleep 30 . Do not use any other tool.');await adapter.submit(active);
 const stop=await waitFor(active,'interrupt');assert.equal(stop.asked,true);assert.equal(stop.interrupted,true);assert.equal(stop.evidence.outcome,'cancelled');pass('active interrupt and verified cancellation');
}catch(error){
 console.error('FAIL stage='+stage+(error instanceof ApiError?' HTTP '+error.status+' '+error.method+' '+error.path.replace(/(?:ses|msg|per)_[A-Za-z0-9_-]+/g,'[id]'):' '+(error instanceof Error?error.name:'unknown')));process.exitCode=1;
}
