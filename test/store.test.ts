import test from 'node:test';
import assert from 'node:assert/strict';
import { SupabaseStore } from '../src/store.ts';

const worker='123e4567-e89b-12d3-a456-426614174000';
const url='https://test.supabase.co';

async function capture(key:string){
 let headers:Headers|undefined;
 const request=(async(_input:RequestInfo|URL,init?:RequestInit)=>{
  headers=new Headers(init?.headers);
  return {ok:true,status:200,json:async()=>null} as Response;
 }) as typeof fetch;
 const store=new SupabaseStore(url,key,'sv',worker,request);
 await store.claim();
 return headers!;
}

test('legacy service-role JWT uses apikey and Authorization bearer',async()=>{
 const key='header.payload.signature';
 const h=await capture(key);
 assert.equal(h.get('apikey'),key);
 assert.equal(h.get('authorization'),'Bearer '+key);
});

test('opaque Supabase secret key uses apikey only',async()=>{
 const key=['sb','secret','fixture'].join('_');
 const h=await capture(key);
 assert.equal(h.get('apikey'),key);
 assert.equal(h.get('authorization'),null);
});
