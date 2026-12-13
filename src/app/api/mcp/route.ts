/**
 * Route MCP Streamable HTTP (entry point untuk ChatGPT / Claude).
 *
 * - GET  : health check browser + handshake SSE (AI host)
 * - POST : JSON-RPC (list tools, call tools)
 *
 * Stateless: server + transport baru per request, tanpa session id.
 * Lazy Auth: token dicek sebelum request diteruskan ke SDK.
 */
import { NextRequest } from "next/server";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { resolveSession } from "@/lib/mcp-auth";
import { createMcpServer } from "@/lib/mcp-server";
import { isProtectedTool } from "@/lib/mcp-logic";
import {
  buildWwwAuthenticate,
  getBaseUrl,
  getOAuthEndpoints,
} from "@/lib/mcp-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Header wajib untuk streaming lewat reverse proxy (nginx/cPanel). */
const STREAM_HEADERS: Record<string, string> = {
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
};

/** Pesan health check. */
const HEALTH_MESSAGE = "Finance Reporting MCP Server (Stateless) is active.";

/**
 * Ambil nama tool dari body JSON-RPC (untuk cek auth sebelum masuk SDK).
 */
function getRequestedToolName(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const payload = body as { method?: unknown; params?: { name?: unknown } };
  if (payload.method !== "tools/call") return null;
  const name = payload.params?.name;
  return typeof name === "string" ? name : null;
}

/**
 * Error JSON-RPC 401 dengan metadata OAuth di dalam data.
 */
function unauthorizedJsonRpc(baseUrl: string) {
  const endpoints = getOAuthEndpoints(baseUrl);
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32001,
        message: "Unauthorized: tool ini membutuhkan login (Bearer token).",
        data: {
          login_url: `${baseUrl}/login?callbackUrl=${encodeURIComponent(
            `${baseUrl}/oauth/authorize`,
          )}`,
          oauth_metadata: {
            issuer: endpoints.issuer,
            authorization_endpoint: endpoints.authorization_endpoint,
            token_endpoint: endpoints.token_endpoint,
            registration_endpoint: endpoints.registration_endpoint,
          },
        },
      },
    }),
    {
      status: 401,
      headers: {
        "Content-Type": "application/json",
        ...STREAM_HEADERS,
        "WWW-Authenticate": buildWwwAuthenticate(baseUrl),
      },
    },
  );
}

/**
 * Bungkus body stream supaya cleanup (tutup server/transport) dijalankan
 * setelah stream selesai atau client disconnect. Menutup server sebelum
 * response stream selesai akan memotong jawaban MCP.
 */
function withCleanup(
  body: ReadableStream<Uint8Array> | null,
  cleanup: () => Promise<void>,
): ReadableStream<Uint8Array> | null {
  if (!body) return null;

  const reader = body.getReader();

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          void cleanup();
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        controller.error(error);
        void cleanup();
      }
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => undefined);
      void cleanup();
    },
  });
}

/** Salin header anti-buffering ke response. */
function applyStreamHeaders(headers: Headers): Headers {
  for (const [key, value] of Object.entries(STREAM_HEADERS)) {
    headers.set(key, value);
  }
  return headers;
}

export async function GET(request: NextRequest) {
  const baseUrl = getBaseUrl(request);
  const accept = request.headers.get("accept") ?? "";

  // Health check untuk browser: tanpa Accept: text/event-stream.
  if (!accept.includes("text/event-stream")) {
    return new Response(HEALTH_MESSAGE, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        ...STREAM_HEADERS,
      },
    });
  }

  // Handshake Streamable HTTP untuk AI host.
  const session = await resolveSession(request);
  const server = createMcpServer(session);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    // Stream SSE SDK hanya menulis frame pertama saat keep-alive tick.
    // Default SDK 15s membuat header arrives terlambat; 1s cukup agar
    // client (ChatGPT/Claude) langsung melihat response header.
    keepAliveMs: 1000,
  });

  await server.connect(transport);

  const response = await transport.handleRequest(request as unknown as Request);

  const headers = applyStreamHeaders(new Headers(response.headers));
  headers.set(
    "Link",
    `<${baseUrl}/.well-known/oauth-protected-resource>; rel="oauth-protected-resource"`,
  );

  const body = withCleanup(response.body, () => server.close());

  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function POST(request: NextRequest) {
  const baseUrl = getBaseUrl(request);

  // Parse body lebih dulu: dipakai untuk cek auth (lazy) sebelum masuk SDK.
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error: body bukan JSON valid" },
      }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  const session = await resolveSession(request);
  const requestedTool = getRequestedToolName(body);

  // Lazy Auth: hanya protected tool yang butuh token valid.
  if (requestedTool && isProtectedTool(requestedTool) && !session) {
    return unauthorizedJsonRpc(baseUrl);
  }

  const server = createMcpServer(session);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  await server.connect(transport);

  const response = await transport.handleRequest(request as unknown as Request, {
    parsedBody: body,
  });

  // JSON response sudah lengkap saat handleRequest resolve -> aman ditutup.
  await server.close();

  const headers = applyStreamHeaders(new Headers(response.headers));

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
