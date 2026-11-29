import test from 'node:test';
import assert from 'node:assert/strict';
import { collectTurn } from '../src/pagination.ts';
import { OpenCodeClient } from '../src/client.ts';
const user={id:'msg_target',type:'user'};
const rows=(start:number,n:number)=>Array.from({length:n},(_,i)=>({id:'msg_'+(start+i),type:'assistant'}));
const p=(data:unknown[],next?:string,previous?:string)=>({data,cursor:{next,previous}});
test('long turn spans 3 pages and rechecks head',async()=>{
 const a=p(rows(0,100),'a','head-prev'), b=p(rows(100,100),'b','back'), c=p([...rows(200,50),user],'older','back'); const seen:unknown[]=[];
 const r=await collectTurn(async cursor=>{seen.push(cursor);return cursor==='a'?b:cursor==='b'?c:a;},user.id);
 assert.equal(r?.length,251);assert.deepEqual(seen,[undefined,'a','b',undefined]);
});
test('head page may include an opaque previous cursor',async()=>{const r=await collectTurn(async()=>p([user],undefined,'server-always-populated-previous'),user.id);assert.deepEqual(r,[user]);});
test('cursor cycle, duplicate message, cap and malformed page fail closed',async()=>{
 assert.equal(await collectTurn(async()=>p(rows(0,1),'a'),user.id),null);
 assert.equal(await collectTurn(async c=>c?p(rows(1,1),'a'):p(rows(0,1),'a'),user.id),null);
 assert.equal(await collectTurn(async()=>p(rows(0,1),'a'),user.id,1),null);
 await assert.rejects(collectTurn(async()=>({data:[],cursor:{next:123}}),user.id),/cursor/);
});
test('head mutation is retryable rather than a false terminal outcome',async()=>{
 let n=0;await assert.rejects(collectTurn(async c=>c?p([user]):p(rows(n++?5:0,1),'a'),user.id),/head changed/);
});
test('no user and complete history can proceed to inbox check',async()=>{assert.deepEqual(await collectTurn(async()=>p(rows(0,2)),user.id),rows(0,2));});
test('HTTP cursor request does not combine order and cursor',async()=>{
 const urls:URL[]=[];const c=new OpenCodeClient('http://127.0.0.1:4097','fake',async u=>{urls.push(new URL(String(u)));return Response.json({data:[]});});
 await c.messages('ses_test');await c.messages('ses_test','a+b/&');assert.equal(urls[0].searchParams.get('order'),'desc');assert.equal(urls[1].searchParams.get('order'),null);assert.equal(urls[1].searchParams.get('cursor'),'a+b/&');
});
