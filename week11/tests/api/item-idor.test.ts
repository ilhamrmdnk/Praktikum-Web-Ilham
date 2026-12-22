import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/dal", () => ({
  ambilSesi: vi.fn(),
  sesiWajib: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    item: {
      updateMany: vi.fn(),
    },
  },
}));
vi.mock("@/lib/log-keamanan", () => ({
  catatKejadian: vi.fn(),
  samarkanEmail: (e: string) => e.replace(/^(.).*@/, "$1***@"),
}));

import { ambilSesi } from "@/lib/dal";
import { prisma } from "@/lib/prisma";
import { catatKejadian } from "@/lib/log-keamanan";
import { PATCH } from "@/app/api/v1/items/[id]/route";

const ubah = (id: string, body: unknown = { nama: "Judul baru" }) =>
  PATCH(
    new Request(`http://localhost:3000/api/v1/items/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PATCH /api/v1/items/[id] — Uji Regresi A01 IDOR & Cakupan ADMIN", () => {
  it("tanpa sesi menghasilkan 401", async () => {
    vi.mocked(ambilSesi).mockResolvedValueOnce(null);

    const res = await ubah("1");

    expect(res.status).toBe(401);
    expect(prisma.item.updateMany).not.toHaveBeenCalled();
  });

  it("Budi (PENGGUNA) tidak dapat mengubah item milik Ani (IDOR) -> 404 dengan filter pemilikId", async () => {
    vi.mocked(ambilSesi).mockResolvedValueOnce({
      id: "u-budi",
      peran: "PENGGUNA",
    });
    vi.mocked(prisma.item.updateMany).mockResolvedValueOnce({ count: 0 });

    const res = await ubah("1");

    expect(res.status).toBe(404);
    expect(prisma.item.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 1, pemilikId: "u-budi" } })
    );
    expect(catatKejadian).toHaveBeenCalledWith(
      "akses_ditolak",
      expect.objectContaining({
        userId: "u-budi",
        itemId: 1,
        rute: "PATCH /api/v1/items/[id]",
      })
    );
  });

  it("ADMIN dapat mengubah item milik Ani -> 200 tanpa pembatasan pemilikId", async () => {
    vi.mocked(ambilSesi).mockResolvedValueOnce({
      id: "u-admin",
      peran: "ADMIN",
    });
    vi.mocked(prisma.item.updateMany).mockResolvedValueOnce({ count: 1 });

    const res = await ubah("1", { nama: "Diubah Admin" });

    expect(res.status).toBe(200);
    expect(prisma.item.updateMany).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { nama: "Diubah Admin" },
    });
  });

  it("parameter id atau body tidak valid menghasilkan 422", async () => {
    vi.mocked(ambilSesi).mockResolvedValueOnce({
      id: "u-ani",
      peran: "PENGGUNA",
    });
    const resId = await ubah("abc");
    expect(resId.status).toBe(422);

    vi.mocked(ambilSesi).mockResolvedValueOnce({
      id: "u-ani",
      peran: "PENGGUNA",
    });
    const resExtra = await ubah("1", { nama: "Valid", pemilikId: "u-lain" });
    expect(resExtra.status).toBe(422);
  });
});
