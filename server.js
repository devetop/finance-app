/**
 * Startup file untuk hosting DomaiNesia (cPanel "Setup Node.js App" / Passenger).
 *
 * Menjalankan Next.js sebagai proses Node.js biasa:
 *   - next({ dev: false })
 *   - app.prepare()
 *   - http.createServer yang meneruskan semua request ke handler Next.js
 *
 * Environment:
 *   PORT              (default 3000, biasanya diisi cPanel)
 *   HOSTNAME          (default 0.0.0.0)
 *   NODE_ENV=production
 */
import { createServer } from "node:http";
import { parse } from "node:url";
import next from "next";

const dev = process.env.NODE_ENV !== "production";
const port = Number(process.env.PORT) || 3000;

// Bind ke 0.0.0.0: env HOSTNAME di container/DomaiNesia bisa berisi nama
// host yang tidak bisa di-resolve (mis. "MSI") sehingga server gagal start.
const hostname = "0.0.0.0";

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

app
  .prepare()
  .then(() => {
    const server = createServer((req, res) => {
      const parsedUrl = parse(req.url || "/", true);
      handle(req, res, parsedUrl);
    });

    server.listen(port, hostname, () => {
      console.log(
        `> Finance Reporting siap di http://${hostname}:${port} (${dev ? "dev" : "production"})`,
      );
    });

    const shutdown = (signal) => {
      console.log(`\n${signal} diterima, menutup server...`);
      server.close(() => process.exit(0));
      // Paksa keluar kalau ada koneksi yang menggantung.
      setTimeout(() => process.exit(0), 5000).unref();
    };

    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
  })
  .catch((error) => {
    console.error("Gagal menyiapkan aplikasi Next.js:", error);
    process.exit(1);
  });
