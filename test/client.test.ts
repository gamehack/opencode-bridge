import test from 'node:test';
import assert from 'node:assert/strict';
import { OpenCodeClient, ApiError } from '../src/client.ts';
const free = {providerID:'opencode',modelID:'hy4-flash-free',enabled:true,status:'active',cost:{input:0,output:0}};
const provider = {id:'opencode',activation:'enabled',package:'@opencode/ai/providers/openai-compatible'};
function fixture(overrides: Record<string, unknown> = {}, modelRef='opencode/hy4-flash-free') {
  const calls: {path:string,search:string,method:string,body:unknown,auth:unknown}[] = [];
  const responses: Record<string, unknown> = {'/api/info':{version:'2.0.32'},'/api/provider':{data:[provider]},'/api/model/default':free,'/api/session':{data:{id:'ses_test',location:{directory:'/tmp/test'}}},'/api/session/ses_test/model':{},'/api/session/ses_test':{data:{id:'ses_test',location:{directory:'/tmp/test'},model:{providerID:'opencode',modelID:'hy4-flash-free'}}},'/api/session/ses_test/prompt':{data:{id:'msg_test'}},...overrides};
  const mock: typeof fetch = async (url, init) => {
    const {pathname:path, search} = new URL(String(url));
    calls.push({path,search,method:init?.method ?? 'GET',body:init?.body ? JSON.parse(String(init.body)):null,auth:(init?.headers as Record<string,string>).authorization});
    const configured = responses[path];
    const value = typeof configured === 'function' ? configured() : configured;
    return value === undefined ? new Response(null,{status:404}) : Response.json(value);
  };
  return {client:new OpenCodeClient('http://127.0.0.1:4097','test-only',mock,modelRef,modelRef!=='opencode/hy4-flash-free'),calls};
}
test('rejects non-loopback and URL credentials',()=>{
  for (const url of ['https://127.0.0.1:4097','http://localhost:4097','http://example.com:4097','http://user@127.0.0.1:4097','http://127.0.0.1:4097/path']) assert.throws(()=>new OpenCodeClient(url,'x'));
});
test('checks version, authenticated provider availability and zero-cost model', async()=>{
  const {client,calls}=fixture(); await client.health(); await client.checkDefaultModel(); assert.equal(calls[0].auth,'Basic '+Buffer.from('opencode:test-only').toString('base64')); assert.ok(calls.some(c=>c.path==='/api/provider'));
});
test('rejects missing or disabled provider before accepting a visible model',async()=>{
  await assert.rejects(fixture({'/api/provider':{data:[]}}).client.checkDefaultModel(),/provider unavailable/);
  await assert.rejects(fixture({'/api/provider':{data:[{...provider,activation:'disabled'}]}}).client.checkDefaultModel(),/provider unavailable/);
});
test('rejects unsupported version',async()=>{await assert.rejects(fixture({'/api/info':{version:'1.0'}}).client.health(),/Unsupported/);});
test('rejects paid or inactive model',async()=>{
  for(const model of [{...free,cost:{input:1}}, {...free,enabled:false}, {...free,modelID:'paid'}]) await assert.rejects(fixture({'/api/model/default':model}).client.checkDefaultModel(),/unavailable/);
});
test('sets the V2 create location in the request body before binding the model',async()=>{
  const {client,calls}=fixture();
  assert.equal((await client.createSession('/tmp/test')).id,'ses_test');
  assert.deepEqual(calls.filter(c=>c.method==='POST').map(({path,body})=>({path,body})),[
    {path:'/api/session',body:{location:{directory:'/tmp/test'}}},
    {path:'/api/session/ses_test/model',body:{model:{providerID:'opencode',id:'hy4-flash-free'}}},
  ]);
  const mismatch=fixture();
  await assert.rejects(mismatch.client.createSession('/tmp/other'),/directory mismatch/);
  assert.equal(mismatch.calls.filter(c=>c.method==='POST').length,1);
});
test('waits for the scoped provider before performing a single session create',async()=>{
  const {client,calls}=fixture({'/api/provider':()=>({data:calls.filter(c=>c.path==='/api/provider').length === 1 ? [] : [provider]})});
  assert.equal((await client.createSession('/tmp/test')).id,'ses_test');
  const checks=calls.filter(c=>c.path==='/api/provider');
  assert.equal(checks.length,2);
  for(const check of checks) assert.equal(check.search,'?location%5Bdirectory%5D=%2Ftmp%2Ftest');
  assert.equal(calls.filter(c=>c.path==='/api/session'&&c.method==='POST').length,1);
});
test('queues prompt exactly once only with verified model and provider',async()=>{
  const {client,calls}=fixture(); await client.prompt('ses_test','msg_test','hello');
  assert.deepEqual(calls.filter(c=>c.method==='POST').map(c=>c.body),[{id:'msg_test',text:'hello'}]);
});
test('unknown session model blocks dispatch',async()=>{
  const {client,calls}=fixture({'/api/session/ses_test':{data:{location:{directory:'/tmp/test'}}}}); await assert.rejects(client.prompt('ses_test','msg_test','hello')); assert.equal(calls.filter(c=>c.method==='POST').length,0);
});
test('404 is surfaced, not retried or counted as approval',async()=>{
  const {client,calls}=fixture(); await assert.rejects(client.replyPermission('ses_test','per_test','always'),(e:unknown)=>e instanceof ApiError && e.status===404); assert.equal(calls.length,1);
});
test('invalid identifiers cannot inject routes',async()=>{await assert.rejects(async()=>fixture().client.messages('ses_x/../other'),/Invalid identifier/);});
test('accepts V2 zero-cost tier array and rejects unknown or paid tiers',async()=>{
  await fixture({'/api/model/default':{data:{...free,cost:[{input:0,output:0,cache:{read:0,write:0}}]}}}).client.checkDefaultModel();
  for(const cost of [[],0,null,[{}],[{input:0,output:0},{input:0,output:1}],[{input:0,output:'0'}]]) await assert.rejects(fixture({'/api/model/default':{...free,cost}}).client.checkDefaultModel(),/unavailable/);
});

test('supports an explicit test-only custom provider reference without changing production default',async()=>{
 assert.throws(()=>new OpenCodeClient('http://127.0.0.1:4097','test-only',fetch,'bridge-ci/hy4-flash-free'),/Non-production/);
 const custom={...free,providerID:'bridge-ci'};
 const {client}=fixture({'/api/provider':{data:[{id:'bridge-ci',activation:'enabled',package:'@opencode/ai/providers/openai-compatible'}]},'/api/model/default':custom},'bridge-ci/hy4-flash-free');
 await client.checkDefaultModel();
});
