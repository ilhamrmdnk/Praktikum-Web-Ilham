import { ambilSesi } from "@/lib/dal";
import { boleh } from "@/lib/otorisasi";
import { prisma } from "@/lib/prisma";
import {
  forbiddenProblem,
  unauthorizedProblem,
} from "@/lib/api/problem-details";

/**
 * GET /api/v1/pengguna
 * Endpoint khusus ADMIN untuk melihat daftar pengguna dengan DTO minimal
 * `{ id, name, email, role }` tanpa kolom sensitif (`passwordHash`, token sesi).
 * - Tanpa sesi -> 401 Unauthorized (application/problem+json)
 * - Peran selain ADMIN -> 403 Forbidden (application/problem+json)
 * - ADMIN -> 200 OK
 */
export async function GET(request: Request) {
  const instance = new URL(request.url).pathname;

  const p = await ambilSesi();
  if (!p) {
    return unauthorizedProblem(instance, "Autentikasi diperlukan.");
  }

  if (!boleh(p, "pengguna:lihat")) {
    return forbiddenProblem(
      instance,
      "Hanya ADMIN yang diizinkan melihat daftar pengguna."
    );
  }

  const daftarPengguna = await prisma.user.findMany({
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
    },
  });

  return Response.json(
    { data: daftarPengguna },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}
