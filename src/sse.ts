import { setTimeout as sleep } from 'node:timers/promises';

export type Frame = { event: string; data: string };

// SSE is a wake-up hint only. Incomplete frames are deliberately discarded.
export async function* frames(chunks: AsyncIterable<Uint8Array>, limit = 262144): AsyncGenerator<Frame> {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let line = '', event = 'message', data: string[] = [], size = 0, skipLF = false;
  for await (const chunk of chunks) {
    for (const ch of decoder.decode(chunk, { stream: true })) {
      if (skipLF) { skipLF = false; if (ch === '\n') continue; }
      if (ch !== '\r' && ch !== '\n') {
        line += ch;
        if (line.length + size > limit) throw new Error('SSE frame too large');
        continue;
      }
      skipLF = ch === '\r';
      if (!line) {
        if (data.length) yield { event, data: data.join('\n') };
        event = 'message'; data = []; size = 0;
      } else if (!line.startsWith(':')) {
        const colon = line.indexOf(':');
        const field = colon < 0 ? line : line.slice(0, colon);
        const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
        if (field === 'data') { size += value.length + 1; data.push(value); }
        if (field === 'event') event = value || 'message';
        if (size + event.length > limit) throw new Error('SSE frame too large');
      }
      line = '';
    }
  }
  decoder.decode();
}

export type OpenStream = (signal: AbortSignal) => Promise<Response>;
export function eventStream(base: string, password: string, request: typeof fetch = fetch): OpenStream {
  const url = new URL(base);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash || !password) throw new Error('Invalid loopback SSE configuration');
  return signal => request(new URL('/api/event', url), { signal, redirect: 'error', headers: { accept: 'text/event-stream', authorization: 'Basic ' + Buffer.from('opencode:' + password).toString('base64') } });
}

// Only explicitly identified heartbeat frames are ignored. Unknown or malformed
// event shapes still wake reconciliation; SSE never proves an outcome.
export function isHeartbeat(frame:Frame):boolean {
  if(frame.event==='server.heartbeat')return true;
  try {
    const data=JSON.parse(frame.data);
    return data?.type==='server.heartbeat'||data?.payload?.type==='server.heartbeat';
  }catch{return false;}
}

// No Last-Event-ID: v2 does not promise replay. Wake on connect, relevant data and disconnect.
export async function watch(open: OpenStream, wake: () => void, signal: AbortSignal, options = { idleMs: 45000, minMs: 250, maxMs: 15000 }): Promise<void> {
  let backoff = options.minMs;
  while (!signal.aborted) {
    const controller = new AbortController();
    const combined = AbortSignal.any([signal, controller.signal]);
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => controller.abort(), options.idleMs); };
    arm();
    try {
      const res = await open(combined);
      if (!res.ok || !res.body || !/^text\/event-stream(?:\s*;|$)/i.test(res.headers.get('content-type') ?? '')) { await res.body?.cancel(); throw new Error('Invalid SSE response'); }
      wake();
      const reader = res.body.getReader();
      try {
        async function* chunks() {
          for (;;) { const next = await reader.read(); if (next.done) return; arm(); backoff = options.minMs; yield next.value; }
        }
        for await (const frame of frames(chunks())) if(!isHeartbeat(frame))wake();
      } finally { controller.abort(); await reader.cancel().catch(() => {}); reader.releaseLock(); }
    } catch { /* Polling remains authoritative; do not log raw payloads or credentials. */ }
    finally { clearTimeout(timer!); controller.abort(); }
    if (signal.aborted) return;
    wake();
    await sleep(backoff, undefined, { signal }).catch(() => {});
    backoff = Math.min(options.maxMs, backoff * 2);
  }
}
