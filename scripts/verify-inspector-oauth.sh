#!/usr/bin/env bash
# Uji Inspector CLI dengan static client-id + loopback callback (mode interaktif non-TTY).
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

echo "=== Inspector CLI: static client-id + loopback callback ==="
timeout 90 npx --yes @modelcontextprotocol/inspector --cli http://localhost:3000/api/mcp \
  --client-id mcp-default-client \
  --callback-url http://127.0.0.1:6276/oauth/callback \
  --method tools/list 2>&1 | tail -20

echo
echo "=== Inspector CLI: --oauth-debug (lihat langkah OAuth) ==="
timeout 90 npx --yes @modelcontextprotocol/inspector --cli http://localhost:3000/api/mcp \
  --client-id mcp-default-client \
  --callback-url http://127.0.0.1:6276/oauth/callback \
  --oauth-debug \
  --method tools/list 2>&1 | grep -iE "discover|register|authoriz|token|metadata|error" | head -20
