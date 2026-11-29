import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { OpenCodeClient } from './client.ts';
import { service } from './service.ts';
type LiveClient = Pick<OpenCodeClient,'health'|'checkDefaultModel'>;
export function readConfig(env:NodeJS.ProcessEnv=process.env,read=(path:string)=>readFileSync(path,'utf8')){
 const need=(name:string)=>{const v=env[name];if(!v)throw new Error('Missing '+name);return v;};
 const flag=(name:string)=>{const v=need(name);if(v!=='true'&&v!=='false')throw new Error('Invalid '+name);return v==='true';};
 const credential=(name:string)=>{const value=read(join(need('CREDENTIALS_DIRECTORY'),name)).trim();if(!value||/[\r\n]/.test(value))throw new Error('Invalid credential');return value;};
 const host=need('BRIDGE_HOST_ID'),supabaseUrl=need('SUPABASE_URL'),nativeUrl=need('OPENCODE_URL');
 const s=new URL(supabaseUrl),n=new URL(nativeUrl);
 if(!/^[A-Za-z0-9_-]{1,80}$/.test(host)||s.protocol!=='https:'||s.username||s.password||s.pathname!=='/'||s.search||s.hash||n.protocol!=='http:'||n.hostname!=='127.0.0.1'||!n.port||n.username||n.password||n.pathname!=='/'||n.search||n.hash)throw new Error('Invalid service endpoints');
 const autoApprove=flag('BRIDGE_AUTO_APPROVE'),realtimeEnabled=flag('BRIDGE_REALTIME');
 const interval=(name:string,fallback:number,min:number,max:number)=>{
  const raw=env[name];if(raw===undefined||raw==='')return fallback;
  if(!/^\d+$/.test(raw)||!Number.isSafeInteger(Number(raw))||Number(raw)<min||Number(raw)>max)throw new Error('Invalid '+name);
  return Number(raw);
 };
 const pollMs=interval('BRIDGE_POLL_INTERVAL_MS',15000,1000,15000);
 const idlePollMs=interval('BRIDGE_IDLE_POLL_INTERVAL_MS',60000,pollMs,60000);
 const serviceRoleKey=credential('supabase-key'),nativePassword=credential('opencode-password');
 const legacyJwt=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(serviceRoleKey),opaqueSecret=serviceRoleKey.startsWith('sb_secret_');
 if(!legacyJwt&&!opaqueSecret)throw new Error('Supabase key must be a legacy JWT or sb_secret API key');
 return {host,supabaseUrl,nativeUrl,nativePassword,serviceRoleKey,autoApprove,realtimeEnabled,pollMs,idlePollMs};
}
export async function checkLive(config:{nativeUrl:string;nativePassword:string},factory:(url:string,password:string)=>LiveClient=(url,password)=>new OpenCodeClient(url,password)):Promise<void>{
 const client=factory(config.nativeUrl,config.nativePassword);
 await client.health();
 await client.checkDefaultModel();
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const config=readConfig();
  if(process.argv.includes('--check-config'))console.log('Configuration valid (no network requests)');
  else if(process.argv.includes('--check-live')){
   await checkLive(config);
   console.log('Native OpenCode API, authenticated provider and approved zero-cost model verified (read-only)');
  }else{
   if(process.env.OPENCODE_DEPLOYMENT_VERIFIED!=='true')throw new Error('Live acceptance gate not acknowledged');
   const stop=new AbortController();process.once('SIGTERM',()=>stop.abort());process.once('SIGINT',()=>stop.abort());
   await service(config,stop.signal);
  }
 }catch{console.error('Bridge startup or runtime failed (details withheld)');process.exitCode=1;}
}
