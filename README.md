# OpenCode Bridge

Status: **production canary deployment candidate; production preflight not yet run**. The owner authorized direct deployment to the silicon-valley host. Deploy only from an exact GitHub commit SHA pinned at invocation time. The default no-root path reuses the already authenticated OpenCode server on loopback port 49374; it does not launch or modify a second native server.

Target: OpenCode v2.0.32, Node.js 24, Supabase Agent Coordination. Production model is fixed to opencode/hy4-flash-free; the production client rejects paid/unknown models and refuses to dispatch if the opencode provider is not authenticated. The CI-only custom provider injection is explicit and disabled by default.

## Current production state

- Production Supabase schema was applied: six coord.opencode_* tables, 14 RPCs, RLS enabled; only the wake table is in the Realtime publication. The formal migration-history adoption remains outstanding.
- PostgreSQL 17 integration CI passed, including concurrent claim and real pgoutput tests.
- Native OpenCode 2.0.32 contract CI passed using a deterministic loopback custom provider named bridge-ci. It verifies native HTTP/session/message/permission/interrupt behavior without production provider credentials.
- The CI test does not verify the real Hy4 endpoint. The production preflight must verify the existing server on 127.0.0.1:49374 exposes an authenticated opencode provider and the exact zero-cost Hy4 model.
- The Bridge worker itself does not listen on a port. It connects to the native OpenCode API via OPENCODE_URL.

## Deployment

The no-root deployment path is documented in deploy/user/README.md. It runs as the existing ubuntu account, reuses the existing authenticated OpenCode server on 127.0.0.1:49374 and leaves its process, config, XDG data and sessions untouched. It copies only the OpenCode server password and Supabase service-role key into Bridge-owned mode-0600 credential files. It does not copy OpenCode provider auth or any unrelated provider credentials.

The installer performs read-only GET checks for the native API version, active opencode provider, and exact zero-cost model before staging. The user systemd unit repeats those checks before startup. If the existing server/provider/model is unavailable, installation stops; the dedicated 4097 prototype is not started because its isolated XDG data has no authenticated provider credential.

Both Bridge workspaces use catch-all V2 ask rules so tools cannot silently bypass the Bridge. The audited auto-approval engine approves only known ordinary actions bound to the active task, with durable audit; unknown actions remain pending. Keep OPENCODE_DEPLOYMENT_VERIFIED=false until a real Hy4 no-tool prompt, harmless echo approval, durable audit and active-task interrupt have been verified against the existing server.

Never commit credentials, production data or raw tool output.
