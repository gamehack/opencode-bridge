# OpenCode Bridge live acceptance

The GitHub-hosted native workflow starts a disposable OpenCode 2.0.32 server and a deterministic OpenAI-compatible provider bound to loopback. It verifies the actual V2 HTTP/session/message/permission/interrupt contract without external provider credentials or billable inference.

The CI-only model reference is bridge-ci/hy4-flash-free. Its custom provider is local and deterministic; it does not impersonate the built-in opencode provider. The client and execution adapter accept an injected model reference only when an explicit test-only constructor flag is set. Production defaults remain exactly opencode/hy4-flash-free and reject any other provider/model.

The real Hy4 model requires the opencode provider to be authenticated in the server own data directory. A visible default model alone is insufficient. Before production dispatch, the Bridge verifies both:
- /api/provider contains the active opencode provider;
- /api/model/default is exactly opencode/hy4-flash-free, active, enabled and zero-cost.

The current no-root deployment reuses the existing authenticated OpenCode server at 127.0.0.1:49374. The installer and service preflight perform only GET requests and never read/copy the OpenCode auth database. If the existing server is not authenticated or does not expose the approved free model, stop. A dedicated server on 127.0.0.1:4097 requires a separately provisioned provider credential; do not start it with an empty XDG data directory.

Do not inject production API keys into GitHub Actions. The production smoke check must use the existing authenticated server on the silicon-valley host.

The Bridge worker does not listen on a port; it connects to the native API via OPENCODE_URL. Keep OPENCODE_DEPLOYMENT_VERIFIED=false until a real no-tool Hy4 prompt succeeds. Then test the Supabase queue, harmless echo approval, durable audit and active-task interrupt.

No production prompt, tool call, service start, credential read or database migration is performed by the CI workflow.
