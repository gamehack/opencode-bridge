import { watch } from './sse.ts';
import type { OpenStream } from './sse.ts';
import type { WakeSource } from './realtime.ts';
import type { Worker } from './state.ts';

// Polling is authoritative; SSE only accelerates the next tick. One tick at a time.
export async function run(worker: Pick<Worker,'tick'>, open: OpenStream, signal: AbortSignal, pollMs = 15000, onError: () => void = () => {}, extra?: WakeSource): Promise<void> {
  if (!Number.isFinite(pollMs) || pollMs < 1) throw new Error('Invalid polling interval');
  if (signal.aborted) return;
  let pending = false, inflight: Promise<void> | undefined;
  const wake = () => {
    if (signal.aborted) return;
    if (inflight) { pending = true; return; }
    inflight = (async () => {
      do { pending = false; try { await worker.tick(); } catch { onError(); } }
      while (pending && !signal.aborted);
    })().finally(() => { inflight = undefined; });
  };
  const extraController = new AbortController();
  const extraWork = extra?.(wake, AbortSignal.any([signal,extraController.signal])).catch(onError);
  const timer = setInterval(wake, pollMs);
  wake();
  try { await watch(open, wake, signal); }
  finally { extraController.abort(); clearInterval(timer); await extraWork; await inflight; }
}
