#!/usr/bin/env bash
# Verifikasi lokal MCP Server (Finance Reporting).
# Menjalankan server production, cek endpoint, lalu matikan server.
set -uo pipefail

BASE="${BASE:-http://localhost:3000}"
LOG="/tmp/finance-server.log"
PASS=0
FAIL=0

ok()   { echo "  ✅ $1"; PASS=$((PASS+1)); }
bad()  { echo "  ❌ $1"; FAIL=$((FAIL+1)); }
check(){ if [ "$1" = "0" ]; then ok "$2"; else bad "$2"; fi; }

echo "=== Menjalankan server (node server.js) ==="
cd "$(dirname "$0")/.." || exit 1
pkill -f "node server.js" 2>/dev/null || true
sleep 1
rm -f .next/dev/lock 2>/dev/null || true

NODE_ENV=production node server.js > "$LOG" 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null' EXIT

# Tunggu server siap.
for i in $(seq 1 40); do
  if curl -sf -o /dev/null "$BASE/api/mcp"; then break; fi
  sleep 1
done

echo
echo "=== 1. GET /api/mcp (health check browser) ==="
BODY=$(curl -s "$BASE/api/mcp")
echo "$BODY" | head -2
[ "$BODY" = "Finance Reporting MCP Server (Stateless) is active." ] \
  && ok "status text benar" || bad "status text salah: $BODY"

echo
echo "=== 2. GET /.well-known/oauth-protected-resource ==="
PR=$(curl -s "$BASE/.well-known/oauth-protected-resource")
echo "$PR"
echo "$PR" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);process.exit(j.resource&&j.authorization_servers&&j.resource_name?0:1)})" \
  && ok "JSON valid + field lengkap" || bad "JSON tidak valid"

echo
echo "=== 3. GET /.well-known/oauth-authorization-server ==="
AS=$(curl -s "$BASE/.well-known/oauth-authorization-server")
echo "$AS"
echo "$AS" | grep -q '"registration_endpoint"' && ok "registration_endpoint ada" || bad "registration_endpoint tidak ada"

echo
echo "=== 4. POST /api/mcp tools/list (harus 4 tool) ==="
TOOLS=$(curl -s -X POST "$BASE/api/mcp" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')
echo "$TOOLS" | node -e "
let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{
  try{
    const j=JSON.parse(d);
    const names=(j.result?.tools||[]).map(t=>t.name).sort();
    console.log('  tools:',names.join(', '));
    process.exit(names.length===4?0:1);
  }catch(e){console.log('  parse error:',d.slice(0,200));process.exit(1)}
})"
check $? "4 tool terdaftar"

echo
echo "=== 5. tools/call get_app_info TANPA token (publik) ==="
PUB=$(curl -s -X POST "$BASE/api/mcp" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_app_info","arguments":{}}}')
echo "$PUB" | grep -q 'Finance Reporting' && ok "get_app_info berhasil tanpa login" || bad "get_app_info gagal: $(echo "$PUB" | head -c 200)"

echo
echo "=== 6. tools/call list_reports TANPA token (harus 401) ==="
HDRS=$(curl -s -D - -o /tmp/mcp-401.json -X POST "$BASE/api/mcp" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_reports","arguments":{}}}')
echo "$HDRS" | head -3
echo "$HDRS" | grep -qi 'HTTP/1.1 401' && ok "HTTP 401" || bad "bukan 401"
echo "$HDRS" | grep -qi 'WWW-Authenticate: Bearer realm="Finance Reporting"' && ok "header WWW-Authenticate benar" || bad "header WWW-Authenticate salah"
echo "$HDRS" | grep -qi 'resource_metadata=' && ok "resource_metadata di header" || bad "resource_metadata tidak ada"
echo "--- body error ---"
cat /tmp/mcp-401.json | head -c 400; echo
cat /tmp/mcp-401.json | grep -q 'login_url' && ok "login_url di error data" || bad "login_url tidak ada"
cat /tmp/mcp-401.json | grep -q 'oauth_metadata' && ok "oauth_metadata di error data" || bad "oauth_metadata tidak ada"

echo
echo "=== 7. OPTIONS preflight (CORS) ==="
curl -s -D - -o /dev/null -X OPTIONS "$BASE/.well-known/oauth-protected-resource" \
  -H 'Origin: https://chatgpt.com' | grep -i 'access-control-allow-origin' \
  && ok "CORS header ada" || bad "CORS header tidak ada"

echo
echo "=== 8. POST /api/oauth/register (DCR) ==="
REG=$(curl -s -X POST "$BASE/api/oauth/register" \
  -H 'Content-Type: application/json' \
  -d '{"client_name":"Test Client","redirect_uris":["https://example.com/callback"]}')
echo "$REG"
echo "$REG" | grep -q '"client_id":"mcp-default-client"' && ok "client_id default" || bad "client_id salah"
echo "$REG" | grep -q 'example.com/callback' && ok "redirect_uris dikembalikan" || bad "redirect_uris tidak ada"

echo
echo "=== 9. Tabel mcp_oauth_tokens di database ==="
TABLES=$(docker exec finance-pg psql -U postgres -d finance_app -tAc \
  "select table_name from information_schema.tables where table_schema='public' and table_name like 'mcp_%' order by 1" 2>/dev/null)
echo "$TABLES"
echo "$TABLES" | grep -q "mcp_oauth_tokens" && ok "tabel mcp_oauth_tokens ada" || bad "tabel mcp_oauth_tokens tidak ada"
echo "$TABLES" | grep -q "mcp_oauth_clients" && ok "tabel mcp_oauth_clients ada" || bad "tabel mcp_oauth_clients tidak ada"

echo
echo "================================"
echo "PASS: $PASS  FAIL: $FAIL"
echo "================================"
[ "$FAIL" -eq 0 ]
