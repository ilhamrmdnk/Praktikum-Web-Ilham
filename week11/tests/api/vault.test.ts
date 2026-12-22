import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({
  revalidateTag: vi.fn(),
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

import { revalidateTag } from "next/cache";
import { prisma } from "@/lib/prisma";
import { createSessionToken } from "@/lib/auth";
import { encryptVaultField } from "@/crypto/aes-gcm";
import { GET, POST } from "@/app/api/v1/vaults/route";

process.env.LASTKEY_SILENCE_SECURITY_STDOUT = "1";

function ensureTestDatabase() {
  if (!process.env.DATABASE_URL?.includes("produk_test")) {
    throw new Error(
      "Pengaman aktif: uji Vitest hanya boleh dijalankan pada basis data produk_test (.env.test)."
    );
  }
}

const ownerHeaders = () => ({
  Authorization: `Bearer ${createSessionToken({
    userId: "user-test-owner",
    name: "Owner Sintetis",
    email: "owner.sintetis@example.test",
    role: "OWNER",
  })}`,
});

const ownerJsonHeaders = () => ({
  ...ownerHeaders(),
  "Content-Type": "application/json",
});

beforeEach(async () => {
  ensureTestDatabase();
  vi.clearAllMocks();

  await prisma.vaultFile.deleteMany();
  await prisma.vault.deleteMany();
  await prisma.activity.deleteMany();
  await prisma.recipient.deleteMany();
  await prisma.user.deleteMany();

  await prisma.user.create({
    data: {
      id: "user-test-owner",
      name: "Owner Sintetis",
      email: "owner.sintetis@example.test",
      passwordHash: "synthetic-hash-for-test-only",
      role: "OWNER",
    },
  });

  await prisma.recipient.create({
    data: {
      id: "rec-test-1",
      name: "Penerima Sintetis",
      role: "Emergency Trustee",
      email: "penerima.sintetis@example.test",
      ownerId: "user-test-owner",
    },
  });

  await prisma.vault.create({
    data: {
      id: "v-1",
      name: "Vault Sintetis Awal",
      description: encryptVaultField(
        "Deskripsi sintetis untuk uji otomatis",
        "v-1",
        "description"
      ),
      status: "ACTIVE",
      encryptionStatus: "AES-256 GCM",
      checkInInterval: "30 days",
      gracePeriod: "48 hours",
      lastUpdated: "Just now",
      nextCheckIn: "30 days 00 hours",
      lastCheckIn: "Just now",
      recipientId: "rec-test-1",
      ownerId: "user-test-owner",
    },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("API /api/v1/vaults (GET daftar & POST buat baru)", () => {
  it("GET /api/v1/vaults mengembalikan 200 dengan satu data sintetis sesuai openapi.yaml", async () => {
    const req = new NextRequest("http://localhost:3000/api/v1/vaults", {
      headers: ownerHeaders(),
    });
    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].id).toBe("v-1");
    expect(body.data[0].name).toBe("Vault Sintetis Awal");
    expect(body.meta.total).toBe(1);
  });

  it("GET /api/v1/vaults?batas=500 mengembalikan 400 Problem Details saat query tidak valid", async () => {
    const req = new NextRequest("http://localhost:3000/api/v1/vaults?batas=500", {
      headers: ownerHeaders(),
    });
    const res = await GET(req);

    expect(res.status).toBe(400);
    expect(res.headers.get("Content-Type")).toContain("application/problem+json");
  });

  it("POST /api/v1/vaults mengembalikan 201, header Location sesuai pola, dan memanggil revalidateTag('vault', 'max')", async () => {
    const req = new NextRequest("http://localhost:3000/api/v1/vaults", {
      method: "POST",
      headers: ownerJsonHeaders(),
      body: JSON.stringify({
        name: "Vault Sintetis Baru",
        description: "Data uji otomatis POST 201",
        recipientId: "rec-test-1",
        status: "ACTIVE",
        checkInInterval: "14 days",
        gracePeriod: "48 hours",
        confirmation: true,
      }),
    });

    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.data.name).toBe("Vault Sintetis Baru");
    expect(res.headers.get("Location")).toBe(`/api/v1/vaults/${body.data.id}`);
    expect(revalidateTag).toHaveBeenCalledTimes(1);
    expect(revalidateTag).toHaveBeenCalledWith("vault", "max");
  });

  it.each([
    {
      kasus: "JSON rusak",
      body: '{"name":"JSON terpotong"',
      statusHarapan: 400,
    },
    {
      kasus: "field wajib kosong",
      body: JSON.stringify({
        name: "",
        recipientId: "rec-test-1",
        checkInInterval: "14 days",
        gracePeriod: "48 hours",
      }),
      statusHarapan: 422,
    },
    {
      kasus: "nilai enum/status di luar pilihan",
      body: JSON.stringify({
        name: "Vault Enum Salah",
        recipientId: "rec-test-1",
        status: "ARCHIVED",
        checkInInterval: "14 days",
        gracePeriod: "48 hours",
      }),
      statusHarapan: 422,
    },
  ])(
    "POST /api/v1/vaults galat ($kasus) -> $statusHarapan application/problem+json tanpa revalidateTag",
    async ({ body, statusHarapan }) => {
      const req = new NextRequest("http://localhost:3000/api/v1/vaults", {
        method: "POST",
        headers: ownerJsonHeaders(),
        body,
      });

      const res = await POST(req);

      expect(res.status).toBe(statusHarapan);
      expect(res.headers.get("Content-Type")).toContain(
        "application/problem+json"
      );
      expect(revalidateTag).not.toHaveBeenCalled();
    }
  );
});
