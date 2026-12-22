import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { extractTokenFromRequest, verifySessionToken } from "@/lib/auth";
import { unauthorizedProblem } from "@/lib/api/problem-details";

/**
 * Next.js 16 Server Proxy (`proxy.ts` menggantikan konvensi `middleware.ts` yang deprecated).
 *
 * 1. Pengalihan optimistik Better Auth untuk rute `/dasbor/:path*` dan `/admin/:path*`:
 *    memeriksa keberadaan cookie sesi via `getSessionCookie(request)` tanpa query DB.
 *    Verifikasi sesi otoritatif tetap ditegakkan oleh `sesiWajib()` / `ambilSesi()` di DAL.
 *    Rute `/masuk`, `/daftar`, dan `/api/auth` sengaja tidak dimasukkan ke matcher.
 * 2. Proteksi rute LastKey eksisting (`/vault/**`, `/recipients/**`, `/check-in/**`, `/api/v1/vaults/**`).
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 1. Pengalihan optimistik Better Auth (Modul 10) untuk /dasbor dan /admin
  if (pathname.startsWith("/dasbor") || pathname.startsWith("/admin")) {
    const sessionCookie = getSessionCookie(request);
    if (!sessionCookie) {
      return NextResponse.redirect(new URL("/masuk", request.url));
    }
    return NextResponse.next();
  }

  // 2. Izinkan endpoint verifikasi bundel kriptografi mandiri bagi Recipient
  if (pathname === "/api/v1/vaults/verify-release") {
    return NextResponse.next();
  }

  const token = extractTokenFromRequest(request);
  const session = token ? verifySessionToken(token) : null;

  if (pathname.startsWith("/api/v1/vaults")) {
    if (!session) {
      return unauthorizedProblem(
        pathname,
        "Autentikasi diperlukan. Sertakan session cookie atau header Authorization Bearer yang valid."
      );
    }
    return NextResponse.next();
  }

  // Rute halaman UI terlindung eksisting -> arahkan ke /login bila belum terautentikasi
  if (!session) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dasbor/:path*",
    "/admin/:path*",
    "/vault",
    "/vault/:path*",
    "/recipients",
    "/recipients/:path*",
    "/check-in",
    "/check-in/:path*",
    "/api/v1/vaults",
    "/api/v1/vaults/:path*",
  ],
};
