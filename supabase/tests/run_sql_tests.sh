#!/usr/bin/env bash
# Applique le stub Supabase + toutes les migrations sur une base jetable, puis
# exécute les tests de garde-fous. Usage : PGHOST=... PGPORT=... ./run_sql_tests.sh
set -euo pipefail
cd "$(dirname "$0")/.."
DB="iofacto_test_$$"
export PGUSER="${PGUSER:-postgres}"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f tests/00_supabase_stub.sql
for f in migrations/*.sql; do
  case "$f" in *_cron.sql) echo "skip (pg_cron/pg_net absents en local) : $f"; continue;; esac
  psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$f"
done
psql -q -tA -v ON_ERROR_STOP=1 -d "$DB" -f tests/10_guardrails_test.sql | grep -v "^$"
