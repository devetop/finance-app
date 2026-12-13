#!/usr/bin/env bash
# Simulasikan upgrade database yang sudah ada (skenario deploy produksi):
#   DB punya 0000_init saja -> jalankan db:migrate -> hanya 0001 yang jalan.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

DB_NAME=finance_upgrade_test
export DATABASE_URL="postgresql://postgres@127.0.0.1:55432/$DB_NAME"

echo "=== 1. siapkan DB seperti kondisi produksi (hanya 0000_init) ==="
docker exec finance-pg psql -U postgres -c "DROP DATABASE IF EXISTS $DB_NAME" >/dev/null 2>&1
docker exec finance-pg psql -U postgres -c "CREATE DATABASE $DB_NAME" >/dev/null 2>&1
docker exec -i finance-pg psql -U postgres -d "$DB_NAME" < drizzle/0000_init.sql >/dev/null 2>&1
docker exec -i finance-pg psql -U postgres -d "$DB_NAME" <<'SQL' >/dev/null 2>&1
CREATE SCHEMA IF NOT EXISTS drizzle;
CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint);
INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('baseline', 1733577600000);
SQL
echo "  DB siap: hanya 0000_init (created_at=1733577600000, sama spt repo asli)"
docker exec finance-pg psql -U postgres -d "$DB_NAME" -c "\dt" 2>&1 | grep -c "User\|FinancialReport" | xargs -I{} echo "  tabel lama: {}"

echo
echo "=== 2. jalankan db:migrate (seperti di hosting) ==="
npm run db:migrate 2>&1 | tail -6

echo
echo "=== 3. hasil ==="
docker exec finance-pg psql -U postgres -d "$DB_NAME" -c "\dt" 2>&1
echo "--- migration records ---"
docker exec finance-pg psql -U postgres -d "$DB_NAME" -c "select id, hash, created_at from drizzle.__drizzle_migrations order by created_at" 2>&1

echo
echo "=== 4. cleanup ==="
docker exec finance-pg psql -U postgres -c "DROP DATABASE IF EXISTS $DB_NAME" >/dev/null 2>&1
echo "  test DB dihapus"
