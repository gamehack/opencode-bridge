import test from 'node:test';
import assert from 'node:assert/strict';
import { realtime } from '../src/realtime.ts';
import { readConfig } from '../src/main.ts';
const topic='realtime:opencode-wake-sv';
class Fake extends EventTarget {
 readyState=1; sent:unknown[][]=[]; closed=false; constructor(){super();queueMicrotask(()=>this.dispatchEvent(new Event('open')));}
 send(s:string){const f=JSON.parse(s);this.sent.push(f);if(f[3]==='phx_join')queueMicrotask(()=>this.emit(['1','1',topic,'phx_reply',{status:'ok',response:{postgres_changes:[{schema:'coord',table:'opencode_wake',filter:'host=eq.sv'}]}}]));}
 emit(f:unknown){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(f)}));}
 close(){this.closed=true;}
}
const opts={joinMs:100,heartbeatMs:20,retryMs:2,maxRetryMs:5};
test('Realtime joins scoped metadata channel, wakes only matching host and aborts',async()=>{
 const stop=new AbortController();let count=0;const f=new Fake();const run=realtime('https://test.supabase.co','fake','sv',()=>f,opts);
 await run(()=>{count++;if(count===1)queueMicrotask(()=>{for(const host of ['other','sv'])f.emit(['1',null,topic,'postgres_changes',{data:{schema:'coord',table:'opencode_wake',record:{host}}}]);});if(count===2)stop.abort();},stop.signal);
 assert.equal(count,2);assert.equal(f.closed,true);assert.equal((f.sent[0][4] as any).config.postgres_changes[0].filter,'host=eq.sv');
});
test('Realtime reconnects on missing heartbeat acknowledgement',async()=>{
 const stop=new AbortController();let sockets=0;const all:Fake[]=[];const run=realtime('https://test.supabase.co','fake','sv',()=>{sockets++;const f=new Fake();all.push(f);return f;},opts);
 await run(()=>{if(sockets===2)stop.abort();},stop.signal);assert.equal(sockets,2);assert.ok(all.every(f=>f.closed));assert.ok(all[0].sent.some(f=>f[3]==='heartbeat'));
});
test('opaque Supabase secret uses apikey query without JWT access_token',async()=>{\n const stop=new AbortController();const f=new Fake();let socketUrl='';const key=['sb','secret','fixture'].join('_');const run=realtime('https://test.supabase.co',key,'sv',u=>{socketUrl=u;return f;},opts);await run(()=>stop.abort(),stop.signal);const payload=f.sent[0][4] as Record<string,unknown>;assert.equal(new URL(socketUrl).searchParams.get('apikey'),key);assert.equal('access_token' in payload,false);\n});\ntest('legacy JWT is included as access_token',async()=>{\n const stop=new AbortController();const f=new Fake();const key='header.payload.signature';const run=realtime('https://test.supabase.co',key,'sv',()=>f,opts);await run(()=>stop.abort(),stop.signal);assert.equal((f.sent[0][4] as any).access_token,key);\n});\ntest('unsafe Realtime URL rejected',()=>assert.throws(()=>realtime('http://test.supabase.co','fake','sv')));
const env={SUPABASE_URL:'https://test.supabase.co',OPENCODE_URL:'http://127.0.0.1:4097',BRIDGE_HOST_ID:'sv',BRIDGE_AUTO_APPROVE:'true',BRIDGE_REALTIME:'true',CREDENTIALS_DIRECTORY:'/test/creds'};
test('config reads only credential files and rejects insecure endpoints',()=>{
 const seen:string[]=[];const c=readConfig(env,p=>{seen.push(p);return 'a.b.c';});assert.equal(c.autoApprove,true);assert.deepEqual(seen,['/test/creds/supabase-key','/test/creds/opencode-password']);assert.throws(()=>readConfig({...env,OPENCODE_URL:'http://public.example:4097'},()=>''));assert.equal(readConfig(env,p=>p.endsWith('supabase-key')?['sb','secret','fixture'].join('_'):'native-password').realtimeEnabled,true);assert.throws(()=>readConfig(env,p=>p.endsWith('supabase-key')?'opaque_unknown':'native-password'));
});
