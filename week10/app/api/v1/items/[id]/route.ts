import { z } from "zod";
import { ambilSesi } from "@/lib/dal";
import {
  ambilItemMilik,
  hapusItemMilik,
  perbaruiItemMilik,
} from "@/lib/layanan/item";
import {
  createProblemResponse,
  notFoundProblem,
  parseJsonBody,
  unauthorizedProblem,
  validationProblem,
} from "@/lib/api/problem-details";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const SkemaId = z.coerce.number().int().positive();

const SkemaPatchItem = z
  .object({
    nama: z.string().trim().min(2).max(100).optional(),
    kategori: z.string().trim().min(1).max(50).optional(),
    catatan: z.string().trim().max(250).nullable().optional(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: "Minimal satu field harus dikirim untuk pembaruan PATCH.",
  });

async function validasiId(
  params: Promise<{ id: string }>,
  instance: string
): Promise<{ ok: true; id: number } | { ok: false; response: Response }> {
  const resolved = await params;
  const parsed = SkemaId.safeParse(resolved?.id);
  if (!parsed.success) {
    return {
      ok: false,
      response: createProblemResponse({
        type: "https://lastkey.local/problems/invalid-path-parameter",
        title: "Bad Request",
        status: 400,
        detail: "Parameter ID item harus berupa bilangan bulat positif.",
        instance,
      }),
    };
  }
  return { ok: true, id: parsed.data };
}

/**
 * GET /api/v1/items/[id]
 * Memeriksa sesi di baris awal (401), validasi ID (400), lalu membaca item dalam cakupan kepemilikan (404 bila bukan milik).
 */
export async function GET(request: Request, context: RouteContext) {
  const instance = new URL(request.url).pathname;

  const p = await ambilSesi();
  if (!p) {
    return unauthorizedProblem(instance, "Autentikasi diperlukan.");
  }

  const idResult = await validasiId(context.params, instance);
  if (!idResult.ok) {
    return idResult.response;
  }

  const item = await ambilItemMilik(p, idResult.id);
  if (!item) {
    return notFoundProblem(instance, "Item tidak ditemukan.");
  }

  return Response.json({ data: item }, { status: 200 });
}

/**
 * PATCH /api/v1/items/[id]
 * Memeriksa sesi (401), validasi ID (400), validasi body Zod (400/422), lalu memperbarui dalam cakupan kepemilikan (404 bila bukan milik).
 */
export async function PATCH(request: Request, context: RouteContext) {
  const instance = new URL(request.url).pathname;

  const p = await ambilSesi();
  if (!p) {
    return unauthorizedProblem(instance, "Autentikasi diperlukan.");
  }

  const idResult = await validasiId(context.params, instance);
  if (!idResult.ok) {
    return idResult.response;
  }

  const bodyResult = await parseJsonBody(request, instance);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const parsed = SkemaPatchItem.safeParse(bodyResult.data);
  if (!parsed.success) {
    return validationProblem(parsed.error, instance);
  }

  const updated = await perbaruiItemMilik(p, idResult.id, parsed.data);
  if (!updated) {
    return notFoundProblem(instance, "Item tidak ditemukan.");
  }

  return Response.json({ data: updated }, { status: 200 });
}

/**
 * DELETE /api/v1/items/[id]
 * Memeriksa sesi (401), validasi ID (400), lalu menghapus secara atomik dengan `hapusItemMilik` (404 bila tidak ada / milik orang lain, 204 bila berhasil).
 */
export async function DELETE(request: Request, context: RouteContext) {
  const instance = new URL(request.url).pathname;

  const p = await ambilSesi();
  if (!p) {
    return unauthorizedProblem(instance, "Autentikasi diperlukan.");
  }

  const idResult = await validasiId(context.params, instance);
  if (!idResult.ok) {
    return idResult.response;
  }

  const terhapus = await hapusItemMilik(p, idResult.id);
  if (!terhapus) {
    return createProblemResponse({
      type: "https://lastkey.local/problems/not-found",
      title: "Not Found",
      status: 404,
      detail: "Item tidak ditemukan.",
      instance,
    });
  }

  return new Response(null, { status: 204 });
}
