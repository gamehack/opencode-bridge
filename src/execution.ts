import { SessionCreateError } from './client.ts';
import type { OpenCodeClient } from './client.ts';
import { collectTurn } from './pagination.ts';
import { MODEL } from './state.ts';
import type { Evidence, Execution, Task } from './state.ts';
export type Row = Record<string, unknown>;
export function row(v: unknown): Row { if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Invalid API object'); return v as Row; }
export function list(v: unknown): Row[] { const data = row(v).data; if (!Array.isArray(data) || data.length > 1000) throw new Error('Invalid API list'); return data.map(row); }
export function freeModel(v: unknown, modelRef=MODEL): boolean {
  try {
    const m=row(v),parts=modelRef.split('/');
    if(parts.length!==2)return false;
    return m.providerID===parts[0]&&(m.id??m.modelID)===parts[1]&&(m.modelID===undefined||m.modelID===parts[1])&&(m.id===undefined||m.id===parts[1]);
  } catch { return false; }
}
export type Snapshot = { evidence: Evidence; assistants: Row[] };
type Native = Pick<OpenCodeClient,'health'|'checkDefaultModel'|'createSession'|'getSession'|'prompt'|'messages'|'inbox'|'permissions'|'interrupt'|'replyPermission'>;
export class ExecutionAdapter implements Execution {
  readonly native: Native;
  readonly modelRef: string;
  constructor(native: Native, modelRef=MODEL) { this.native = native; this.modelRef=modelRef; }
  async submit(t: Task): Promise<void> {
    const s = await this.native.getSession(t.session);
    if (s.id !== t.session || row(s.location).directory !== t.directory || !freeModel(s.model,this.modelRef)) throw new Error('Unverified session binding');
    const accepted = row(row(await this.native.prompt(t.session,t.message,t.text)).data);
    if (accepted.id !== t.message || accepted.type !== 'user') throw new Error('Unverified prompt acceptance');
  }
  async snapshot(t: Task): Promise<Snapshot> {
    const s = await this.native.getSession(t.session);
    const unknown: Snapshot = { evidence: {session:t.session,message:t.message,model:'unknown',outcome:'unknown'},assistants:[] };
    if (s.id !== t.session || row(s.location).directory !== t.directory || !freeModel(s.model,this.modelRef)) return unknown;
    const scan = await collectTurn((cursor, signal) => this.native.messages(t.session,cursor,signal),t.message);
    if (scan === null) return unknown;
    const all = scan.reverse();
    const hits = all.filter(m=>m.id===t.message && m.type==='user');
    if (!hits.length) {
      const inbox = list(await this.native.inbox(t.session));
      return inbox.length===1 && inbox[0].id===t.message && inbox[0].type==='user' && inbox[0].sessionID===t.session ? {evidence:{session:t.session,message:t.message,model:this.modelRef,outcome:'pending'},assistants:[]} : unknown;
    }
    if (hits.length!==1) return unknown;
    const tail = all.slice(all.indexOf(hits[0])+1);
    if (tail.some(m=>m.type==='user'||m.type==='model-switched'||m.type==='location-switched')) return unknown;
    const assistants = tail.filter(m=>m.type==='assistant');
    if (assistants.some(m=>!freeModel(m.model,this.modelRef))) return unknown;
    const idle = tail.filter(m=>m.type==='idle');
    let outcome: Evidence['outcome']='pending';
    if (idle.length) {
      if (idle.length!==1 || tail.at(-1)!==idle[0]) return unknown;
      if (idle[0].outcome==='succeeded' && assistants.length && assistants.at(-1)?.finish==='stop') outcome='succeeded';
      else if (idle[0].outcome==='failed') outcome='failed';
      else if (idle[0].outcome==='interrupted') outcome='cancelled';
      else return unknown;
    }
    const last=assistants.at(-1);
    const finalMessage=outcome==='succeeded' && Array.isArray(last?.content) ? last.content.map(row).filter(p=>p.type==='text'&&typeof p.text==='string').map(p=>p.text as string).join('\n').slice(0,16000) : undefined;
    return {evidence:{session:t.session,message:t.message,model:this.modelRef,outcome,...(finalMessage!==undefined?{finalMessage}: {})},assistants};
  }
  async inspect(t: Task): Promise<Evidence> { return (await this.snapshot(t)).evidence; }
  async health(): Promise<void> { await this.native.health(); await this.native.checkDefaultModel(); }
  async create(directory: string): Promise<string> {
    const s=await this.native.createSession(directory);
    if (typeof s.id !== 'string' || !/^ses_[A-Za-z0-9_-]+$/.test(s.id) || s.location === null ||
        typeof s.location !== 'object' || (s.location as Row).directory !== directory || !freeModel(s.model,this.modelRef)) {
      throw new SessionCreateError('native_readback');
    }
    return s.id;
  }
  async interrupt(t: Task): Promise<boolean> {
    if ((await this.inspect(t)).outcome!=='pending') return false;
    return row(await this.native.interrupt(t.session)).interrupted===true;
  }
}
