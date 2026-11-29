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
export async function service(config:{supabaseUrl:string;serviceRoleKey:string;host:string;nativeUrl:string;nativePassword:string;autoApprove:boolean;realtimeEnabled?:boolean;pollMs?:number;idlePollMs?:number},signal:AbortSignal):Promise<void>{
 const store=new ControlStore(config.supabaseUrl,config.serviceRoleKey,config.host,randomUUID());
 const execution=new ExecutionAdapter(new OpenCodeClient(config.nativeUrl,config.nativePassword));
 const approvals=new Approvals(execution,store,config.autoApprove);
 const protocol=new Protocol(store,execution,approvals);
 const turns=new Worker(store,execution);
 // All native mutations by this process are serialized. Exclusive server ownership is required.
 const pollMs=config.pollMs??15000,idlePollMs=config.idlePollMs??60000;
 console.info(JSON.stringify({event:'bridge_scheduler',poll_ms:pollMs,idle_poll_ms:idlePollMs}));
 await run({async tick(trigger){
   const mayBeActive=await turns.tick();
   const controlClaimed=await protocol.tick(trigger);
   // No native dispatch can occur in the control plane; start_turn only enqueues.
   // A queued turn wakes Realtime or is picked up by the next authoritative poll.
   if(!mayBeActive)return controlClaimed;
   const active=await store.active();
   for(const t of active)if(t.status==='running')await approvals.sweep(t);
   return active.length>0||controlClaimed;
 }},eventStream(config.nativeUrl,config.nativePassword),signal,pollMs,()=>console.error('Bridge tick failed'),config.realtimeEnabled?realtime(config.supabaseUrl,config.serviceRoleKey,config.host):undefined,{idlePollMs});
}
