"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ambilSesi } from "@/lib/dal";
import { boleh } from "@/lib/otorisasi";
import { buatItemMilik, hapusItemMilik } from "@/lib/layanan/item";

export interface HasilAksiItem {
  berhasil?: boolean;
  pesan?: string;
}

const SkemaBuatItem = z.object({
  nama: z
    .string()
    .trim()
    .min(2, "Nama item minimal 2 karakter.")
    .max(100, "Nama item maksimal 100 karakter."),
  kategori: z
    .string()
    .trim()
    .min(1, "Kategori wajib diisi.")
    .max(50, "Kategori maksimal 50 karakter.")
    .default("Umum"),
  catatan: z
    .string()
    .trim()
    .max(250, "Catatan maksimal 250 karakter.")
    .optional(),
});

const SkemaIdItem = z.coerce.number().int().positive();

export async function buatItem(
  _sebelumnya: HasilAksiItem,
  formData: FormData
): Promise<HasilAksiItem> {
  const p = await ambilSesi();
  if (!p) {
    return { berhasil: false, pesan: "Sesi tidak valid. Silakan masuk terlebih dahulu." };
  }

  if (!boleh(p, "item:buat")) {
    return { berhasil: false, pesan: "Anda tidak memiliki izin untuk membuat item." };
  }

  const hasil = SkemaBuatItem.safeParse({
    nama: formData.get("nama"),
    kategori: formData.get("kategori") || "Umum",
    catatan: formData.get("catatan") || undefined,
  });

  if (!hasil.success) {
    return {
      berhasil: false,
      pesan: hasil.error.issues[0]?.message ?? "Data item tidak valid.",
    };
  }

  await buatItemMilik(p, {
    nama: hasil.data.nama,
    kategori: hasil.data.kategori,
    catatan: hasil.data.catatan ?? null,
  });

  revalidatePath("/dasbor");
  return { berhasil: true, pesan: "Item berhasil ditambahkan." };
}

export async function hapusItem(
  _sebelumnya: HasilAksiItem,
  formData: FormData
): Promise<HasilAksiItem> {
  const p = await ambilSesi();
  if (!p) {
    return { berhasil: false, pesan: "Sesi tidak valid. Silakan masuk terlebih dahulu." };
  }

  const id = SkemaIdItem.safeParse(formData.get("id"));
  if (!id.success) {
    return { berhasil: false, pesan: "ID item tidak valid." };
  }

  const terhapus = await hapusItemMilik(p, id.data);
  if (!terhapus) {
    return { berhasil: false, pesan: "Item tidak ditemukan." };
  }

  revalidatePath("/dasbor");
  return { berhasil: true, pesan: "Item berhasil dihapus." };
}
