import { SupabaseStore } from './store.ts';
import { decode } from './protocol.ts';
import type { Command, CommandStore } from './protocol.ts';
import type { Approval, ApprovalStore, Decision } from './approval.ts';
import type { Task } from './state.ts';
export class ControlStore extends SupabaseStore implements CommandStore, ApprovalStore {
  private controlIdentity(c:Command) { this.scope(c.host,c.worker);return {p_id:c.id}; }
  async claimControl():Promise<Command|null> {const v=await this.rpc('control_claim');if(v===null)return null;const c=decode(v);this.scope(c.host,c.worker);return c;}
  async beginControl(c:Command):Promise<boolean> {return this.bool(await this.rpc('control_begin',this.controlIdentity(c)));}
  async finishControl(c:Command,status:'succeeded'|'failed'|'needs_reconciliation',result:Record<string,unknown>):Promise<void>{if(!this.bool(await this.rpc('control_finish',{...this.controlIdentity(c),p_status:status,p_result:result})))throw new Error('Control lease lost');}
  async register(c:Extract<Command,{type:'create_session'}>,native:string):Promise<void>{if(!/^ses_[A-Za-z0-9_-]+$/.test(native))throw new Error('Invalid native session');if(!this.bool(await this.rpc('control_register',{...this.controlIdentity(c),p_native:native})))throw new Error('Registration lease lost');}
  async enqueue(c:Extract<Command,{type:'start_turn'}>):Promise<void>{if(!this.bool(await this.rpc('control_enqueue',this.controlIdentity(c))))throw new Error('Enqueue lease lost');}
  async target(c:Extract<Command,{type:'interrupt_turn'|'approval_decision'}>):Promise<Task|null>{const v=await this.rpc('control_target',this.controlIdentity(c));if(v===null)return null;const t=this.task(v);if(t.id!==c.target||t.status!=='running')throw new Error('Invalid control target');return t;}
  private approvalIdentity(t:Task,a:Approval){return {...this.identity(t),p_request:a.request,p_digest:a.digest};}
  async begin(t:Task,a:Approval,d:Decision,mode:'auto'|'explicit'):Promise<boolean>{return this.bool(await this.rpc('approval_begin',{...this.approvalIdentity(t,a),p_action:a.action,p_decision:d,p_mode:mode}));}
  async guard(t:Task,a:Approval):Promise<boolean>{return this.bool(await this.rpc('approval_guard',this.approvalIdentity(t,a)));}
  async finish(t:Task,a:Approval,outcome:'applied'|'uncertain'|'stale'):Promise<void>{if(!this.bool(await this.rpc('approval_finish',{...this.approvalIdentity(t,a),p_outcome:outcome})))throw new Error('Approval audit acknowledgement missing');}
}
