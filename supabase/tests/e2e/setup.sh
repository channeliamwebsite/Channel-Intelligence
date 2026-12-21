#!/usr/bin/env bash
# TEST-ONLY: (re)builds the local e2e database used by `vite --mode e2e`.
#
#   PSQL=".../psql.exe" bash supabase/tests/e2e/setup.sh
#
# 1. applies migrations 0001..0013 to a FRESH database channeliam_test_e2e on the
#    local throwaway PostgreSQL (127.0.0.1:55432) and runs the database tests,
# 2. creates the `authenticator` login role PostgREST connects as,
# 3. loads seed.sql (test users and data that exist only in this database).
#
# Then start, each in its own terminal (same JWT_SECRET in both):
#   PGRST_DB_URI=postgres://authenticator@127.0.0.1:55432/channeliam_test_e2e \
#   PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon PGRST_SERVER_PORT=38330 \
#   PGRST_JWT_SECRET=$JWT_SECRET  postgrest
#   JWT_SECRET=$JWT_SECRET node supabase/tests/e2e/auth-stub.mjs
#   npx vite --mode e2e --port 3002
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
PSQL="${PSQL:-psql}"
ADMIN="${PG_ADMIN_URL:-postgresql://postgres@127.0.0.1:55432/postgres}"
DB=channeliam_test_e2e
TARGET="${ADMIN%/*}/$DB"

TEST_DB="$DB" bash "$HERE/../../scripts/run-db-tests.sh" 13 --shim | grep -E "passed|FAIL|applied 20261219000013"

"$PSQL" "$TARGET" -X -q -v ON_ERROR_STOP=1 <<'SQL'
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then
    create role authenticator login noinherit;
  end if;
end $$;
grant anon, authenticated, service_role to authenticator;
SQL
"$PSQL" "$TARGET" -X -q -1 -v ON_ERROR_STOP=1 -f "$HERE/seed.sql"
echo "· e2e database ready: $DB"
