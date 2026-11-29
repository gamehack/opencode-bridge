#!/usr/bin/env bash
set -euo pipefail
# CI only, clean unprivileged VM, no external credentials or existing OpenCode process.
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && $EUID != 0 ]]
root=$(mktemp -d); chmod 700 "$root"
server_pid=
cleanup(){ if [[ -n $server_pid ]]; then kill "$server_pid" 2>/dev/null || true; wait "$server_pid" 2>/dev/null || true; fi; rm -rf -- "$root"; }
trap cleanup EXIT
mkdir -p "$root/home" "$root/data" "$root/config" "$root/cache" "$root/work" "$root/npm"
printf '%s\n' disposable-opencode-bridge > "$root/work/.bridge-live-fixture"
# deny every other tool and explicitly require a permission for the two benign commands.
cat > "$root/work/opencode.json" <<'JSON'
{"model":"opencode/hy4-flash-free","permissions":[{"action":"*","resource":"*","effect":"deny"},{"action":"shell","resource":"echo QJAI_LIVE_TOOL","effect":"ask"},{"action":"shell","resource":"sleep 30","effect":"ask"}]}
JSON
umask 077
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))" > "$root/password"
clean=(env -i "PATH=$PATH" "HOME=$root/home" "XDG_DATA_HOME=$root/data" "XDG_CONFIG_HOME=$root/config" "XDG_CACHE_HOME=$root/cache")
"${clean[@]}" npm install --prefix "$root/npm" --no-audit --no-fund --save-exact @opencode/cli@2.0.32
binary="$root/npm/node_modules/.bin/opencode"
[[ $("${clean[@]}" "$binary" --version) == *2.0.32* ]]
port=18443
(cd "$root/work"; exec "${clean[@]}" OPENCODE_PASSWORD="$(cat "$root/password")" "$binary" serve --hostname 127.0.0.1 --port "$port") > "$root/server.log" 2>&1 & server_pid=$!
ready=false
for i in {1..60}; do
 if node --input-type=module -e 'import {readFileSync} from "node:fs"; const key=readFileSync(process.argv[1],"utf8").trim();const r=await fetch("http://127.0.0.1:18443/api/info",{headers:{authorization:"Basic "+Buffer.from("opencode:"+key).toString("base64")},signal:AbortSignal.timeout(1500)});if(!r.ok)process.exit(1)' "$root/password" >/dev/null 2>&1; then ready=true; break; fi
 kill -0 "$server_pid" 2>/dev/null || break
 sleep 1
done
[[ $ready == true ]] || { echo 'FAIL: isolated native server not ready'; exit 1; }
LIVE_WORKSPACE="$root/work" LIVE_URL="http://127.0.0.1:$port" LIVE_PASSWORD_FILE="$root/password" node test/live/native.ts
