import { createHash } from 'node:crypto';
import { row, list, ExecutionAdapter } from './execution.ts';
import type { Row } from './execution.ts';
import type { Task } from './state.ts';
export type Decision = 'once'|'reject';
export type Approval = { request:string; action:string; digest:string };
export interface ApprovalStore {
  // Transactionally verify current worker/lease/turn and unique request; persist intent before reply.
  begin(t:Task,a:Approval,d:Decision,mode:'auto'|'explicit'):Promise<boolean>;
  guard(t:Task,a:Approval):Promise<boolean>;
  finish(t:Task,a:Approval,outcome:'applied'|'uncertain'|'stale'):Promise<void>;
}
const ordinary = new Set(['shell','read','edit','write','glob','grep','list','skill','subagent','webfetch','websearch','external_directory']);
function binding(t:Task,p:Row,assistants:Row[]):Approval|null {
  try {
    if (p.sessionID!==t.session || !/^per_[A-Za-z0-9_-]+$/.test(String(p.id)) || typeof p.action!=='string' || !ordinary.has(p.action) || !Array.isArray(p.resources) || p.resources.length===0 || !p.resources.every(x=>typeof x==='string')) return null;
    const source=row(p.source);
    if(source.type!=='tool'||typeof source.messageID!=='string'||typeof source.id!=='string') return null;
    const m=assistants.find(x=>x.id===source.messageID);
    if(!m || !Array.isArray(m.content) || !m.content.some(c=>{const tool=row(c);return tool.type==='tool'&&tool.id===source.id&&row(tool.state).status==='running';})) return null;
    const digest=createHash('sha256').update(JSON.stringify([p.id,p.sessionID,p.action,p.resources,source.messageID,source.id])).digest('hex');
    return {request:String(p.id),action:p.action,digest};
  } catch { return null; }
}
export class Approvals {
  private readonly adapter:ExecutionAdapter; private readonly store:ApprovalStore; private readonly auto:boolean;
  constructor(adapter:ExecutionAdapter,store:ApprovalStore,auto:boolean) {this.adapter=adapter;this.store=store;this.auto=auto;}
  private async live(t:Task):Promise<Approval[]> {
    if(t.status!=='running') return [];
    const snap=await this.adapter.snapshot(t); if(snap.evidence.outcome!=='pending') return [];
    return list(await this.adapter.native.permissions(t.session)).map(p=>binding(t,p,snap.assistants)).filter((x):x is Approval=>x!==null);
  }
  async sweep(t:Task):Promise<void> { if(!this.auto)return; for(const a of await this.live(t)) await this.decide(t,a.request,'once','auto'); }
  async decide(t:Task,id:string,d:Decision,mode:'auto'|'explicit'):Promise<'applied'|'blocked'|'uncertain'> {
    if(!['once','reject'].includes(d)||mode==='auto'&&(!this.auto||d!=='once')) return 'blocked';
    const a=(await this.live(t)).find(x=>x.request===id); if(!a||!await this.store.begin(t,a,d,mode)) return 'blocked';
    try {
      const now=(await this.live(t)).find(x=>x.request===id);
      if(!now||now.digest!==a.digest){await this.store.finish(t,a,'stale');return 'blocked';}
      if(!await this.store.guard(t,a)){await this.store.finish(t,a,'stale');return 'blocked';}
      await this.adapter.native.replyPermission(t.session,id,d);
    } catch { await this.store.finish(t,a,'uncertain');return 'uncertain'; }
    // A failed audit acknowledgement must not replay the native reply.
    await this.store.finish(t,a,'applied');return 'applied';
  }
}
