import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import type { Pengguna, Peran } from "@/lib/otorisasi";

/**
 * Data Access Layer (DAL) — `ambilSesi`
 *
 * Dibungkus `cache()` dari React agar dalam satu siklus render Server Component
 * pemanggilan `auth.api.getSession()` terhadap basis data hanya dieksekusi sekali.
 * Nilai peran dipetakan secara defensif: selain `"ADMIN"` selalu dianggap `"PENGGUNA"`.
 */
export const ambilSesi = cache(async (): Promise<Pengguna | null> => {
  const sesi = await auth.api.getSession({
    headers: await headers(),
  });

  if (!sesi?.user) {
    return null;
  }

  const peranMentah = (sesi.user as { role?: string | null }).role;
  const peran: Peran = peranMentah === "ADMIN" ? "ADMIN" : "PENGGUNA";

  return {
    id: sesi.user.id,
    peran,
    name: sesi.user.name,
    email: sesi.user.email,
  };
});

/**
 * Memastikan permintaan memiliki sesi valid di sisi server (otoritatif).
 * Mengalihkan ke `/masuk` bila tidak ada sesi atau cookie palsu.
 */
export async function sesiWajib(): Promise<Pengguna> {
  const p = await ambilSesi();
  if (!p) {
    redirect("/masuk");
  }
  return p;
}
