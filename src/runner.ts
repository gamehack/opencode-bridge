import { watch } from './sse.ts';
import type { OpenStream } from './sse.ts';
import type { WakeSource } from './realtime.ts';

export type WakeReason = 'startup' | 'poll' | 'native_event' | 'realtime_connection' | 'realtime_change';
type Options={idlePollMs?:number;nativeMinMs?:number};
const priority:Record<WakeReason,number>={native_event:0,poll:1,realtime_connection:2,realtime_change:3,startup:4};

// Polling stays authoritative. Only a confirmed empty active set plus a healthy
// Realtime subscription enables slow idle polling. Native SSE is a hint.
export async function run(worker: {tick(reason:WakeReason):Promise<boolean|void>}, open: OpenStream, signal: AbortSignal, pollMs=15000, onError:()=>void=()=>{}, extra?:WakeSource, options:Options={}):Promise<void>{
 const idleMs=options.idlePollMs??Math.max(pollMs,60000),nativeMinMs=options.nativeMinMs??1000;
 if(!Number.isFinite(pollMs)||pollMs<1||!Number.isFinite(idleMs)||idleMs<pollMs||!Number.isFinite(nativeMinMs)||nativeMinMs<0)throw new Error('Invalid polling interval');
 if(signal.aborted)return;
 let pending:WakeReason|undefined,inflight:Promise<void>|undefined,timer:ReturnType<typeof setTimeout>|undefined;
 let realtimeReady=false,active=true,dbHealthy=false,lastNativeAt=-Infinity,closing=false,lastTickStarted=Date.now();
 const idle=()=>realtimeReady&&dbHealthy&&!active;
 const arm=()=>{
  clearTimeout(timer);timer=undefined;
  if(closing||signal.aborted||inflight)return;
  const interval=idle()?idleMs:pollMs;
  timer=setTimeout(()=>wake('poll'),Math.max(1,interval-(Date.now()-lastTickStarted)));
 };
 const wake=(reason:WakeReason)=>{
  if(closing||signal.aborted)return;
  if(reason==='native_event'){
   if(idle())return;
   const time=Date.now();if(time-lastNativeAt<nativeMinMs)return;lastNativeAt=time;
  }
  if(inflight){if(!pending||priority[reason]>priority[pending])pending=reason;return;}
  clearTimeout(timer);timer=undefined;
  // Defer execution so synchronous callbacks can never re-enter the worker.
  inflight=Promise.resolve().then(async()=>{
   let next:WakeReason|undefined=reason;
   do{
    pending=undefined;lastTickStarted=Date.now();
    try{const result=await worker.tick(next);active=result!==false;dbHealthy=true;}
    catch{active=true;dbHealthy=false;onError();}
    next=pending as WakeReason|undefined;
    // A native hint queued during a successful idle probe adds no useful work.
    if(next==='native_event'&&idle())next=undefined;
   }while(next&&!closing&&!signal.aborted);
  }).finally(()=>{inflight=undefined;arm();});
 };
 const setReady=(ready:boolean)=>{
  if(closing||signal.aborted||realtimeReady===ready)return;
  realtimeReady=ready;
  wake('realtime_connection');
 };
 const extraController=new AbortController();
 wake('startup');
 const extraWork=extra?.(change=>wake(change?'realtime_change':'realtime_connection'),AbortSignal.any([signal,extraController.signal]),setReady).catch(()=>{setReady(false);onError();});
 try{await watch(open,()=>wake('native_event'),signal);}
 finally{closing=true;clearTimeout(timer);extraController.abort();await extraWork;await inflight;}
}
