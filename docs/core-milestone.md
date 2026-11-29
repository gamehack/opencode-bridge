# Historical core milestone (superseded; not a deployment guide)

This document records the early reusable TypeScript core milestone. Its "not deployable" status applies to that historical snapshot only. Current integration and deployment status is maintained in README.md, docs/integration-milestone.md and deploy/user/README.md.

- src/sse.ts: bounded SSE parsing, loopback Basic Auth, idle watchdog and bounded reconnect. Events are wake-up signals only.
- src/store.ts: HTTPS PostgREST RPC adapter; host/worker/command scoping, strict response checks and no automatic retries.
- src/state.ts: persistent dispatch intent, lease-aware transitions, exact session/message/model evidence and fail-closed quarantine.
- src/runner.ts: polling fallback, coalesced wakes and serialized ticks.
- db/core.sql: original schema draft.

The early tests used test doubles and did not include PostgreSQL or live OpenCode. The current repository has since added real PostgreSQL CI and an OpenCode 2.0.32 native API contract workflow. See the current integration report for the authoritative acceptance matrix.
