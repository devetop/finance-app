#!/usr/bin/env bash
# Uji protected tool lewat MCP Inspector CLI dengan header Bearer token.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

pkill -f "node server.js" 2>/dev/null || true
sleep 1
rm -f .next/dev/lock 2>/dev/null || true
NODE_ENV=production node server.js > /tmp/finance-server.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
for i in $(seq 1 40); do curl -sf -o /dev/null http://localhost:3000/api/mcp && break; sleep 1; done

JAR=/tmp/insp-jar.txt
rm -f "$JAR"

# 1. Login -> cookie sesi
curl -s -c "$JAR" -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@kodingkeliling.com","password":"Password123%"}' > /dev/null

# 2. DCR + consent -> code
curl -s -X POST http://localhost:3000/api/oauth/register -H 'Content-Type: application/json' \
  -d '{"client_name":"Inspector","redirect_uris":["http://127.0.0.1:6276/oauth/callback"]}' > /dev/null

VERIFIER="inspector-verifier-0123456789abcdef0123456789abcdef"
CHALLENGE=$(node -e "const c=require('crypto');console.log(c.createHash('sha256').update(process.argv[1]).digest('base64url'))" "$VERIFIER")
ADMIN_ID=$(docker exec finance-pg psql -U postgres -d finance_app -tAc \
  "select id from \"User\" where email='admin@kodingkeliling.com'" | tr -d '[:space:]')

CODE=$(curl -s -b "$JAR" -X POST http://localhost:3000/api/oauth/authorize \
  -H 'Content-Type: application/json' \
  -d "{\"client_id\":\"mcp-default-client\",\"redirect_uri\":\"http://127.0.0.1:6276/oauth/callback\",\"response_type\":\"code\",\"code_challenge\":\"$CHALLENGE\",\"code_challenge_method\":\"S256\",\"scope\":\"finance:read finance:write\",\"response_mode\":\"json\",\"approve\":\"true\"}" \
  | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{process.stdout.write(JSON.parse(d).code||'')}catch{}})")

echo "code: ${CODE:0:12}..."

# 3. Tukar code -> access token
ACCESS=$(curl -s -X POST http://localhost:3000/api/oauth/token \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode "grant_type=authorization_code" \
  --data-urlencode "code=$CODE" \
  --data-urlencode "code_verifier=$VERIFIER" \
  --data-urlencode "client_id=mcp-default-client" \
  --data-urlencode "redirect_uri=http://127.0.0.1:6276/oauth/callback" \
  | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{process.stdout.write(JSON.parse(d).access_token||'')}catch{}})")

echo "access_token: ${ACCESS:0:12}..."

echo
echo "=== inspector CLI: tools/call list_reports DENGAN Bearer token ==="
timeout 120 npx --yes @modelcontextprotocol/inspector --cli http://localhost:3000/api/mcp \
  --header "Authorization: Bearer $ACCESS" \
  --method tools/call --tool-name list_reports --tool-arg year=2024 2>&1 | tail -35

echo
echo "=== inspector CLI: tools/call get_financial_summary DENGAN Bearer token ==="
timeout 120 npx --yes @modelcontextprotocol/inspector --cli http://localhost:3000/api/mcp \
  --header "Authorization: Bearer $ACCESS" \
  --method tools/call --tool-name get_financial_summary --tool-arg year=2024 2>&1 | tail -35

echo "DONE"
