import "dotenv/config";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("next/cache", () => ({
  revalidateTag: vi.fn(),
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

import { prisma } from "@/lib/prisma";
import { createSessionToken } from "@/lib/auth";
import { GET as getVaults, POST as postVault } from "@/app/api/v1/vaults/route";
import {
  DELETE as deleteVault,
  GET as getVaultById,
  PATCH as patchVault,
} from "@/app/api/v1/vaults/[id]/route";
import { GET as getVaultFiles } from "@/app/api/v1/vaults/[id]/files/route";
import { POST as postReleasePackage } from "@/app/api/v1/vaults/[id]/release-package/route";
import { POST as postVerifyRelease } from "@/app/api/v1/vaults/verify-release/route";
import { GET as getExternalTimeSync } from "@/app/api/v1/external/time-sync/route";
import { fetchTrustedUtcTime } from "@/lib/external/time-oracle";
import { generateKeyExchangeKeyPair } from "@/crypto/public-key";
import { type SignedVaultReleaseBundle } from "@/lib/vault-release";

process.env.LASTKEY_SILENCE_SECURITY_STDOUT = "1";

const ownerAuthHeader = () => ({
  Authorization: `Bearer ${createSessionToken({
    userId: "user-owner-1",
    name: "Ilham Ramadhan",
    email: "owner@example.test",
    role: "OWNER",
  })}`,
});

const ownerJsonHeaders = () => ({
  ...ownerAuthHeader(),
  "Content-Type": "application/json",
});

const createdIds: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  for (const id of createdIds) {
    await prisma.vaultFile.deleteMany({ where: { vaultId: id } });
    await prisma.vault.deleteMany({ where: { id } });
  }
  await prisma.$disconnect();
});

describe("LastKey REST API v1 — Endpoint Koleksi, Detail, Relasi, & Release (Normal + Galat)", () => {
  it("GET /api/v1/vaults?batas=2 (normal): mengembalikan 200 OK beserta meta paginasi terfilter milik OWNER", async () => {
    const res = await getVaults(
      new NextRequest("http://localhost:3000/api/v1/vaults?batas=2", {
        headers: ownerAuthHeader(),
      })
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.length).toBeLessThanOrEqual(2);
    expect(body.meta.limit).toBe(2);
    expect(body.meta.total).toBeGreaterThanOrEqual(1);
    for (const item of body.data) {
      expect(item.ownerId).toBe("user-owner-1");
    }
  });

  it("GET /api/v1/vaults?batas=500 (galat): menolak limit > 50 dengan 400 Problem Details", async () => {
    const res = await getVaults(
      new NextRequest("http://localhost:3000/api/v1/vaults?batas=500", {
        headers: ownerAuthHeader(),
      })
    );
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(res.headers.get("Content-Type")).toContain("application/problem+json");
    expect(body.status).toBe(400);
    expect(body.fieldErrors?.limit).toBeDefined();
  });

  it("GET /api/v1/vaults/v-1 (normal): mengembalikan 200 OK untuk detail vault v-1", async () => {
    const res = await getVaultById(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1", {
        headers: ownerAuthHeader(),
      }),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.id).toBe("v-1");
    expect(body.data.name).toBe("Important Documents");
  });

  it("GET /api/v1/vaults/abc & v-999 (galat): format ID salah 400 dan ID tidak ada 404", async () => {
    const resBadId = await getVaultById(
      new NextRequest("http://localhost:3000/api/v1/vaults/abc", {
        headers: ownerAuthHeader(),
      }),
      { params: Promise.resolve({ id: "abc" }) }
    );
    expect(resBadId.status).toBe(400);
    expect(resBadId.headers.get("Content-Type")).toContain("application/problem+json");

    const resNotFound = await getVaultById(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-999", {
        headers: ownerAuthHeader(),
      }),
      { params: Promise.resolve({ id: "v-999" }) }
    );
    expect(resNotFound.status).toBe(404);
    expect(resNotFound.headers.get("Content-Type")).toContain("application/problem+json");
  });

  it("POST -> PATCH -> DELETE siklus penuh (normal 201, 200, 204 & ulang 404)", async () => {
    const resCreate = await postVault(
      new NextRequest("http://localhost:3000/api/v1/vaults", {
        method: "POST",
        headers: ownerJsonHeaders(),
        body: JSON.stringify({
          name: "Vitest Automated Vault",
          description: "Vault pengujian otomatis Milestone 3",
          recipientId: "rec-1",
          checkInInterval: "14 days",
          gracePeriod: "48 hours",
          confirmation: true,
        }),
      })
    );
    const bodyCreate = await resCreate.json();
    expect(resCreate.status).toBe(201);
    const createdId = bodyCreate.data.id as string;
    createdIds.push(createdId);
    expect(resCreate.headers.get("Location")).toBe(`/api/v1/vaults/${createdId}`);

    const resPatch = await patchVault(
      new NextRequest(`http://localhost:3000/api/v1/vaults/${createdId}`, {
        method: "PATCH",
        headers: ownerJsonHeaders(),
        body: JSON.stringify({
          name: "Vitest Automated Vault Patched",
          status: "PENDING",
        }),
      }),
      { params: Promise.resolve({ id: createdId }) }
    );
    const bodyPatch = await resPatch.json();
    expect(resPatch.status).toBe(200);
    expect(bodyPatch.data.name).toBe("Vitest Automated Vault Patched");
    expect(bodyPatch.data.status).toBe("PENDING");

    const resPatchEmpty = await patchVault(
      new NextRequest(`http://localhost:3000/api/v1/vaults/${createdId}`, {
        method: "PATCH",
        headers: ownerJsonHeaders(),
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: createdId }) }
    );
    expect(resPatchEmpty.status).toBe(422);
    expect(resPatchEmpty.headers.get("Content-Type")).toContain("application/problem+json");

    const resDelete = await deleteVault(
      new NextRequest(`http://localhost:3000/api/v1/vaults/${createdId}`, {
        method: "DELETE",
        headers: ownerAuthHeader(),
      }),
      { params: Promise.resolve({ id: createdId }) }
    );
    expect(resDelete.status).toBe(204);
    expect((await resDelete.text()).length).toBe(0);

    const resDeleteAgain = await deleteVault(
      new NextRequest(`http://localhost:3000/api/v1/vaults/${createdId}`, {
        method: "DELETE",
        headers: ownerAuthHeader(),
      }),
      { params: Promise.resolve({ id: createdId }) }
    );
    expect(resDeleteAgain.status).toBe(404);
  });

  it("POST galat: JSON rusak mengembalikan 400 dan aturan semantik invalid mengembalikan 422", async () => {
    const resBroken = await postVault(
      new NextRequest("http://localhost:3000/api/v1/vaults", {
        method: "POST",
        headers: ownerJsonHeaders(),
        body: '{"name":"Broken JSON"',
      })
    );
    expect(resBroken.status).toBe(400);
    expect(resBroken.headers.get("Content-Type")).toContain("application/problem+json");

    const resInvalid = await postVault(
      new NextRequest("http://localhost:3000/api/v1/vaults", {
        method: "POST",
        headers: ownerJsonHeaders(),
        body: JSON.stringify({
          name: "AB",
          recipientId: "rec-1",
          checkInInterval: "7 days",
          gracePeriod: "72 hours",
        }),
      })
    );
    expect(resInvalid.status).toBe(422);
    expect(resInvalid.headers.get("Content-Type")).toContain("application/problem+json");
  });

  it("DELETE /api/v1/vaults/v-1 (galat konflik relasi): ditolak 409 Conflict saat VaultFile masih ada", async () => {
    const res = await deleteVault(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1", {
        method: "DELETE",
        headers: ownerAuthHeader(),
      }),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    expect(res.status).toBe(409);
    expect(res.headers.get("Content-Type")).toContain("application/problem+json");
  });

  it("GET /api/v1/vaults/v-1/files (normal): mengembalikan daftar VaultFile berelasi", async () => {
    const res = await getVaultFiles(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1/files", {
        headers: ownerAuthHeader(),
      }),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.meta.vaultId).toBe("v-1");
    expect(body.meta.total).toBeGreaterThanOrEqual(1);
  });

  it("POST /api/v1/vaults/v-1/release-package & /api/v1/vaults/verify-release (normal): menghasilkan dan memverifikasi paket Ed25519+X25519", async () => {
    const recipientKeys = generateKeyExchangeKeyPair();
    const res = await postReleasePackage(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1/release-package", {
        method: "POST",
        headers: ownerJsonHeaders(),
        body: JSON.stringify({ recipientPublicKeyPem: recipientKeys.publicKeyPem }),
      }),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: SignedVaultReleaseBundle };

    const verifyRes = await postVerifyRelease(
      new NextRequest("http://localhost:3000/api/v1/vaults/verify-release", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bundle: body.data,
          trustedSignerPublicKeyPem: body.data.signerPublicKeyPem,
          recipientPrivateKeyPem: recipientKeys.privateKeyPem,
          expectedVaultId: "v-1",
        }),
      })
    );
    expect(verifyRes.status).toBe(200);
    const verifiedBody = await verifyRes.json();
    expect(verifiedBody.data.verified).toBe(true);
    expect(verifiedBody.data.payload.vaultId).toBe("v-1");
  });
});

describe("Penanganan Kegagalan Layanan Eksternal (TimeAPI.io — Normal, Timeout, 5xx, & Network Fallback)", () => {
  it("GET /api/v1/external/time-sync (normal): mengembalikan waktu dari timeapi.io saat upstream sehat", async () => {
    const mockTime = new Date().toISOString().replace("Z", "");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ dateTime: mockTime }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )
    );

    const res = await getExternalTimeSync();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(res.headers.get("X-LastKey-Fallback")).toBe("false");
    expect(body.data.source).toBe("timeapi.io");
    expect(body.data.degraded).toBe(false);
    expect(body.data.fallbackUsed).toBe(false);
  });

  it("fetchTrustedUtcTime (timeout): beralih ke local-ntp-fallback saat layanan eksternal melewati batas timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const abortErr = new Error("The operation was aborted");
            abortErr.name = "AbortError";
            reject(abortErr);
          });
        });
      })
    );

    const result = await fetchTrustedUtcTime({ timeoutMs: 30 });

    expect(result.source).toBe("local-ntp-fallback");
    expect(result.degraded).toBe(true);
    expect(result.fallbackUsed).toBe(true);
    expect(result.fallbackReason).toBe("timeout");
  });

  it("GET /api/v1/external/time-sync (upstream 503): mengembalikan 200 degraded fallback tanpa crash", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("Service Unavailable", { status: 503 }))
    );

    const res = await getExternalTimeSync();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(res.headers.get("X-LastKey-Fallback")).toBe("true");
    expect(body.data.source).toBe("local-ntp-fallback");
    expect(body.data.fallbackUsed).toBe(true);
    expect(body.data.fallbackReason).toBe("upstream_http_503");
  });

  it("GET /api/v1/external/time-sync (network error): mengembalikan fallback lokal saat jaringan putus", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("fetch failed: ECONNREFUSED"))
    );

    const res = await getExternalTimeSync();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.source).toBe("local-ntp-fallback");
    expect(body.data.fallbackUsed).toBe(true);
    expect(body.data.fallbackReason).toBe("network_error");
  });
});
