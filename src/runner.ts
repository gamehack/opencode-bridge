import { watch } from './sse.ts';
import type { OpenStream } from './sse.ts';
import type { WakeSource } from './realtime.ts';

export type WakeReason = 'startup' | 'poll' | 'native_event' | 'realtime_connection' | 'realtime_change';

// Polling is authoritative; SSE only accelerates the next tick. One tick at a time.
export async function run(worker: {tick(reason:WakeReason):Promise<void>}, open: OpenStream, signal: AbortSignal, pollMs = 15000, onError: () => void = () => {}, extra?: WakeSource): Promise<void> {
  if (!Number.isFinite(pollMs) || pollMs < 1) throw new Error('Invalid polling interval');
  if (signal.aborted) return;
  let pending: WakeReason | undefined, inflight: Promise<void> | undefined;
  const wake = (reason: WakeReason) => {
    if (signal.aborted) return;
    if (inflight) { pending ??= reason; return; }
    inflight = (async () => {
      let next: WakeReason | undefined = reason;
      do {
        pending = undefined;
        try { await worker.tick(next); } catch { onError(); }
        next = pending as WakeReason | undefined;
      } while (next && !signal.aborted);
    })().finally(() => { inflight = undefined; });
  };
  const extraController = new AbortController();
  const extraWork = extra?.(change => wake(change ? 'realtime_change' : 'realtime_connection'), AbortSignal.any([signal,extraController.signal])).catch(onError);
  const timer = setInterval(() => wake('poll'), pollMs);
  wake('startup');
  try { await watch(open, () => wake('native_event'), signal); }
  finally { extraController.abort(); clearInterval(timer); await extraWork; await inflight; }
}
