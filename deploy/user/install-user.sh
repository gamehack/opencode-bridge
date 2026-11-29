#!/usr/bin/env bash
set -euo pipefail
umask 077

SOURCE="${1:-}"
EXPECTED_COMMIT="${2:-}"
NODE=/opt/nodejs-v24.21.0/bin/node
OPENCODE_CLI="$HOME/.npm-global/bin/opencode"
SUPABASE_ENV_FILE="${SUPABASE_ENV_FILE:-/etc/kilo-bridge/bridge.env}"
SERVICE_JSON="$HOME/.config/opencode/service.json"
MODEL_CONFIG="$HOME/.config/opencode/opencode.json"
APP="$HOME/.local/lib/opencode-bridge"
CONFIG="$HOME/.config/opencode-bridge"
DATA="$HOME/.local/share/opencode-bridge"
STATE="$HOME/.local/state/opencode-bridge"
CACHE="$HOME/.cache/opencode-bridge"
UNIT_DIR="$HOME/.config/systemd/user"
RUNTIME="/run/user/$(id -u)"

if [[ $EUID -eq 0 ]]; then echo 'Run as the ubuntu user, never as root'; exit 1; fi
if [[ -z "$SOURCE" || ! -d "$SOURCE/.git" || ! "$EXPECTED_COMMIT" =~ ^[0-9a-f]{40}$ ]]; then
  echo 'Usage: bash deploy/user/install-user.sh /absolute/path/to/release <exact-40-character-commit-sha>'
  exit 2
fi
[[ -x "$NODE" && "$("$NODE" --version)" == v24.* ]] || { echo 'Node.js 24 not found'; exit 1; }
[[ -x "$OPENCODE_CLI" && "$("$OPENCODE_CLI" --version)" == *2.0.32* ]] || { echo 'OpenCode CLI 2.0.32 not found'; exit 1; }
[[ "$(git -C "$SOURCE" rev-parse HEAD)" == "$EXPECTED_COMMIT" ]] || { echo 'Source commit mismatch'; exit 1; }
[[ -z "$(git -C "$SOURCE" status --porcelain)" ]] || { echo 'Source worktree is not clean'; exit 1; }
for f in src/main.ts src/service.ts src/control-store.ts src/client.ts package.json deploy/user/run-native-server.sh deploy/user/opencode-native.service deploy/user/opencode-bridge.service deploy/user/native-workspace.opencode.json deploy/user/bridge-workspace.opencode.json; do
  [[ -f "$SOURCE/$f" ]] || { echo "Missing release file: $f"; exit 1; }
done
[[ -r "$SUPABASE_ENV_FILE" && -r "$SERVICE_JSON" && -r "$MODEL_CONFIG" ]] || { echo 'Required existing credential/config source is not readable'; exit 1; }
for p in "$APP" "$CONFIG" "$DATA" "$STATE" "$CACHE" "$UNIT_DIR/opencode-native.service" "$UNIT_DIR/opencode-bridge.service"; do
  [[ ! -e "$p" && ! -L "$p" ]] || { echo "Refusing to overwrite existing path: $p"; exit 1; }
done
[[ -S "$RUNTIME/bus" ]] || { echo 'User systemd bus is unavailable'; exit 1; }
if ss -H -ltn 2>/dev/null | awk '{print $4}' | grep -Eq '(^|:)4097$'; then
  echo 'Port 4097 is already in use'; exit 1
fi

committed=0
cleanup() {
  rc=$?
  if [[ $rc -ne 0 && $committed -eq 0 ]]; then
    rm -f -- "$UNIT_DIR/opencode-native.service" "$UNIT_DIR/opencode-bridge.service"
    rm -rf -- "$APP" "$CONFIG" "$DATA" "$STATE" "$CACHE"
    export XDG_RUNTIME_DIR="$RUNTIME"
    systemctl --user daemon-reload >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

install -d -m 0700 "$APP" "$APP/src" "$APP/deploy/user" "$CONFIG/credentials" \
  "$DATA/native/work" "$DATA/native/data" "$DATA/bridge/work" "$DATA/bridge-home" \
  "$STATE/native" "$STATE/bridge" "$CACHE/native" "$CACHE/bridge"
chmod 0700 "$APP" "$CONFIG" "$DATA" "$STATE" "$CACHE"

cp -a "$SOURCE/src/." "$APP/src/"
install -m 0644 "$SOURCE/package.json" "$APP/package.json"
install -m 0644 "$SOURCE/deploy/user/opencode-native.service" "$APP/deploy/user/opencode-native.service"
install -m 0644 "$SOURCE/deploy/user/opencode-bridge.service" "$APP/deploy/user/opencode-bridge.service"
install -m 0755 "$SOURCE/deploy/user/run-native-server.sh" "$APP/deploy/user/run-native-server.sh"
install -m 0644 "$SOURCE/deploy/user/native-workspace.opencode.json" "$DATA/native/work/opencode.json"
install -m 0644 "$SOURCE/deploy/user/bridge-workspace.opencode.json" "$DATA/bridge/work/opencode.json"
printf '%s\n' "$EXPECTED_COMMIT" > "$APP/DEPLOYED_COMMIT"
chmod 0644 "$APP/DEPLOYED_COMMIT"

# Parse dotenv data without sourcing or executing the existing Kilo environment file.
# Secret values are written directly to mode-0600 files and are never printed.
"$NODE" - "$SUPABASE_ENV_FILE" "$SERVICE_JSON" "$MODEL_CONFIG" "$CONFIG/credentials" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const [envPath, servicePath, modelPath, target] = process.argv.slice(2);
const source = fs.readFileSync(envPath, 'utf8');
function envValue(name) {
  const line = source.split(/\r?\n/).find(x => new RegExp('^\\s*(?:export\\s+)?' + name + '\\s*=').test(x));
  if (!line) throw new Error('Missing ' + name);
  let value = line.slice(line.indexOf('=') + 1).trim();
  if (value.startsWith('"')) value = JSON.parse(value);
  else if (value.startsWith("'")) {
    if (!value.endsWith("'")) throw new Error('Invalid quoted ' + name);
    value = value.slice(1, -1);
  } else value = value.replace(/\s+#.*$/, '').trim();
  if (typeof value !== 'string' || !value || /[\r\n]/.test(value)) throw new Error('Invalid ' + name);
  return value;
}
const url = new URL(envValue('SUPABASE_URL'));
if (url.protocol !== 'https:' || url.hostname !== 'xnndeqrduxkdlwcdklbc.supabase.co' || url.pathname !== '/' || url.search || url.hash) throw new Error('Supabase project mismatch');
const key = envValue('SUPABASE_SERVICE_ROLE_KEY');
const legacyJwt = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key);
if (!legacyJwt && !key.startsWith('sb_secret_')) throw new Error('Unsupported Supabase service key format');
const service = JSON.parse(fs.readFileSync(servicePath, 'utf8'));
const password = service.password;
if (typeof password !== 'string' || !password || /[\r\n]/.test(password)) throw new Error('Invalid OpenCode service password');
const model = JSON.parse(fs.readFileSync(modelPath, 'utf8'));
if (model.model !== 'opencode/hy4-flash-free') throw new Error('Approved free model is not configured');
fs.writeFileSync(path.join(target, 'supabase-key'), key + '\n', { mode: 0o600, flag: 'wx' });
fs.writeFileSync(path.join(target, 'opencode-password'), password + '\n', { mode: 0o600, flag: 'wx' });
process.stdout.write('credential stored');
NODE
REALTIME_KIND="$("$NODE" - "$CONFIG/credentials/supabase-key" <<'NODE'
const fs = require('node:fs');
const key = fs.readFileSync(process.argv[2], 'utf8').trim();
process.stdout.write(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key) || key.startsWith('sb_secret_') ? 'true' : 'false');
NODE
)"
SUPABASE_URL_VALUE='https://xnndeqrduxkdlwcdklbc.supabase.co'
cat > "$CONFIG/bridge.env" <<EOF
SUPABASE_URL=$SUPABASE_URL_VALUE
BRIDGE_HOST_ID=silicon-valley-01
OPENCODE_URL=http://127.0.0.1:4097
BRIDGE_AUTO_APPROVE=true
BRIDGE_REALTIME=$REALTIME_KIND
OPENCODE_DEPLOYMENT_VERIFIED=false
EOF
chmod 0600 "$CONFIG/bridge.env"

install -m 0644 "$SOURCE/deploy/user/opencode-native.service" "$UNIT_DIR/opencode-native.service"
install -m 0644 "$SOURCE/deploy/user/opencode-bridge.service" "$UNIT_DIR/opencode-bridge.service"

export XDG_RUNTIME_DIR="$RUNTIME"
systemctl --user daemon-reload
systemd-analyze --user verify "$UNIT_DIR/opencode-native.service" "$UNIT_DIR/opencode-bridge.service"
committed=1

echo "Staged commit: $EXPECTED_COMMIT"
echo "Application: $APP"
echo "User units: $UNIT_DIR"
echo "Realtime: $REALTIME_KIND (false means 15-second polling fallback)"
echo 'Deployment gate remains false. No service was enabled or started.'
