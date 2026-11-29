import test from 'node:test';
import assert from 'node:assert/strict';
import { checkLive } from '../src/main.ts';
test('live preflight checks version and approved provider/model before start',async()=>{
 const calls:string[]=[];
 await checkLive({nativeUrl:'http://127.0.0.1:49374',nativePassword:'test-only'},()=>({
  async health(){calls.push('health');return {};},
  async checkDefaultModel(){calls.push('provider-model');return {};}
 }));
 assert.deepEqual(calls,['health','provider-model']);
});
test('live preflight fails closed when provider/model is not available',async()=>{
 await assert.rejects(checkLive({nativeUrl:'http://127.0.0.1:49374',nativePassword:'test-only'},()=>({
  async health(){return {};},
  async checkDefaultModel(){throw new Error('Approved provider unavailable');}
 })),/Approved provider unavailable/);
});
