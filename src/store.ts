import type { Store, Task, Status, Reason } from './state.ts';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const active = ['claimed', 'dispatching', 'running'];
export class StoreHttpError extends Error {
  readonly status: number;
  constructor(status: number, name = '') {
    super('Store RPC ' + name + ': HTTP ' + status);
    this.status = status;
  }
}
export class SupabaseStore implements Store {
  private readonly url: URL;
  private readonly key: string;
  private readonly host: string;
  private readonly worker: string;
  private readonly request: typeof fetch;
  constructor(url: string, key: string, host: string, worker: string, request: typeof fetch = fetch) {
    this.url = new URL(url);
    if (this.url.protocol !== 'https:' || this.url.username || this.url.password || this.url.pathname !== '/' || this.url.search || this.url.hash || !key || !/^[a-zA-Z0-9_-]{1,80}$/.test(host) || !uuid.test(worker)) throw new Error('Invalid store configuration');
    this.key = key; this.host = host; this.worker = worker; this.request = request;
  }
  protected async rpc(name: string, args: object = {}): Promise<unknown> {
    const headers: Record<string,string> = { apikey: this.key, 'content-type': 'application/json', accept: 'application/json' };
    // Legacy API keys are JWTs. New sb_secret_* keys must stay in apikey only;
    // sending them as Bearer tokens prevents the API gateway from translating them.
    if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(this.key)) headers.authorization = 'Bearer ' + this.key;
    const res = await this.request(new URL('/rest/v1/rpc/opencode_' + name, this.url), { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), headers, body: JSON.stringify({ p_host: this.host, p_worker: this.worker, ...args }) });
    if (!res.ok) throw new StoreHttpError(res.status, name);
    return res.json();
  }
  protected task(value: unknown): Task {
    const t = value as Task;
    if (!t || !uuid.test(t.id) || t.host !== this.host || t.worker !== this.worker || !/^ses_[A-Za-z0-9_-]+$/.test(t.session) || t.message !== 'msg_' + t.id.replaceAll('-', '') || typeof t.directory !== 'string' || !t.directory.startsWith('/') || typeof t.text !== 'string' || !t.text.trim() || !active.includes(t.status)) throw new Error('Invalid task returned by store');
    return t;
  }
  async claim(): Promise<Task | null> { const result = await this.rpc('claim'); if (result === null) return null; const t = this.task(result); if (t.status !== 'claimed') throw new Error('Invalid claimed status'); return t; }
  async active(): Promise<Task[]> { const rows = await this.rpc('active'); if (!Array.isArray(rows)) throw new Error('Invalid active response'); return rows.map(t => this.task(t)); }
  async reap(): Promise<number> { const n = await this.rpc('reap'); if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new Error('Invalid reap count'); return n; }
  async renew(task: Task): Promise<boolean> { return this.bool(await this.rpc('renew', this.identity(task))); }
  async move(task: Task, next: Status, reason?: Reason, finalMessage?:string): Promise<boolean> { return this.bool(await this.rpc('move', { ...this.identity(task), p_next: next, p_reason: reason ?? null, p_final_message: finalMessage ?? null })); }
  protected scope(host:string,worker:string):void {if(host!==this.host||worker!==this.worker)throw new Error('Invalid worker scope');}
  protected identity(task: Task) { this.task(task); return { p_id: task.id, p_expected: task.status }; }
  protected bool(value: unknown): boolean { if (typeof value !== 'boolean') throw new Error('Invalid RPC acknowledgement'); return value; }
}
