import { NextResponse } from "next/server";
import { fetchTrustedUtcTime } from "@/lib/external/time-oracle";

/**
 * GET /api/v1/external/time-sync
 * Mengintegrasikan layanan eksternal gratis TimeAPI.io untuk verifikasi clock-drift
 * Dead Man's Switch dengan perlindungan timeout (2500 ms) dan fallback ke jam NTP lokal.
 */
export async function GET() {
  const result = await fetchTrustedUtcTime({ timeoutMs: 2500 });

  return NextResponse.json(
    { data: result },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "X-LastKey-Fallback": result.fallbackUsed ? "true" : "false",
      },
    }
  );
}
