import "server-only";
import { prisma } from "@/lib/prisma";
import { cakupanItem, type Pengguna } from "@/lib/otorisasi";

export interface InputBuatItem {
  nama: string;
  kategori?: string;
  catatan?: string | null;
}

export interface InputPerbaruiItem {
  nama?: string;
  kategori?: string;
  catatan?: string | null;
}

/**
 * Mengambil seluruh Item dalam cakupan pengguna (milik sendiri untuk PENGGUNA,
 * seluruh item untuk ADMIN).
 */
export async function daftarItemMilik(p: Pengguna) {
  return prisma.item.findMany({
    where: cakupanItem(p),
    orderBy: { id: "asc" },
    include: {
      pemilik: {
        select: { id: true, name: true, email: true },
      },
    },
  });
}

/**
 * Mengambil satu Item berdasarkan ID yang berada dalam cakupan kepemilikan pengguna.
 */
export async function ambilItemMilik(p: Pengguna, id: number) {
  return prisma.item.findFirst({
    where: {
      id,
      ...cakupanItem(p),
    },
    include: {
      pemilik: {
        select: { id: true, name: true, email: true },
      },
    },
  });
}

/**
 * Membuat Item baru dengan `pemilikId` yang SELALU berasal dari sesi server (`p.id`),
 * bukan dari input formulir/klien.
 */
export async function buatItemMilik(p: Pengguna, data: InputBuatItem) {
  return prisma.item.create({
    data: {
      nama: data.nama,
      kategori: data.kategori ?? "Umum",
      catatan: data.catatan ?? null,
      pemilikId: p.id,
    },
  });
}

/**
 * Memperbarui Item secara atomik di dalam cakupan kepemilikan pengguna.
 * Mengembalikan `null` jika item tidak ada atau milik pengguna lain (mencegah IDOR).
 */
export async function perbaruiItemMilik(
  p: Pengguna,
  id: number,
  data: InputPerbaruiItem
) {
  const hasil = await prisma.item.updateMany({
    where: {
      id,
      ...cakupanItem(p),
    },
    data,
  });

  if (hasil.count === 0) {
    return null;
  }

  return ambilItemMilik(p, id);
}

/**
 * Menghapus Item secara atomik menggunakan `deleteMany` + `cakupanItem(p)`.
 * Mengembalikan `true` bila tepat ada baris yang terhapus, `false` bila tidak ada
 * atau milik pengguna lain (anti-IDOR tanpa membocorkan eksistensi ID).
 */
export async function hapusItemMilik(p: Pengguna, id: number): Promise<boolean> {
  const hasil = await prisma.item.deleteMany({
    where: {
      id,
      ...cakupanItem(p),
    },
  });
  return hasil.count > 0;
}
