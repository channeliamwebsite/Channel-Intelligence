#!/usr/bin/env bash
# Apply migrations 0001..N to a FRESH database and run tests 0001..N.
#
#   supabase/scripts/run-db-tests.sh <N> [--shim]
#
# Environment:
#   PG_ADMIN_URL  admin connection to the server (default: local throwaway test
#                 instance postgresql://postgres@127.0.0.1:55432/postgres)
#   TEST_DB       database to (re)create (default channeliam_test). It is DROPPED
#                 and recreated on every run: never point this at a real database.
#   PSQL          psql binary (default: psql on PATH)
#
# --shim loads tests/support/supabase_shim.sql first (plain PostgreSQL only).
# Against a Supabase local stack, omit --shim: auth/roles already exist.
set -euo pipefail

N="${1:?usage: run-db-tests.sh <N> [--shim]}"
SHIM="${2:-}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
PSQL="${PSQL:-psql}"
ADMIN="${PG_ADMIN_URL:-postgresql://postgres@127.0.0.1:55432/postgres}"
DB="${TEST_DB:-channeliam_test}"
TARGET="${ADMIN%/*}/$DB"

case "$DB" in channeliam_test*) ;; *) echo "Refusing: TEST_DB must start with channeliam_test" >&2; exit 2;; esac

"$PSQL" "$ADMIN" -X -q -v ON_ERROR_STOP=1 -c "drop database if exists $DB with (force)" -c "create database $DB"

run() { "$PSQL" "$TARGET" -X -q -v ON_ERROR_STOP=1 "$@"; }

if [ "$SHIM" = "--shim" ]; then
  run -f "$HERE/tests/support/supabase_shim.sql" >/dev/null
  echo "· loaded test-only Supabase shim"
fi

for i in $(seq -f "%04g" 1 "$N"); do
  m=$(ls "$HERE"/migrations/2026121900${i}_*.sql 2>/dev/null | head -1 || true)
  [ -n "$m" ] || { echo "Missing migration $i" >&2; exit 1; }
  run -1 -f "$m"
  echo "· applied $(basename "$m")"
done

status=0
for i in $(seq -f "%04g" 1 "$N"); do
  t=$(ls "$HERE"/tests/database/${i}_*.test.sql 2>/dev/null | head -1 || true)
  [ -n "$t" ] || continue
  echo "── $(basename "$t")"
  if ! { echo "begin;"; cat "$HERE/tests/support/test_helpers.sql"; cat "$t"; echo "rollback;"; } \
       | "$PSQL" "$TARGET" -X -q -A -t -v ON_ERROR_STOP=1 2>&1 | grep -v '^$'; then
    status=1
  fi
done
exit $status
