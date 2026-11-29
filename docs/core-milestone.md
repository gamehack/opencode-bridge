# Core development milestone (not deployable)

This increment is a reusable, dependency-free TypeScript core. It is not a complete Bridge daemon.

- `src/sse.ts`: bounded SSE parsing, loopback Basic Auth, idle watchdog and bounded reconnect. Events are only wake-up signals; no raw event payloads or replay assumption.
- `src/store.ts`: HTTPS PostgREST RPC adapter; host/worker/command scoping, strict response checks, no automatic retries.
- `src/state.ts`: persistent dispatch intent, lease-aware transitions, exact session/message/model evidence and fail-closed quarantine.
- `src/runner.ts`: polling (15s by default) even during SSE outages; coalesces wakes and serializes ticks.
- `db/core.sql`: isolated-test schema draft with private coord tables, RLS, service-role-only invoker RPCs, idempotency, atomic claim, 120s leases and transactional status audit.

One active turn per host is a conservative initial choice. A quarantined session cannot accept another turn. The worker UUID must be fresh per process. The Execution interface must impose bounded API timeouts (less than the lease) and validate real OpenCode v2.0.32 response correlation. It is not yet connected to the initial client. SSE does not establish completion. The store is for trusted server configuration only, not a tenant authorization boundary. No production migrations have been applied.

Tests actually executed in ChatGPT's local environment (Node 22.16.0, TypeScript 5.8.3): `node --experimental-strip-types --test test/core.test.ts`: 18 passed, 0 failed. Strict no-emit type check passed for the new files and test. Test doubles simulate HTTP/RPC and execution; there was no PostgreSQL/Supabase CLI or live OpenCode connection. Node 24 runtime is the production target and still needs direct verification.

Remaining gates: real API message/model correlation, permission round trip and live interrupt, command/session registration and complete existing command protocol, three-layer automatic permission audit, Supabase Realtime wake-ups (polling currently works without them), real DB concurrency/RLS tests, formal migration, production service/deployment and end-to-end acceptance. Do not deploy this milestone. 
