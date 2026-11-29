# Live acceptance (not deployment)

ChatGPT owns the test code, test criteria and interpretation. Kilo is restricted to isolated environment preparation. No existing server or production database may be modified.

The native workflow installs exactly @opencode/cli@2.0.32 on a disposable hosted runner with clean HOME/XDG and no provider credentials; only the public free model is requested. It uses a random local password, loopback, a restrictive test-only permission policy and synthetic prompts. It fails on any unexpected API shape, tool resource, model, permission or interrupt result. Never rerun an uncertain mutation against the same session. Native tests use an in-memory approval audit fixture; the previous PostgreSQL CI covers persistent approval separately. This is not end-to-end hosted Supabase Realtime or production acceptance. CI failure must be investigated before deployment. Do not enable the systemd deployment gate.

Local regression: 54/54 tests passed and the new shell script passed bash -n. Native workflow results must be read from GitHub Actions; they are not asserted here. Current local container has no OpenCode or npm network access.
