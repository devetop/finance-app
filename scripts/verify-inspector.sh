#!/usr/bin/env bash
# Uji dengan MCP Inspector CLI resmi.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

pkill -f "node server.js" 2>/dev/null || true
sleep 1
rm -f .next/dev/lock 2>/dev/null || true
NODE_ENV=production node server.js > /tmp/finance-server.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
for i in $(seq 1 40); do curl -sf -o /dev/null http://localhost:3000/api/mcp && break; sleep 1; done

echo "=== inspector CLI: initialize ==="
timeout 120 npx --yes @modelcontextprotocol/inspector --cli http://localhost:3000/api/mcp --method initialize 2>&1 | tail -25

echo
echo "=== inspector CLI: tools/list ==="
timeout 120 npx --yes @modelcontextprotocol/inspector --cli http://localhost:3000/api/mcp --method tools/list 2>&1 | tail -60

echo
echo "=== inspector CLI: tools/call get_app_info ==="
timeout 120 npx --yes @modelcontextprotocol/inspector --cli http://localhost:3000/api/mcp --method tools/call \
  --tool-name get_app_info 2>&1 | tail -30

echo
echo "=== inspector CLI: tools/call list_reports TANPA token (harus 401) ==="
timeout 120 npx --yes @modelcontextprotocol/inspector --cli http://localhost:3000/api/mcp --method tools/call \
  --tool-name list_reports --tool-arg year=2024 2>&1 | tail -20

echo "DONE"
