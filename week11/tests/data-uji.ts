import { prisma } from "@/lib/prisma";
import type { Pengguna } from "@/lib/otorisasi";

export const A: Pengguna = {
  id: "user-uji-a",
  peran: "PENGGUNA",
  name: "Pengguna Uji A",
  email: "uji-a@contoh.test",
};

export const B: Pengguna = {
  id: "user-uji-b",
  peran: "PENGGUNA",
  name: "Pengguna Uji B",
  email: "uji-b@contoh.test",
};

export const ADMIN: Pengguna = {
  id: "user-uji-admin",
  peran: "ADMIN",
  name: "Admin Uji",
  email: "uji-admin@contoh.test",
};

function pastikanDatabaseUji() {
  if (!process.env.DATABASE_URL?.includes("produk_test")) {
    throw new Error(
      "Pengaman aktif: buatDataUji() hanya boleh dijalankan pada basis data uji produk_test (.env.test)."
    );
  }
}

/**
 * Membersihkan data uji lama pada basis data `produk_test` dan membuat ulang
 * 3 pengguna sintetis `@contoh.test` (A, B, ADMIN) beserta 1 Item milik A.
 */
export async function buatDataUji() {
  pastikanDatabaseUji();

  await prisma.item.deleteMany();
  await prisma.session.deleteMany();
  await prisma.account.deleteMany();
  await prisma.verification.deleteMany();
  await prisma.vaultFile.deleteMany();
  await prisma.vault.deleteMany();
  await prisma.activity.deleteMany();
  await prisma.recipient.deleteMany();
  await prisma.user.deleteMany();

  await prisma.user.createMany({
    data: [
      {
        id: A.id,
        name: A.name!,
        email: A.email!,
        emailVerified: true,
        role: "PENGGUNA",
      },
      {
        id: B.id,
        name: B.name!,
        email: B.email!,
        emailVerified: true,
        role: "PENGGUNA",
      },
      {
        id: ADMIN.id,
        name: ADMIN.name!,
        email: ADMIN.email!,
        emailVerified: true,
        role: "ADMIN",
      },
    ],
  });

  const itemA = await prisma.item.create({
    data: {
      nama: "Item Rahasia Milik A",
      kategori: "Kunci",
      catatan: "Data sintetis uji IDOR Modul 10",
      pemilikId: A.id,
    },
  });

  return { itemA };
}
