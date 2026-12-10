import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { extractTokenFromRequest, verifySessionToken } from "@/lib/auth";
import { unauthorizedProblem } from "@/lib/api/problem-details";

/**
 * Next.js 16 Server Proxy (`proxy.ts` menggantikan konvensi `middleware.ts` yang deprecated).
 * Melindungi rute antarmuka sensitif (`/vault`, `/recipients`, `/check-in`) serta
 * endpoint REST API Vault (`/api/v1/vaults/**`, kecuali verifikator bundel kriptografi)
 * di lapisan terluar sebelum mencapai Server Components dan Data Access Layer (DAL).
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Izinkan endpoint verifikasi bundel kriptografi mandiri bagi Recipient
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

  // Rute halaman UI terlindung -> arahkan ke /login bila belum terautentikasi
  if (!session) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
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
