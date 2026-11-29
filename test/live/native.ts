import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { realpathSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { OpenCodeClient, ApiError } from '../../src/client.ts';
import { ExecutionAdapter, list } from '../../src/execution.ts';
import { Approvals } from '../../src/approval.ts';
import type { ApprovalStore } from '../../src/approval.ts';
import type { Task } from '../../src/state.ts';

const directory=realpathSync(process.env.LIVE_WORKSPACE ?? '/nonexistent');
assert.equal(readFileSync(directory+'/.bridge-live-fixture','utf8').trim(),'disposable-opencode-bridge');
assert.notEqual(process.getuid?.(),0,'Do not run this fixture as root');
const url=process.env.LIVE_URL ?? '';
const password=readFileSync(process.env.LIVE_PASSWORD_FILE ?? '/nonexistent','utf8').trim();
const modelRef=process.env.LIVE_MODEL_REF ?? 'opencode/hy4-flash-free';
const client=new OpenCodeClient(url,password,fetch,modelRef,process.env.LIVE_PROVIDER_MODE==='stub');
const adapter=new ExecutionAdapter(client,modelRef);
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
async function safeGet(path:string):Promise<{status:number;value:any}>{
 try{
  const response=await fetch(new URL(path,url),{redirect:'error',signal:AbortSignal.timeout(5000),headers:{authorization:'Basic '+Buffer.from('opencode:'+password).toString('base64'),accept:'application/json'}});
  let value:any=null;try{value=await response.json();}catch{}
  return {status:response.status,value};
 }catch{return {status:0,value:null};}
}
async function diagnostics(t?:Task){
 const provider=await safeGet('/api/provider?'+new URLSearchParams({'location[directory]':directory}));
 const model=await safeGet('/api/model/default?'+new URLSearchParams({'location[directory]':directory}));
 const session=t?'/api/session/'+t.session:'';
 const [messages,inbox,permissions]=t?await Promise.all([
  safeGet(session+'/message?order=desc&limit=100'),safeGet(session+'/inbox'),safeGet(session+'/permission')
 ]):[{status:0,value:null},{status:0,value:null},{status:0,value:null}];
 const rows=Array.isArray(messages.value?.data)?messages.value.data:[];
 console.log('DIAG '+JSON.stringify({
  providers:(provider.value?.data??[]).map((p:any)=>({id:p.id,activation:p.activation,package:p.package})),
  providerStatus:provider.status,modelStatus:model.status,
  model:model.value?.data?{providerID:model.value.data.providerID,modelID:model.value.data.modelID,status:model.value.data.status,enabled:model.value.data.enabled,costShape:Array.isArray(model.value.data.cost)?'tiers':typeof model.value.data.cost}:null,
  messages:rows.map((m:any)=>({type:m.type,finish:m.finish,idleOutcome:m.outcome,errorType:m.error?.type,errorStatus:m.error?.status,modelProvider:m.model?.providerID,modelID:m.model?.modelID??m.model?.id,toolStates:Array.isArray(m.content)?m.content.filter((p:any)=>p?.type==='tool').map((p:any)=>({name:p.name,status:p.state?.status})):[]})),
  inboxCount:Array.isArray(inbox.value?.data)?inbox.value.data.length:null,
  permissionCount:Array.isArray(permissions.value?.data)?permissions.value.data.length:null,
  permissionActions:(permissions.value?.data??[]).map((p:any)=>({action:p.action,resourceCount:Array.isArray(p.resources)?p.resources.length:0,sourceType:p.source?.type}))
 }));
}
async function waitFor(t:Task, mode:'text'|'permission'|'interrupt') {
 const deadline=Date.now()+30000;
 let asked=false, interrupted=false;
 while(Date.now()<deadline){
  const snap=await adapter.snapshot(t);
  if(snap.evidence.outcome==='unknown'){await sleep(250);continue;}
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
  await sleep(250);
 }
 throw new Error('Live timeout');
}
function task(session:string,text:string):Task{const id=randomUUID();return {id,host:'ci-live',worker:randomUUID(),session,message:'msg_'+id.replaceAll('-',''),directory,text,status:'running'};}
try{
 await client.health();pass('native version');
 stage='provider_readiness';
 await client.checkDefaultModel(directory);await client.checkDefaultModel();pass('approved model and provider loaded');
 stage='create_session';const session=await adapter.create(directory);pass('session model and location');
 stage='first_prompt';active=task(session,'Reply with exactly QJAI_LIVE_OK. Do not use tools.');await adapter.submit(active);
 const first=await waitFor(active,'text');assert.equal(first.evidence.outcome,'succeeded');assert.match(first.evidence.finalMessage??'',/QJAI_LIVE_OK/);pass('native prompt and correlated completion');
 stage='second_prompt';active=task(session,'Repeat the exact marker from my prior message. Do not use tools.');await adapter.submit(active);
 const second=await waitFor(active,'text');assert.equal(second.evidence.outcome,'succeeded');assert.match(second.evidence.finalMessage??'',/QJAI_LIVE_OK/);pass('multi-turn');
 stage='approval';audit.clear();active=task(session,'Use the shell tool to run exactly: echo QJAI_LIVE_TOOL . Then report the result. Do not use any other tool.');await adapter.submit(active);
 const tool=await waitFor(active,'permission');assert.equal(tool.asked,true);assert.equal(tool.evidence.outcome,'succeeded');assert.ok([...audit.values()].includes('applied'));pass('native permission round trip through approval engine (in-memory audit fixture)');
 stage='interrupt';audit.clear();active=task(session,'Use the shell tool to execute exactly: sleep 30 . Do not use any other tool.');await adapter.submit(active);
 const stop=await waitFor(active,'interrupt');assert.equal(stop.asked,true);assert.equal(stop.interrupted,true);assert.equal(stop.evidence.outcome,'cancelled');pass('active interrupt and verified cancellation');
}catch(error){
 console.error('FAIL stage='+stage+(error instanceof ApiError?' HTTP '+error.status+' '+error.method+' '+error.path.replace(/(?:ses|msg|per)_[A-Za-z0-9_-]+/g,'[id]'):' '+(error instanceof Error?error.name:'unknown')));
 await diagnostics(active).catch(()=>{});
 process.exitCode=1;
}
