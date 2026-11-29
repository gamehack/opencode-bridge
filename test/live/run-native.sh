#!/usr/bin/env bash
set -euo pipefail
[[ $EUID != 0 ]]
if [[ -n ${OPENCODE_TEST_BINARY:-} ]]; then
  [[ $OPENCODE_TEST_BINARY == /* && -x $OPENCODE_TEST_BINARY ]]
else
  [[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
fi
root=$(mktemp -d); chmod 700 "$root"
server_pid= mock_pid=
cleanup(){
 rc=$?
 if [[ $rc -ne 0 ]]; then
  echo '=== deterministic provider trace (no prompts or credentials) ==='
  tail -n 40 "$root/mock.log" 2>/dev/null || true
  echo '=== native server diagnostic (filtered) ==='
  grep -Ei 'provider|config|error|warn|auth' "$root/server.log" 2>/dev/null | sed -E 's/(Bearer|Basic) [A-Za-z0-9+\/=._-]+/\1 [REDACTED]/g; s/(api[_-]?key|password)[=: ]+[^ ]+/\1=[REDACTED]/Ig' | tail -n 40 || true
 fi
 if [[ -n "$server_pid" ]]; then kill "$server_pid" 2>/dev/null || true; wait "$server_pid" 2>/dev/null || true; fi
 if [[ -n "$mock_pid" ]]; then kill "$mock_pid" 2>/dev/null || true; wait "$mock_pid" 2>/dev/null || true; fi
 rm -rf -- "$root"
 return "$rc"
}
trap cleanup EXIT
mkdir -p "$root/home" "$root/data" "$root/config" "$root/cache" "$root/work" "$root/server-work" "$root/npm"
printf '%s\n' disposable-opencode-bridge > "$root/work/.bridge-live-fixture"
cat > "$root/work/opencode.json" <<'JSON'
{
  "$schema": "https://opencode.ai/config.json",
  "update": "disable",
  "model": "bridge-ci/hy4-flash-free",
  "small_model": "bridge-ci/hy4-flash-free",
  "providers": {
    "bridge-ci": {
      "name": "OpenCode deterministic CI provider",
      "env": ["BRIDGE_CI_API_KEY"],
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "http://127.0.0.1:18444/v1",
        "timeout": 30000,
        "headerTimeout": 5000,
        "chunkTimeout": 5000
      },
      "models": {
        "hy4-flash-free": {
          "name": "Hy4 flash Free (deterministic CI stub)",
          "modelID": "hy4-flash-free",
          "cost": {"input": 0, "output": 0},
          "limit": {"context": 32768, "output": 4096},
          "capabilities": {"tools": true, "input": ["text"], "output": ["text"]}
        }
      }
    }
  },
  "permissions": [
    {"action": "*", "resource": "*", "effect": "deny"},
    {"action": "shell", "resource": "echo QJAI_LIVE_TOOL", "effect": "ask"},
    {"action": "shell", "resource": "sleep 30", "effect": "ask"}
  ]
}
JSON
umask 077
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))" > "$root/password"
clean=(env -i "PATH=$PATH" "HOME=$root/home" "XDG_DATA_HOME=$root/data" "XDG_CONFIG_HOME=$root/config" "XDG_CACHE_HOME=$root/cache" "BRIDGE_CI_API_KEY=test-stub-key")
MOCK_PROVIDER_API_KEY=test-stub-key MOCK_PROVIDER_PORT=18444 node test/live/mock-provider.mjs > "$root/mock.log" 2>&1 & mock_pid=$!
mock_ready=false
for i in {1..30}; do
 if node --input-type=module -e 'const r=await fetch("http://127.0.0.1:18444/health",{signal:AbortSignal.timeout(500)});if(!r.ok)process.exit(1)' >/dev/null 2>&1; then mock_ready=true; break; fi
 kill -0 "$mock_pid" 2>/dev/null || break
 sleep 1
done
[[ $mock_ready == true ]] || { echo 'FAIL: deterministic provider did not start'; exit 1; }
binary=${OPENCODE_TEST_BINARY:-"$root/npm/node_modules/.bin/opencode"}
if [[ -z ${OPENCODE_TEST_BINARY:-} ]]; then
  "${clean[@]}" npm install --prefix "$root/npm" --no-audit --no-fund --save-exact @opencode/cli@2.0.32
fi
[[ $("${clean[@]}" "$binary" --version) == *2.0.32* ]]
port=18443
(cd "$root/server-work"; exec "${clean[@]}" OPENCODE_PASSWORD="$(cat "$root/password")" "$binary" serve --hostname 127.0.0.1 --port "$port") > "$root/server.log" 2>&1 & server_pid=$!
ready=false
for i in {1..60}; do
 if node --input-type=module -e 'import {readFileSync} from "node:fs"; const key=readFileSync(process.argv[1],"utf8").trim();const r=await fetch("http://127.0.0.1:18443/api/info",{headers:{authorization:"Basic "+Buffer.from("opencode:"+key).toString("base64")},signal:AbortSignal.timeout(1500)});if(!r.ok)process.exit(1)' "$root/password" >/dev/null 2>&1; then ready=true; break; fi
 kill -0 "$server_pid" 2>/dev/null || break
 sleep 1
done
[[ $ready == true ]] || { echo 'FAIL: isolated native server not ready'; tail -n 30 "$root/server.log"; exit 1; }
LIVE_PROVIDER_MODE=stub LIVE_MODEL_REF=bridge-ci/hy4-flash-free LIVE_WORKSPACE="$root/work" LIVE_URL="http://127.0.0.1:$port" LIVE_PASSWORD_FILE="$root/password" node test/live/native.ts
