/**
 * OAuth 2.0 Authorization Server Metadata (RFC 8414).
 *
 * Issuer + endpoint OAuth, termasuk Dynamic Client Registration (DCR)
 * supaya client tidak perlu Client ID manual.
 */
import { NextRequest } from "next/server";
import { corsPreflightResponse, getBaseUrl, jsonWithCors } from "@/lib/mcp-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const baseUrl = getBaseUrl(request);

  return jsonWithCors({
    issuer: `${baseUrl}/`,
    authorization_endpoint: `${baseUrl}/oauth/authorize`,
    token_endpoint: `${baseUrl}/api/oauth/token`,
    registration_endpoint: `${baseUrl}/api/oauth/register`,
    response_types_supported: ["code"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["client_secret_post", "none"],
    grant_types_supported: ["authorization_code", "refresh_token"],
  });
}

export async function OPTIONS() {
  return corsPreflightResponse();
}
