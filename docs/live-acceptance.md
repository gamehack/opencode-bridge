# OpenCode Bridge live acceptance

The GitHub-hosted native workflow starts a disposable OpenCode 2.0.32 server and a deterministic OpenAI-compatible provider bound to loopback. It verifies the actual V2 HTTP/session/message/permission/interrupt contract without external provider credentials or billable inference.

The CI-only model reference is bridge-ci/hy4-flash-free. Its custom provider is local and deterministic; it does not impersonate the built-in opencode provider. The client and execution adapter accept an injected model reference for this test only. Production defaults remain exactly opencode/hy4-flash-free and reject any other provider/model.

The real Hy4 model requires the opencode provider to be authenticated in the server own data directory. A visible default model alone is insufficient. Before production dispatch, the Bridge verifies both:
- /api/provider contains the active opencode provider;
- /api/model/default is exactly opencode/hy4-flash-free, active, enabled and zero-cost.

Do not inject a production API key into GitHub Actions. The production smoke check must use the already authenticated server on the silicon-valley host or a separately provisioned credential approved by the owner.

## Production deployment constraints

ChatGPT owns code, tests and result interpretation. Operations agents may only perform explicitly delegated host operations. Do not alter existing Kilo, Codex, Claude or OpenCode services, or the legacy /opt/opencode-bridge directory.

The no-root deployment path currently stages a dedicated server on 127.0.0.1:4097, but its isolated XDG data directory does not inherit the existing OpenCode provider authentication. It must not be started until a dedicated opencode provider credential is provisioned safely, or the deployment is explicitly redesigned to use the already authenticated server at 127.0.0.1:49374. Never copy the whole OpenCode auth database or any unrelated provider credentials.

The Bridge worker does not listen on a port; it connects to the native API via OPENCODE_URL. The deployment gate stays false until a real no-tool prompt on the approved Hy4 model succeeds. Then test the Supabase queue, harmless echo approval, durable audit and active-task interrupt.

No production prompt, tool call, service start, credential read or database migration is performed by the CI workflow.
