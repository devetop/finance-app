#!/usr/bin/env bash
# Uji alur OAuth seperti yang dilakukan MCP Inspector / AI host:
#   DCR -> authorize (loopback redirect) -> code -> token
# dengan redirect_uri loopback yang BELUM terdaftar persis (port berbeda).
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

pkill -f "node server.js" 2>/dev/null || true
pkill -f "next-server" 2>/dev/null || true
pkill -f "next start" 2>/dev/null || true
sleep 2
rm -f .next/dev/lock 2>/dev/null || true
NODE_ENV=production node server.js > /tmp/finance-server.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
for i in $(seq 1 40); do curl -sf -o /dev/null http://localhost:3000/api/mcp && break; sleep 1; done

JAR=/tmp/loopback-jar.txt
rm -f "$JAR"

curl -s -c "$JAR" -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@kodingkeliling.com","password":"Password123%"}' > /dev/null

# DCR: daftarkan loopback dengan port 6276 (default Inspector)
curl -s -X POST http://localhost:3000/api/oauth/register -H 'Content-Type: application/json' \
  -d '{"client_name":"MCP Inspector","redirect_uris":["http://127.0.0.1:6276/oauth/callback"]}' > /dev/null
echo "DCR: client terdaftar"

VERIFIER="loopback-verifier-0123456789abcdef0123456789abcdef"
CHALLENGE=$(node -e "const c=require('crypto');console.log(c.createHash('sha256').update(process.argv[1]).digest('base64url'))" "$VERIFIER")

echo
echo "=== A. redirect_uri loopback dengan PORT BERUDA (mis. 55555) harus diterima ==="
RES=$(curl -s -b "$JAR" -X POST http://localhost:3000/api/oauth/authorize \
  -H 'Content-Type: application/json' \
  -d "{\"client_id\":\"mcp-default-client\",\"redirect_uri\":\"http://127.0.0.1:55555/oauth/callback\",\"response_type\":\"code\",\"code_challenge\":\"$CHALLENGE\",\"code_challenge_method\":\"S256\",\"scope\":\"finance:read finance:write\",\"response_mode\":\"json\",\"approve\":\"true\"}")
echo "$RES" | head -c 250; echo
echo "$RES" | grep -q '"code"' && echo "  ✅ loopback port berbeda diterima" || echo "  ❌ ditolak"

echo
echo "=== B. redirect_uri ke domain luar harus DITOLAK (anti open-redirect) ==="
RES2=$(curl -s -b "$JAR" -X POST http://localhost:3000/api/oauth/authorize \
  -H 'Content-Type: application/json' \
  -d "{\"client_id\":\"mcp-default-client\",\"redirect_uri\":\"https://evil.example.com/steal\",\"response_type\":\"code\",\"code_challenge\":\"$CHALLENGE\",\"code_challenge_method\":\"S256\",\"response_mode\":\"json\",\"approve\":\"true\"}")
echo "$RES2" | head -c 250; echo
echo "$RES2" | grep -q 'invalid_request' && echo "  ✅ domain luar ditolak" || echo "  ❌ TIDAK DITOLAK"

echo
echo "=== C. tanpa cookie sesi harus 401 ==="
RES3=$(curl -s -X POST http://localhost:3000/api/oauth/authorize \
  -H 'Content-Type: application/json' \
  -d "{\"client_id\":\"mcp-default-client\",\"redirect_uri\":\"http://127.0.0.1:6276/oauth/callback\",\"response_type\":\"code\",\"code_challenge\":\"$CHALLENGE\",\"code_challenge_method\":\"S256\",\"response_mode\":\"json\",\"approve\":\"true\"}")
echo "$RES3" | head -c 200; echo
echo "$RES3" | grep -q 'access_denied' && echo "  ✅ 401 tanpa login" || echo "  ❌ tidak ditolak"

echo
echo "=== D. token exchange dari kode loopback ==="
CODE=$(echo "$RES" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{process.stdout.write(JSON.parse(d).code||'')}catch{}})")
TOK=$(curl -s -X POST http://localhost:3000/api/oauth/token \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode "grant_type=authorization_code" \
  --data-urlencode "code=$CODE" \
  --data-urlencode "code_verifier=$VERIFIER" \
  --data-urlencode "client_id=mcp-default-client" \
  --data-urlencode "redirect_uri=http://127.0.0.1:55555/oauth/callback")
echo "$TOK" | head -c 200; echo
ACCESS=$(echo "$TOK" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{process.stdout.write(JSON.parse(d).access_token||'')}catch{}})")
[ -n "$ACCESS" ] && echo "  ✅ access token diperoleh" || echo "  ❌ token gagal"

echo
echo "=== E. token dipakai ke MCP (loopback code -> redirect_uri harus sama) ==="
R=$(curl -s -X POST http://localhost:3000/api/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -H "Authorization: Bearer $ACCESS" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_reports","arguments":{"limit":1}}}')
echo "$R" | grep -q '"count"' && echo "  ✅ protected tool jalan" || echo "  ❌ gagal"

echo "DONE"
