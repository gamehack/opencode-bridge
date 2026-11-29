# User-level production deployment

This is the non-root deployment path for the current OpenCode Bridge release. It is separate from the legacy `/opt/opencode-bridge` directory and does not overwrite or stop the existing Kilo, Codex, Claude, or OpenCode processes.

## Runtime topology

- `opencode-native.service`: dedicated OpenCode 2.0.32 server on `127.0.0.1:4097`.
- `opencode-bridge.service`: Supabase worker. It does **not** listen on port 4097; it connects to the native server using `OPENCODE_URL`.
- The native server uses the existing `~/.config/opencode/opencode.json` model selection, which must be `opencode/hy4-flash-free`. Its XDG data/state/cache paths are separate from the existing server on port 49374.
- Bridge credentials are loaded with systemd `LoadCredential` from mode-0600 files. The installer extracts only the Supabase service-role key and OpenCode service password; it never prints them.
- Realtime is enabled for a legacy three-part JWT or a new `sb_secret_*` API key. Legacy JWTs are sent as `access_token`; opaque secret keys are sent only as the Realtime `apikey` query parameter. Unknown key formats retain the 15-second polling fallback.
- `OPENCODE_DEPLOYMENT_VERIFIED=false` is written initially. Set it to `true` only after the native server has passed the production model/API smoke check.

## Install

Run as the existing `ubuntu` account, not root:

```bash
bash /path/to/release/deploy/user/install-user.sh /path/to/release <exact-40-character-commit-sha>
```

The installer verifies the exact commit supplied as its second argument, Node.js 24, OpenCode 2.0.32, existing project URL and free model. It installs project-level permission files in both workspaces: native smoke tests ask for shell, and both workspaces use a catch-all `ask` rule so no tool silently bypasses the Bridge. The Bridge auto-approves only its known ordinary action set after current-task binding and durable audit; unknown actions remain pending for explicit handling. This is essential: OpenCode V2 defaults can allow shell without emitting a permission request, in which case the Bridge cannot audit or approve it. It stages code, credentials, environment and user units, runs user-unit verification, and reloads the user manager. It does **not** enable or start services and does not change linger.

After the native server passes a harmless production prompt, enable linger and start `opencode-native.service`. Then set the Bridge deployment gate to true and start `opencode-bridge.service`. Verify a no-tool Bridge turn before testing the harmless `echo` approval and interrupt path.

## Security notes

A systemd user unit cannot use mount-namespace settings such as `ProtectSystem=`, `ProtectHome=` or `PrivateTmp=` without privileges. This path therefore runs as `ubuntu` and uses `NoNewPrivileges=yes`, `UMask=0077`, `RestrictAddressFamilies=`, separate XDG directories, loopback-only native API and systemd credentials. This is less isolated than the dedicated system account in `deploy/opencode-bridge.service`; it is the available no-root option on this host.

No public listener is created. Port 4097 is loopback-only. The existing OpenCode server on 49374 and legacy `/opt/opencode-bridge` directory remain untouched.
