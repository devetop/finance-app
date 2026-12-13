/**
 * Seed database Finance Reporting.
 *
 * - Memastikan user ADMIN ada (akun demo).
 * - Menambahkan beberapa FinancialReport contoh supaya dashboard & MCP
 *   punya data saat demo.
 *
 * Menjalankan: npm run seed
 */
import bcrypt from "bcryptjs";
import { createId } from "@paralleldrive/cuid2";
import { eq, sql } from "drizzle-orm";
import { db, financialReports, users } from "./index";

const ADMIN_EMAIL = "admin@kodingkeliling.com";
const DEFAULT_PASSWORD = "Password123%";

/** Laporan contoh untuk user admin. */
const SAMPLE_REPORTS = [
  {
    title: "Pendapatan Kontrakisasi Website",
    description: "Kontrak pengembangan website klien korporat",
    type: "INCOME" as const,
    amount: 45000000,
    date: new Date("2024-01-15T00:00:00.000Z"),
    status: "APPROVED" as const,
    category: "OPERASIONAL" as const,
    notes: "Proyek 3 bulan, termin 1",
  },
  {
    title: "Gaji Developer Frontend",
    description: "Gaji bulanan tim frontend",
    type: "EXPENSE" as const,
    amount: 18000000,
    date: new Date("2024-01-25T00:00:00.000Z"),
    status: "APPROVED" as const,
    category: "GAJI_TUNJANGAN" as const,
    notes: "2 orang frontend",
  },
  {
    title: "Iklan Media Sosial",
    description: " Kampanye digital semester 1",
    type: "EXPENSE" as const,
    amount: 7500000,
    date: new Date("2024-02-10T00:00:00.000Z"),
    status: "SUBMITTED" as const,
    category: "MARKETING" as const,
    notes: "Instagram & TikTok ads",
  },
  {
    title: "Pendapatan Konsultasi",
    description: "Konsultasi arsitektur perangkat lunak",
    type: "INCOME" as const,
    amount: 12500000,
    date: new Date("2024-02-20T00:00:00.000Z"),
    status: "APPROVED" as const,
    category: "OPERASIONAL" as const,
    notes: "Proyek 2 minggu",
  },
  {
    title: "Sewa VPS dan Domain",
    description: "Infrastruktur server produksi",
    type: "EXPENSE" as const,
    amount: 2400000,
    date: new Date("2024-03-05T00:00:00.000Z"),
    status: "APPROVED" as const,
    category: "INFRASTRUKTUR" as const,
    notes: "Tagihan bulanan",
  },
  {
    title: "Pendapatan Pelatihan Tim",
    description: "Pelatihan internal untuk tim engineering",
    type: "INCOME" as const,
    amount: 9000000,
    date: new Date("2024-03-18T00:00:00.000Z"),
    status: "DRAFT" as const,
    category: "OPERASIONAL" as const,
    notes: "Menunggu approval",
  },
];

async function main() {
  console.log("🌱 Seeding finance-app...");

  const email = ADMIN_EMAIL;
  const hashedPassword = await bcrypt.hash(DEFAULT_PASSWORD, 10);

  const existing = await db.query.users.findFirst({
    where: eq(users.email, email),
  });

  let adminId: string;

  if (existing) {
    await db
      .update(users)
      .set({
        password: hashedPassword,
        name: "Admin Koding Keliling",
        role: "ADMIN",
      })
      .where(eq(users.id, existing.id));
    adminId = existing.id;
    console.log(`  ✓ Admin diperbarui: ${email}`);
  } else {
    const [created] = await db
      .insert(users)
      .values({
        id: createId(),
        email,
        name: "Admin Koding Keliling",
        password: hashedPassword,
        role: "ADMIN",
      })
      .returning();
    adminId = created.id;
    console.log(`  ✓ Admin dibuat: ${email}`);
  }

  // Seed laporan contoh hanya kalau admin belum punya laporan.
  const reportCount = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(financialReports)
    .where(eq(financialReports.userId, adminId));

  if ((reportCount[0]?.count ?? 0) === 0) {
    await db.insert(financialReports).values(
      SAMPLE_REPORTS.map((report) => ({
        id: createId(),
        ...report,
        userId: adminId,
      })),
    );
    console.log(`  ✓ ${SAMPLE_REPORTS.length} FinancialReport contoh dibuat`);
  } else {
    console.log(
      `  ℹ Laporan sudah ada (${reportCount[0]?.count} baris), seed laporan dilewati`,
    );
  }

  console.log(
    "  ✓ Kategori: GAJI_TUNJANGAN, OPERASIONAL, MARKETING, INFRASTRUKTUR, PAJAK, INVESTASI, LAIN_LAIN",
  );
  console.log("✅ Seeding selesai!");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
