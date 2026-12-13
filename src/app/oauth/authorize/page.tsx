/**
 * Halaman consent OAuth (GET /oauth/authorize).
 *
 * Kalau user belum login -> redirect ke /login dengan callbackUrl supaya
 * setelah login user kembali ke halaman ini dengan parameter OAuth utuh.
 * Kalau sudah login -> tampilkan ringkasan izin, lalu tombol Allow/Deny.
 */
import { redirect } from "next/navigation";
import { getBaseUrl } from "@/lib/mcp-config";
import { getSessionUserId } from "@/lib/mcp-session";
import { db, users } from "@/db";
import { eq } from "drizzle-orm";
import ConsentForm from "./consent-form";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const baseUrl = getBaseUrl();

  const clientId = first(params.client_id);
  const redirectUri = first(params.redirect_uri);
  const responseType = first(params.response_type);
  const codeChallenge = first(params.code_challenge);
  const codeChallengeMethod = first(params.code_challenge_method) || "S256";
  const state = first(params.state);
  const scope = first(params.scope) || "finance:read finance:write";

  // Parameter OAuth wajib harus ada.
  if (!clientId || !redirectUri || !responseType || !codeChallenge) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-background px-4">
        <div className="max-w-md bg-surface-container-lowest border border-outline-variant rounded-2xl p-8 text-center">
          <span className="material-symbols-outlined text-4xl text-error">
            error
          </span>
          <h1 className="text-xl font-semibold text-on-surface mt-4">
            Permintaan otorisasi tidak valid
          </h1>
          <p className="text-sm text-on-surface-variant mt-2">
            Parameter client_id, redirect_uri, response_type, dan code_challenge
            wajib diisi.
          </p>
        </div>
      </main>
    );
  }

  // Belum login -> arahkan ke halaman login repo, lalu kembali ke sini.
  const userId = await getSessionUserId();
  if (!userId) {
    const callback = `${baseUrl}/oauth/authorize${buildQuery(
      params,
    )}`;
    redirect(`/login?callbackUrl=${encodeURIComponent(callback)}`);
  }

  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { id: true, email: true, name: true, role: true },
  });

  if (!user) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`${baseUrl}/oauth/authorize${buildQuery(params)}`)}`);
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-background px-4 py-12">
      <div className="w-full max-w-lg">
        <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-6 md:p-8 shadow-sm">
          <div className="flex items-center gap-3 mb-6">
            <span className="material-symbols-outlined text-3xl text-secondary">
              security
            </span>
            <div>
              <h1 className="text-xl font-semibold text-on-surface leading-tight">
                Otorisasi Akses
              </h1>
              <p className="text-xs text-on-surface-variant">
                Finance Reporting MCP Server
              </p>
            </div>
          </div>

          <div className="space-y-4">
            <section className="bg-surface-container-low rounded-xl p-4">
              <h2 className="text-[12px] font-semibold uppercase tracking-wider text-on-surface-variant">
                Aplikasi ingin mengakses
              </h2>
              <ul className="mt-2 space-y-1.5 text-sm text-on-surface">
                <li className="flex items-start gap-2">
                  <span className="material-symbols-outlined text-base text-secondary">
                    check_circle
                  </span>
                  Membaca daftar laporan keuangan Anda
                </li>
                <li className="flex items-start gap-2">
                  <span className="material-symbols-outlined text-base text-secondary">
                    check_circle
                  </span>
                  Melihat ringkasan pendapatan, pengeluaran, dan laba/rugi
                </li>
                <li className="flex items-start gap-2">
                  <span className="material-symbols-outlined text-base text-secondary">
                    check_circle
                  </span>
                  Membuat laporan keuangan baru atas nama Anda
                </li>
              </ul>
            </section>

            <section className="space-y-1 text-sm">
              <div className="flex justify-between gap-4">
                <span className="text-on-surface-variant">Masuk sebagai</span>
                <span className="font-medium text-on-surface text-right">
                  {user.name || user.email}
                  <span className="block text-xs text-on-surface-variant">
                    {user.email} · {user.role}
                  </span>
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-on-surface-variant">Client</span>
                <span className="font-mono text-xs text-on-surface break-all text-right">
                  {clientId}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-on-surface-variant">Scope</span>
                <span className="font-mono text-xs text-on-surface break-all text-right">
                  {scope}
                </span>
              </div>
            </section>

            <ConsentForm
              clientId={clientId}
              redirectUri={redirectUri}
              responseType={responseType}
              codeChallenge={codeChallenge}
              codeChallengeMethod={codeChallengeMethod}
              state={state}
              scope={scope}
              userId={user.id}
            />
          </div>
        </div>
      </div>
    </main>
  );
}

/** Bangun query string asli (dipakai untuk callbackUrl). */
function buildQuery(
  params: Record<string, string | string[] | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    const v = first(value);
    if (v) search.set(key, v);
  }
  const query = search.toString();
  return query ? `?${query}` : "";
}
