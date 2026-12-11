#!/usr/bin/env bash
# Apply every migration to a fresh database and run the RLS tests.
# Works against plain Postgres (CI service container) or a local Supabase.
#
#   DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres scripts/db-test.sh
#
# DB_ORDER=production applies the migrations in the order production had
# them: 0001 to 0072, 0074 to 0077, then 0073, then 0078 onwards. The
# default is number order, as staging and a fresh project have them.
# DB_PREFIX names the throwaway database (default akana_test).
set -euo pipefail
# Migrations are also run in the Supabase SQL editor, which does not understand
# psql meta-commands. A line starting with a backslash fails there (7 December 2026).
if grep -n '^\\' supabase/migrations/*.sql; then echo "psql meta-command in a migration: remove it" >&2; exit 1; fi
cd "$(dirname "$0")/.."

: "${DATABASE_URL:?set DATABASE_URL}"
ORDER="${DB_ORDER:-number}"
DB="${DB_PREFIX:-akana_test}_$(date +%s)_$$"
ADMIN_URL="$DATABASE_URL"
BASE_URL="${DATABASE_URL%/*}"

migrations=()
case "$ORDER" in
  number)
    for f in supabase/migrations/*.sql; do migrations+=("$f"); done
    ;;
  production)
    late=""
    for f in supabase/migrations/*.sql; do
      case "$(basename "$f")" in
        0073_*) late="$f"; continue ;;
      esac
      migrations+=("$f")
      if [[ "$(basename "$f")" == 0077_* && -n "$late" ]]; then migrations+=("$late"); late=""; fi
    done
    if [[ -n "$late" ]]; then echo "0073 was not placed after 0077" >&2; exit 1; fi
    ;;
  *) echo "DB_ORDER must be number or production" >&2; exit 1 ;;
esac

psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -q -c "create database $DB"
trap 'psql "$ADMIN_URL" -q -c "drop database if exists $DB (force)" >/dev/null' EXIT
TEST_URL="$BASE_URL/$DB"

echo "order $ORDER"
psql "$TEST_URL" -v ON_ERROR_STOP=1 -q -f supabase/tests/_shim.sql
for f in "${migrations[@]}"; do
  echo "apply $f"
  psql "$TEST_URL" -v ON_ERROR_STOP=1 -q -f "$f"
done
for f in supabase/tests/[0-9]*.sql; do
  echo "test  $f"
  psql "$TEST_URL" -v ON_ERROR_STOP=1 -q -f "$f"
done
# Two sessions race for the yearly referral cap (0074); a SQL file cannot do that.
TEST_URL="$TEST_URL" bash supabase/tests/proofs/referral-cap-race.sh
echo "database tests passed ($ORDER order)"
