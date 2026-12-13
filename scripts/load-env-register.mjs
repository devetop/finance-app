/**
 * Register module untuk tsx: memuat .env.local/.env sebelum app jalan.
 * Dipakai oleh script "npm run seed".
 */
import { loadEnvFiles } from "./load-env.mjs";

loadEnvFiles();
