/**
 * Factory MCP Server (Streamable HTTP, stateless).
 *
 * Server + transport dibuat instance baru per request oleh route /api/mcp,
 * sehingga tidak ada state di memori: aman kalau proses hosting di-restart.
 *
 * Transport : @modelcontextprotocol/sdk WebStandardStreamableHTTPServerTransport
 * Auth      : Lazy Auth (token dicek di route sebelum request masuk SDK)
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { McpSession } from "./mcp-auth";
import {
  createReport,
  createReportInput,
  getAppInfo,
  getFinancialSummary,
  financialSummaryInput,
  listReports,
  listReportsInput,
  TOOL_CATALOG,
  type ToolResult,
} from "./mcp-logic";

const SERVER_INFO = {
  name: "finance-reporting-mcp",
  version: "1.0.0",
};

/** Tool publik: identitas aplikasi + katalog tool. */
const GET_APP_INFO = TOOL_CATALOG[0];
/** Tool protected: daftar laporan keuangan. */
const LIST_REPORTS = TOOL_CATALOG[1];
/** Tool protected: ringkasan keuangan per periode. */
const GET_SUMMARY = TOOL_CATALOG[2];
/** Tool protected: membuat laporan keuangan baru. */
const CREATE_REPORT = TOOL_CATALOG[3];

/**
 * Buat instance McpServer baru.
 * `session` null berarti request tanpa login -> hanya tool publik yang jalan.
 */
export function createMcpServer(session: McpSession | null): McpServer {
  const server = new McpServer(SERVER_INFO, {
    capabilities: { tools: {} },
  });

  server.registerTool(
    GET_APP_INFO.name,
    {
      title: GET_APP_INFO.title,
      description: GET_APP_INFO.description,
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (): Promise<ToolResult> => getAppInfo(),
  );

  server.registerTool(
    LIST_REPORTS.name,
    {
      title: LIST_REPORTS.title,
      description: LIST_REPORTS.description,
      inputSchema: listReportsInput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args): Promise<ToolResult> => {
      if (!session) return unauthorizedToolResult();
      return listReports(session, args);
    },
  );

  server.registerTool(
    GET_SUMMARY.name,
    {
      title: GET_SUMMARY.title,
      description: GET_SUMMARY.description,
      inputSchema: financialSummaryInput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args): Promise<ToolResult> => {
      if (!session) return unauthorizedToolResult();
      return getFinancialSummary(session, args);
    },
  );

  server.registerTool(
    CREATE_REPORT.name,
    {
      title: CREATE_REPORT.title,
      description: CREATE_REPORT.description,
      inputSchema: createReportInput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args): Promise<ToolResult> => {
      if (!session) return unauthorizedToolResult();
      return createReport(session, args);
    },
  );

  return server;
}

/** Hasil tool ketika protected tool dipanggil tanpa sesi login. */
function unauthorizedToolResult(): ToolResult {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({
          error: "unauthorized",
          message:
            "Tool ini butuh login. Kirim header Authorization: Bearer <access_token>.",
        }),
      },
    ],
    isError: true,
  };
}
