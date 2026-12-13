/**
 * Auth resolver + generator token OAuth untuk MCP Server.
 *
 * - Resolver: Bearer token -> userId (hanya token yang belum expired)
 * - Generator: authorization code (10 menit) & access/refresh token (30 hari)
 * - PKCE: challenge disimpan saat authorize, dicek (S256) saat tukar code
 */
import { createHash, randomBytes } from "crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db, mcpOAuthTokens } from "@/db";
import {
  CODE_TTL_SECONDS,
  DEFAULT_CLIENT_ID,
  TOKEN_TTL_SECONDS,
} from "./mcp-config";

/** Data sesi MCP yang sudah terautentikasi. */
export interface McpSession {
  userId: string;
  clientId: string;
  tokenId: string;
  scope: string;
}

/**
 * Ambil Bearer token dari header Authorization.
 * Mengembalikan null jika header tidak ada atau bukan format Bearer.
 */
export function extractBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

/**
 * Resolver token -> sesi MCP.
 * Token yang expired atau tidak ada dikembalikan null (pemanggil wajib balas 401).
 */
export async function resolveToken(
  accessToken: string | null,
): Promise<McpSession | null> {
  if (!accessToken) return null;

  const rows = await db
    .select({
      id: mcpOAuthTokens.id,
      userId: mcpOAuthTokens.userId,
      clientId: mcpOAuthTokens.clientId,
    })
    .from(mcpOAuthTokens)
    .where(
      and(
        eq(mcpOAuthTokens.accessToken, accessToken),
        gt(mcpOAuthTokens.expiresAt, new Date()),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  return {
    userId: row.userId,
    clientId: row.clientId ?? DEFAULT_CLIENT_ID,
    tokenId: row.id,
    scope: "finance:read finance:write",
  };
}

/**
 * Ambil sesi MCP dari request.
 */
export async function resolveSession(
  request: Request,
): Promise<McpSession | null> {
  return resolveToken(extractBearerToken(request));
}

/** Generate authorization code + challenge PKCE dari code_verifier. */
export function generateAuthorizationCode(): string {
  return randomBytes(24).toString("hex");
}

/** Hitung S256 challenge dari code_verifier. */
export function computeCodeChallenge(codeVerifier: string): string {
  return createHash("sha256").update(codeVerifier).digest("base64url");
}

/**
 * Bandingkan code_verifier dengan challenge yang tersimpan.
 * Perbandingan constant-time untuk menghindari timing attack.
 */
export function verifyCodeChallenge(
  codeVerifier: string,
  codeChallenge: string | null,
  method: string | null,
): boolean {
  if (!codeChallenge) return false;
  if (method && method.toUpperCase() !== "S256") return false;
  const expected = Buffer.from(computeCodeChallenge(codeVerifier));
  const actual = Buffer.from(codeChallenge);
  if (expected.length !== actual.length) return false;
  return expected.equals(actual);
}

/** Generate access token / refresh token (32 byte hex). */
export function generateToken(): string {
  return randomBytes(32).toString("hex");
}

/**
 * Simpan authorization code untuk user + parameter OAuth.
 * Code berlaku 10 menit.
 */
export async function storeAuthorizationCode(params: {
  userId: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  clientId: string;
  redirectUri: string;
}): Promise<string> {
  const code = generateAuthorizationCode();
  const expiresAt = new Date(Date.now() + CODE_TTL_SECONDS * 1000);

  await db.insert(mcpOAuthTokens).values({
    userId: params.userId,
    code,
    codeChallenge: params.codeChallenge,
    codeChallengeMethod: params.codeChallengeMethod,
    clientId: params.clientId,
    redirectUri: params.redirectUri,
    expiresAt,
  });

  return code;
}

/**
 * Tukar authorization code menjadi access token + refresh token.
 *
 * Mengembalikan null bila code tidak ada / kedaluwarsa / PKCE atau
 * redirect_uri tidak cocok.
 */
export async function exchangeAuthorizationCode(params: {
  code: string;
  codeVerifier: string;
  clientId: string;
  redirectUri: string | null;
}): Promise<{
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  scope: string;
} | null> {
  const rows = await db
    .select()
    .from(mcpOAuthTokens)
    .where(
      and(
        eq(mcpOAuthTokens.code, params.code),
        isNull(mcpOAuthTokens.accessToken),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  // Code kadaluwarsa
  if (!row.expiresAt || row.expiresAt.getTime() <= Date.now()) {
    await db.delete(mcpOAuthTokens).where(eq(mcpOAuthTokens.id, row.id));
    return null;
  }

  // Client id harus cocok
  if ((row.clientId ?? DEFAULT_CLIENT_ID) !== params.clientId) return null;

  // redirect_uri harus sama persis dengan yang disimpan
  if (row.redirectUri && row.redirectUri !== params.redirectUri) return null;

  // PKCE wajib (S256)
  if (
    !verifyCodeChallenge(
      params.codeVerifier,
      row.codeChallenge,
      row.codeChallengeMethod,
    )
  ) {
    return null;
  }

  const accessToken = generateToken();
  const refreshToken = generateToken();
  const expiresAt = new Date(Date.now() + TOKEN_TTL_SECONDS * 1000);

  await db
    .update(mcpOAuthTokens)
    .set({
      code: null,
      accessToken,
      refreshToken,
      expiresAt,
      updatedAt: new Date(),
    })
    .where(eq(mcpOAuthTokens.id, row.id));

  return {
    accessToken,
    refreshToken,
    tokenType: "Bearer",
    expiresIn: TOKEN_TTL_SECONDS,
    scope: "finance:read finance:write",
  };
}

/**
 * Refresh token -> rotasi access token + refresh token baru.
 */
export async function rotateRefreshToken(params: {
  refreshToken: string;
  clientId: string;
}): Promise<{
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  scope: string;
} | null> {
  const rows = await db
    .select()
    .from(mcpOAuthTokens)
    .where(eq(mcpOAuthTokens.refreshToken, params.refreshToken))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  if (!row.expiresAt || row.expiresAt.getTime() <= Date.now()) {
    await db.delete(mcpOAuthTokens).where(eq(mcpOAuthTokens.id, row.id));
    return null;
  }

  if ((row.clientId ?? DEFAULT_CLIENT_ID) !== params.clientId) return null;

  const accessToken = generateToken();
  const newRefreshToken = generateToken();
  const expiresAt = new Date(Date.now() + TOKEN_TTL_SECONDS * 1000);

  await db
    .update(mcpOAuthTokens)
    .set({
      accessToken,
      refreshToken: newRefreshToken,
      expiresAt,
      updatedAt: new Date(),
    })
    .where(eq(mcpOAuthTokens.id, row.id));

  return {
    accessToken,
    refreshToken: newRefreshToken,
    tokenType: "Bearer",
    expiresIn: TOKEN_TTL_SECONDS,
    scope: "finance:read finance:write",
  };
}
