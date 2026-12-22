import { z } from "zod";
import { cariItem } from "@/lib/dal/item";
import {
  createProblemResponse,
  validationProblem,
} from "@/lib/api/problem-details";

const SkemaQuery = z.object({
  q: z.string().trim().max(50).default(""),
});

/**
 * GET /api/v1/items?q=...
 * Pencarian katalog item publik (hanya `tersedia = true`).
 * Parameter `q` divalidasi panjangnya dengan Zod (maks. 50 karakter) dan diteruskan
 * ke fungsi query terparameter `cariItem(q)` pada DAL.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const rawQ = url.searchParams.get("q") ?? "";

  const parsed = SkemaQuery.safeParse({ q: rawQ });
  if (!parsed.success) {
    return validationProblem(parsed.error, url.pathname);
  }

  try {
    const items = await cariItem(parsed.data.q);
    return Response.json(items, { status: 200 });
  } catch {
    return createProblemResponse({
      type: "https://lastkey.local/problems/internal-error",
      title: "Internal Server Error",
      status: 500,
      detail: "Gagal mengambil data katalog item.",
      instance: url.pathname,
    });
  }
}
