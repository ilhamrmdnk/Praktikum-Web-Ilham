import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const email = process.argv[2]?.trim().toLowerCase();

if (!email) {
  console.error("Pemakaian: npx tsx prisma/jadikan-admin.ts <email>");
  process.exit(1);
}

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL,
});
const prisma = new PrismaClient({ adapter });

async function main() {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true, role: true },
  });

  if (!user) {
    console.error(`Pengguna dengan email '${email}' tidak ditemukan.`);
    process.exit(1);
  }

  const diperbarui = await prisma.user.update({
    where: { email },
    data: { role: "ADMIN" },
    select: { id: true, name: true, email: true, role: true },
  });

  console.log(
    `Berhasil mempromosikan ${diperbarui.email} (${diperbarui.id}) menjadi peran ${diperbarui.role}.`
  );
}

main()
  .catch((err) => {
    console.error("Gagal mempromosikan admin:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
