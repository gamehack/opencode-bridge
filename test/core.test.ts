import test from 'node:test';
import assert from 'node:assert/strict';
import { frames, eventStream, watch } from '../src/sse.ts';
import { Worker, MODEL } from '../src/state.ts';
import type { Task, Store, Status, Reason, Evidence, Execution } from '../src/state.ts';
import { SupabaseStore } from '../src/store.ts';
const encode = new TextEncoder();
async function* bytes(text: string) { for (const b of encode.encode(text)) yield Uint8Array.of(b); }
async function collect(input: string, limit?: number) { const output = []; for await (const f of frames(bytes(input),limit)) output.push(f); return output; }
const id = '11111111-1111-4111-8111-111111111111', worker = '22222222-2222-4222-8222-222222222222';
const task: Task = { id, host:'sv',worker, session:'ses_abc',message:'msg_'+id.replaceAll('-',''),directory:'/tmp/test',text:'echo test',status:'claimed' };
const evidence: Evidence = { session:task.session,message:task.message,model:MODEL,outcome:'succeeded' };
function fixture(status: Status = 'queued') {
  let row = { ...task,status }; let sent = 0; let proof = { ...evidence }; let submitError = false; let lost = false;
  const store: Store = {
    async claim() { if (row.status!=='queued') return null; row.status='claimed'; return {...row}; },
    async active() { return ['claimed','dispatching','running'].includes(row.status)?[{...row}]:[]; },
    async reap() { return 0; },
    async renew() { return !lost; },
    async move(t,next) { if (lost || row.status!==t.status) return false; row.status=next; return true; }
  };
  const execution: Execution = { async submit() { sent++; if(submitError) throw new Error('uncertain'); },async inspect(){return proof;} };
  return { worker:new Worker(store,execution),store,execution,status:()=>row.status,sent:()=>sent,setProof:(e:Evidence)=>{proof=e;},error:()=>{submitError=true;},lose:()=>{lost=true;} };
}
test('SSE handles UTF-8, split CRLF, multiline data, comments and incomplete EOF',async()=>{
  assert.deepEqual(await collect(': heartbeat\r\nevent: change\r\ndata: 中文\r\ndata: 2\r\n\r\ndata: incomplete'),[{event:'change',data:'中文\n2'}]);
});
test('SSE accepts lone CR and empty data',async()=>{assert.deepEqual(await collect('data:\r\r'),[{event:'message',data:''}]);});
test('SSE bounds frame size',async()=>{await assert.rejects(collect('data: '+ 'x'.repeat(32)+'\n\n',20),/too large/);});
test('SSE rejects invalid origin',()=>{assert.throws(()=>eventStream('http://example.com:4097','secret'));});
test('SSE reconnects without replay and aborts',async()=>{
  let connections=0,wakes=0;const stop=new AbortController();
  await watch(async()=>{connections++;return new Response('data: {}\n\n',{headers:{'content-type':'text/event-stream'}});},()=>{wakes++;if(connections===2)stop.abort();},stop.signal,{idleMs:100,minMs:1,maxMs:2});
  assert.equal(connections,2);assert.ok(wakes>=3);
});
test('submit acceptance is not completion',async()=>{const f=fixture(); await f.worker.tick();assert.equal(f.status(),'running');assert.equal(f.sent(),1);await f.worker.tick();assert.equal(f.status(),'succeeded');assert.equal(f.sent(),1);});
test('ambiguous submit quarantines and does not replay',async()=>{const f=fixture();f.error();await f.worker.tick();await f.worker.tick();assert.equal(f.status(),'needs_reconciliation');assert.equal(f.sent(),1);});
test('crashed dispatch quarantines without replay',async()=>{const f=fixture('dispatching');await f.worker.tick();assert.equal(f.status(),'needs_reconciliation');assert.equal(f.sent(),0);});
test('wrong message, session or model cannot complete',async()=>{for(const patch of [{message:'msg_other'},{session:'ses_other'},{model:'paid/model'}]){const f=fixture('running');f.setProof({...evidence,...patch});await f.worker.tick();assert.equal(f.status(),'needs_reconciliation');}});
test('pending stays running; verified failure and cancellation terminate',async()=>{for(const outcome of ['pending','failed','cancelled','unknown'] as const){const f=fixture('running');f.setProof({...evidence,outcome});await f.worker.tick();assert.equal(f.status(),outcome==='pending'?'running':outcome==='unknown'?'needs_reconciliation':outcome);}});
test('lost lease blocks dispatch and reconciliation',async()=>{const f=fixture();f.lose();await f.worker.tick();assert.equal(f.sent(),0);const g=fixture('running');g.lose();await g.worker.tick();assert.equal(g.status(),'running');});
test('concurrent wakeups never dispatch twice',async()=>{const f=fixture();await Promise.all(Array.from({length:20},()=>f.worker.tick()));assert.equal(f.sent(),1);});
test('transient read error does not replay or terminalize task',async()=>{const f=fixture('running');f.execution.inspect=async()=>{throw new Error('network');};await f.worker.tick();assert.equal(f.status(),'running');assert.equal(f.sent(),0);});
function rpc(result:unknown,status=200) {const calls: {url:string,body:Record<string,unknown>}[]=[];const fetcher:typeof fetch=async(url,init)=>{calls.push({url:String(url),body:JSON.parse(String(init?.body))});return Response.json(result,{status});};return {calls,store:new SupabaseStore('https://test.supabase.co','test-key','sv',worker,fetcher)};}
test('store scopes claim and CAS transitions to worker and host',async()=>{const a=rpc(task);assert.deepEqual(await a.store.claim(),task);assert.deepEqual(a.calls[0].body,{p_host:'sv',p_worker:worker});const b=rpc(true);assert.equal(await b.store.move(task,'dispatching'),true);assert.deepEqual(b.calls[0].body,{p_host:'sv',p_worker:worker,p_id:id,p_expected:'claimed',p_next:'dispatching',p_reason:null,p_final_message:null});});
test('store rejects wrong host, malformed task and nonboolean acknowledgement',async()=>{await assert.rejects(rpc({...task,host:'other'}).store.claim());await assert.rejects(rpc({...task,message:'msg_other'}).store.claim());await assert.rejects(rpc('true').store.renew(task));});
test('store network error does not automatically retry or expose body',async()=>{const a=rpc({secret:'not-for-logs'},503);await assert.rejects(a.store.claim(),{message:'Store RPC claim: HTTP 503'});assert.equal(a.calls.length,1);});
test('store handles empty claim and reaping',async()=>{assert.equal(await rpc(null).store.claim(),null);assert.equal(await rpc(2).store.reap(),2);await assert.rejects(rpc(-1).store.reap());});

test('runner polls despite SSE outage and stops cleanly',async()=>{
  const {run}=await import('../src/runner.ts'); const stop=new AbortController(); let ticks=0,opens=0;
  await run({async tick(){ticks++; if(ticks===3)stop.abort();}},async()=>{opens++;throw new Error('SSE unavailable');},stop.signal,5);
  assert.ok(opens>=1);assert.equal(ticks,3);
});
