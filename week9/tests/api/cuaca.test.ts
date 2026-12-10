import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/eksternal/cuaca", () => ({
  ambilCuaca: vi.fn(),
}));

import { ambilCuaca } from "@/lib/eksternal/cuaca";
import { GET } from "@/app/api/v1/cuaca/route";

const mockedAmbilCuaca = vi.mocked(ambilCuaca);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("API GET /api/v1/cuaca", () => {
  it("mengembalikan 200 dengan Cache-Control: no-store dan body sesuai nilai tiruan", async () => {
    const nilaiTiruan = {
      suhuC: 31.2,
      waktu: "2026-10-16T15:30",
    };
    mockedAmbilCuaca.mockResolvedValueOnce(nilaiTiruan);

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual(nilaiTiruan);
  });

  it("mengembalikan 503 dengan Content-Type application/problem+json saat ambilCuaca mengembalikan null", async () => {
    mockedAmbilCuaca.mockResolvedValueOnce(null);

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(res.headers.get("Content-Type")).toContain("application/problem+json");
    expect(body.status).toBe(503);
    expect(body.title).toBe("Service Unavailable");
  });
});
