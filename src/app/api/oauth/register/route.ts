/**
 * Dynamic Client Registration (RFC 7591).
 *
 * AI host mendaftarkan dirinya otomatis; server memakai satu client id
 * default sehingga user tidak perlu memasukkan Client ID manual.
 */
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, mcpOAuthClients } from "@/db";
import {
  corsPreflightResponse,
  DEFAULT_CLIENT_ID,
  jsonWithCors,
} from "@/lib/mcp-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    // Body opsional pada DCR; abaikan kalau tidak valid.
  }

  const redirectUris = Array.isArray(body.redirect_uris)
    ? body.redirect_uris.filter((u): u is string => typeof u === "string")
    : [];

  const clientName =
    typeof body.client_name === "string" ? body.client_name : undefined;

  // Simpan redirect_uri terdaftar supaya /oauth/authorize bisa memvalidasi
  // dan mencegah open redirect ke origin penyerang.
  const existing = await db
    .select({
      id: mcpOAuthClients.id,
      redirectUris: mcpOAuthClients.redirectUris,
      clientName: mcpOAuthClients.clientName,
    })
    .from(mcpOAuthClients)
    .where(eq(mcpOAuthClients.clientId, DEFAULT_CLIENT_ID))
    .limit(1);

  const known = existing[0]
    ? (JSON.parse(existing[0].redirectUris) as string[])
    : [];
  const merged = Array.from(new Set([...known, ...redirectUris]));

  if (existing[0]) {
    await db
      .update(mcpOAuthClients)
      .set({
        redirectUris: JSON.stringify(merged),
        clientName: clientName ?? existing[0].clientName ?? null,
        updatedAt: new Date(),
      })
      .where(eq(mcpOAuthClients.id, existing[0].id));
  } else {
    await db.insert(mcpOAuthClients).values({
      clientId: DEFAULT_CLIENT_ID,
      redirectUris: JSON.stringify(merged),
      clientName: clientName ?? null,
    });
  }

  return jsonWithCors(
    {
      client_id: DEFAULT_CLIENT_ID,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: clientName ?? "Finance Reporting MCP Client",
      redirect_uris: redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    { status: 201 },
  );
}

export async function OPTIONS() {
  return corsPreflightResponse();
}
