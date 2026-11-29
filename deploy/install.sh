#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ${1:-} != --stage || $# != 2 ]]; then
 echo 'Usage: sudo bash deploy/install.sh --stage /absolute/path/to/node24 (installs files only; never starts or enables service)'
 exit 2
fi
[[ $EUID == 0 && $2 == /* && -x $2 ]] || { echo 'Root and an absolute executable Node path required'; exit 1; }
node=$(realpath "$2")
[[ $("$node" -p 'process.versions.node.split(".")[0]') == 24 ]] || { echo 'Node 24 required'; exit 1; }
# ProtectHome would hide a Node runtime inside a user's home. Require a system path.
case "$node" in /usr/*|/opt/*) ;; *) echo 'Use a system-installed Node 24 under /usr or /opt'; exit 1;; esac
[[ $(stat -c '%u' "$node") == 0 ]] || { echo 'Node executable must be root-owned'; exit 1; }
# Initial installation only; do not overwrite a running or staged deployment.
for path in /opt/opencode-bridge /etc/opencode-bridge /etc/systemd/system/opencode-bridge.service; do
 [[ ! -e $path && ! -L $path ]] || { echo "Already exists: $path (upgrade requires separate reviewed procedure)"; exit 1; }
done
if ! getent passwd opencode-bridge >/dev/null; then useradd --system --user-group --no-create-home --shell /usr/sbin/nologin opencode-bridge; fi
install -d -m 0755 /opt/opencode-bridge/src
install -m 0644 src/*.ts /opt/opencode-bridge/src/
install -m 0644 package.json /opt/opencode-bridge/package.json
ln -s "$node" /opt/opencode-bridge/node
install -d -m 0700 /etc/opencode-bridge
install -m 0600 deploy/bridge.env.example /etc/opencode-bridge/bridge.env
install -m 0644 deploy/opencode-bridge.service /etc/systemd/system/opencode-bridge.service
systemctl daemon-reload
echo 'Staged only. Set root-only credentials and complete acceptance before enable/start. No database or native server changed.'
