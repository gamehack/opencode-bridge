# OpenCode Bridge

Status: development baseline, NOT deployable. ChatGPT owns development and tests; Kilo Bridge and OpenCode are operations-only agents.

Target: OpenCode v2.0.32, Node.js 24, TypeScript, loopback HTTP/SSE, existing Supabase Agent Coordination. Approved model: `opencode/hy4-flash-free`; no paid fallback. All three ordinary permission-approval layers are to be automated for authorized operations, with durable audit and no approval of unrelated or orphaned requests.

The initial adapter is deliberately fail-closed when the server's model or session shape cannot be verified. The mock tests do not establish actual server compatibility. Remaining release gates: version-specific session/model schema, real permission round trip and running interrupt, SSE reconciliation, durable queue and migrations, approval auditing, systemd and end-to-end tests. Do not deploy this baseline.

Run initial tests with Node.js 24: `node --test test/*.test.ts` (Node 22.16 additionally requires `--experimental-strip-types`). No dependencies in this initial baseline. Never commit credentials, production data or raw tool output.
