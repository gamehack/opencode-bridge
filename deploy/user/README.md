# User-level production deployment

This is the non-root deployment path for the current OpenCode Bridge release. It runs as the existing ubuntu account and reuses the already authenticated OpenCode 2.0.32 server at 127.0.0.1:49374. It does not create, restart, reconfigure or stop that server. It does not overwrite or stop the existing Kilo, Codex or Claude Bridge processes or the legacy /opt/opencode-bridge directory.

## Runtime topology

- The existing OpenCode service on 127.0.0.1:49374 remains the native execution API. It keeps its existing XDG data, OpenCode Console authentication, provider settings and sessions.
- opencode-bridge.service is the only new user unit. It connects to the existing native API through OPENCODE_URL; it does not listen on a port.
- The installer reads the existing OpenCode service password from ~/.config/opencode/service.json and the Supabase service-role key from the Kilo Bridge environment file. It copies only these two values into Bridge-owned mode-0600 credential files. It never copies the OpenCode auth database or other provider credentials.
- Before staging, the installer makes read-only GET requests to /api/info, /api/provider and /api/model/default. It requires OpenCode 2.0.32, an active opencode provider and exactly opencode/hy4-flash-free with enabled=true, status=active and zero cost. If any condition fails, it stops and cleans only paths it created.
- The Bridge service repeats the native API/provider/model preflight in ExecStartPre. A missing/expired OpenCode Console login prevents startup rather than allowing a failed first prompt.
- Realtime is enabled for a legacy three-part JWT or a supported sb_secret_* key; otherwise the Bridge retains 15-second polling.

## Install

Run as the existing ubuntu account, not root:

    bash /path/to/release/deploy/user/install-user.sh /path/to/release <exact-40-character-commit-sha>

The installer verifies the exact commit, Node.js 24, OpenCode CLI 2.0.32, source cleanliness, existing server listener, Supabase project and configured free model. It does not source or execute the existing Kilo dotenv file; it parses only the expected variables. It stages the Bridge application, its own XDG data/config/state/cache paths, credentials and one user systemd unit. It does not install or start opencode-native.service, does not modify linger, and does not start any service. The deployment gate is written as false.

After staging, perform a real no-tool prompt on the existing Hy4 provider, then enable the Bridge deployment gate and start opencode-bridge.service. Verify a harmless echo approval, durable approval audit and active-task interrupt.

## Dedicated native server prototype

The files opencode-native.service, run-native-server.sh and native-workspace.opencode.json are an experimental dedicated-server prototype. They are not installed by the default user-level installer. Its separate XDG data directory does not inherit the existing OpenCode Console authentication. Do not enable it until a dedicated opencode provider credential has been explicitly provisioned and the native model preflight succeeds. Do not copy the entire auth database.

## Security notes

A systemd user unit cannot use mount-namespace settings such as ProtectSystem, ProtectHome or PrivateTmp without privileges. This path therefore runs as ubuntu and has less OS-level isolation than the dedicated system account in deploy/opencode-bridge.service. It uses NoNewPrivileges=yes, UMask=0077, RestrictAddressFamilies, separate Bridge XDG directories, loopback-only native API and systemd credentials.

No public listener is created. The existing OpenCode server on 49374 and legacy /opt/opencode-bridge directory remain untouched.

## Adaptive scheduler

Default active/error/disconnected polling remains 15s; only a successful empty active-work read and healthy host-scoped Realtime allow 60s idle polling. A command notification wakes immediately; connection loss wakes fast fallback. Native heartbeat frames do not generate SQL work, and native wake hints while idle with healthy Realtime are ignored; active native hints are rate limited (1s default). Unknown event shapes still serve as hints. All authoritative lease, approval and outcome checks remain unchanged. No schema/credential/model change. Idle scans and control-lease checks may be delayed to 60s (turn lease 120s, control lease 180s). Set BRIDGE_IDLE_POLL_INTERVAL_MS=15000 to disable idle slowdown; BRIDGE_POLL_INTERVAL_MS accepts 1000–15000, idle must be >= normal and <=60000. Verify actual deployed source and service before staging an upgrade; do not rerun the installer over an existing installation.