import { createHash } from 'node:crypto';
type Row = Record<string,unknown>;
function object(v:unknown):Row {if(!v||typeof v!=='object'||Array.isArray(v))throw new Error('Invalid page');return v as Row;}
function page(v:unknown):{rows:Row[];next?:string;previous?:string} {
 const p=object(v), c=p.cursor===undefined?{}:object(p.cursor);
 if(!Array.isArray(p.data)||p.data.length>1000)throw new Error('Invalid page rows');
 for(const k of ['next','previous'])if(c[k]!==undefined&&c[k]!==null&&(typeof c[k]!=='string'||!c[k]||(c[k] as string).length>8192))throw new Error('Invalid pagination cursor');
 return {rows:p.data.map(object),next:typeof c.next==='string'?c.next:undefined,previous:typeof c.previous==='string'?c.previous:undefined};
}
const fingerprint=(p:ReturnType<typeof page>)=>createHash('sha256').update(JSON.stringify(p)).digest('hex');
// Newest-first, bounded scan. Never skip a duplicate/gap or infer success from truncated history.
// A changed head is retryable; cap/cursor/identity anomalies are unverifiable (null).
export async function collectTurn(read:(cursor?:string,signal?:AbortSignal)=>Promise<unknown>, message:string, maxPages=20, budgetMs=30000):Promise<Row[]|null>{
 const signal=AbortSignal.timeout(budgetMs), seen=new Set<string>(), cursors=new Set<string>(), rows:Row[]=[];
 let cursor:string|undefined, head:string|undefined;
 for(let n=0;n<maxPages;n++){
  signal.throwIfAborted();
  const p=page(await read(cursor,signal));
  if(n===0){if(p.previous)return null;head=fingerprint(p);}
  if(!p.rows.length&&p.next)return null;
  let found=false;
  for(const m of p.rows){
   if(typeof m.id!=='string'||!m.id||seen.has(m.id))return null;
   seen.add(m.id);rows.push(m);
   if(m.id===message&&m.type==='user')found=true;
  }
  if(found||!p.next){
   if(n>0){signal.throwIfAborted();const latest=page(await read(undefined,signal));if(fingerprint(latest)!==head)throw new Error('Message head changed during pagination');}
   return rows;
  }
  if(cursors.has(p.next))return null;
  cursors.add(p.next);cursor=p.next;
 }
 return null;
}
