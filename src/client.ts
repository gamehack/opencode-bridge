export const DEFAULT_MODEL = 'opencode/hy4-flash-free';
export const TARGET_VERSION = '2.0.32';
type Obj = Record<string, unknown>;
type Fetch = typeof fetch;
function obj(value: unknown): Obj {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid API object');
  return value as Obj;
}
function data(value: unknown): Obj { const o = obj(value); return obj(o.data ?? o); }
function id(value: string, prefix: string): string {
  if (!new RegExp('^' + prefix + '_[A-Za-z0-9_-]+$').test(value)) throw new Error('Invalid identifier');
  return value;
}
function modelParts(value: string): {provider: string; model: string} {
  const parts=value.split('/');
  if(parts.length!==2||! /^[a-z0-9][a-z0-9._-]{0,79}$/i.test(parts[0])||! /^[a-z0-9][a-z0-9._-]{0,119}$/i.test(parts[1])) throw new Error('Invalid model reference');
  return {provider:parts[0],model:parts[1]};
}
export class ApiError extends Error {
  readonly status: number;
  readonly method: string;
  readonly path: string;
  constructor(status: number, method: string, path: string) {
    super(method + ' ' + path.split('?')[0] + ': HTTP ' + status);
    this.status = status; this.method = method; this.path = path.split('?')[0];
  }
}
export class OpenCodeClient {
  private readonly base: URL;
  private readonly auth: string;
  private readonly request: Fetch;
  readonly modelRef: string;
  private readonly providerID: string;
  private readonly modelID: string;
  private readonly allowTestProvider: boolean;
  constructor(base: string, password: string, request: Fetch = fetch, modelRef = DEFAULT_MODEL, allowTestProvider = false) {
    this.request = request;
    this.base = new URL(base);
    if (this.base.protocol !== 'http:' || this.base.hostname !== '127.0.0.1' || !this.base.port || this.base.username || this.base.password || this.base.pathname !== '/' || this.base.search || this.base.hash) throw new Error('Only explicit loopback HTTP server allowed');
    if (!password) throw new Error('Server password required');
    if(modelRef!==DEFAULT_MODEL&&!allowTestProvider)throw new Error('Non-production model reference disabled');
    const parts=modelParts(modelRef);this.modelRef=modelRef;this.providerID=parts.provider;this.modelID=parts.model;this.allowTestProvider=allowTestProvider;
    this.auth = 'Basic ' + Buffer.from('opencode:' + password).toString('base64');
  }
  private async call(path: string, method = 'GET', body?: Obj, signal?: AbortSignal): Promise<unknown> {
    const response = await this.request(new URL(path, this.base), {
      method, redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
      headers: { authorization: this.auth, accept: 'application/json', ...(body ? {'content-type':'application/json'} : {}) },
      ...(body ? {body: JSON.stringify(body)} : {})
    });
    if (!response.ok) throw new ApiError(response.status, method, path);
    return response.status === 204 ? null : response.json();
  }
  async health(): Promise<Obj> {
    const info = data(await this.call('/api/info'));
    if (info.version !== TARGET_VERSION) throw new Error('Unsupported OpenCode version');
    return info;
  }
  async providers(directory?: string): Promise<Obj[]> {
    const query = directory ? '?' + new URLSearchParams({'location[directory]': directory}) : '';
    const response = obj(await this.call('/api/provider' + query));
    if (!Array.isArray(response.data)) throw new Error('Invalid provider response');
    return response.data.map(obj);
  }
  async checkDefaultModel(directory?: string): Promise<Obj> {
    if (!this.allowTestProvider) {
      const providers = await this.providers(directory);
      if (!providers.some(p => p.id === this.providerID && p.activation !== 'disabled')) throw new Error('Approved provider unavailable');
    }
    const query = directory ? '?' + new URLSearchParams({'location[directory]': directory}) : '';
    const model = data(await this.call('/api/model/default' + query));
    const cost = model.cost;
    if (model.providerID !== this.providerID || model.modelID !== this.modelID || model.enabled !== true || model.status !== 'active' || !cost || typeof cost !== 'object' || !zeroCost(cost)) throw new Error('Approved free model unavailable');
    return model;
  }
  async createSession(directory: string): Promise<Obj> {
    if (!directory.startsWith('/') || directory.includes('\0')) throw new Error('Absolute directory required');
    await this.health(); await this.checkDefaultModel(directory);
    const session = data(await this.call('/api/session?' + new URLSearchParams({'location[directory]':directory}), 'POST', {}));
    id(String(session.id), 'ses');
    if (obj(session.location).directory !== directory) throw new Error('Session directory mismatch; do not dispatch');
    await this.call('/api/session/' + id(String(session.id),'ses') + '/model','POST',{model:{providerID:this.providerID,id:this.modelID}});
    return this.getSession(String(session.id));
  }
  async getSession(sessionID: string): Promise<Obj> {
    return data(await this.call('/api/session/' + id(sessionID,'ses')));
  }
  async prompt(sessionID: string, messageID: string, text: string): Promise<unknown> {
    id(messageID,'msg');
    if (!text.trim()) throw new Error('Empty prompt');
    await this.health();
    const session = await this.getSession(sessionID);
    const location = obj(session.location);
    if (typeof location.directory !== 'string') throw new Error('Unverified session directory');
    await this.checkDefaultModel(location.directory);
    const model = obj(session.model);
    if (model.providerID !== this.providerID || (model.modelID ?? model.id) !== this.modelID) throw new Error('Session model is not explicitly verified');
    return this.call('/api/session/' + id(sessionID,'ses') + '/prompt','POST',{id:messageID,text});
  }
  messages(sessionID: string, cursor?: string, signal?: AbortSignal): Promise<unknown> {
    const query = cursor === undefined ? new URLSearchParams({order:'desc',limit:'100'}) : new URLSearchParams({cursor});
    if (cursor !== undefined && (!cursor || cursor.length > 8192)) throw new Error('Invalid pagination cursor');
    return this.call('/api/session/' + id(sessionID,'ses') + '/message?' + query, 'GET', undefined, signal);
  }
  inbox(sessionID: string): Promise<unknown> { return this.call('/api/session/' + id(sessionID,'ses') + '/inbox'); }
  permissions(sessionID: string): Promise<unknown> { return this.call('/api/session/' + id(sessionID,'ses') + '/permission'); }
  interrupt(sessionID: string): Promise<unknown> { return this.call('/api/session/' + id(sessionID,'ses') + '/interrupt','POST'); }
  replyPermission(sessionID: string, requestID: string, decision: 'once'|'always'|'reject'): Promise<unknown> {
    if (!['once','always','reject'].includes(decision)) throw new Error('Invalid decision');
    return this.call('/api/session/' + id(sessionID,'ses') + '/permission/' + id(requestID,'per') + '/reply','POST',{decision});
  }
}
function zeroCost(value: unknown): boolean {
  if (typeof value === 'number') return value === 0;
  return !!value && typeof value === 'object' && Object.values(value).length > 0 && Object.values(value).every(zeroCost);
}
