/**
 * OAuth 2.0 Protected Resource Metadata (RFC 9728).
 *
 * Dipakai AI host (ChatGPT/Claude) untuk menemukan authorization server
 * ketika proteksi resource butuh OAuth.
 */
import { NextRequest } from "next/server";
import { corsPreflightResponse, getBaseUrl, jsonWithCors } from "@/lib/mcp-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const baseUrl = getBaseUrl(request);

  return jsonWithCors({
    resource: baseUrl,
    authorization_servers: [baseUrl],
    resource_name: "Finance Reporting MCP",
  });
}

export async function OPTIONS() {
  return corsPreflightResponse();
}
