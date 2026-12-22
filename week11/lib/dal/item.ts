import "server-only";
import { prisma } from "@/lib/prisma";

/**
 * AMAN: query builder Prisma selalu mengirim nilai sebagai parameter terpisah.
 * Hanya mengembalikan item yang `tersedia = true` (katalog publik).
 */
export async function cariItem(q: string) {
  return prisma.item.findMany({
    where: {
      tersedia: true,
      nama: { contains: q, mode: "insensitive" },
    },
    select: {
      id: true,
      nama: true,
      kategori: true,
      tersedia: true,
    },
    orderBy: { id: "asc" },
    take: 50,
  });
}

/**
 * AMAN juga: bila raw SQL memang diperlukan, gunakan tagged template `$queryRaw`
 * sehingga `${pola}` selalu dikirim sebagai parameter prepared statement.
 */
export async function cariItemRaw(q: string) {
  const pola = `%${q}%`;
  return prisma.$queryRaw<
    { id: number; nama: string; kategori: string; tersedia: boolean }[]
  >`
    SELECT id, nama, kategori, tersedia FROM "Item"
    WHERE tersedia = true AND nama ILIKE ${pola}
    ORDER BY id ASC
    LIMIT 50`;
}
