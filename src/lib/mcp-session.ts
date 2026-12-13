/**
 * Sesi login server-side untuk alur OAuth MCP.
 *
 * Repo lama hanya menyimpan user di localStorage (zustand), yang tidak bisa
 * dipakai server untuk memverifikasi identitas. Karena itu /api/auth/login
 * (yang sudah ada) kini juga memasang cookie bertanda tangan HMAC.
 *
 * Cookie ini hanya dipakai untuk otorisasi MCP; halaman aplikasi tetap
 * memakai mekanisme login yang sudah ada di repo.
 */
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";

export const SESSION_COOKIE = "finance_session";

/** Umur cookie sesi (detik) = 7 hari. */
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * Kunci penanda tangan.
 * Prioritas: env MCP_SESSION_SECRET -> kunci acak per proses.
 * Kunci acak membuat sesi tidak berlaku setelah proses restart, jadi di
 * hosting sebaiknya MCP_SESSION_SECRET diset di cPanel.
 */
let processSecret: string | null = null;

function getSecret(): string {
  const fromEnv = process.env.MCP_SESSION_SECRET?.trim();
  if (fromEnv) return fromEnv;

  if (!processSecret) {
    processSecret = randomBytes(32).toString("hex");
    console.warn(
      "[mcp] MCP_SESSION_SECRET belum diset. Sesi login akan失效 setelah proses restart.",
    );
  }
  return processSecret;
}

function sign(value: string): string {
  return createHmac("sha256", getSecret()).update(value).digest("base64url");
}

/** Bandingkan string dengan constant-time. */
function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Buat nilai cookie sesi: `<userId>.<exp>.<signature>`.
 */
export function createSessionValue(userId: string): string {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const payload = `${userId}.${exp}`;
  return `${payload}.${sign(payload)}`;
}

/**
 * Verifikasi nilai cookie sesi -> userId atau null.
 */
export function verifySessionValue(value: string | undefined): string | null {
  if (!value) return null;

  const parts = value.split(".");
  if (parts.length !== 3) return null;

  const [userId, expRaw, signature] = parts;
  const exp = Number(expRaw);
  if (!userId || !expRaw || !signature) return null;
  if (!Number.isFinite(exp) || exp * 1000 <= Date.now()) return null;

  const expected = sign(`${userId}.${expRaw}`);
  if (!safeEqual(expected, signature)) return null;

  return userId;
}

/**
 * Cookie sesi hanya boleh dikirim lewat HTTPS.
 * Production di hosting memakai HTTPS, tapi development lokal sering lewat
 * http://localhost -> cek juga apakah request-nya HTTPS.
 */
function isSecureContext(request: Request): boolean {
  if (process.env.NODE_ENV === "production") {
    const proto = request.headers.get("x-forwarded-proto");
    if (proto) return proto.split(",")[0]?.trim() === "https";
    return request.url.startsWith("https://");
  }
  return false;
}

/**
 * Pasang cookie sesi pada response (dipanggil dari route login).
 */
export function attachSessionCookie(
  response: NextResponse,
  userId: string,
  request: Request,
): void {
  response.cookies.set({
    name: SESSION_COOKIE,
    value: createSessionValue(userId),
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureContext(request),
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

/**
 * Ambil userId dari cookie sesi pada request.
 */
export async function getSessionUserId(): Promise<string | null> {
  const cookieStore = await cookies();
  return verifySessionValue(cookieStore.get(SESSION_COOKIE)?.value);
}
