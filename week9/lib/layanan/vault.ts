import { cacheLife, cacheTag } from "next/cache";
import { prisma } from "@/lib/prisma";

export interface VaultRingkasanPublik {
  id: string;
  name: string;
  status: string;
  encryptionStatus: string;
  checkInInterval: string;
  gracePeriod: string;
  lastUpdated: string;
}

export interface DaftarVaultPublikResult {
  items: VaultRingkasanPublik[];
  diambilPada: string;
}

/**
 * Mengambil ringkasan katalog Vault bersama (hanya metadata non-sensitif)
 * menggunakan Cache Components Next.js 16 (`"use cache"`), profil `cacheLife("hours")`,
 * dan tag `cacheTag("vault")`.
 *
 * Keputusan keamanan: kolom terenkripsi (`description`), `ownerId`, dan data per pengguna
 * TIDAK di-cache bersama; data per pengguna selalu dibaca ulang saat permintaan di dalam `<Suspense>`.
 */
export async function daftarVaultPublik(): Promise<DaftarVaultPublikResult> {
  "use cache";
  cacheLife("hours");
  cacheTag("vault");

  const items = await prisma.vault.findMany({
    orderBy: { id: "asc" },
    select: {
      id: true,
      name: true,
      status: true,
      encryptionStatus: true,
      checkInInterval: true,
      gracePeriod: true,
      lastUpdated: true,
    },
  });

  return {
    items,
    diambilPada: new Date().toISOString(),
  };
}
