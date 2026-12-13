import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { db, users } from "@/db";
import { attachSessionCookie } from "@/lib/mcp-session";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { email, password } = body;

    if (!password) {
      return NextResponse.json({ error: "Password wajib diisi" }, { status: 400 });
    }

    const user = await db.query.users.findFirst({
      where: eq(users.email, email),
    });

    if (!user) {
      return NextResponse.json({ error: "Pengguna tidak ditemukan" }, { status: 404 });
    }

    const isPasswordValid = bcrypt.compareSync(password.trim(), user.password);

    if (!isPasswordValid) {
      return NextResponse.json({ error: "Password salah" }, { status: 401 });
    }

    const { password: _password, ...userWithoutPassword } = user;
    void _password;

    // Cookie sesi server-side untuk alur OAuth MCP (repo lama hanya
    // menyimpan user di localStorage, tidak bisa diverifikasi server).
    const response = NextResponse.json(userWithoutPassword);
    attachSessionCookie(response, user.id, request);
    return response;
  } catch (error: unknown) {
    console.error("Login error:", error);
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: "Login gagal", message }, { status: 500 });
  }
}