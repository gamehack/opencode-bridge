import { setTimeout as sleep } from 'node:timers/promises';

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
export class ModelReadinessError extends Error {
  readonly check: 'provider' | 'free_model';
  constructor(check: ModelReadinessError['check']) {
    super(check === 'provider' ? 'Approved provider unavailable' : 'Approved free model unavailable');
    this.check = check;
  }
}
export class SessionCreateError extends Error {
  readonly stage: 'native_preflight' | 'native_create' | 'native_location' | 'native_model_bind' | 'native_readback';
  constructor(stage: SessionCreateError['stage'], cause?: unknown) {
    super(stage === 'native_location' ? 'Session directory mismatch; do not dispatch' : stage, {cause});
    this.stage = stage;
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
      // A cold location can return an empty provider list before OpenCode publishes
      // provider readiness. Retry only the read, and fail closed on a disabled provider.
      let provider = (await this.providers(directory)).find(p => p.id === this.providerID);
      for (const delay of [250, 500, 1000]) {
        if (provider) break;
        await sleep(delay);
        provider = (await this.providers(directory)).find(p => p.id === this.providerID);
      }
      if (!provider || provider.activation === 'disabled') throw new ModelReadinessError('provider');
    }
    const query = directory ? '?' + new URLSearchParams({'location[directory]': directory}) : '';
    const model = data(await this.call('/api/model/default' + query));
    const cost = model.cost;
    if (model.providerID !== this.providerID || model.modelID !== this.modelID || model.enabled !== true || model.status !== 'active' || !cost || typeof cost !== 'object' || !zeroCost(cost)) throw new ModelReadinessError('free_model');
    return model;
  }
  async createSession(directory: string): Promise<Obj> {
    if (!directory.startsWith('/') || directory.includes('\0')) throw new Error('Absolute directory required');
    let stage: SessionCreateError['stage'] = 'native_preflight';
    try {
      await this.health();
      await this.checkDefaultModel(directory);
      stage = 'native_create';
      // The V2 create route reads Location.PublicRef from the request body.
      const session = data(await this.call('/api/session', 'POST', {location:{directory}}));
      const sessionID = id(String(session.id), 'ses');
      stage = 'native_location';
      if (obj(session.location).directory !== directory) throw new Error('Unexpected native session location');
      stage = 'native_model_bind';
      await this.call('/api/session/' + sessionID + '/model','POST',{model:{providerID:this.providerID,id:this.modelID}});
      stage = 'native_readback';
      return await this.getSession(sessionID);
    } catch (error) {
      throw new SessionCreateError(stage, error);
    }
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
