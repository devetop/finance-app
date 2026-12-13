/**
 * Loader .env tanpa dependency.
 *
 * Dipakai oleh script db:migrate & seed supaya DATABASE_URL bisa diambil
 * dari .env.local / .env saat dijalankan manual di lokal.
 * Di hosting, environment variable dari cPanel selalu menang.
 *
 * Variabel yang sudah ada di process.env TIDAK ditimpa.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * Baca satu file .env lalu isi process.env.
 */
function loadFile(filePath) {
  if (!existsSync(filePath)) return;

  const content = readFileSync(filePath, "utf8");
  for (const rawLine of content.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const eq = line.indexOf("=");
    if (eq === -1) continue;

    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();

    // Buang tanda kutip pembungkus.
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

/**
 * Muat .env.local lalu .env (local menimpa yang umum).
 */
export function loadEnvFiles(cwd = process.cwd()) {
  loadFile(path.join(cwd, ".env.local"));
  loadFile(path.join(cwd, ".env"));
}
