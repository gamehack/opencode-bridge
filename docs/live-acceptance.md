# Production live acceptance

The owner has explicitly selected direct production deployment instead of further isolated-environment testing. ChatGPT owns all code and test interpretation; Claude Bridge is temporarily authorized for operational installation only. Kilo, Codex and the existing three Bridge services remain untouched.

## Verified before deployment

- Deployment source must be a clean checkout of the exact GitHub commit SHA supplied to the installer; record that SHA in the deployed marker and final report.
- Production Supabase schema: six `coord.opencode_*` tables, 14 RPCs, RLS enabled; Realtime publication includes only the wake table.
- PostgreSQL 17 CI passed, including concurrent claim and real logical-WAL publication checks.
- Existing OpenCode 2.0.32 process exposes `opencode/hy4-flash-free`; the host has a historical successful zero-cost session using this model.
- The GitHub-hosted native CI reached model discovery and session creation but timed out waiting for the first prompt. Its failure is not treated as proof of a model outage or proof of native API acceptance.

## Production acceptance sequence

1. Stage the user-level systemd units and the two project-level permission configs from the exact GitHub commit. Both workspaces use catch-all `ask` rules; the audited auto-approval engine automatically approves only known ordinary actions bound to the active task, and leaves unknown actions pending. Do not touch `/opt/opencode-bridge`, the existing OpenCode process on 49374, or the existing three Bridge services.
2. Start the new OpenCode native server on `127.0.0.1:4097`, using the existing approved model config but a separate XDG data/state/cache tree.
3. Verify `/api/info`, the exact default model and zero-cost tiers, then send one harmless no-tool prompt and verify the completed assistant response.
4. Only after step 3 succeeds, set `OPENCODE_DEPLOYMENT_VERIFIED=true` and start the Bridge worker. It uses Supabase credentials through systemd `LoadCredential`.
5. Verify a harmless no-tool task through the actual Supabase queue, then a harmless `echo` tool permission round-trip, durable approval audit, and active `sleep 30` interrupt/cancellation.
6. Confirm the worker is healthy, no paid model was selected, no public port is exposed, and the original services remain unchanged.

The Supabase REST and Realtime clients support legacy JWT service-role keys and new opaque `sb_secret_*` keys: opaque keys are sent through `apikey` only, and Realtime omits the JWT `access_token` field for them. The user-level systemd path runs as `ubuntu`; it cannot use mount-namespace directives such as `ProtectSystem`, `ProtectHome` or `PrivateTmp`. It uses `NoNewPrivileges`, `UMask=0077`, restricted address families, separate XDG paths and systemd credentials. This is a documented reduction in OS-level isolation compared with the root-installed dedicated service account.

Do not claim production acceptance until all steps above have real evidence. Do not set the deployment gate if the native smoke check fails.
