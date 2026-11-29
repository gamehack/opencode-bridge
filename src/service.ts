import { randomUUID } from 'node:crypto';
import { OpenCodeClient } from './client.ts';
import { ControlStore } from './control-store.ts';
import { ExecutionAdapter } from './execution.ts';
import { Approvals } from './approval.ts';
import { Protocol } from './protocol.ts';
import { Worker } from './state.ts';
import { run } from './runner.ts';
import { realtime } from './realtime.ts';
import { eventStream } from './sse.ts';
// Production worker. main.ts enforces OPENCODE_DEPLOYMENT_VERIFIED before entry.
// All native mutations are serialized; this worker must own a dedicated OpenCode server.
export async function service(config:{supabaseUrl:string;serviceRoleKey:string;host:string;nativeUrl:string;nativePassword:string;autoApprove:boolean;realtimeEnabled?:boolean},signal:AbortSignal):Promise<void>{
 const store=new ControlStore(config.supabaseUrl,config.serviceRoleKey,config.host,randomUUID());
 const execution=new ExecutionAdapter(new OpenCodeClient(config.nativeUrl,config.nativePassword));
 const approvals=new Approvals(execution,store,config.autoApprove);
 const protocol=new Protocol(store,execution,approvals);
 const turns=new Worker(store,execution);
 // All native mutations by this process are serialized. Exclusive server ownership is required.
 await run({async tick(){await turns.tick();await protocol.tick();for(const t of await store.active())if(t.status==='running')await approvals.sweep(t);}},eventStream(config.nativeUrl,config.nativePassword),signal,15000,()=>console.error('Bridge tick failed'),config.realtimeEnabled?realtime(config.supabaseUrl,config.serviceRoleKey,config.host):undefined);
}
