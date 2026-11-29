# Execution and command protocol (development milestone)

Not deployable. ChatGPT developed and tested this increment directly. Kilo and OpenCode remain operations-only; no other agent was delegated development.

## Native contract
Target OpenCode 2.0.32. The adapter uses the prior POC and current public V2 API documentation (https://opencode.ai/docs/api). The model switch payload, inbox, message order and permission source shape remain subject to a live 2.0.32 contract test. Use a dedicated Bridge-owned server/session set; do not concurrently steer its sessions through another client. Pin opencode/hy4-flash-free and fail closed on missing/mismatching model evidence. Disable paid providers and any model-routing plugins/agents that can select another model on the dedicated runtime before deployment. The adapter checks session and assistant model IDs; it cannot independently guarantee that upstream plugins or subagents never select paid models.

## SQL operator interface
The proposed schema uses two separate queues: coord.opencode_requests (control plane) and coord.opencode_commands (actual start_turn execution). Both draft files must be applied in order (db/core.sql, db/protocol.sql) in an isolated database first. Do not apply to production yet. Only a trusted SQL operator inserts requests. All payload keys are strict; never insert a secret or raw production data.

```sql
insert into coord.opencode_requests(idempotency_key,host,type,payload)
values(gen_random_uuid(),'silicon-valley-01','health_check','{}')
returning id,status;
-- Query the returned request ID:
select id,status,result from coord.opencode_requests where id='REQUEST_UUID';
```

Payloads:
- health_check: {}
- create_session: {"directory":"/absolute/authorized/workspace"}
- start_turn: {"session":"SESSION_UUID","text":"Authorized operations instruction"}
- interrupt_turn: {"session":"SESSION_UUID","target":"TURN_UUID"}
- approval_decision: {"session":"SESSION_UUID","target":"TURN_UUID","request":"per_...","decision":"once"} (or reject).

start_turn request success means durable queue admission only. Its result.turn_id identifies the actual task in coord.opencode_commands. Query that row for status/final_message. Interrupt acceptance is not cancellation; verify the turn's final status. Never automatically replay an uncertain mutation. Use a fresh idempotency UUID for a distinct instruction, query by the same key after timeout.

## Approval layers
1. Trusted SQL task admission/claim: no human approval delay; host, lease and task identity enforced.
2. Ordinary OpenCode tool permissions: optional autoApprove=true on a trusted worker; verify live tool/request/turn association, persist unique approval intent, re-read and check its digest, re-check lease, reply once, audit result. Unknown actions, unrelated or stale tool requests and user forms are not automatically answered. The native always decision is deliberately not used because it can store cross-task rules. Explicit decisions support once/reject.
3. Existing OS/tool environment: no privilege escalation or sandbox/OS policy change is made by this code. Must verify the actual approved unattended host environment and all required tool permissions at deployment. This is not a completed live three-layer approval acceptance.

Approval records retain IDs, action, digest, decision and status, not raw tool output or resource strings. An uncertain or lost approval acknowledgement must not be replayed. A blocked user interaction may require operator intervention. Final assistant text is capped at 16000 characters; no reasoning or raw tool payload is persisted. Text may still contain sensitive data; do not prompt the model with secrets or rely on truncation as redaction.

## Tests and remaining gates
Node 22.16.0 (type stripping), TypeScript 5.8.3: node --experimental-strip-types --test test/*.test.ts: 45 passed, 0 failed (18 new and 27 regression). Strict no-emit type check passed for all sources and tests. Native and Supabase RPC tests use mocks, not live endpoints. No PostgreSQL, Supabase CLI, Node 24 or direct server connection in this development environment. SQL is a draft, not verified by execution. Real permission round trip, active interrupt, full message correlation, long turns exceeding newest 100 messages (currently quarantine), crash/concurrency/RLS tests, actual model isolation, Supabase Realtime and systemd/deployment remain release gates. Polling and OpenCode SSE are wired through service(), which is not a deployment entrypoint. No production DB or server changes.
