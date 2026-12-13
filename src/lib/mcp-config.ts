/**
 * Konfigurasi runtime MCP Server.
 *
 * Base URL SELALU dinamis:
 * 1. NEXT_PUBLIC_APP_URL (env)
 * 2. fallback: header request (x-forwarded-proto + x-forwarded-host / host)
 *
 * Tidak ada domain yang di-hardcode di seluruh file ini.
 */

/** Prefix tabel MCP di database. */
export const MCP_TABLE_PREFIX = "mcp_";

/** Client id default untuk Dynamic Client Registration (DCR). */
export const DEFAULT_CLIENT_ID = "mcp-default-client";

/** Umur authorization code (detik). */
export const CODE_TTL_SECONDS = 10 * 60;

/** Umur access/refresh token (detik) = 30 hari. */
export const TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

/** Realm yang dipakai pada header WWW-Authenticate. */
export const OAUTH_REALM = "Finance Reporting";

/**
 * Ambil base URL aplikasi dari header request (di belakang reverse proxy).
 * Dipakai ketika NEXT_PUBLIC_APP_URL tidak diset.
 */
export function baseUrlFromRequest(request: Request): string {
  const headers = request.headers;
  const forwardedProto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const forwardedHost = headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || headers.get("host");

  if (!host) return "http://localhost:3000";

  const proto =
    forwardedProto ||
    (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");

  return `${proto}://${host}`;
}

/**
 * Base URL aplikasi.
 * Env menang; jika tidak ada, fallback ke header request.
 */
export function getBaseUrl(request?: Request): string {
  const fromEnv = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const candidate = fromEnv || (request ? baseUrlFromRequest(request) : "");
  // Buang trailing slash supaya URL metadata tidak jadi "https://domain//api/..."
  return candidate.replace(/\/+$/, "");
}

/** URL endpoint OAuth untuk dipakai di metadata & header WWW-Authenticate. */
export function getOAuthEndpoints(baseUrl: string) {
  return {
    issuer: `${baseUrl}/`,
    authorization_endpoint: `${baseUrl}/oauth/authorize`,
    token_endpoint: `${baseUrl}/api/oauth/token`,
    registration_endpoint: `${baseUrl}/api/oauth/register`,
    resource_metadata: `${baseUrl}/.well-known/oauth-protected-resource`,
  };
}

/**
 * Bangun nilai header WWW-Authenticate untuk 401 (OAuth 2.0 Bearer).
 */
export function buildWwwAuthenticate(baseUrl: string): string {
  return `Bearer realm="${OAUTH_REALM}", resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`;
}

/** Header CORS untuk endpoint OAuth/discovery (dibolehkan dipanggil client mana pun). */
export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, MCP-Protocol-Version, mcp-session-id, Mcp-Session-Id",
  "Access-Control-Expose-Headers": "WWW-Authenticate, MCP-Session-Id, Link",
  "Access-Control-Max-Age": "86400",
};

/**
 *Buat Response JSON dengan header CORS.
 */
export function jsonWithCors(
  body: unknown,
  init: ResponseInit & { headers?: Record<string, string> } = {},
): Response {
  const headers = {
    "Content-Type": "application/json",
    ...CORS_HEADERS,
    ...(init.headers ?? {}),
  };
  return new Response(JSON.stringify(body), { ...init, headers });
}

/** Response OPTIONS preflight. */
export function corsPreflightResponse(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
