import { ambilCuaca } from "@/lib/eksternal/cuaca";
import { createProblemResponse } from "@/lib/api/problem-details";

/**
 * GET /api/v1/cuaca
 * Mengembalikan data suhu terkini sekitar kampus dari Open-Meteo (200 dengan Cache-Control: no-store)
 * atau 503 Service Unavailable (application/problem+json) bila layanan eksternal gagal dihubungi.
 */
export async function GET() {
  const cuaca = await ambilCuaca();

  if (!cuaca) {
    return createProblemResponse({
      type: "https://lastkey.local/problems/service-unavailable",
      title: "Service Unavailable",
      status: 503,
      detail: "Layanan cuaca belum dapat dihubungi. Coba lagi beberapa saat.",
      instance: "/api/v1/cuaca",
    });
  }

  return Response.json(cuaca, {
    status: 200,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
