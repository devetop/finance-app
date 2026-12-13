/**
 * Definisi tool MCP + query Drizzle untuk platform Finance Reporting.
 *
 * Tool publik   : tidak butuh login
 * Tool protected : butuh login, data difilter per user (ADMIN melihat semua)
 *
 * Kolom mengikuti tabel `FinancialReport` di src/db/schema.ts:
 * id, title, description, type, amount, date, status, category, userId, notes
 */
import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { z } from "zod";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { db, financialReports, users } from "@/db";
import type { McpSession } from "./mcp-auth";

/** Tool yang butuh autentikasi (Bearer token valid). */
export const PROTECTED_TOOLS = [
  "list_reports",
  "get_financial_summary",
  "create_report",
] as const;

export type ProtectedTool = (typeof PROTECTED_TOOLS)[number];

export function isProtectedTool(name: string): name is ProtectedTool {
  return (PROTECTED_TOOLS as readonly string[]).includes(name);
}

/**
 * Metadata tool: SATU sumber kebenaran untuk title/description/annotations.
 * Dipakai oleh mcp-server.ts (registrasi tool) dan getAppInfo (katalog).
 */
export const TOOL_CATALOG = [
  {
    name: "get_app_info",
    title: "Info Aplikasi Finance Reporting",
    description:
      "Jelaskan apa itu platform Finance Reporting dan tool apa saja yang tersedia. Pakai tool ini saat user bertanya 'aplikasi ini bisa apa', 'apa saja fiturnya', atau butuh orientasi umum sebelum memakai tool lain. Tidak butuh login.",
    readOnly: true,
    protected: false,
  },
  {
    name: "list_reports",
    title: "Daftar Laporan Keuangan",
    description:
      "Ambil daftar laporan keuangan milik user yang login, dengan filter opsional periode (tahun/bulan), tipe, status, kategori, dan limit. Pakai tool ini saat user ingin melihat, mencari, atau mereview laporan keuangan yang sudah ada. Wajib login.",
    readOnly: true,
    protected: true,
  },
  {
    name: "get_financial_summary",
    title: "Ringkasan Keuangan",
    description:
      "Hitung ringkasan total pendapatan, pengeluaran, dan laba/rugi untuk satu periode, lengkap dengan rincian per kategori dan per status. Pakai tool ini saat user menanyakan kondisi keuangan, angkanasium, laba rugi, atau ringkasan periode tertentu. Wajib login.",
    readOnly: true,
    protected: true,
  },
  {
    name: "create_report",
    title: "Buat Laporan Keuangan Baru",
    description:
      "Buat satu laporan keuangan baru (pendapatan atau pengeluaran) untuk user yang sedang login. Pakai tool ini hanya ketika user eksplisit meminta pencatatan laporan baru. Wajib login.",
    readOnly: false,
    protected: true,
  },
] as const;

/** Metadata tool berdasarkan nama. */
export function getToolMeta(name: string) {
  return TOOL_CATALOG.find((tool) => tool.name === name);
}

/* ------------------------------------------------------------------ */
/* Zod schemas                                                         */
/* ------------------------------------------------------------------ */

const yearSchema = z
  .number()
  .int()
  .min(1970)
  .max(2100)
  .describe("Tahun periode laporan (contoh: 2024)");

const monthSchema = z
  .number()
  .int()
  .min(1)
  .max(12)
  .describe("Bulan periode 1-12; kosongkan untuk seluruh tahun");

export const listReportsInput = z.object({
  year: yearSchema.optional(),
  month: monthSchema.optional(),
  type: z.enum(["INCOME", "EXPENSE"]).optional(),
  status: z
    .enum(["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"])
    .optional(),
  category: z
    .enum([
      "GAJI_TUNJANGAN",
      "OPERASIONAL",
      "MARKETING",
      "INFRASTRUKTUR",
      "PAJAK",
      "INVESTASI",
      "LAIN_LAIN",
    ])
    .optional(),
  search: z.string().max(200).optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(20)
    .describe("Jumlah laporan maksimal yang dikembalikan (default 20, max 100)"),
});

export const financialSummaryInput = z.object({
  year: yearSchema,
  month: monthSchema.optional(),
});

export const createReportInput = z.object({
  title: z.string().min(1).max(200).describe("Judul laporan"),
  description: z.string().max(1000).optional(),
  type: z
    .enum(["INCOME", "EXPENSE"])
    .describe("INCOME = pendapatan, EXPENSE = pengeluaran"),
  amount: z
    .number()
    .positive()
    .describe("Nominal laporan dalam Rupiah (tanpa pemisah ribuan)"),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD")
    .describe("Tanggal laporan format YYYY-MM-DD"),
  category: z
    .enum([
      "GAJI_TUNJANGAN",
      "OPERASIONAL",
      "MARKETING",
      "INFRASTRUKTUR",
      "PAJAK",
      "INVESTASI",
      "LAIN_LAIN",
    ])
    .optional(),
  status: z.enum(["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"]).default("DRAFT"),
  notes: z.string().max(2000).optional(),
});

/* ------------------------------------------------------------------ */
/* Query helpers                                                       */
/* ------------------------------------------------------------------ */

/**
 * Filter kepemilikan data.
 * User biasa hanya melihat laporan miliknya; ADMIN melihat semua.
 */
async function scopeCondition(session: McpSession) {
  const user = await db.query.users.findFirst({
    where: eq(users.id, session.userId),
    columns: { role: true },
  });

  if (user?.role === "ADMIN") return undefined; // ADMIN: semua data
  return eq(financialReports.userId, session.userId);
}

/** Batas periode (tahun / bulan) -> rentang tanggal. */
function periodRange(year: number, month?: number) {
  const start = month
    ? new Date(Date.UTC(year, month - 1, 1))
    : new Date(Date.UTC(year, 0, 1));
  const end = month
    ? new Date(Date.UTC(year, month, 1))
    : new Date(Date.UTC(year + 1, 0, 1));
  return { start, end };
}

/* ------------------------------------------------------------------ */
/* Implementasi tool                                                   */
/* ------------------------------------------------------------------ */

export type ToolResult = CallToolResult;

function ok(payload: unknown): ToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload as Record<string, unknown>,
  };
}

/** Tool publik: identitas aplikasi + daftar tool. */
export function getAppInfo(): ToolResult {
  return ok({
    platform: "Finance Reporting",
    description:
      "Platform pelaporan keuangan untuk mencatat pendapatan dan pengeluaran, memonitor laba/rugi per periode, dan mengelola laporan dengan status draft hingga approved.",
    role: "ADMIN, USER",
    authentication:
      "Tool publik bisa dipakai tanpa login. Tool protected (list_reports, get_financial_summary, create_report) butuh login OAuth; data hanya milik user yang login, kecuali role ADMIN yang boleh melihat semua data.",
    tools: TOOL_CATALOG.map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      readOnly: t.readOnly,
      requiresLogin: t.protected,
    })),
  });
}

/** Tool protected: daftar laporan keuangan. */
export async function listReports(
  session: McpSession,
  input: z.infer<typeof listReportsInput>,
): Promise<ToolResult> {
  const conditions = [];
  const scope = await scopeCondition(session);
  if (scope) conditions.push(scope);

  if (input.year) {
    const { start, end } = periodRange(input.year, input.month);
    conditions.push(gte(financialReports.date, start));
    conditions.push(lte(financialReports.date, end));
  }

  if (input.type) conditions.push(eq(financialReports.type, input.type));
  if (input.status) conditions.push(eq(financialReports.status, input.status));
  if (input.category)
    conditions.push(eq(financialReports.category, input.category));
  if (input.search) {
    conditions.push(
      sql`lower(${financialReports.title}) like lower('%' || ${input.search} || '%')`,
    );
  }

  const rows = await db.query.financialReports.findMany({
    where: conditions.length ? and(...conditions) : undefined,
    with: { user: { columns: { id: true, name: true, email: true } } },
    orderBy: desc(financialReports.date),
    limit: input.limit,
  });

  const reports = rows.map((r) => ({
    id: r.id,
    title: r.title,
    description: r.description,
    type: r.type,
    amount: r.amount,
    date: r.date,
    status: r.status,
    category: r.category,
    notes: r.notes,
    owner: r.user ? { id: r.user.id, name: r.user.name, email: r.user.email } : null,
  }));

  return ok({
    count: reports.length,
    filters: {
      year: input.year ?? null,
      month: input.month ?? null,
      type: input.type ?? null,
      status: input.status ?? null,
      category: input.category ?? null,
      search: input.search ?? null,
      limit: input.limit,
    },
    reports,
  });
}

/** Tool protected: ringkasan keuangan untuk satu periode. */
export async function getFinancialSummary(
  session: McpSession,
  input: z.infer<typeof financialSummaryInput>,
): Promise<ToolResult> {
  const { start, end } = periodRange(input.year, input.month);
  const scope = await scopeCondition(session);

  const whereClause = scope
    ? and(scope, gte(financialReports.date, start), lte(financialReports.date, end))
    : and(gte(financialReports.date, start), lte(financialReports.date, end));

  const [typeSums, categorySums, statusCounts, totalRow] = await Promise.all([
    db
      .select({
        type: financialReports.type,
        sum: sql<number>`coalesce(sum(${financialReports.amount}), 0)`,
      })
      .from(financialReports)
      .where(whereClause)
      .groupBy(financialReports.type),
    db
      .select({
        category: financialReports.category,
        type: financialReports.type,
        sum: sql<number>`coalesce(sum(${financialReports.amount}), 0)`,
        count: sql<number>`count(*)::int`,
      })
      .from(financialReports)
      .where(whereClause)
      .groupBy(financialReports.category, financialReports.type),
    db
      .select({
        status: financialReports.status,
        count: sql<number>`count(*)::int`,
      })
      .from(financialReports)
      .where(whereClause)
      .groupBy(financialReports.status),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(financialReports)
      .where(whereClause),
  ]);

  const totalIncome =
    typeSums.find((r) => r.type === "INCOME")?.sum ?? 0;
  const totalExpense =
    typeSums.find((r) => r.type === "EXPENSE")?.sum ?? 0;
  const netBalance = totalIncome - totalExpense;

  const byCategory = categorySums.map((r) => ({
    category: r.category,
    type: r.type,
    total: r.sum,
    count: r.count,
  }));

  return ok({
    period: {
      year: input.year,
      month: input.month ?? null,
      start: start.toISOString(),
      end: end.toISOString(),
    },
    totalReports: totalRow[0]?.count ?? 0,
    totalIncome,
    totalExpense,
    netBalance,
    result: netBalance >= 0 ? "PROFIT" : "LOSS",
    byCategory,
    byStatus: statusCounts.map((r) => ({ status: r.status, count: r.count })),
  });
}

/** Tool protected: membuat laporan keuangan baru. */
export async function createReport(
  session: McpSession,
  input: z.infer<typeof createReportInput>,
): Promise<ToolResult> {
  const reportDate = new Date(`${input.date}T00:00:00.000Z`);

  const [created] = await db
    .insert(financialReports)
    .values({
      id: createId(),
      title: input.title,
      description: input.description ?? null,
      type: input.type,
      amount: input.amount,
      date: reportDate,
      status: input.status,
      category: input.category ?? null,
      userId: session.userId,
      notes: input.notes ?? null,
    })
    .returning();

  return ok({
    created: true,
    report: {
      id: created.id,
      title: created.title,
      description: created.description,
      type: created.type,
      amount: created.amount,
      date: created.date,
      status: created.status,
      category: created.category,
      notes: created.notes,
      userId: created.userId,
    },
  });
}
