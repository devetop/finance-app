#!/usr/bin/env bash
# Simulasikan urutan discovery yang dilakukan AI host (ChatGPT/Claude):
#   1. GET /.well-known/oauth-protected-resource  (resource metadata)
#   2. GET /.well-known/oauth-authorization-server (AS metadata)
#   3. POST /api/oauth/register                    (DCR)
#   4. GET /oauth/authorize?...                   (consent -> login -> code)
#   5. POST /api/oauth/token                      (code -> token)
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

pkill -f "node server.js" 2>/dev/null || true
pkill -f "next-server" 2>/dev/null || true
sleep 2
rm -f .next/dev/lock 2>/dev/null || true
NODE_ENV=production node server.js > /tmp/finance-server.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
for i in $(seq 1 40); do curl -sf -o /dev/null http://localhost:3000/api/mcp && break; sleep 1; done

JAR=/tmp/discovery-jar.txt
rm -f "$JAR"

echo "STEP 1: GET /.well-known/oauth-protected-resource"
curl -s http://localhost:3000/.well-known/oauth-protected-resource | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);console.log('  resource:',j.resource);console.log('  auth_servers:',JSON.stringify(j.authorization_servers));console.log('  resource_name:',j.resource_name)})"

echo
echo "STEP 2: GET /.well-known/oauth-authorization-server"
curl -s http://localhost:3000/.well-known/oauth-authorization-server | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);console.log('  issuer:',j.issuer);console.log('  authorization_endpoint:',j.authorization_endpoint);console.log('  token_endpoint:',j.token_endpoint);console.log('  registration_endpoint:',j.registration_endpoint);console.log('  pkce:',JSON.stringify(j.code_challenge_methods_supported));console.log('  grants:',JSON.stringify(j.grant_types_supported))})"

echo
echo "STEP 3: POST /api/oauth/register (DCR)"
curl -s -X POST http://localhost:3000/api/oauth/register -H 'Content-Type: application/json' \
  -d '{"client_name":"ChatGPT","redirect_uris":["https://chatgpt.com/connector_platform_oauth_redirect"]}' \
  | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);console.log('  client_id:',j.client_id);console.log('  redirect_uris:',JSON.stringify(j.redirect_uris));console.log('  auth_method:',j.token_endpoint_auth_method)})"

echo
echo "STEP 4: GET /oauth/authorize (belum login -> redirect ke /login)"
VERIFIER="discovery-verifier-0123456789abcdef0123456789abcdef"
CHALLENGE=$(node -e "const c=require('crypto');console.log(c.createHash('sha256').update(process.argv[1]).digest('base64url'))" "$VERIFIER")
LOC=$(curl -s -o /dev/null -w "%{redirect_url}" "http://localhost:3000/oauth/authorize?client_id=mcp-default-client&redirect_uri=https%3A%2F%2Fchatgpt.com%2Fconnector_platform_oauth_redirect&response_type=code&code_challenge=$CHALLENGE&code_challenge_method=S256&state=st1&scope=finance%3Aread%20finance%3Awrite")
echo "  redirect ke: ${LOC:0:110}"
echo "$LOC" | grep -q "/login?callbackUrl=" && echo "  ✅ redirect ke login dengan callbackUrl" || echo "  ❌ tidak redirect ke login"

echo
echo "STEP 5: POST /api/oauth/token"
curl -s -c "$JAR" -X POST http://localhost:3000/api/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"admin@kodingkeliling.com","password":"Password123%"}' > /dev/null
CODE=$(curl -s -b "$JAR" -X POST http://localhost:3000/api/oauth/authorize -H 'Content-Type: application/json' \
  -d "{\"client_id\":\"mcp-default-client\",\"redirect_uri\":\"https://chatgpt.com/connector_platform_oauth_redirect\",\"response_type\":\"code\",\"code_challenge\":\"$CHALLENGE\",\"code_challenge_method\":\"S256\",\"state\":\"st1\",\"scope\":\"finance:read finance:write\",\"response_mode\":\"json\",\"approve\":\"true\"}" \
  | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{process.stdout.write(JSON.parse(d).code||'')}catch{}})")
curl -s -X POST http://localhost:3000/api/oauth/token -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode "grant_type=authorization_code" --data-urlencode "code=$CODE" \
  --data-urlencode "code_verifier=$VERIFIER" --data-urlencode "client_id=mcp-default-client" \
  --data-urlencode "redirect_uri=https://chatgpt.com/connector_platform_oauth_redirect" \
  | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);console.log('  access_token:',String(j.access_token).slice(0,16)+'...');console.log('  token_type:',j.token_type);console.log('  expires_in:',j.expires_in);console.log('  scope:',j.scope)})"

echo "DONE"
