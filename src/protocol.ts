import { ApiError, ModelReadinessError, SessionCreateError } from './client.ts';
import { StoreHttpError } from './store.ts';
import { row, ExecutionAdapter } from './execution.ts';
import { Approvals } from './approval.ts';
import type { Decision } from './approval.ts';
import type { Task } from './state.ts';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function uid(v:unknown):string {if(typeof v!=='string'||!uuid.test(v))throw new Error('Invalid UUID');return v;}
export type Command = {id:string;host:string;worker:string} & (
 {type:'health_check'}|{type:'create_session';directory:string}|{type:'start_turn';session:string;text:string}|{type:'interrupt_turn';session:string;target:string}|{type:'approval_decision';session:string;target:string;request:string;decision:Decision});
export function decode(v:unknown):Command {
 const c=row(v), base={id:uid(c.id),host:String(c.host),worker:uid(c.worker)}, p=row(c.payload);
 if(!/^[a-zA-Z0-9_-]{1,80}$/.test(base.host))throw new Error('Invalid host');
 const exact=(keys:string[])=>{if(Object.keys(p).some(k=>!keys.includes(k)))throw new Error('Unexpected payload field');};
 switch(c.type){
 case 'health_check':exact([]);return {...base,type:c.type};
 case 'create_session':exact(['directory']);if(typeof p.directory!=='string'||!p.directory.startsWith('/')||p.directory.includes('\0')||p.directory.length>4096)throw new Error('Invalid directory');return {...base,type:c.type,directory:p.directory};
 case 'start_turn':exact(['session','text']);if(typeof p.text!=='string'||!p.text.trim()||p.text.length>65536)throw new Error('Invalid prompt');return {...base,type:c.type,session:uid(p.session),text:p.text};
 case 'interrupt_turn':exact(['session','target']);return {...base,type:c.type,session:uid(p.session),target:uid(p.target)};
 case 'approval_decision':exact(['session','target','request','decision']);if(typeof p.request!=='string'||!/^per_[A-Za-z0-9_-]+$/.test(p.request)||!(p.decision==='once'||p.decision==='reject'))throw new Error('Invalid approval');return {...base,type:c.type,session:uid(p.session),target:uid(p.target),request:p.request,decision:p.decision};
 default:throw new Error('Unsupported command');
 }
}
export interface CommandStore {
 claimControl():Promise<Command|null>;
 // mark dispatching transactionally before any external operation; a restart must not replay.
 beginControl(c:Command):Promise<boolean>;
 finishControl(c:Command,status:'succeeded'|'failed'|'needs_reconciliation',result:Record<string,unknown>):Promise<void>;
 register(c:Extract<Command,{type:'create_session'}>,native:string):Promise<void>; // atomic mapping + finish
 enqueue(c:Extract<Command,{type:'start_turn'}>):Promise<void>; // atomic turn creation + finish
 target(c:Extract<Command,{type:'interrupt_turn'|'approval_decision'}>):Promise<Task|null>;
}
export class Protocol {
 private readonly store:CommandStore;private readonly execution:ExecutionAdapter;private readonly approvals:Approvals;
 constructor(store:CommandStore,execution:ExecutionAdapter,approvals:Approvals){this.store=store;this.execution=execution;this.approvals=approvals;}
 // A claimed request keeps the normal cadence until another empty probe.
 async tick(trigger?: string):Promise<boolean>{
 const c=await this.store.claimControl();if(!c)return false;if(!await this.store.beginControl(c))return true;
 if(trigger)console.info(JSON.stringify({event:'control_claimed',command_id:c.id,command_type:c.type,trigger}));
 let stage: SessionCreateError['stage'] | 'control_dispatch' | 'session_registration' = 'control_dispatch';
 try {
 switch(c.type){
 case 'health_check':await this.execution.health();await this.store.finishControl(c,'succeeded',{healthy:true});return true;
 case 'create_session':{
   const native=await this.execution.create(c.directory);
   stage='session_registration';
   await this.store.register(c,native);
   return true;
 }
 case 'start_turn':await this.store.enqueue(c);return true;
 case 'interrupt_turn':{const t=await this.store.target(c);if(!t){await this.store.finishControl(c,'failed',{reason:'target_not_active'});return true;}const accepted=await this.execution.interrupt(t);await this.store.finishControl(c,accepted?'succeeded':'needs_reconciliation',{interrupt_accepted:accepted});return true;}
 case 'approval_decision':{const t=await this.store.target(c);if(!t){await this.store.finishControl(c,'failed',{reason:'target_not_active'});return true;}const status=await this.approvals.decide(t,c.request,c.decision,'explicit');await this.store.finishControl(c,status==='applied'?'succeeded':status==='blocked'?'failed':'needs_reconciliation',{approval:status});return true;}
 }
 } catch (error) {
   if(error instanceof SessionCreateError)stage=error.stage;
   const cause=error instanceof SessionCreateError ? error.cause : error;
   const detail={
     stage,
     ...(cause instanceof ApiError || cause instanceof StoreHttpError ? {http_status:cause.status} : {}),
     ...(cause instanceof ModelReadinessError ? {check:cause.check} : {}),
   };
   console.error(JSON.stringify({event:'control_command_failed',command_id:c.id,command_type:c.type,...detail}));
   const preflight=stage==='native_preflight';
   const reason=preflight?'native_preflight_failed':'operation_uncertain';
   await this.store.finishControl(c,preflight?'failed':'needs_reconciliation',{reason,...(c.type==='create_session'?detail:{})});
 }
 return true;
 }
}
