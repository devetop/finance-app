# Finance Reporting

Platform pelaporan keuangan (Next.js App Router) sekaligus **MCP Server** remote
(Stateless Streamable HTTP) dengan **Lazy Auth + OAuth Discovery otomatis** —
siap dipakai langsung oleh ChatGPT, Claude, Cursor, dan VS Code tanpa Client ID manual.

| | |
|---|---|
| Framework | Next.js 16.2.9 (App Router, Turbopack) |
| Database | PostgreSQL + Drizzle ORM (`postgres` driver, koneksi TCP) |
| MCP SDK | `@modelcontextprotocol/sdk` 1.32.2 — `WebStandardStreamableHTTPServerTransport` |
| Runtime | Node.js (bukan Edge / bukan Vercel) |
| Hosting | DomaiNesia — cPanel "Setup Node.js App" (Passenger) |
| Role | `ADMIN`, `USER` |

---

## Daftar Isi

- [Fitur](#fitur)
- [Menjalankan Secara Lokal](#menjalankan-secara-lokal)
- [Environment Variables](#environment-variables)
- [Database & Migrasi](#database--migrasi)
- [Endpoint MCP](#endpoint-mcp)
- [Endpoint OAuth](#endpoint-oauth)
- [Daftar Tool](#daftar-tool)
- [Deploy ke DomaiNesia](#deploy-ke-domainesia)
- [Script Verifikasi](#script-verifikasi)
- [Struktur Folder](#struktur-folder)

---

## Fitur

- **MCP Server remote** di `/api/mcp` — transport Streamable HTTP, **stateless**
  (`sessionIdGenerator: undefined`), sehingga tidak ada state di memori dan aman
  kalau proses hosting di-restart.
- **Lazy Auth** — protected tool dicek token-nya **sebelum** request masuk SDK.
  Tanpa token valid → `HTTP 401` + header `WWW-Authenticate`.
- **OAuth 2.0 lengkap** — Protected Resource Metadata, Authorization Server Metadata,
  Dynamic Client Registration (DCR), Authorization Code + PKCE (S256), Refresh Token.
- **Tanpa Client ID manual** — AI host mendaftar sendiri lewat `/api/oauth/register`
  dan mendapat `client_id: "mcp-default-client"`.
- **Halaman consent** (`/oauth/authorize`) yang memakai halaman login yang sudah ada di repo.
- **Filter data per user** — User biasa hanya melihat laporannya sendiri, `ADMIN` melihat semua.
- **Deploy-friendly** — `server.js` untuk cPanel/Passenger, migrasi non-interaktif, seed idempotent.

---

## Menjalankan Secara Lokal

Prasyarat: Node.js 20+ dan PostgreSQL yang bisa diakses.

```bash
# 1. Install dependency
npm install

# 2. Siapkan environment
cp .env.example .env.local
# edit .env.local -> isi DATABASE_URL & NEXT_PUBLIC_APP_URL

# 3. Jalankan migrasi + seed
npm run db:migrate
npm run seed

# 4. Jalankan aplikasi
npm run dev        # development (http://localhost:3000)
npm run build && npm run start   # production
```

Akun demo hasil seed:

| Email | Password | Role |
|---|---|---|
| `admin@kodingkeliling.com` | `Password123%` | `ADMIN` |

---

## Environment Variables

Salin `.env.example` → `.env.local` (lokal) atau set di cPanel (hosting).

| Variable | Wajib | Keterangan |
|---|---|---|
| `DATABASE_URL` | ya | `postgresql://USER:[REDACTED]@HOST:5432/DB_NAME` |
| `NEXT_PUBLIC_APP_URL` | ya | Base URL app, **tanpa trailing slash**. Dipakai untuk metadata OAuth & redirect. Kalau kosong, fallback ke header request (`x-forwarded-proto` + `x-forwarded-host`). |
| `MCP_SESSION_SECRET` | disarankan | Kunci HMAC untuk cookie sesi login. Kalau kosong, sesi dibuat acak per proses dan **tidak berlaku setelah restart**. Generate: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `PORT` | tidak | Port server (default `3000`; cPanel biasanya mengisinya sendiri) |
| `NODE_ENV` | tidak | `production` di hosting |

> Domain **tidak pernah di-hardcode** — semua URL OAuth berasal dari `NEXT_PUBLIC_APP_URL`
> atau header request.

---

## Database & Migrasi

### Tabel

| Tabel | Keterangan |
|---|---|
| `User` | Pengguna aplikasi (role `ADMIN` / `USER`) — *tabel asli, tidak diubah* |
| `FinancialReport` | Data laporan keuangan — *tabel asli, tidak diubah* |
| `mcp_oauth_tokens` | Token OAuth MCP: authorization code, access token, refresh token, PKCE challenge |
| `mcp_oauth_clients` | Client hasil Dynamic Client Registration + daftar `redirect_uri` |

Kolom `userId` di `mcp_oauth_tokens` memakai tipe yang sama dengan `User.id` (`text`),
dengan `ON DELETE CASCADE`.

### Migrasi

```bash
npm run db:generate   # generate file SQL dari schema
npm run db:migrate    # apply migrasi (non-interaktif, aman diulang)
npm run db:studio     # buka Drizzle Studio
```

`npm run db:migrate` membaca `DATABASE_URL` dari environment, atau dari
`.env.local` / `.env` saat dijalankan manual. Tidak bergantung pada
`drizzle-kit push` yang interaktif.

Migrasi tersimpan di `drizzle/` (`0000_init.sql` untuk tabel asli,
`0001_*.sql` untuk tabel `mcp_`).

### Seed

```bash
npm run seed
```

Membuat/memperbarui user admin demo dan menambahkan 6 `FinancialReport` contoh.
Idempotent — aman dijalankan berulang kali.

---

## Endpoint MCP

Base URL: `<domain-anda>` (dari `NEXT_PUBLIC_APP_URL`).

| Method | Path | Fungsi |
|---|---|---|
| `GET` | `/api/mcp` | Health check browser → `Finance Reporting MCP Server (Stateless) is active.` |
| `GET` | `/api/mcp` | Handshake Streamable HTTP (AI host, `Accept: text/event-stream`) |
| `POST` | `/api/mcp` | JSON-RPC: `tools/list`, `tools/call` |

**URL untuk ChatGPT/Claude:** `https://domain-anda.com/api/mcp`

Contoh pemanggilan:

```bash
curl -X POST https://domain-anda.com/api/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'Authorization: Bearer ACCESS_TOKEN' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_reports","arguments":{"year":2024}}}'
```

Tanpa token, protected tool membalas:

```
HTTP/1.1 401 Unauthorized
WWW-Authenticate: Bearer realm="Finance Reporting", resource_metadata="https://domain-anda.com/.well-known/oauth-protected-resource"
```

Body error JSON-RPC memuat `data.login_url` dan `data.oauth_metadata`
(issuer, authorization_endpoint, token_endpoint, registration_endpoint).

---

## Endpoint OAuth

| Method | Path | Fungsi |
|---|---|---|
| `GET` | `/.well-known/oauth-protected-resource` | Metadata resource + authorization server |
| `GET` | `/.well-known/oauth-authorization-server` | Metadata OAuth (issuer, endpoint, PKCE S256) |
| `POST` | `/api/oauth/register` | Dynamic Client Registration |
| `GET` | `/oauth/authorize` | Halaman consent (UI) |
| `POST` | `/api/oauth/authorize` | Generate authorization code + simpan PKCE challenge |
| `POST` | `/api/oauth/token` | Tukar code → access token + refresh token |
| `GET` | `/login` | Login user (punya repo), mendukung `callbackUrl` |

Semua endpoint discovery, register, dan token mengirim header CORS
(`Access-Control-Allow-Origin: *`) dan menangani `OPTIONS`.

### Alur

```
1. GET  /.well-known/oauth-protected-resource   → resource metadata
2. GET  /.well-known/oauth-authorization-server  → issuer, endpoint, PKCE S256
3. POST /api/oauth/register                     → DCR → client_id
4. GET  /oauth/authorize?...                    → consent (redirect ke /login bila belum login)
5. POST /api/oauth/token                        → code + code_verifier → access_token + refresh_token
6. Request ke /api/mcp dengan Authorization: Bearer <access_token>
```

### Token

| Jenis | Format | Masa berlaku |
|---|---|---|
| Authorization code | `randomBytes(24).hex` | 10 menit |
| Access token | `randomBytes(32).hex` | 30 hari |
| Refresh token | `randomBytes(32).hex` | 30 hari (di-rotasi saat dipakai) |

Saat menukar code, server **wajib** memverifikasi PKCE `S256` dan `redirect_uri`
harus sama dengan yang tersimpan. Rotasi refresh token mengganti pasangan
access+refresh token, sehingga refresh token lama tidak bisa dipakai lagi.

> `redirect_uri` harus didaftarkan dulu lewat `/api/oauth/register`.
> Loopback native client (`127.0.0.1` / `localhost`) boleh memakai port berbeda
> selama host dan path sama. Domain luar tetap ditolak (anti open-redirect).

---

## Daftar Tool

| Tool | Login | Read-only | Keterangan |
|---|---|---|---|
| `get_app_info` | tidak | ya | Info platform + daftar tool yang tersedia |
| `list_reports` | ya | ya | Daftar laporan keuangan; filter `year`, `month`, `type`, `status`, `category`, `search`, `limit` |
| `get_financial_summary` | ya | ya | Total pendapatan, pengeluaran, laba/rugi + rincian per kategori & status |
| `create_report` | ya | tidak | Buat laporan keuangan baru (pendapatan/pengeluaran) |

Semua input divalidasi dengan **zod**. Tool read-only diberi
`annotations: { readOnlyHint: true }`; `create_report` diberi
`{ readOnlyHint: false, destructiveHint: false }`.

Tidak ada tool hapus atau ubah user. Data selalu difilter milik user yang login;
`ADMIN` boleh melihat semua data.

---

## Deploy ke DomaiNesia

### 1. Siapkan environment di cPanel

Set di **Setup Node.js App → Environment Variables**:

```
NODE_ENV=production
DATABASE_URL=postgresql://USER:[REDACTED]@HOST:5432/DB_NAME
NEXT_PUBLIC_APP_URL=https://domain-anda.com
MCP_SESSION_SECRET=<hasil random>
```

Application root: repo ini · Startup file: `server.js` · Node.js version: 20+

### 2. Build & migrasi

```bash
npm run build
npm run db:migrate
npm run seed     # opsional, untuk data demo
```

### 3. Upload & restart

Upload repo ke application root (`.next/`, `node_modules/`, `server.js`, dan
`drizzle/` ikut terdeploy), lalu **Restart** aplikasi dari cPanel.

`server.js` menjalankan Next.js sebagai proses Node.js biasa:

```js
next({ dev: false }) → app.prepare() → http.createServer(handler)
```

mendengarkan di `process.env.PORT || 3000`.

> **Catatan proxy:** header `X-Accel-Buffering: no` dan `Cache-Control: no-cache, no-transform`
> sudah dipasang otomatis pada response streaming.

---

## Script Verifikasi

Berisi skrip bash yang menjalankan server lalu menguji alurnya:

```bash
bash scripts/verify-mcp.sh            # health check, discovery, tools/list, 401, CORS, DCR, tabel DB
bash scripts/verify-oauth-flow.sh     # login → consent → code → token → protected tool → refresh
bash scripts/verify-loopback-oauth.sh # redirect_uri loopback (port berbeda) vs domain luar
bash scripts/verify-discovery-flow.sh # urutan discovery yang dipakai AI host
bash scripts/verify-inspector.sh      # MCP Inspector CLI: initialize + tools/list
bash scripts/verify-inspector-auth.sh # MCP Inspector CLI dengan Bearer token
bash scripts/verify-inspector-oauth.sh# MCP Inspector CLI dengan static client-id + callback loopback
```

Hasil di lingkungan lokal:

```
verify-mcp.sh        → PASS: 15  FAIL: 0
verify-oauth-flow.sh → PASS: 14  FAIL: 0
```

---

## Struktur Folder

```
src/
├── lib/
│   ├── mcp-config.ts       # base URL dinamis, header CORS, TTL, header WWW-Authenticate
│   ├── mcp-auth.ts         # resolver Bearer token + generator code/token + cek PKCE
│   ├── mcp-logic.ts        # definisi tool + query Drizzle
│   ├── mcp-server.ts       # factory McpServer (registrasi tool)
│   ├── mcp-session.ts      # cookie sesi login (HMAC) untuk alur OAuth
│   └── ...                 # db client & schema yang sudah ada
├── app/
│   ├── api/mcp/route.ts                      # Streamable HTTP + Lazy Auth
│   ├── api/oauth/{authorize,token,register}/route.ts
│   ├── oauth/authorize/                      # halaman consent
│   ├── .well-known/{oauth-protected-resource,oauth-authorization-server}/route.ts
│   └── login/                                # (sudah ada, kini mendukung callbackUrl)
├── db/
│   ├── schema.ts          # + tabel mcp_oauth_tokens & mcp_oauth_clients
│   └── seed.ts
├── scripts/               # migrate.mjs, load-env.mjs, verify-*.sh
├── drizzle/               # file migrasi SQL
└── server.js              # startup untuk cPanel / Passenger
docs/mcp-config.md         # contoh konfigurasi MCP client
```

---

## Dokumentasi MCP Client

Contoh konfigurasi untuk Claude Code, ChatGPT, Cursor, VS Code, dan Inspector
ada di **[`docs/mcp-config.md`](docs/mcp-config.md)**.

Ringkasnya:

```bash
# Claude Code
claude mcp add --transport http finance-reporting https://domain-anda.com/api/mcp
```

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

Testing dengan Inspector:

```bash
npx @modelcontextprotocol/inspector http://localhost:3000/api/mcp
```
