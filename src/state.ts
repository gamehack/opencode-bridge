export const MODEL = 'opencode/hy4-flash-free';
export type Status = 'queued' | 'claimed' | 'dispatching' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'needs_reconciliation';
export type Task = { id: string; host: string; session: string; message: string; directory: string; text: string; status: Status; worker: string };
export type Evidence = { session: string; message: string; model: string; outcome: 'pending' | 'succeeded' | 'failed' | 'cancelled' | 'unknown'; finalMessage?: string };
export type Reason = 'dispatch_uncertain' | 'invalid_evidence' | 'outcome_unknown' | 'orphaned_dispatch' | 'lease_expired' | 'verified_outcome';
export interface Store {
  claim(): Promise<Task | null>;
  active(): Promise<Task[]>;
  reap(): Promise<number>;
  renew(task: Task): Promise<boolean>;
  move(task: Task, next: Status, reason?: Reason, finalMessage?:string): Promise<boolean>;
}
// A release-specific adapter must prove message correlation from authoritative API reads,
// never from SSE alone. A successful submit means accepted, not completed.
export interface Execution {
  submit(task: Task): Promise<void>;
  inspect(task: Task): Promise<Evidence>;
}
export class Worker {
  private busy = false;
  constructor(privateStore: Store, privateExecution: Execution) { this.store = privateStore; this.execution = privateExecution; }
  private readonly store: Store;
  private readonly execution: Execution;
  // True means work may still be active. False requires a successful empty
  // authoritative active read and no claim; errors never certify idleness.
  async tick(): Promise<boolean> {
    if (this.busy) return true;
    this.busy = true;
    try {
      await this.store.reap();
      const active = await this.store.active();
      for (const task of active) await this.reconcile(task);
      const task = await this.store.claim();
      if (task) await this.dispatch(task);
      return active.length > 0 || task !== null;
    } finally { this.busy = false; }
  }
  private async dispatch(task: Task): Promise<void> {
    if (task.status !== 'claimed') throw new Error('Expected claimed task');
    // Commit dispatch intent before the external side effect. Never retry after ambiguity.
    if (!await this.store.move(task, 'dispatching')) return;
    const current: Task = { ...task, status: 'dispatching' };
    try { await this.execution.submit(current); }
    catch { await this.store.move(current, 'needs_reconciliation', 'dispatch_uncertain'); return; }
    await this.store.move(current, 'running');
  }
  private async reconcile(task: Task): Promise<void> {
    if (task.status === 'claimed' || task.status === 'dispatching') {
      await this.store.move(task, 'needs_reconciliation', 'orphaned_dispatch'); return;
    }
    if (task.status !== 'running' || !await this.store.renew(task)) return;
    let evidence: Evidence;
    try { evidence = await this.execution.inspect(task); }
    catch { return; } // Reads are retryable; no external operation is replayed.
    if (!evidence || evidence.session !== task.session || evidence.message !== task.message || evidence.model !== MODEL) {
      await this.store.move(task, 'needs_reconciliation', 'invalid_evidence'); return;
    }
    if (evidence.outcome === 'pending') return;
    if (evidence.outcome === 'succeeded' || evidence.outcome === 'failed' || evidence.outcome === 'cancelled') {
      await this.store.move(task, evidence.outcome, 'verified_outcome', evidence.finalMessage); return;
    }
    await this.store.move(task, 'needs_reconciliation', 'outcome_unknown');
  }
}
