# Integration readiness (not deployed)

ChatGPT directly developed this increment. No production host or Supabase project was accessed or changed. No other agent was delegated development.

## Reconciliation
The first message request is descending with limit 100; subsequent pages use the opaque next cursor without order. Scan at most 20 pages within a 30-second pagination budget, detect repeated cursors and duplicate message IDs, and re-read the head after a multi-page scan. If the head changed, retry the read during a later tick. An unverified or capped result cannot complete a turn. The real 2.0.32 pagination contract still needs testing against a dedicated OpenCode server; current tests use mocks. See https://opencode.ai/docs/api.

## Realtime
A metadata-only coord.opencode_wake table contains host and revision; insert triggers on requests and commands update it. Only this table is added to supabase_realtime by db/realtime.sql. Do not publish the prompt/results tables or expose coord through PostgREST. Realtime uses Phoenix v2 frames, validates the subscription acknowledgement, filters by host, heartbeats every 20s, reconnects on loss, and coalesces with native SSE and 15s polling. It is a wake hint, not a source of task truth. Legacy service-role JWT required when enabled; if a deployment uses a newer secret key or private-channel-only Realtime settings, leave BRIDGE_REALTIME=false until compatible authentication is verified. See https://supabase.com/docs/guides/realtime/protocol.

## Tests
Local Node 22.16.0: 54 tests passed, 0 failed, including 9 new pagination, Realtime and configuration tests. Strict TypeScript check passed with skipLibCheck for ambient runtime declarations. bash -n passed for both shell scripts. systemd-analyze verify passed on a temporary copy of the unit with local executable/working-directory paths substituted. No service was started. No PostgreSQL binary, Supabase CLI or external package-network access in the local environment.

CI is designed to run the same unit tests on Node 24 and test all three SQL drafts against a fresh disposable PostgreSQL 17 service with test roles, publication, host/lease/approval checks and eight competing connections. No hosted Supabase project or production credentials are used. Read actual CI results before claiming DB integration passed. This does not test hosted Supabase PostgREST or Realtime.

## Deployment (stage only)
Use a reviewed commit. A dedicated OpenCode 2.0.32 server on loopback with a fixed endpoint must be provisioned and tested separately; do not replace the existing dynamic-port service. Native model routing must be constrained to the approved free model, including tools/subagents, and real permission and running interrupt must be verified.

The installation script requires a root-owned Node 24 executable under /opt or /usr; run only on the approved deployment host after staging approval. It copies files and reloads systemd without enabling or starting the unit. The Bridge user is separate from the OpenCode account; provide the two credential files root-owned mode 0600 under /etc/opencode-bridge and keep the directory 0700. The unit uses LoadCredential, a read-only filesystem sandbox and no capabilities. Keep OPENCODE_DEPLOYMENT_VERIFIED=false until DB integration, live server and actual execution-environment acceptance are completed. The environment example contains no secrets. Rollout and updates require a separate reviewed procedure; the installer deliberately refuses existing paths. No production migration is supplied or applied yet.
