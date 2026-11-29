# Integration readiness

- The first native CI failed because the clean runner had no authenticated OpenCode Console provider; model catalog and session creation succeeded, but the first inference failed. OpenCode documents that provider authentication is separate from model catalog visibility.
- The native CI uses a deterministic loopback custom provider named bridge-ci behind a real OpenCode 2.0.32 server. The test injects bridge-ci/hy4-flash-free into the client and execution adapter. Production defaults remain opencode/hy4-flash-free.
- This verifies native API, message correlation, permission request/reply, and interrupt without real provider credentials. It does not verify the live Hy4 inference endpoint.
- OpenCodeClient.checkDefaultModel checks /api/provider as well as model ID, enabled/status and zero-cost metadata. Missing provider authentication fails before session creation or prompt submission.
- Production smoke must verify the actual authenticated opencode provider and approved free model on the host. Never copy unrelated auth entries or place provider secrets in GitHub Actions.
