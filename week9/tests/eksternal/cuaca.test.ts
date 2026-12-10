import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { ambilCuaca } from "@/lib/eksternal/cuaca";

function stubFetch(
  impl: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
) {
  const mockFn = vi.fn(impl);
  vi.stubGlobal("fetch", mockFn);
  return mockFn;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Layanan Eksternal lib/eksternal/cuaca.ts (ambilCuaca)", () => {
  it("mengembalikan { suhuC, waktu } saat respons Open-Meteo valid dan URL berisi current=temperature_2m", async () => {
    const mockFetch = stubFetch(async () =>
      Response.json(
        {
          current: {
            time: "2026-10-16T15:30",
            temperature_2m: 31.2,
          },
        },
        { status: 200 }
      )
    );

    const hasil = await ambilCuaca();

    expect(hasil).toEqual({
      suhuC: 31.2,
      waktu: "2026-10-16T15:30",
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const dipanggilUrl = String(mockFetch.mock.calls[0][0]);
    expect(dipanggilUrl).toContain("current=temperature_2m");
  });

  it("mengembalikan null saat layanan eksternal merespons status 503", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubFetch(async () => new Response("Service Unavailable", { status: 503 }));

    const hasil = await ambilCuaca();

    expect(hasil).toBeNull();
  });

  it("mengembalikan null saat format respons berubah dan gagal validasi Zod", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubFetch(async () =>
      Response.json({ current: { temp: "panas" } }, { status: 200 })
    );

    const hasil = await ambilCuaca();

    expect(hasil).toBeNull();
  });

  it("mengembalikan null saat fetch melempar TimeoutError", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubFetch(async () => {
      throw new DOMException("habis", "TimeoutError");
    });

    const hasil = await ambilCuaca();

    expect(hasil).toBeNull();
  });
});
