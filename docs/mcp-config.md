# Konfigurasi MCP Client

Server MCP **Finance Reporting** berjalan sebagai remote server (Streamable HTTP).
Endpoint: `<domain-anda>/api/mcp`

Semua host AI (ChatGPT, Claude, Cursor, VS Code) melakukan **OAuth discovery
otomatis** — cukup masukkan URL MCP, **tidak perlu** Client ID / Client Secret.

---

## 1. Claude Code (CLI / Desktop)

```bash
# Tambahkan remote MCP server (transport HTTP)
claude mcp add --transport http finance-reporting https://domain-anda.com/api/mcp
```

Alternatif edit langsung `~/.claude.json` atau `.mcp.json` di root project:

```json
{
  "mcpServers": {
    "finance-reporting": {
      "type": "http",
      "url": "https://domain-anda.com/api/mcp"
    }
  }
}
```

`"type": "streamable-http"` juga diterima sebagai alias dari `"http"`.

Dengan token statis (skip browser consent):

```json
{
  "mcpServers": {
    "finance-reporting": {
      "type": "http",
      "url": "https://domain-anda.com/api/mcp",
      "headers": {
        "Authorization": "Bearer ACCESS_TOKEN_ANDA"
      }
    }
  }
}
```

CLI dengan header:

```bash
claude mcp add --transport http finance-reporting https://domain-anda.com/api/mcp \
  --header "Authorization: Bearer ACCESS_TOKEN_ANDA"
```

---

## 2. ChatGPT (Custom Connector)

Tidak ada file config — semuanya lewat UI:

1. Settings → **Connectors** → **Add custom connector**
2. Isi **MCP server URL**: `https://domain-anda.com/api/mcp`
3. Aktifkan **Developer mode** di chat, lalu pilih connector tersebut

Saat flow OAuth berjalan, ChatGPT membuka halaman consent di
`https://domain-anda.com/oauth/authorize` — user login lalu klik **Izinkan**.

> ChatGPT hanya bisa konek ke endpoint **HTTPS** (bukan `http://localhost`).

---

## 3. Cursor

`.cursor/mcp.json` di root project:

```json
{
  "mcpServers": {
    "finance-reporting": {
      "type": "http",
      "url": "https://domain-anda.com/api/mcp"
    }
  }
}
```

## 4. VS Code (MCP Client bawaan)

`.vscode/mcp.json`:

```json
{
  "servers": {
    "finance-reporting": {
      "type": "http",
      "url": "https://domain-anda.com/api/mcp"
    }
  }
}
```

## 5. MCP Inspector (untuk testing)

```bash
# Web UI (paling mudah, bisa lihat flow OAuth di browser)
npx @modelcontextprotocol/inspector http://localhost:3000/api/mcp

# CLI
npx @modelcontextprotocol/inspector --cli http://localhost:3000/api/mcp --method tools/list
```

CLI non-interaktif dengan token:

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/api/mcp \
  --header "Authorization: Bearer ACCESS_TOKEN_ANDA" \
  --method tools/call --tool-name list_reports --tool-arg year=2024
```

---

## Alur OAuth (dipakai otomatis oleh semua client)

```
1. GET  /.well-known/oauth-protected-resource   -> resource metadata
2. GET  /.well-known/oauth-authorization-server  -> issuer + endpoint + PKCE S256
3. POST /api/oauth/register                     -> DCR, dapat client_id
4. GET  /oauth/authorize?...                    -> halaman consent (redirect ke /login kalau belum login)
5. POST /api/oauth/token                        -> code + code_verifier -> access_token + refresh_token
6. Request ke /api/mcp dengan header Authorization: Bearer <access_token>
```

Client **wajib** pakai PKCE (`code_challenge_method=S256`) dan harus daftar
`redirect_uri` lewat `/api/oauth/register` sebelum consent.

### Kalau perlu token manual (headless / CI)

```bash
# 1. daftar client + redirect uri
curl -X POST http://localhost:3000/api/oauth/register \
  -H 'Content-Type: application/json' \
  -d '{"client_name":"my-script","redirect_uris":["http://127.0.0.1:55555/callback"]}'

# 2. login -> cookie sesi
curl -c jar.txt -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@kodingkeliling.com","password":"Password123%"}'

# 3. generate PKCE
VERIFIER=$(openssl rand -hex 32)
CHALLENGE=$(printf '%s' "$VERIFIER" | openssl dgst -sha256 -binary | openssl base64 -A | tr '+/' '-_' | tr -d '=')

# 4. consent -> authorization code
CODE=$(curl -s -b jar.txt -X POST http://localhost:3000/api/oauth/authorize \
  -H 'Content-Type: application/json' \
  -d "{\"client_id\":\"mcp-default-client\",\"redirect_uri\":\"http://127.0.0.1:55555/callback\",\"response_type\":\"code\",\"code_challenge\":\"$CHALLENGE\",\"code_challenge_method\":\"S256\",\"scope\":\"finance:read finance:write\",\"response_mode\":\"json\",\"approve\":\"true\"}" \
  | node -pe "JSON.parse(require('fs').readFileSync(0)).code")

# 5. tukar code -> token
curl -X POST http://localhost:3000/api/oauth/token \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode "grant_type=authorization_code" \
  --data-urlencode "code=$CODE" \
  --data-urlencode "code_verifier=$VERIFIER" \
  --data-urlencode "client_id=mcp-default-client" \
  --data-urlencode "redirect_uri=http://127.0.0.1:55555/callback"

# 6. pakai token
curl -X POST http://localhost:3000/api/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H "Authorization: Bearer ACCESS_TOKEN" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_reports","arguments":{"year":2024}}}'
```

---

## Daftar Tool

| Tool | Login | Keterangan |
|------|-------|------------|
| `get_app_info` | tidak | Info platform + daftar tool |
| `list_reports` | ya | Daftar laporan keuangan (filter tahun/bulan/tipe/status/kategori/limit) |
| `get_financial_summary` | ya | Ringkasan pendapatan, pengeluaran, laba/rugi per periode |
| `create_report` | ya | Buat laporan keuangan baru |

Tool `protected` (butuh login) mengembalikan **HTTP 401** + header
`WWW-Authenticate: Bearer realm="Finance Reporting", resource_metadata="..."`
bila token tidak ada / kedaluwarsa.
