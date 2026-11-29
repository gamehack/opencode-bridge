import test from 'node:test';
import assert from 'node:assert/strict';
import {ExecutionAdapter} from '../src/execution.ts';
import type {Row} from '../src/execution.ts';
import {Approvals} from '../src/approval.ts';
import type {ApprovalStore} from '../src/approval.ts';
import {Protocol,decode} from '../src/protocol.ts';
import type {Command,CommandStore} from '../src/protocol.ts';
import {ControlStore} from '../src/control-store.ts';
import {ApiError,ModelReadinessError,SessionCreateError} from '../src/client.ts';
import {StoreHttpError} from '../src/store.ts';
import type {Task} from '../src/state.ts';
const id='11111111-1111-4111-8111-111111111111',worker='22222222-2222-4222-8222-222222222222',session='33333333-3333-4333-8333-333333333333';
const task:Task={id,worker,host:'sv',session:'ses_test',message:'msg_'+id.replaceAll('-',''),directory:'/tmp/test',text:'echo test',status:'running'};
const model={providerID:'opencode',id:'hy4-flash-free'}, user={type:'user',id:task.message,text:task.text};
const assistant={type:'assistant',id:'msg_assistant',model,content:[{type:'tool',id:'tool1',state:{status:'running'}},{type:'text',text:'done'},{type:'reasoning',text:'not persisted'}],finish:'stop'};
const permission={id:'per_test',sessionID:task.session,action:'shell',resources:['echo test'],source:{type:'tool',messageID:assistant.id,id:'tool1'}};
function fixture(){
 let messages:Row[]=[assistant,user],inbox:Row[]=[],permissions:Row[]=[permission],state:Row={id:task.session,location:{directory:task.directory},model};let replies=0,interrupts=0,submits=0,replyError=false,permit=true;
 const calls:string[]=[];const audit=new Map<string,string>();
 const native={async health(){return {version:'2.0.32'};},async checkDefaultModel(){return model;},async createSession(){return state;},async getSession(){return state;},async prompt(){submits++;return {data:{id:task.message,type:'user'}};},async messages(){return {data:messages,cursor:{}};},async inbox(){return {data:inbox};},async permissions(){return {data:permissions};},async interrupt(){interrupts++;return {interrupted:true};},async replyPermission(){replies++;calls.push('reply');if(replyError)throw new Error('network');return null;}};
 const approvalStore:ApprovalStore={async begin(_t,a){calls.push('begin');if(audit.has(a.request))return false;audit.set(a.request,'intent');return true;},async guard(){calls.push('guard');return permit;},async finish(_t,a,outcome){calls.push(outcome);audit.set(a.request,outcome);}};
 const adapter=new ExecutionAdapter(native),approvals=new Approvals(adapter,approvalStore,true);
 return {adapter,approvals,native,approvalStore,calls,audit,replies:()=>replies,interrupts:()=>interrupts,submits:()=>submits,setMessages:(x:Row[])=>{messages=x;},setInbox:(x:Row[])=>{inbox=x;},setPermissions:(x:Row[])=>{permissions=x;},setState:(x:Row)=>{state=x;},failReply:()=>{replyError=true;},loseLease:()=>{permit=false;}};
}
test('exact prompt acknowledgement and no duplicate submission',async()=>{const f=fixture();await f.adapter.submit(task);assert.equal(f.submits(),1);f.native.prompt=async()=>({data:{id:'msg_wrong',type:'user'}});await assert.rejects(f.adapter.submit(task),/acceptance/);});
test('session directory and model mismatch blocks submission',async()=>{const f=fixture();f.setState({id:task.session,location:{directory:'/other'},model});await assert.rejects(f.adapter.submit(task),/binding/);assert.equal(f.submits(),0);});
test('newest page exact turn and idle success yields only bounded assistant text',async()=>{const f=fixture();f.setMessages([{type:'idle',id:'msg_idle',outcome:'succeeded'},assistant,user]);const e=await f.adapter.inspect(task);assert.equal(e.outcome,'succeeded');assert.equal(e.finalMessage,'done');});
test('later prompt or paid model or historical idle prevents false success',async()=>{for(const m of [[{type:'idle',id:'msg_idle',outcome:'succeeded'},assistant,{type:'user',id:'msg_foreign'},user],[{type:'idle',id:'msg_idle',outcome:'succeeded'},{...assistant,model:{providerID:'paid',id:'paid'}},user],[{type:'idle',id:'msg_idle',outcome:'succeeded'},user]]){const f=fixture();f.setMessages(m);assert.equal((await f.adapter.inspect(task)).outcome,'unknown');}});
test('inbox pending before delivery',async()=>{const f=fixture();f.setMessages([]);f.setInbox([{...user,sessionID:task.session}]);assert.equal((await f.adapter.inspect(task)).outcome,'pending');});
test('interrupt acknowledgement is not final cancellation',async()=>{const f=fixture();assert.equal(await f.adapter.interrupt(task),true);assert.equal(f.interrupts(),1);assert.equal((await f.adapter.inspect(task)).outcome,'pending');f.setMessages([{type:'idle',id:'msg_idle',outcome:'interrupted'},assistant,user]);assert.equal((await f.adapter.inspect(task)).outcome,'cancelled');assert.equal(await f.adapter.interrupt(task),false);});
test('automatic permission persists intent before one reply and never replays',async()=>{const f=fixture();await f.approvals.sweep(task);await f.approvals.sweep(task);assert.equal(f.replies(),1);assert.deepEqual(f.calls,['begin','guard','reply','applied','begin']);});
test('unknown, foreign, stale, user forms and orphaned requests are not auto-approved',async()=>{const f=fixture();f.setPermissions([{...permission,sessionID:'ses_other'},{...permission,action:'form'},{...permission,source:{type:'tool',messageID:'msg_old',id:'tool1'}},{...permission,source:undefined}]);await f.approvals.sweep(task);assert.equal(f.replies(),0);assert.deepEqual(f.calls,[]);});
test('lost lease blocks reply even after intent',async()=>{const f=fixture();f.loseLease();assert.equal(await f.approvals.decide(task,'per_test','once','auto'),'blocked');assert.equal(f.replies(),0);assert.equal(f.audit.get('per_test'),'stale');});
test('ambiguous permission reply is recorded once and not replayed',async()=>{const f=fixture();f.failReply();assert.equal(await f.approvals.decide(task,'per_test','once','auto'),'uncertain');await f.approvals.sweep(task);assert.equal(f.replies(),1);assert.equal(f.audit.get('per_test'),'uncertain');});
test('scope changed between approval intent and reply',async()=>{const f=fixture();const original=f.approvalStore.begin;f.approvalStore.begin=async(...a)=>{const ok=await original(...a);f.setPermissions([{...permission,resources:['different']}]);return ok;};assert.equal(await f.approvals.decide(task,'per_test','once','auto'),'blocked');assert.equal(f.replies(),0);});
const base={id,host:'sv',worker};
const command=(type:string,payload:Row)=>decode({...base,type,payload});
test('five command types decode and reject model overrides or permanent grants',()=>{assert.equal(command('health_check',{}).type,'health_check');assert.equal(command('create_session',{directory:'/tmp/test'}).type,'create_session');assert.equal(command('start_turn',{session,text:'hello'}).type,'start_turn');assert.equal(command('interrupt_turn',{session,target:id}).type,'interrupt_turn');assert.equal(command('approval_decision',{session,target:id,request:'per_test',decision:'once'}).type,'approval_decision');assert.throws(()=>command('start_turn',{session,text:'hello',model:'paid'}));assert.throws(()=>command('approval_decision',{session,target:id,request:'per_test',decision:'always'}));assert.throws(()=>command('create_session',{directory:'relative'}));});
function protocolFixture(c:Command){const f=fixture();let current:Command|null=c;let target:Task|null=task;let begin=true;const results:unknown[]=[];const store:CommandStore={async claimControl(){const out=current;current=null;return out;},async beginControl(){return begin;},async finishControl(_c,status,result){results.push({status,result});},async register(_c,native){results.push({native});},async enqueue(_c){results.push({accepted:true});},async target(){return target;}};return {...f,store,protocol:new Protocol(store,f.adapter,f.approvals),results,noTarget:()=>{target=null;},lose:()=>{begin=false;}};}
test('health and session registration dispatch',async()=>{const h=protocolFixture(command('health_check',{}));assert.equal(await h.protocol.tick(),true);assert.deepEqual(h.results,[{status:'succeeded',result:{healthy:true}}]);const c=protocolFixture(command('create_session',{directory:task.directory}));await c.protocol.tick();assert.deepEqual(c.results,[{native:task.session}]);});
test('start turn enqueues only and does not call native prompt directly',async()=>{const f=protocolFixture(command('start_turn',{session,text:'hello'}));await f.protocol.tick();assert.deepEqual(f.results,[{accepted:true}]);assert.equal(f.submits(),0);});
test('interrupt needs exact active target',async()=>{const f=protocolFixture(command('interrupt_turn',{session,target:id}));f.noTarget();await f.protocol.tick();assert.equal(f.interrupts(),0);assert.deepEqual(f.results,[{status:'failed',result:{reason:'target_not_active'}}]);const g=protocolFixture(command('interrupt_turn',{session,target:id}));await g.protocol.tick();assert.deepEqual(g.results,[{status:'succeeded',result:{interrupt_accepted:true}}]);});
test('explicit approval and failed control claim',async()=>{const f=protocolFixture(command('approval_decision',{session,target:id,request:'per_test',decision:'once'}));await f.protocol.tick();assert.deepEqual(f.results,[{status:'succeeded',result:{approval:'applied'}}]);const g=protocolFixture(command('create_session',{directory:task.directory}));g.lose();await g.protocol.tick();assert.deepEqual(g.results,[]);});
test('create session error quarantines control instead of replaying',async()=>{const f=protocolFixture(command('create_session',{directory:task.directory}));let called=0;f.native.createSession=async()=>{called++;throw new Error('timeout');};await f.protocol.tick();await f.protocol.tick();assert.equal(called,1);assert.deepEqual(f.results,[{status:'needs_reconciliation',result:{reason:'operation_uncertain',stage:'control_dispatch'}}]);});
test('control store RPC binds host worker target and validates acknowledgement',async()=>{const requests:Row[]=[];let response:unknown={...base,type:'health_check',payload:{}};const fetcher:typeof fetch=async(_url,init)=>{requests.push(JSON.parse(String(init?.body)));return Response.json(response);};const s=new ControlStore('https://test.supabase.co','test-key','sv',worker,fetcher);const c=await s.claimControl();assert.ok(c);response=true;await s.beginControl(c);assert.deepEqual(requests,[{p_host:'sv',p_worker:worker},{p_host:'sv',p_worker:worker,p_id:id}]);response={...base,host:'other',type:'health_check',payload:{}};await assert.rejects(s.claimControl(),/scope/);});

test('create preflight failure is distinguished from native mutation and RPC uncertainty',async()=>{
  const cases=[
    {error:new SessionCreateError('native_preflight',new ModelReadinessError('provider')),stage:'native_preflight',check:'provider',status:'failed',reason:'native_preflight_failed'},
    {error:new SessionCreateError('native_model_bind',new ApiError(503,'POST','/api/session/ses_private/model')),stage:'native_model_bind',http_status:503,status:'needs_reconciliation',reason:'operation_uncertain'},
    {error:new StoreHttpError(409),stage:'session_registration',http_status:409,status:'needs_reconciliation',reason:'operation_uncertain'},
  ];
  for(const {error,status,reason,...detail} of cases){
    const f=protocolFixture(command('create_session',{directory:task.directory}));
    if(error instanceof StoreHttpError) f.store.register=async()=>{throw error;};
    else f.native.createSession=async()=>{throw error;};
    await f.protocol.tick();
    assert.deepEqual(f.results,[{status,result:{reason,...detail}}]);
  }
});
