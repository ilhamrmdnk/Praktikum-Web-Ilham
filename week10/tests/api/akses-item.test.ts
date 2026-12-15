import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/dal", () => ({
  ambilSesi: vi.fn(),
  sesiWajib: vi.fn(),
}));

import { ambilSesi } from "@/lib/dal";
import { prisma } from "@/lib/prisma";
import type { Pengguna } from "@/lib/otorisasi";
import { DELETE as hapusItemApi } from "@/app/api/v1/items/[id]/route";
import { GET as daftarPenggunaApi } from "@/app/api/v1/pengguna/route";
import { A, ADMIN, B, buatDataUji } from "../data-uji";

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

describe("Matriks Akses Route Handler — DELETE /api/v1/items/[id]", () => {
  it.each<{
    skenario: string;
    sesi: Pengguna | null;
    statusHarapan: number;
    sisaBaris: number;
  }>([
    { skenario: "tanpa sesi (401)", sesi: null, statusHarapan: 401, sisaBaris: 1 },
    { skenario: "pengguna lain B / IDOR (404)", sesi: B, statusHarapan: 404, sisaBaris: 1 },
    { skenario: "pemilik sah A (204)", sesi: A, statusHarapan: 204, sisaBaris: 0 },
    { skenario: "ADMIN (204)", sesi: ADMIN, statusHarapan: 204, sisaBaris: 0 },
  ])(
    "DELETE /api/v1/items/[id] — $skenario",
    async ({ sesi, statusHarapan, sisaBaris }) => {
      mockedAmbilSesi.mockResolvedValueOnce(sesi);

      const req = new Request(`http://localhost:3000/api/v1/items/${itemIdA}`, {
        method: "DELETE",
      });
      const res = await hapusItemApi(req, {
        params: Promise.resolve({ id: String(itemIdA) }),
      });

      expect(res.status).toBe(statusHarapan);
      if (statusHarapan >= 400) {
        expect(res.headers.get("Content-Type")).toContain(
          "application/problem+json"
        );
      }

      const jumlahItem = await prisma.item.count({ where: { id: itemIdA } });
      expect(jumlahItem).toBe(sisaBaris);
    }
  );
});

describe("Matriks Akses Route Handler — GET /api/v1/pengguna", () => {
  it.each<{
    skenario: string;
    sesi: Pengguna | null;
    statusHarapan: number;
  }>([
    { skenario: "tanpa sesi (401)", sesi: null, statusHarapan: 401 },
    { skenario: "PENGGUNA A (403)", sesi: A, statusHarapan: 403 },
    { skenario: "ADMIN (200)", sesi: ADMIN, statusHarapan: 200 },
  ])("GET /api/v1/pengguna — $skenario", async ({ sesi, statusHarapan }) => {
    mockedAmbilSesi.mockResolvedValueOnce(sesi);

    const req = new Request("http://localhost:3000/api/v1/pengguna", {
      method: "GET",
    });
    const res = await daftarPenggunaApi(req);

    expect(res.status).toBe(statusHarapan);
    if (statusHarapan === 200) {
      const body = (await res.json()) as {
        data: Array<Record<string, unknown>>;
      };
      expect(body.data.length).toBe(3);
      for (const u of body.data) {
        expect(Object.keys(u).sort()).toEqual(["email", "id", "name", "role"]);
      }
    } else {
      expect(res.headers.get("Content-Type")).toContain(
        "application/problem+json"
      );
    }
  });
});
