/**
 * Runner migrasi database untuk hosting (DomaiNesia / cPanel).
 *
 * Non-interaktif: hanya apply file SQL di folder ./drizzle yang belum
 * pernah dijalankan. Aman dipanggil berulang kali.
 *
 * Env yang dibutuhkan: DATABASE_URL
 *   - di hosting: diset via cPanel "Setup Node.js App"
 *   - di lokal   : dibaca dari .env.local / .env (lihat script "db:migrate")
 */
import { fileURLToPath } from "node:url";
import path from "node:path";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { loadEnvFiles } from "./load-env.mjs";

loadEnvFiles();

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.error(
    "❌ DATABASE_URL belum diset. Set di environment hosting atau di .env.local.",
  );
  process.exit(1);
}

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const migrationsFolder = path.resolve(currentDir, "..", "drizzle");

const client = postgres(databaseUrl, { prepare: false, max: 1 });
const db = drizzle(client);

try {
  console.log("📦 Menjalankan migrasi database...");
  await migrate(db, { migrationsFolder });
  console.log("✅ Migrasi selesai.");
  await client.end();
  process.exit(0);
} catch (error) {
  console.error("❌ Migrasi gagal:", error);
  try {
    await client.end();
  } catch {
    // abaikan error saat menutup koneksi
  }
  process.exit(1);
}
