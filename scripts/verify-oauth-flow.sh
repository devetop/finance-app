#!/usr/bin/env bash
# Uji alur OAuth lengkap: login -> consent -> code -> token -> protected tool.
set -uo pipefail

BASE="${BASE:-http://localhost:3000}"
JAR=/tmp/finance-oauth-cookies.txt
PASS=0
FAIL=0
ok()  { echo "  ✅ $1"; PASS=$((PASS+1)); }
bad() { echo "  ❌ $1"; FAIL=$((FAIL+1)); }

cd "$(dirname "$0")/.." || exit 1
pkill -f "node server.js" 2>/dev/null || true
sleep 1
rm -f .next/dev/lock 2>/dev/null || true
rm -f "$JAR"

NODE_ENV=production node server.js > /tmp/finance-server.log 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null' EXIT
for i in $(seq 1 40); do
  curl -sf -o /dev/null "$BASE/api/mcp" && break
  sleep 1
done

echo "=== A. DCR: daftarkan client + redirect_uri ==="
curl -s -X POST "$BASE/api/oauth/register" -H 'Content-Type: application/json' \
  -d '{"client_name":"Inspector","redirect_uris":["https://example.com/callback"]}' > /dev/null
echo "  client terdaftar"

echo
echo "=== B. Login (mendapat cookie sesi) ==="
curl -s -c "$JAR" -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' \
  -d '{"email":"admin@kodingkeliling.com","password":"Password123%"}' | head -c 200
echo
grep -q finance_session "$JAR" && ok "cookie sesi terpasang" || bad "cookie sesi tidak ada"

echo
echo "=== C. GET /oauth/authorize (halaman consent) ==="
VERIFIER="mcp-test-verifier-0123456789abcdef0123456789abcdef"
CHALLENGE=$(node -e "const c=require('crypto');console.log(c.createHash('sha256').update(process.argv[1]).digest('base64url'))" "$VERIFIER")
AUTH_URL="$BASE/oauth/authorize?client_id=mcp-default-client&redirect_uri=https%3A%2F%2Fexample.com%2Fcallback&response_type=code&code_challenge=$CHALLENGE&code_challenge_method=S256&state=xyz"
curl -s -b "$JAR" -o /tmp/consent.html -w "  HTTP %{http_code}\n" "$AUTH_URL"
grep -q "Otorisasi Akses" /tmp/consent.html && ok "halaman consent tampil" || bad "halaman consent tidak tampil"

echo
echo "=== D. POST /api/oauth/authorize (kasih persetujuan -> code) ==="
RES=$(curl -s -b "$JAR" -X POST "$BASE/api/oauth/authorize" -H 'Content-Type: application/json' \
  -d "{\"client_id\":\"mcp-default-client\",\"redirect_uri\":\"https://example.com/callback\",\"response_type\":\"code\",\"code_challenge\":\"$CHALLENGE\",\"code_challenge_method\":\"S256\",\"state\":\"xyz\",\"scope\":\"finance:read finance:write\",\"userId\":\"$(docker exec finance-pg psql -U postgres -d finance_app -tAc "select id from \"User\" where email='admin@kodingkeliling.com'" | tr -d '[:space:]')\",\"response_mode\":\"json\",\"approve\":\"true\"}")
echo "$RES" | head -c 300; echo
CODE=$(echo "$RES" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{process.stdout.write(JSON.parse(d).code||'')}catch{}})")
[ -n "$CODE" ] && ok "authorization code dibuat" || bad "code tidak dibuat"

echo
echo "=== E. POST /api/oauth/token (tukar code -> token) ==="
TOK=$(curl -s -X POST "$BASE/api/oauth/token" \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode "grant_type=authorization_code" \
  --data-urlencode "code=$CODE" \
  --data-urlencode "code_verifier=$VERIFIER" \
  --data-urlencode "client_id=mcp-default-client" \
  --data-urlencode "redirect_uri=https://example.com/callback")
echo "$TOK" | head -c 300; echo
ACCESS=$(echo "$TOK" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{process.stdout.write(JSON.parse(d).access_token||'')}catch{}})")
REFRESH=$(echo "$TOK" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{process.stdout.write(JSON.parse(d).refresh_token||'')}catch{}})")
[ -n "$ACCESS" ] && ok "access_token diberikan" || bad "access_token kosong"
[ -n "$REFRESH" ] && ok "refresh_token diberikan" || bad "refresh_token kosong"

echo
echo "=== F. PKCE salah harus DITOLAK ==="
BAD=$(curl -s -X POST "$BASE/api/oauth/token" \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode "grant_type=authorization_code" \
  --data-urlencode "code=$CODE" \
  --data-urlencode "code_verifier=wrong-verifier-0000000000000000000000000000" \
  --data-urlencode "client_id=mcp-default-client")
echo "$BAD" | head -c 200; echo
echo "$BAD" | grep -q invalid_grant && ok "PKCE salah ditolak" || bad "PKCE salah tidak ditolak"

echo
echo "=== G. tools/call list_reports DENGAN token ==="
RES2=$(curl -s -X POST "$BASE/api/mcp" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H "Authorization: Bearer $ACCESS" \
  -d '{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"list_reports","arguments":{"year":2024}}}')
echo "$RES2" | head -c 700; echo
echo "$RES2" | grep -q 'Pendapatan Kontrakisasi Website' && ok "list_reports mengembalikan data" || bad "list_reports tidak mengembalikan data"

echo
echo "=== H. tools/call get_financial_summary DENGAN token ==="
RES3=$(curl -s -X POST "$BASE/api/mcp" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H "Authorization: Bearer $ACCESS" \
  -d '{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"get_financial_summary","arguments":{"year":2024}}}')
echo "$RES3" | head -c 600; echo
echo "$RES3" | grep -q 'totalIncome' && ok "summary terhitung" || bad "summary gagal"

echo
echo "=== I. tools/call create_report DENGEN token ==="
RES4=$(curl -s -X POST "$BASE/api/mcp" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H "Authorization: Bearer $ACCESS" \
  -d '{"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"create_report","arguments":{"title":"Laporan dari MCP Inspector","type":"INCOME","amount":1234000,"date":"2024-06-01"}}}')
echo "$RES4" | head -c 500; echo
echo "$RES4" | grep -q '"created":true' && ok "laporan dibuat" || bad "laporan gagal dibuat"

echo
echo "=== J. refresh_token -> rotasi token ==="
ROT=$(curl -s -X POST "$BASE/api/oauth/token" \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode "grant_type=refresh_token" \
  --data-urlencode "refresh_token=$REFRESH" \
  --data-urlencode "client_id=mcp-default-client")
echo "$ROT" | head -c 200; echo
NEW=$(echo "$ROT" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{process.stdout.write(JSON.parse(d).access_token||'')}catch{}})")
[ -n "$NEW" ] && ok "access token baru diberikan" || bad "refresh gagal"
[ "$NEW" != "$ACCESS" ] && ok "token dirotasi (token lama != baru)" || bad "token tidak dirotasi"

echo
echo "=== K. token access lama setelah rotasi (harus ditolak: token dirotasi) ==="
RES5=$(curl -s -X POST "$BASE/api/mcp" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -H "Authorization: Bearer $ACCESS" \
  -d '{"jsonrpc":"2.0","id":12,"method":"tools/call","params":{"name":"list_reports","arguments":{"limit":1}}}')
echo "$RES5" | head -c 160; echo
echo "$RES5" | grep -q 'Unauthorized' && ok "access token lama ditolak setelah rotasi" || bad "access token lama masih dipakai"

echo
echo "=== K2. access token BARU setelah rotasi harus jalan ==="
RES5B=$(curl -s -X POST "$BASE/api/mcp" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -H "Authorization: Bearer $NEW" \
  -d '{"jsonrpc":"2.0","id":13,"method":"tools/call","params":{"name":"list_reports","arguments":{"limit":1}}}')
echo "$RES5B" | grep -q '"count"' && ok "access token baru berfungsi" || bad "access token baru tidak berfungsi"

echo
echo "=== L. refresh_token lama dipakai lagi (harus ditolak) ==="
OLD=$(curl -s -X POST "$BASE/api/oauth/token" \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode "grant_type=refresh_token" \
  --data-urlencode "refresh_token=$REFRESH" \
  --data-urlencode "client_id=mcp-default-client")
echo "$OLD" | head -c 150; echo
echo "$OLD" | grep -q invalid_grant && ok "refresh token lama ditolak (rotasi)" || bad "refresh token lama masih dipakai"

echo
echo "================================"
echo "PASS: $PASS  FAIL: $FAIL"
echo "================================"
[ "$FAIL" -eq 0 ]
