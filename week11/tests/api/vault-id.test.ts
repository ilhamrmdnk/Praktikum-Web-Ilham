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
import { DELETE, GET, PATCH } from "@/app/api/v1/vaults/[id]/route";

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

const makeCtx = (id: string) => ({
  params: Promise.resolve({ id }),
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
      name: "Vault Sintetis Detail",
      description: encryptVaultField(
        "Deskripsi sintetis untuk uji rute dinamis",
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

describe("API /api/v1/vaults/[id] (GET, PATCH, DELETE)", () => {
  it("GET /api/v1/vaults/v-1 mengembalikan 200 dengan detail vault sintetis", async () => {
    const req = new NextRequest("http://localhost:3000/api/v1/vaults/v-1", {
      headers: ownerHeaders(),
    });
    const res = await GET(req, makeCtx("v-1"));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.id).toBe("v-1");
    expect(body.data.name).toBe("Vault Sintetis Detail");
  });

  it("GET /api/v1/vaults/v-999 mengembalikan 404 Problem Details bila ID tidak ditemukan", async () => {
    const req = new NextRequest("http://localhost:3000/api/v1/vaults/v-999", {
      headers: ownerHeaders(),
    });
    const res = await GET(req, makeCtx("v-999"));

    expect(res.status).toBe(404);
    expect(res.headers.get("Content-Type")).toContain("application/problem+json");
  });

  it("GET /api/v1/vaults/abc mengembalikan 400 Problem Details bila format ID tidak valid", async () => {
    const req = new NextRequest("http://localhost:3000/api/v1/vaults/abc", {
      headers: ownerHeaders(),
    });
    const res = await GET(req, makeCtx("abc"));

    expect(res.status).toBe(400);
    expect(res.headers.get("Content-Type")).toContain("application/problem+json");
  });

  it("PATCH /api/v1/vaults/v-1 mengembalikan 200 dan memanggil revalidateTag('vault', 'max')", async () => {
    const req = new NextRequest("http://localhost:3000/api/v1/vaults/v-1", {
      method: "PATCH",
      headers: ownerJsonHeaders(),
      body: JSON.stringify({
        name: "Vault Sintetis Diperbarui",
        status: "PENDING",
      }),
    });
    const res = await PATCH(req, makeCtx("v-1"));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.name).toBe("Vault Sintetis Diperbarui");
    expect(body.data.status).toBe("PENDING");
    expect(revalidateTag).toHaveBeenCalledTimes(1);
    expect(revalidateTag).toHaveBeenCalledWith("vault", "max");
  });

  it("PATCH /api/v1/vaults/v-1 dengan body kosong {} mengembalikan 422 Problem Details tanpa revalidateTag", async () => {
    const req = new NextRequest("http://localhost:3000/api/v1/vaults/v-1", {
      method: "PATCH",
      headers: ownerJsonHeaders(),
      body: JSON.stringify({}),
    });
    const res = await PATCH(req, makeCtx("v-1"));

    expect(res.status).toBe(422);
    expect(res.headers.get("Content-Type")).toContain("application/problem+json");
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("DELETE /api/v1/vaults/v-1 mengembalikan 204, memanggil revalidateTag, lalu GET mengembalikan 404", async () => {
    const delReq = new NextRequest("http://localhost:3000/api/v1/vaults/v-1", {
      method: "DELETE",
      headers: ownerHeaders(),
    });
    const delRes = await DELETE(delReq, makeCtx("v-1"));

    expect(delRes.status).toBe(204);
    expect(revalidateTag).toHaveBeenCalledTimes(1);
    expect(revalidateTag).toHaveBeenCalledWith("vault", "max");

    const getReq = new NextRequest("http://localhost:3000/api/v1/vaults/v-1", {
      headers: ownerHeaders(),
    });
    const getRes = await GET(getReq, makeCtx("v-1"));
    expect(getRes.status).toBe(404);
  });

  it("DELETE /api/v1/vaults/v-999 mengembalikan 404 Problem Details tanpa revalidateTag", async () => {
    const req = new NextRequest("http://localhost:3000/api/v1/vaults/v-999", {
      method: "DELETE",
      headers: ownerHeaders(),
    });
    const res = await DELETE(req, makeCtx("v-999"));

    expect(res.status).toBe(404);
    expect(res.headers.get("Content-Type")).toContain("application/problem+json");
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});
