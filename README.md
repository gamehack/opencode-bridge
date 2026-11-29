# OpenCode Bridge

Status: **production canary deployment candidate; live acceptance is in progress**. The owner has authorized direct deployment to the silicon-valley host. Deploy only from an exact GitHub commit SHA pinned at invocation time. The user-level systemd deployment path is maintained in this repository; the legacy root-level installer remains available for a dedicated system account.

Target: OpenCode v2.0.32, Node.js 24, Supabase Agent Coordination. Approved model: `opencode/hy4-flash-free`; the client rejects paid or unknown model tiers and does not fall back to paid models.

## Current production state

- Production Supabase schema has been applied: six `coord.opencode_*` tables, 14 RPCs, RLS enabled; only the wake table is in the Realtime publication.
- GitHub-hosted PostgreSQL integration CI passed.
- GitHub-hosted native OpenCode CI reached model discovery and session creation, but timed out waiting for the first prompt. This does not establish native prompt success.
- The existing production OpenCode server on port 49374 has a historical successful zero-cost session using the approved model. A new dedicated server on loopback port 4097 must still pass a live prompt smoke check.
- The Bridge worker itself does not listen on a port. It connects to the native OpenCode API via `OPENCODE_URL`.
- The deployment gate remains false until the production native API smoke check passes.

## Deployment

On the silicon-valley host, the no-root path is documented in [deploy/user/README.md](deploy/user/README.md). It runs as the existing `ubuntu` account and therefore has less OS-level isolation than the dedicated system account in `deploy/opencode-bridge.service`. It leaves the old `/opt/opencode-bridge` directory and existing Kilo, Codex, Claude and OpenCode processes untouched.

Both project workspaces use catch-all V2 `ask` rules so no tool silently bypasses the Bridge. The audited auto-approval engine approves only known ordinary actions bound to the active task, with durable audit; unknown actions remain pending. Do not rely on OpenCode's default permission behavior: if a tool is allowed natively, no permission request reaches the Bridge. The production acceptance sequence is: stage user units; start the dedicated loopback native server; verify the approved free model and a harmless no-tool prompt; set `OPENCODE_DEPLOYMENT_VERIFIED=true`; start the Bridge worker; verify a no-tool Bridge turn, a harmless `echo` approval and active-task interrupt. Do not enable the deployment gate before the native smoke check succeeds.

Never commit credentials, production data or raw tool output.
