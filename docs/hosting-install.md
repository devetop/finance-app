# Instalasi di Server Hosting (cPanel / DomaiNesia)

Panduan deploy **Finance Reporting** ke hosting cPanel berbasis Node.js
(DomaiNesia) — termasuk dua jebakan khusus host ini yang **tidak** muncul di
lingkungan lokal.

Dokumen ini memakai contoh domain `erfandwi.my.id` dan app root
`/home/erfandwi/finance-app`. Ganti sesuai domain Anda.

| | |
|---|---|
| OS | AlmaLinux 10.3 (Mauve Lion) |
| Panel | cPanel + CloudLinux Node.js Selector (Passenger) |
| Node | v24.24.0 (venv: `/home/erfandwi/nodevenv/finance-app/24`) |
| Database | PostgreSQL 16.16 |
| Build | Next.js 16.2.9 (webpack) |

---

## Daftar Isi

- [0. Ringkasan & urutan langkah](#0-ringkasan--urutan-langkah)
- [1. Prasyarat](#1-prasyarat)
- [2. Setup PostgreSQL](#2-setup-postgresql)
- [3. Upload source code](#3-upload-source-code)
- [4. Environment variables](#4-environment-variables)
- [5. Konfigurasi aplikasi Node.js di cPanel](#5-konfigurasi-aplikasi-nodejs-di-cpanel)
- [6. Install dependency](#6-install-dependency)
- [7. Build](#7-build)
- [8. Migrasi database](#8-migrasi-database)
- [9. Seed data demo (opsional)](#9-seed-data-demo-opsional)
- [10. Restart & verifikasi](#10-restart--verifikasi)
- [11. Update deployment berikutnya](#11-update-deployment-berikutnya)
- [12. Troubleshooting](#12-troubleshooting)

---

## 0. Ringkasan & urutan langkah

```
1. Buat database + user PostgreSQL          (cPanel → PostgreSQL Databases)
2. Upload source code ke application root    (git clone / rsync / cPanel File Manager)
3. Set environment variables                 (cPanel → Setup Node.js App)
4. Konfigurasi app Node.js                   (application root, startup file, Node version)
5. npm install --include=dev                 ← WAJIB, lihat §6
6. npm run build                             (butuh typescript → devDependency)
7. npm run db:migrate                        (butuh DATABASE_URL)
8. Restart aplikasi dari cPanel
9. Verifikasi endpoint                       (lihat §10)
```

> **Dua jebakan utama di host ini:**
> 1. `npm install` **mem-prune devDependencies** → `typescript` hilang → build gagal.
> 2. `node_modules` di venv bisa **kehilangan file `.d.ts`** → TypeScript error `TS7016`.
>
> Solusi keduanya ada di [§6](#6-install-dependency) dan [§12](#12-troubleshooting).

---

## 1. Prasyarat

- cPanel dengan menu **Setup Node.js App** dan **PostgreSQL Databases**.
- Akses **Terminal** cPanel (atau SSH).
- Node.js **20+** — host ini menyediakan 20 / 22 / 24 di Node.js Selector.
- Git atau akses upload file.

Cek versi yang tersedia:

```bash
ls /opt/alt/            # alt-nodejs20, alt-nodejs22, alt-nodejs24
```

---

## 2. Setup PostgreSQL

**cPanel → PostgreSQL Databases:**

1. **Create New Database** → nama, misal `erfandwi_finance`
2. **Create New User** → misal `erfandwi_user` + password kuat
3. **Add User To Database** → centang user + database, set privileges **ALL PRIVILEGES**

Cek hasil dari terminal:

```bash
psql -h 127.0.0.1 -U erfandwi_user -d erfandwi_finance -c '\dt'
```

> **Penting:** password user PostgreSQL **tidak sama** dengan password login cPanel.
> User default Postgres di host ini sering tidak punya password — buat user
> aplikasi sendiri, jangan pakai user `postgres`.

---

## 3. Upload source code

Application root (contoh): `/home/erfandwi/finance-app`

### Cara A — Git (disarankan)

```bash
cd ~
git clone https://github.com/devetop/finance-app.git finance-app
cd finance-app
```

### Cara B — Upload manual

Upload isi repo (bukan folder `.git`) via cPanel File Manager atau `rsync`.
Folder berikut **wajib ikut terupload**:

```
.next/        # hasil build
node_modules/ # dependency
server.js     # startup file Passenger
drizzle/      # file migrasi SQL
```

---

## 4. Environment variables

**cPanel → Setup Node.js App → Environment Variables**, atau via SSH:

```bash
cat ~/.cl.selector/node-selector.json
```

Isi:

```json
{
  "finance-app": {
    "env_vars": {
      "DATABASE_URL": "postgresql://erfandwi_user:[REDACTED]@localhost:5432/erfandwi_finance",
      "PGHOST": "/var/run/postgresql",
      "NEXT_PUBLIC_APP_URL": "https://erfandwi.my.id",
      "NODE_ENV": "production",
      "MCP_SESSION_SECRET": "<32 byte hex random>"
    }
  }
}
```

| Variable | Wajib | Keterangan |
|---|---|---|
| `DATABASE_URL` | ya | `postgresql://USER:[REDACTED]@HOST:5432/DB_NAME` |
| `NEXT_PUBLIC_APP_URL` | ya | Base URL app **tanpa trailing slash**. Dipakai untuk metadata OAuth & redirect. |
| `PGHOST` | tidak | `/var/run/postgresql` → koneksi lewat Unix socket (tidak perlu port TCP terbuka). |
| `NODE_ENV` | tidak | `production` di hosting. |
| `MCP_SESSION_SECRET` | disarankan | Kunci HMAC cookie sesi login. **Kosong = sesi tidak berlaku setelah restart.** |

Generate `MCP_SESSION_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

> `NEXT_PUBLIC_*` di-inject saat **build**. Kalau diubah, build ulang wajib dijalankan.

---

## 5. Konfigurasi aplikasi Node.js di cPanel

**cPanel → Setup Node.js App → Create Application:**

| Field | Nilai |
|---|---|
| Node.js version | **24** (atau 20/22) |
| Application mode | **Production** |
| Application root | `/home/erfandwi/finance-app` |
| Application startup file | `server.js` |
| Application URL | `erfandwi.my.id` |
| Environment variables | lihat [§4](#4-environment-variables) |

> **Startup file wajib `server.js`** — bukan `npm start`. `server.js` menjalankan
> Next.js sebagai proses Node.js biasa yang listen di-port `process.env.PORT || 3000`:
>
> ```js
> next({ dev: false }) → app.prepare() → http.createServer(handler)
> ```

Pastikan symlink `node_modules` mengarah ke venv Node.js Selector:

```bash
ls -la /home/erfandwi/finance-app/node_modules
# node_modules -> /home/erfandwi/nodevenv/finance-app/24/lib/node_modules
```

---

## 6. Install dependency

```bash
source /home/erfandwi/nodevenv/finance-app/24/bin/activate
cd /home/erfandwi/finance-app
npm install --include=dev --no-audit --no-fund
```

> ### ⚠️ `--include=dev` itu wajib
>
> Host ini meng-set `npm config omit=dev` **secara default**. `npm install` biasa
> akan meng-**prune** seluruh devDependency dari `node_modules` venv:
>
> ```
> typescript, eslint, tsx, drizzle-kit, @types/node, @types/react,
> eslint-config-next, @tailwindcss/postcss
> ```
>
> Akibatnya `npm run build` gagal dengan:
>
> ```
> Error: Cannot find module 'typescript'
> ```
>
> atau `next build` berhenti di tahap "Running TypeScript ..." tanpa error jelas.
>
> **Cek cepat:**
>
> ```bash
> ls /home/erfandwi/nodevenv/finance-app/24/lib/node_modules/typescript
> ```
>
> Kalau `No such file or directory` → ulangi dengan `--include=dev`.

---

## 7. Build

```bash
source /home/erfandwi/nodevenv/finance-app/24/bin/activate
cd /home/erfandwi/finance-app

export NODE_ENV="production"
export DATABASE_URL="postgresql://erfandwi_user:[REDACTED]@localhost:5432/erfandwi_finance"
export PGHOST="/var/run/postgresql"
export NEXT_PUBLIC_APP_URL="https://erfandwi.my.id"

npx next build --webpack
```

Output sukses:

```
▲ Next.js 16.2.9 (webpack)
✓ Compiled successfully in 6.9s
  Running TypeScript ...
  Finished TypeScript in 11.3s ...
✓ Generating static pages using 7 workers (12/12) in 943ms
```

> `--webpack` dipakai karena `next.config.ts` meng-set `turbopack.root` dan build
> produksi di host ini dijalankan lewat mode webpack.

Cek hasil build:

```bash
cat .next/BUILD_ID          # ID build yang harus cocok dengan response domain
ls .next/static/
```

---

## 8. Migrasi database

```bash
source /home/erfandwi/nodevenv/finance-app/24/bin/activate
cd /home/erfandwi/finance-app
export DATABASE_URL="postgresql://erfandwi_user:[REDACTED]@localhost:5432/erfandwi_finance"
export PGHOST="/var/run/postgresql"

npm run db:migrate
```

Output:

```
📦 Menjalankan migrasi database...
✅ Migrasi selesai.
```

Script `scripts/migrate.mjs` non-interaktif dan **aman diulang** (idempotent).
Tabel yang dibuat:

| Tabel | Isi |
|---|---|
| `User` | Pengguna aplikasi (role `ADMIN` / `USER`) |
| `FinancialReport` | Data laporan keuangan |
| `mcp_oauth_clients` | Client hasil Dynamic Client Registration |
| `mcp_oauth_tokens` | Token OAuth MCP (code, access, refresh, PKCE challenge) |

Verifikasi:

```bash
psql -h 127.0.0.1 -U erfandwi_user -d erfandwi_finance -c '\dt'
```

> **Gejala khas tabel kosong:** semua route yang menyentuh DB balas **HTTP 500**
> (`/api/stats`, `/api/reports`), sementara halaman HTML tetap 200.
> Root cause: migrasi belum dijalankan, bukan bug aplikasi.

---

## 9. Seed data demo (opsional)

```bash
source /home/erfandwi/nodevenv/finance-app/24/bin/activate
cd /home/erfandwi/finance-app
export DATABASE_URL="postgresql://erfandwi_user:[REDACTED]@localhost:5432/erfandwi_finance"
export PGHOST="/var/run/postgresql"

npm run seed
```

Membuat/memperbarui user admin demo + 6 `FinancialReport` contoh. Idempotent.

| Email | Password | Role |
|---|---|---|
| `admin@kodingkeliling.com` | `Password123%` | `ADMIN` |

> **Hapus user demo sebelum dipakai produksi** — atau minimal ganti passwordnya.

---

## 10. Restart & verifikasi

**cPanel → Setup Node.js App → Restart.**

Restart wajib setelah build & migrasi: Passenger memuat bundle ke memori saat
start, jadi build baru tidak aktif sebelum proses direstart.

### Verifikasi

```bash
# Health check MCP
curl -s https://erfandwi.my.id/api/mcp
# Finance Reporting MCP Server (Stateless) is active.

# Build terbaru yang tersaji?
BID=$(cat .next/BUILD_ID)
curl -s https://erfandwi.my.id/ | grep -oF "$BID"
# harus mencetak BUILD_ID persis, misal: NBLpofKh0kv3LtrZwQ3iQ
```

> **Kenapa `grep -oF "$BID"` dan bukan `grep buildId`?** Next.js 16 tidak
> menulis literal `buildId` ke HTML. ID build muncul di payload RSC sebagai
> field `"b"` → `"b":"NBLpofKh0kv3LtrZwQ3iQ"`. `grep -oF` dengan nilai
> `BUILD_ID` langsung bekerja dan tahan perubahan versi Next.js.

Smoke test semua endpoint:

```bash
for p in / /login /register /api/mcp /api/stats /api/reports /reports /settings /dashboard; do
  printf "%-14s " "$p"
  curl -s -o /dev/null -w '%{http_code}\n' --max-time 20 "https://erfandwi.my.id$p"
done
```

Harapan semua `200`.

> **Kalau `buildId` di domain masih yang lama** → Passenger belum memuat build
> baru. Restart dari cPanel, lalu tunggu ±10 detik.

### Script verifikasi (opsional, lokal)

Repo menyediakan skrip bash end-to-end:

```bash
bash scripts/verify-mcp.sh            # health check, discovery, tools/list, 401, CORS, DCR, tabel DB
bash scripts/verify-oauth-flow.sh     # login → consent → code → token → protected tool → refresh
bash scripts/verify-discovery-flow.sh # urutan discovery yang dipakai AI host
bash scripts/verify-loopback-oauth.sh # redirect_uri loopback vs domain luar
```

---

## 11. Update deployment berikutnya

```bash
source /home/erfandwi/nodevenv/finance-app/24/bin/activate
cd /home/erfandwi/finance-app

git pull

npm install --include=dev --no-audit --no-fund   # §6 — jangan lupa --include=dev

export NODE_ENV="production"
export DATABASE_URL="postgresql://erfandwi_user:[REDACTED]@localhost:5432/erfandwi_finance"
export PGHOST="/var/run/postgresql"
export NEXT_PUBLIC_APP_URL="https://erfandwi.my.id"

npx next build --webpack
npm run db:migrate
```

Lalu **Restart** dari cPanel, lalu verifikasi `buildId` ([§10](#10-restart--verifikasi)).

---

## 12. Troubleshooting

### A. Build gagal: `Could not find a declaration file for module '@modelcontextprotocol/sdk/...'`

```text
./src/app/api/mcp/route.ts:11:58
Type error: Could not find a declaration file for module
'@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'.
implicitly has an 'any' type.   ← TS7016
```

**Penyebab:** file `.d.ts` (dan `.map`) hilang dari `node_modules` di venv.
Ini bukan bug kode aplikasi — file `.js`-nya identik byte-per-byte dengan tarball
npm resmi, hanya file tipe yang hilang.

**Diagnosis:**

```bash
NM=/home/erfandwi/nodevenv/finance-app/24/lib/node_modules
echo "SDK .d.ts : $(find $NM/@modelcontextprotocol/sdk -name '*.d.ts' | wc -l)"   # normal: 281
echo "zod .d.ts : $(find $NM/zod -name '*.d.ts' | wc -l)"                         # normal: 88
```

**Perbaikan** — paket yang rusak harus di-*re-extract* penuh. `npm install --force`
tidak cukup; paket harus digeser keluar lebih dulu:

```bash
source /home/erfandwi/nodevenv/finance-app/24/bin/activate
cd /home/erfandwi/finance-app
NM=/home/erfandwi/nodevenv/finance-app/24/lib/node_modules

# 1. Geser paket rusak keluar (aman: package.json & lockfile tidak berubah)
mkdir -p /tmp/stale-pkgs
mv $NM/@modelcontextprotocol/sdk /tmp/stale-pkgs/
mv $NM/zod                  /tmp/stale-pkgs/

# 2. Install ulang → re-extract lengkap dari registry
npm install --include=dev --no-audit --no-fund

# 3. Verifikasi
echo "SDK .d.ts : $(find $NM/@modelcontextprotocol/sdk -name '*.d.ts' | wc -l)"   # harus 281
echo "zod .d.ts : $(find $NM/zod -name '*.d.ts' | wc -l)"                         # harus 88

# 4. Bersihkan
rm -rf /tmp/stale-pkgs
```

Lalu build ulang ([§7](#7-build)).

> Gejala yang sama bisa muncul di `src/lib/mcp-logic.ts` (`/types.js`) dan
> `src/lib/mcp-server.ts` (`/server/mcp.js`), plus `TS7006: Parameter 'args'
> implicitly has an 'any' type` — semuanya konsekuensi yang sama, bukan error
> terpisah.

### B. Build gagal: `Cannot find module 'typescript'`

**Penyebab:** `npm install` me-prune devDependencies (lihat [§6](#6-install-dependency)).

**Perbaikan:**

```bash
npm install --include=dev --no-audit --no-fund
```

### C. `/api/stats` dan `/api/reports` balas 500, halaman HTML tetap 200

**Penyebab:** tabel database belum ada.

```bash
export DATABASE_URL="postgresql://erfandwi_user:[REDACTED]@localhost:5432/erfandwi_finance"
export PGHOST="/var/run/postgresql"
npm run db:migrate
```

### D. `FATAL: password authentication failed for user "..."`

- Password PostgreSQL ≠ password cPanel.
- `DATABASE_URL` di `~/.cl.selector/node-selector.json` harus sama dengan yang
  dipakai saat `db:migrate`.
- Kalau `PGHOST=/var/run/postgresql` diset, host/port di `DATABASE_URL` diabaikan —
  koneksi lewat socket. Pastikan user punya akses ke database tersebut.

### E. Halaman dapat 200 tapi isinya masih versi lama setelah build baru

Restart Passenger dari cPanel ([§10](#10-restart--verifikasi)). Bandingkan
BUILD_ID:

```bash
cat .next/BUILD_ID
curl -s https://erfandwi.my.id/ | grep -oF "$(cat .next/BUILD_ID)"
```

Kalau grep tidak menemukan apa pun → Passenger masih pakai build lama.

### F. `Symlink [project]/node_modules is invalid, it points out of the filesystem root`

Next.js tidak bisa resolve `node_modules` karena symlink venv berada di luar
project root. `next.config.ts` sudah meng-set `turbopack.root = process.cwd()`.
Pastikan symlink `node_modules` tetap mengarah ke venv (lihat [§5](#5-konfigurasi-aplikasi-nodejs-di-cpanel)).

### G. Build sukses tapi domain masih 500

Cek apakah Passenger memakai build lama:

```bash
cat .next/BUILD_ID
curl -s https://erfandwi.my.id/ | grep -oF "$(cat .next/BUILD_ID)"
```

Kalau tidak cocok → restart. Cara lain: file static build lama harusnya `404`:

```bash
BID=$(cat .next/BUILD_ID)
curl -s -o /dev/null -w '%{http_code}\n' "https://erfandwi.my.id/_next/static/$BID/_buildManifest.js"
# harus 200
```

---

## TL;DR

```bash
source /home/erfandwi/nodevenv/finance-app/24/bin/activate
cd /home/erfandwi/finance-app

export DATABASE_URL="postgresql://erfandwi_user:[REDACTED]@localhost:5432/erfandwi_finance"
export PGHOST="/var/run/postgresql"
export NEXT_PUBLIC_APP_URL="https://erfandwi.my.id"
export NODE_ENV="production"

npm install --include=dev        # ← --include=dev WAJIB
npx next build --webpack
npm run db:migrate
npm run seed                    # opsional
```

→ **Restart dari cPanel** → verifikasi `buildId`.

---

## Dokumentasi lain

- [`docs/mcp-config.md`](mcp-config.md) — konfigurasi MCP client (Claude Code,
  ChatGPT, Cursor, VS Code, Inspector).
- [`README.md`](../README.md) — fitur, endpoint, daftar tool, struktur folder.
