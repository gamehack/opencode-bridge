#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
# Deliberately require a disposable local DB, no arbitrary URL or production endpoint.
export PGHOST=127.0.0.1 PGPORT=5432 PGDATABASE=opencode_ci PGUSER=postgres
: "${PGPASSWORD:?Set disposable CI database password}"
[[ "$(psql -XAt -v ON_ERROR_STOP=1 -c 'select current_database()')" == opencode_ci ]]
[[ "$(psql -XAt -c "select count(*) from pg_namespace where nspname='coord'")" == 0 ]] || { echo 'Database is not clean'; exit 1; }
for f in test/db/bootstrap.sql db/core.sql db/protocol.sql db/realtime.sql test/db/integration.sql; do psql -X -v ON_ERROR_STOP=1 -f "$f"; done
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
pids=()
for i in {1..8}; do
 (psql -XAt -v ON_ERROR_STOP=1 -c "set role service_role; select coalesce(public.opencode_claim('race',gen_random_uuid())->>'id','NONE');" > "$tmp/$i") & pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
[[ "$(grep -hE '^[0-9a-f-]{36}$' "$tmp"/* | wc -l)" == 1 ]]
[[ "$(psql -XAt -c "select count(*) from coord.opencode_commands where host='race' and status='claimed'")" == 1 ]]
echo 'PASS: exactly one concurrent claimant'
psql -X -v ON_ERROR_STOP=1 -f test/db/replication.sql
