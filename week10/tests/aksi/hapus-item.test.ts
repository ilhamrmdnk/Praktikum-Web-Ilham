import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}));
vi.mock("@/lib/dal", () => ({
  ambilSesi: vi.fn(),
  sesiWajib: vi.fn(),
}));

import { revalidatePath } from "next/cache";
import { ambilSesi } from "@/lib/dal";
import { prisma } from "@/lib/prisma";
import type { Pengguna } from "@/lib/otorisasi";
import { hapusItem } from "@/app/dasbor/actions";
import { A, B, buatDataUji } from "../data-uji";

const mockedAmbilSesi = vi.mocked(ambilSesi);

let itemIdA: number;

beforeEach(async () => {
  vi.clearAllMocks();
  const { itemA } = await buatDataUji();
  itemIdA = itemA.id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("Matriks Akses Server Action — hapusItem", () => {
  it.each<{
    skenario: string;
    sesi: Pengguna | null;
    berhasilHarapan: boolean;
    pesanHarapan: string;
    sisaBaris: number;
  }>([
    {
      skenario: "tanpa sesi ditolak dan baris DB tetap 1",
      sesi: null,
      berhasilHarapan: false,
      pesanHarapan: "Sesi tidak valid. Silakan masuk terlebih dahulu.",
      sisaBaris: 1,
    },
    {
      skenario: "pengguna lain B (IDOR) mendapat 'Item tidak ditemukan.' dan baris DB tetap 1",
      sesi: B,
      berhasilHarapan: false,
      pesanHarapan: "Item tidak ditemukan.",
      sisaBaris: 1,
    },
    {
      skenario: "pemilik sah A berhasil menghapus dan baris DB menjadi 0",
      sesi: A,
      berhasilHarapan: true,
      pesanHarapan: "Item berhasil dihapus.",
      sisaBaris: 0,
    },
  ])(
    "hapusItem — $skenario",
    async ({ sesi, berhasilHarapan, pesanHarapan, sisaBaris }) => {
      mockedAmbilSesi.mockResolvedValueOnce(sesi);

      const formData = new FormData();
      formData.set("id", String(itemIdA));

      const hasil = await hapusItem({}, formData);

      expect(hasil.berhasil).toBe(berhasilHarapan);
      expect(hasil.pesan).toBe(pesanHarapan);

      if (berhasilHarapan) {
        expect(revalidatePath).toHaveBeenCalledWith("/dasbor");
      } else {
        expect(revalidatePath).not.toHaveBeenCalled();
      }

      const jumlahItem = await prisma.item.count({ where: { id: itemIdA } });
      expect(jumlahItem).toBe(sisaBaris);
    }
  );
});
