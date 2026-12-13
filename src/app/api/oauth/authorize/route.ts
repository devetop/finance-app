/**
 * OAuth Authorization Endpoint - POST (RFC 6749 §3.1).
 *
 * Setelah user menyetujui di halaman consent, endpoint ini membuat
 * authorization code + menyimpan PKCE challenge, lalu redirect ke
 * redirect_uri milik client dengan ?code=...
 */
import { NextRequest, NextResponse } from "next/server";
import { storeAuthorizationCode } from "@/lib/mcp-auth";
import { getSessionUserId } from "@/lib/mcp-session";
import { DEFAULT_CLIENT_ID } from "@/lib/mcp-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Parameter yang wajib ada di request authorize. */
const REQUIRED_PARAMS = [
  "client_id",
  "redirect_uri",
  "response_type",
  "code_challenge",
] as const;

/**
 * Validasi redirect_uri: harus cocok dengan yang didaftarkan client.
 * Mencegah open redirect ke domain penyerang.
 */
/**
 * Validasi redirect_uri:
 * - harus sama persis dengan yang terdaftar, ATAU
 * - native client (loopback) dengan port berbeda, mis. Inspector memakai
 *   http://127.0.0.1:6276/oauth/callback dan port bisa berubah.
 *
 * Mencegah open redirect ke origin penyerang.
 */
async function isRegisteredRedirect(
  clientId: string,
  redirectUri: string,
): Promise<boolean> {
  const { db, mcpOAuthClients } = await import("@/db");
  const { eq } = await import("drizzle-orm");

  const rows = await db
    .select({ redirectUris: mcpOAuthClients.redirectUris })
    .from(mcpOAuthClients)
    .where(eq(mcpOAuthClients.clientId, clientId))
    .limit(1);

  const registered = rows[0]?.redirectUris;
  if (!registered) return false;

  let list: string[];
  try {
    list = JSON.parse(registered) as string[];
  } catch {
    return false;
  }
  if (!Array.isArray(list)) return false;
  if (list.includes(redirectUri)) return true;

  // Loopback native client: host sama, port boleh berbeda.
  const target = safeParseUrl(redirectUri);
  if (!target) return false;

  return list.some((entry) => {
    const known = safeParseUrl(entry);
    if (!known) return false;
    const targetIsLoopback = target.hostname === "127.0.0.1" || target.hostname === "localhost";
    const knownIsLoopback = known.hostname === "127.0.0.1" || known.hostname === "localhost";
    return (
      targetIsLoopback &&
      knownIsLoopback &&
      target.hostname === known.hostname &&
      target.pathname === known.pathname
    );
  });
}

/** Parse URL tanpa melempar error. */
function safeParseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  const contentType = request.headers.get("content-type") ?? "";

  let params: URLSearchParams;
  if (contentType.includes("application/json")) {
    const body = (await request.json()) as Record<string, string>;
    params = new URLSearchParams(body);
  } else {
    params = new URL(request.url).searchParams;
  }

  const clientId = params.get("client_id") || DEFAULT_CLIENT_ID;
  const redirectUri = params.get("redirect_uri");
  const responseType = params.get("response_type");
  const codeChallenge = params.get("code_challenge");
  const codeChallengeMethod = params.get("code_challenge_method") || "S256";
  const state = params.get("state");
  const scope = params.get("scope") || "finance:read finance:write";

  // Parameter wajib harus ada sebelum apa pun.
  for (const key of REQUIRED_PARAMS) {
    if (!params.get(key)) {
      return NextResponse.json(
        { error: "invalid_request", error_description: `Parameter ${key} wajib diisi.` },
        { status: 400 },
      );
    }
  }

  if (responseType !== "code") {
    return NextResponse.json(
      {
        error: "unsupported_response_type",
        error_description: `Response type "${responseType}" tidak didukung. Gunakan "code".`,
      },
      { status: 400 },
    );
  }

  if (codeChallengeMethod.toUpperCase() !== "S256") {
    return NextResponse.json(
      {
        error: "invalid_request",
        error_description: "code_challenge_method harus S256.",
      },
      { status: 400 },
    );
  }

  // redirect_uri harus terdaftar di client.
  const registered = await isRegisteredRedirect(clientId, redirectUri!);
  if (!registered) {
    return NextResponse.json(
      {
        error: "invalid_request",
        error_description:
          "redirect_uri tidak terdaftar untuk client ini. Daftarkan dulu lewat /api/oauth/register.",
      },
      { status: 400 },
    );
  }

  // Identitas user: HARUS dari cookie sesi server (bukan dari parameter).
  // Kalau pakai parameter dari client, siapa pun bisa meniru user lain.
  const sessionUserId = await getSessionUserId();
  if (!sessionUserId) {
    return NextResponse.json(
      {
        error: "access_denied",
        error_description: "User belum terautentikasi. Silakan login dulu.",
      },
      { status: 401 },
    );
  }

  // Parameter userId hanya dipakai sebagai fallback untuk client lama; kalau
  // ada, harus sama dengan pemilik sesi.
  const requestedUserId = params.get("userId");
  if (requestedUserId && requestedUserId !== sessionUserId) {
    return NextResponse.json(
      {
        error: "access_denied",
        error_description: "User tidak sesuai dengan sesi login.",
      },
      { status: 403 },
    );
  }

  const userId = sessionUserId;

  const location = new URL(redirectUri!);
  if (state) location.searchParams.set("state", state);
  const responseMode = params.get("response_mode");

  // User menolak persetujuan -> kembalikan error ke client, tanpa membuat code.
  if (params.get("approve") === "false") {
    location.searchParams.set("error", "access_denied");
    location.searchParams.set(
      "error_description",
      "User menolak permintaan otorisasi.",
    );
    if (responseMode === "json") {
      return NextResponse.json({
        error: "access_denied",
        error_description: "User menolak permintaan otorisasi.",
        redirect_uri: location.toString(),
        state: state ?? null,
      });
    }
    return NextResponse.redirect(location.toString(), { status: 302 });
  }

  const code = await storeAuthorizationCode({
    userId,
    codeChallenge: codeChallenge!,
    codeChallengeMethod: codeChallengeMethod.toUpperCase(),
    clientId,
    redirectUri: redirectUri!,
  });
  location.searchParams.set("code", code);
  location.searchParams.set("scope", scope);

  // Halaman consent memakai response_mode=json supaya browser bisa
  // menavigasi sendiri (fetch tidak bisa mengikuti redirect ke origin lain).
  if (responseMode === "json") {
    return NextResponse.json({
      code,
      redirect_uri: location.toString(),
      state: state ?? null,
      scope,
    });
  }

  return NextResponse.redirect(location.toString(), { status: 302 });
}
