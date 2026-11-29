import { setTimeout as sleep } from 'node:timers/promises';
export type WakeSource=(wake:(change?:boolean)=>void,signal:AbortSignal,onStatus?:(ready:boolean)=>void)=>Promise<void>;
type Socket=Pick<WebSocket,'addEventListener'|'removeEventListener'|'send'|'close'|'readyState'>;
type Factory=(url:string)=>Socket;
type Options={joinMs:number;heartbeatMs:number;retryMs:number;maxRetryMs:number};
const defaults:Options={joinMs:10000,heartbeatMs:20000,retryMs:500,maxRetryMs:15000};
// Subscribe only to a metadata-only wake table. No command payload or result enters Realtime.
export function realtime(url:string,key:string,host:string,factory:Factory=u=>new WebSocket(u),options:Options=defaults):WakeSource {
 const endpoint=new URL(url);
 if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.pathname!=='/'||endpoint.search||endpoint.hash||!key||! /^[A-Za-z0-9_-]{1,80}$/.test(host))throw new Error('Invalid Realtime configuration');
 endpoint.protocol='wss:';endpoint.pathname='/realtime/v1/websocket';endpoint.search=new URLSearchParams({apikey:key,vsn:'2.0.0'}).toString();
 const topic='realtime:opencode-wake-'+host;
 return async(wake,signal,onStatus)=>{
  let delay=options.retryMs;
  while(!signal.aborted){
   try{await new Promise<void>((resolve)=>{
    let socket:Socket;try{socket=factory(endpoint.toString());}catch{resolve();return;}
    let closed=false,joined=false,ref=1,pending:string|undefined;
    let watchdog:ReturnType<typeof setTimeout>|undefined,heartbeat:ReturnType<typeof setInterval>|undefined;
    const finish=()=>{if(closed)return;closed=true;clearTimeout(watchdog);clearInterval(heartbeat);signal.removeEventListener('abort',finish);socket.removeEventListener('open',open);socket.removeEventListener('message',message);socket.removeEventListener('error',finish);socket.removeEventListener('close',finish);try{socket.close();}catch{}resolve();};
    const send=(frame:unknown)=>{try{socket.send(JSON.stringify(frame));}catch{finish();}};
    const open=()=>{const payload:Record<string,unknown>={config:{broadcast:{ack:false,self:false},presence:{enabled:false},postgres_changes:[{event:'*',schema:'coord',table:'opencode_wake',filter:'host=eq.'+host}],private:false}};if(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key))payload.access_token=key;send(['1','1',topic,'phx_join',payload]);};
    const message=(event:Event)=>{
     const raw=(event as MessageEvent).data;if(typeof raw!=='string'||raw.length>65536){finish();return;}
     let f:unknown;try{f=JSON.parse(raw);}catch{finish();return;}
     if(!Array.isArray(f)||f.length!==5)return;
     const [join,reply,t,e,p]=f;
     if(e==='phx_reply'&&t===topic&&reply==='1'&&join==='1'&&!joined){
      const changes=p?.response?.postgres_changes;
      if(p?.status!=='ok'||!Array.isArray(changes)||!changes.some((x:Record<string,unknown>)=>x.schema==='coord'&&x.table==='opencode_wake'&&x.filter==='host=eq.'+host)){finish();return;}
      joined=true;delay=options.retryMs;clearTimeout(watchdog);
      heartbeat=setInterval(()=>{if(pending){finish();return;}pending=String(++ref);send([null,pending,'phoenix','heartbeat',{}]);},options.heartbeatMs);if(onStatus)onStatus(true);else wake();return;
     }
     if(e==='phx_reply'&&t==='phoenix'&&reply===pending){if(p?.status!=='ok'){finish();return;}pending=undefined;return;}
     if(t===topic&&(e==='phx_error'||e==='phx_close'||e==='system'&&p?.status==='error')){finish();return;}
     if(joined&&t===topic&&e==='postgres_changes'&&p?.data?.schema==='coord'&&p?.data?.table==='opencode_wake'&&p?.data?.record?.host===host)wake(true);
    };
    socket.addEventListener('open',open);socket.addEventListener('message',message);socket.addEventListener('error',finish);socket.addEventListener('close',finish);
    signal.addEventListener('abort',finish,{once:true});watchdog=setTimeout(finish,options.joinMs);if(signal.aborted)finish();
   });}catch{/* Never log the credential-bearing URL or message payload. */}
   if(signal.aborted)return;if(onStatus)onStatus(false);else wake();await sleep(delay,undefined,{signal}).catch(()=>{});delay=Math.min(options.maxRetryMs,delay*2);
  }
 };
}
