export type Peran = "PENGGUNA" | "ADMIN";

export interface Pengguna {
  id: string;
  peran: Peran;
  name?: string;
  email?: string;
}

/**
 * Matriks izin RBAC berbasis prinsip deny-by-default.
 * Modul ini sengaja bebas dari dependensi server agar dapat diuji unit secara langsung
 * maupun dipakai bersama di berbagai lapisan aplikasi.
 */
export const IZIN = {
  "item:buat": ["PENGGUNA", "ADMIN"],
  "item:kelola-semua": ["ADMIN"],
  "pengguna:lihat": ["ADMIN"],
  "pengguna:ubah-peran": ["ADMIN"],
} as const satisfies Record<string, readonly Peran[]>;

export type Izin = keyof typeof IZIN;

export function boleh(
  p: Pengguna | null | undefined,
  izin: Izin
): boolean {
  if (!p) return false;
  const diizinkan: readonly Peran[] = IZIN[izin];
  return diizinkan.includes(p.peran);
}

/**
 * Menghasilkan klausa filter Prisma `where` berdasarkan izin kepemilikan pengguna.
 * - ADMIN (memiliki `item:kelola-semua`) -> `{}` (semua item)
 * - PENGGUNA -> `{ pemilikId: p.id }` (hanya item miliknya sendiri; mencegah IDOR)
 */
export function cakupanItem(p: Pengguna): { pemilikId?: string } {
  if (boleh(p, "item:kelola-semua")) {
    return {};
  }
  return { pemilikId: p.id };
}
