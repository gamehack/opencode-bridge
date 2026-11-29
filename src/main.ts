import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { service } from './service.ts';
export function readConfig(env:NodeJS.ProcessEnv=process.env,read=(path:string)=>readFileSync(path,'utf8')){
 const need=(name:string)=>{const v=env[name];if(!v)throw new Error('Missing '+name);return v;};
 const flag=(name:string)=>{const v=need(name);if(v!=='true'&&v!=='false')throw new Error('Invalid '+name);return v==='true';};
 const credential=(name:string)=>{const value=read(join(need('CREDENTIALS_DIRECTORY'),name)).trim();if(!value||/[\r\n]/.test(value))throw new Error('Invalid credential');return value;};
 const host=need('BRIDGE_HOST_ID'),supabaseUrl=need('SUPABASE_URL'),nativeUrl=need('OPENCODE_URL');
 const s=new URL(supabaseUrl),n=new URL(nativeUrl);
 if(!/^[A-Za-z0-9_-]{1,80}$/.test(host)||s.protocol!=='https:'||s.username||s.password||s.pathname!=='/'||s.search||s.hash||n.protocol!=='http:'||n.hostname!=='127.0.0.1'||!n.port||n.username||n.password||n.pathname!=='/'||n.search||n.hash)throw new Error('Invalid service endpoints');
 const autoApprove=flag('BRIDGE_AUTO_APPROVE'),realtimeEnabled=flag('BRIDGE_REALTIME');
 const serviceRoleKey=credential('supabase-key'),nativePassword=credential('opencode-password');
 const legacyJwt=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(serviceRoleKey),opaqueSecret=serviceRoleKey.startsWith('sb_secret_');
 if(realtimeEnabled&&!legacyJwt&&!opaqueSecret)throw new Error('Realtime requires a legacy JWT or Supabase secret API key');
 return {host,supabaseUrl,nativeUrl,serviceRoleKey,nativePassword,autoApprove,realtimeEnabled};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const config=readConfig();
  if(process.argv.includes('--check-config'))console.log('Configuration valid (no network requests)');
  else{
   if(process.env.OPENCODE_DEPLOYMENT_VERIFIED!=='true')throw new Error('Live acceptance gate not acknowledged');
   const stop=new AbortController();process.once('SIGTERM',()=>stop.abort());process.once('SIGINT',()=>stop.abort());
   await service(config,stop.signal);
  }
 }catch{console.error('Bridge startup or runtime failed (details withheld)');process.exitCode=1;}
}
