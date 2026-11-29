#!/usr/bin/env bash
# Experimental dedicated-server prototype only; not installed by the default no-root deployment.
# Do not run until a separate opencode provider credential is provisioned.
set -euo pipefail
: "${CREDENTIALS_DIRECTORY:?systemd LoadCredential is required}"
: "${NODE:?NODE must point to Node.js 24}"
: "${OPENCODE_CLI:?OPENCODE_CLI must point to the installed OpenCode CLI}"
credential="$CREDENTIALS_DIRECTORY/opencode-service-json"
[[ -r "$credential" && -x "$NODE" && -x "$OPENCODE_CLI" ]]
export OPENCODE_SERVER_PASSWORD="$("$NODE" - "$credential" <<'NODE'
const fs = require('node:fs');
const value = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).password;
if (typeof value !== 'string' || !value || /[\r\n]/.test(value)) process.exit(2);
process.stdout.write(value);
NODE
)"
exec "$OPENCODE_CLI" serve --hostname 127.0.0.1 --port 4097
