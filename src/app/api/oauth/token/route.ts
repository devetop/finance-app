/**
 * OAuth Token Endpoint (RFC 6749).
 *
 * Mendukung:
 * - grant_type=authorization_code (+ code_verifier PKCE S256)
 * - grant_type=refresh_token (rotasi access + refresh token)
 *
 * Input diterima sebagai application/x-www-form-urlencoded (standar OAuth)
 * maupun JSON agar mudah dipakai dari script/testing.
 */
import { NextRequest } from "next/server";
import {
  corsPreflightResponse,
  DEFAULT_CLIENT_ID,
  jsonWithCors,
} from "@/lib/mcp-config";
import {
  exchangeAuthorizationCode,
  rotateRefreshToken,
} from "@/lib/mcp-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Parse body form-urlencoded atau JSON. */
async function readParams(
  request: NextRequest,
): Promise<Record<string, string>> {
  const contentType = request.headers.get("content-type") ?? "";

  if (contentType.includes("application/json")) {
    try {
      const body = (await request.json()) as Record<string, unknown>;
      const out: Record<string, string> = {};
      for (const [key, value] of Object.entries(body)) {
        if (typeof value === "string") out[key] = value;
      }
      return out;
    } catch {
      return {};
    }
  }

  const form = await request.formData();
  const out: Record<string, string> = {};
  for (const [key, value] of form.entries()) {
    if (typeof value === "string") out[key] = value;
  }
  return out;
}

/** Error OAuth standard. */
function oauthError(
  error: string,
  description: string,
  status = 400,
): Response {
  return jsonWithCors({ error, error_description: description }, { status });
}

/**
 * Format token response sesuai OAuth 2.0 (RFC 6749 §5.1):
 * snake_case WAJIB (access_token, refresh_token, token_type, expires_in).
 */
function toOAuthTokenResponse(result: {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  scope: string;
}) {
  return {
    access_token: result.accessToken,
    token_type: result.tokenType,
    expires_in: result.expiresIn,
    refresh_token: result.refreshToken,
    scope: result.scope,
  };
}

export async function POST(request: NextRequest) {
  const params = await readParams(request);
  const grantType = params.grant_type;

  if (!grantType) {
    return oauthError("invalid_request", "Parameter grant_type wajib diisi.");
  }

  const clientId = params.client_id || DEFAULT_CLIENT_ID;

  if (grantType === "authorization_code") {
    const code = params.code;
    const codeVerifier = params.code_verifier;

    if (!code) {
      return oauthError("invalid_request", "Parameter code wajib diisi.");
    }
    if (!codeVerifier) {
      return oauthError(
        "invalid_request",
        "Parameter code_verifier wajib diisi (PKCE).",
      );
    }

    const result = await exchangeAuthorizationCode({
      code,
      codeVerifier,
      clientId,
      redirectUri: params.redirect_uri ?? null,
    });

    if (!result) {
      return oauthError(
        "invalid_grant",
        "Authorization code tidak valid, kedaluwarsa, atau PKCE/redirect_uri tidak cocok.",
      );
    }

    return jsonWithCors(toOAuthTokenResponse(result), {
      headers: { "Cache-Control": "no-store", Pragma: "no-cache" },
    });
  }

  if (grantType === "refresh_token") {
    const refreshToken = params.refresh_token;
    if (!refreshToken) {
      return oauthError("invalid_request", "Parameter refresh_token wajib diisi.");
    }

    const result = await rotateRefreshToken({ refreshToken, clientId });
    if (!result) {
      return oauthError(
        "invalid_grant",
        "Refresh token tidak valid atau sudah kedaluwarsa.",
      );
    }

    return jsonWithCors(toOAuthTokenResponse(result), {
      headers: { "Cache-Control": "no-store", Pragma: "no-cache" },
    });
  }

  return oauthError(
    "unsupported_grant_type",
    `Grant type "${grantType}" tidak didukung. Gunakan authorization_code atau refresh_token.`,
  );
}

export async function OPTIONS() {
  return corsPreflightResponse();
}
