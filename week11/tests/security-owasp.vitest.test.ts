import "dotenv/config";
import crypto from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("next/cache", () => ({
  revalidateTag: vi.fn(),
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

import { prisma } from "@/lib/prisma";
import {
  clearTestSessionMode,
  createSessionToken,
  SESSION_COOKIE_NAME,
  setTestSessionToken,
} from "@/lib/auth";
import { proxy } from "@/proxy";
import { GET as getVaults, POST as postVault } from "@/app/api/v1/vaults/route";
import {
  DELETE as deleteVault,
  GET as getVaultById,
  PATCH as patchVault,
} from "@/app/api/v1/vaults/[id]/route";
import { GET as getVaultFiles } from "@/app/api/v1/vaults/[id]/files/route";
import { POST as postReleasePackage } from "@/app/api/v1/vaults/[id]/release-package/route";
import {
  createVaultAction,
  deleteVaultAction,
} from "@/app/actions/lastkey-actions";
import { generateKeyExchangeKeyPair } from "@/crypto/public-key";

process.env.LASTKEY_SILENCE_SECURITY_STDOUT = "1";

const owner1Token = () =>
  createSessionToken({
    userId: "user-owner-1",
    name: "Ilham Ramadhan",
    email: "owner@example.test",
    role: "OWNER",
  });

const owner2Token = () =>
  createSessionToken({
    userId: "user-owner-2",
    name: "Raka Pratama",
    email: "owner2@example.test",
    role: "OWNER",
  });

const recipientToken = () =>
  createSessionToken({
    userId: "user-recipient-1",
    name: "Sarah Connor",
    email: "sarah.connor@example.test",
    role: "RECIPIENT",
  });

function assertNoSensitiveLeak(rawBody: string) {
  expect(rawBody).not.toContain("DATABASE_URL");
  expect(rawBody).not.toContain("LASTKEY_SESSION_SECRET");
  expect(rawBody).not.toContain("LASTKEY_ENCRYPTION_KEY_BASE64");
  expect(rawBody).not.toContain("enc:v1:");
  expect(rawBody).not.toContain("prisma.");
  expect(rawBody).not.toContain("Legal papers, credentials, and identity certificates");
}

afterAll(async () => {
  clearTestSessionMode();
  await prisma.$disconnect();
});

describe("PAW Tugas 3 Bagian B — Pengujian Keamanan Otomatis (Autentikasi, RBAC, Anti-IDOR, & OWASP Top 10:2025)", () => {
  it("SEC-01 (Unauthenticated Access -> 401 & Proxy Redirect): Semua endpoint terlindung menolak akses tanpa sesi dengan 401 Problem Details", async () => {
    clearTestSessionMode();

    // 1. Next.js 16 proxy.ts mengarahkan rute halaman UI terlindung ke /login
    const proxyUiRes = proxy(new NextRequest("http://localhost:3000/vault"));
    expect(proxyUiRes.status).toBe(307);
    expect(proxyUiRes.headers.get("location")).toContain("/login?callbackUrl=%2Fvault");

    // 2. Next.js 16 proxy.ts memblokir /api/v1/vaults tanpa token dengan 401 Problem Details
    const proxyApiRes = proxy(new NextRequest("http://localhost:3000/api/v1/vaults"));
    expect(proxyApiRes.status).toBe(401);
    expect(proxyApiRes.headers.get("Content-Type")).toContain("application/problem+json");

    // 3. Route Handlers / DAL tetap menolak 401 meskipun dipanggil langsung tanpa melalui proxy
    const resList = await getVaults(
      new NextRequest("http://localhost:3000/api/v1/vaults")
    );
    expect(resList.status).toBe(401);
    assertNoSensitiveLeak(await resList.text());

    const resDetail = await getVaultById(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1"),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    expect(resDetail.status).toBe(401);
    assertNoSensitiveLeak(await resDetail.text());

    const resPost = await postVault(
      new NextRequest("http://localhost:3000/api/v1/vaults", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Unauthorized Vault", recipientId: "rec-1" }),
      })
    );
    expect(resPost.status).toBe(401);

    const resPatch = await patchVault(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Hacked Name" }),
      }),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    expect(resPatch.status).toBe(401);

    const resDel = await deleteVault(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1", {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    expect(resDel.status).toBe(401);
  });

  it("SEC-02 (Session Integrity & Expiration — OWASP A07:2025): Token HMAC palsu dan token kedaluwarsa ditolak 401", async () => {
    // 1. Token dengan payload dimodifikasi (eskalasi role RECIPIENT -> OWNER tanpa secret HMAC)
    const validRecipient = recipientToken();
    const [, realSig] = validRecipient.split(".");
    const forgedPayload = Buffer.from(
      JSON.stringify({
        userId: "user-recipient-1",
        name: "Sarah Connor",
        email: "sarah.connor@example.test",
        role: "OWNER",
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
      "utf8"
    ).toString("base64url");
    const tamperedToken = `${forgedPayload}.${realSig}`;

    const resTampered = await getVaults(
      new NextRequest("http://localhost:3000/api/v1/vaults", {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${tamperedToken}` },
      })
    );
    expect(resTampered.status).toBe(401);

    // 2. Token yang sudah kedaluwarsa (exp di masa lalu, meskipun ditandatangani dengan secret valid)
    const secret = process.env.LASTKEY_SESSION_SECRET!.trim();
    const expiredPayload = Buffer.from(
      JSON.stringify({
        userId: "user-owner-1",
        name: "Ilham Ramadhan",
        email: "owner@example.test",
        role: "OWNER",
        iat: 1700000000,
        exp: 1700000100,
      }),
      "utf8"
    ).toString("base64url");
    const expiredSig = crypto
      .createHmac("sha256", secret)
      .update(expiredPayload)
      .digest("base64url");
    const expiredToken = `${expiredPayload}.${expiredSig}`;

    const resExpired = await getVaultById(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1", {
        headers: { Authorization: `Bearer ${expiredToken}` },
      }),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    expect(resExpired.status).toBe(401);
  });

  it("SEC-03 (Wrong Role Access / RBAC — OWASP A01:2025): RECIPIENT hanya boleh membaca Vault yang ditugaskan kepadanya dan ditolak 403 pada semua mutasi", async () => {
    const recHeaders = {
      Authorization: `Bearer ${recipientToken()}`,
      "Content-Type": "application/json",
    };

    // 1. RECIPIENT (Sarah Connor / rec-1) BOLEH membaca v-1 yang ditugaskan kepadanya
    const resAssigned = await getVaultById(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1", {
        headers: recHeaders,
      }),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    expect(resAssigned.status).toBe(200);

    // 2. Koleksi GET /api/v1/vaults bagi RECIPIENT hanya mengembalikan Vault yang ditugaskan kepadanya
    const resCollection = await getVaults(
      new NextRequest("http://localhost:3000/api/v1/vaults", {
        headers: recHeaders,
      })
    );
    const colBody = await resCollection.json();
    expect(resCollection.status).toBe(200);
    for (const v of colBody.data) {
      expect(v.recipient?.email.toLowerCase()).toBe("sarah.connor@example.test");
    }

    // 3. RECIPIENT DITOLAK 403 saat membaca v-2 (ditugaskan ke rec-3 Michael Scott, bukan Sarah)
    const resUnassigned = await getVaultById(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-2", {
        headers: recHeaders,
      }),
      { params: Promise.resolve({ id: "v-2" }) }
    );
    expect(resUnassigned.status).toBe(403);
    assertNoSensitiveLeak(await resUnassigned.text());

    // 4. RECIPIENT DITOLAK 403 pada seluruh operasi mutasi API (POST, PATCH, DELETE, release-package)
    const resCreate = await postVault(
      new NextRequest("http://localhost:3000/api/v1/vaults", {
        method: "POST",
        headers: recHeaders,
        body: JSON.stringify({
          name: "Recipient Forbidden Create",
          recipientId: "rec-1",
          checkInInterval: "14 days",
          gracePeriod: "48 hours",
          confirmation: true,
        }),
      })
    );
    expect(resCreate.status).toBe(403);

    const resPatch = await patchVault(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1", {
        method: "PATCH",
        headers: recHeaders,
        body: JSON.stringify({ name: "Recipient Tamper Attempt" }),
      }),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    expect(resPatch.status).toBe(403);

    const resDelete = await deleteVault(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1", {
        method: "DELETE",
        headers: recHeaders,
      }),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    expect(resDelete.status).toBe(403);

    const recipientKeys = generateKeyExchangeKeyPair();
    const resRelease = await postReleasePackage(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1/release-package", {
        method: "POST",
        headers: recHeaders,
        body: JSON.stringify({ recipientPublicKeyPem: recipientKeys.publicKeyPem }),
      }),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    expect(resRelease.status).toBe(403);

    // 5. Server Actions juga menolak RECIPIENT di sisi server
    setTestSessionToken(recipientToken());
    const saCreate = await createVaultAction({
      name: "Forbidden SA Vault",
      description: "Should fail",
      recipient: "rec-1",
      checkInInterval: "14 days",
      gracePeriod: "48 hours",
      confirmation: true,
    });
    expect(saCreate.success).toBe(false);

    const saDelete = await deleteVaultAction("v-1");
    expect(saDelete.success).toBe(false);
    clearTestSessionMode();
  });

  it("SEC-04 (Cross-User Object Access / Anti-IDOR — OWASP A01:2025): OWNER kedua (owner2) ditolak 403 saat mengakses/mengubah Vault atau Recipient milik owner1", async () => {
    const owner2Headers = {
      Authorization: `Bearer ${owner2Token()}`,
      "Content-Type": "application/json",
    };

    // 1. owner2 mencoba membaca detail v-1 milik owner1 -> 403 Forbidden (tanpa bocor isi Vault)
    const resGet = await getVaultById(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1", {
        headers: owner2Headers,
      }),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    expect(resGet.status).toBe(403);
    assertNoSensitiveLeak(await resGet.text());

    // 2. owner2 mencoba membaca sub-resource /files dari v-1 milik owner1 -> 403 Forbidden
    const resFiles = await getVaultFiles(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1/files", {
        headers: owner2Headers,
      }),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    expect(resFiles.status).toBe(403);

    // 3. owner2 mencoba PATCH v-1 milik owner1 -> 403 Forbidden
    const resPatch = await patchVault(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1", {
        method: "PATCH",
        headers: owner2Headers,
        body: JSON.stringify({ name: "IDOR Overwrite Attempt" }),
      }),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    expect(resPatch.status).toBe(403);

    // 4. owner2 mencoba DELETE v-1 milik owner1 -> 403 Forbidden
    const resDelete = await deleteVault(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1", {
        method: "DELETE",
        headers: owner2Headers,
      }),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    expect(resDelete.status).toBe(403);

    // 5. owner2 mencoba mengekspor paket kriptografi release dari v-1 milik owner1 -> 403 Forbidden
    const attackerKeys = generateKeyExchangeKeyPair();
    const resRelease = await postReleasePackage(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1/release-package", {
        method: "POST",
        headers: owner2Headers,
        body: JSON.stringify({ recipientPublicKeyPem: attackerKeys.publicKeyPem }),
      }),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    expect(resRelease.status).toBe(403);

    // 6. owner2 mencoba membuat Vault baru tetapi menautkan Recipient rec-1 milik owner1 -> 403 Forbidden
    const resCrossRecipient = await postVault(
      new NextRequest("http://localhost:3000/api/v1/vaults", {
        method: "POST",
        headers: owner2Headers,
        body: JSON.stringify({
          name: "Cross Owner Recipient Bind",
          recipientId: "rec-1",
          checkInInterval: "14 days",
          gracePeriod: "48 hours",
          confirmation: true,
        }),
      })
    );
    expect(resCrossRecipient.status).toBe(403);
  });

  it("SEC-05 (Mass-Assignment & Injection Validation — OWASP A05/A06:2025): Field tidak sah (ownerId) ditolak 422 dan payload SQLi pada path ditolak 400", async () => {
    const owner1Headers = {
      Authorization: `Bearer ${owner1Token()}`,
      "Content-Type": "application/json",
    };

    // 1. Percobaan Mass-Assignment menyuntikkan `ownerId` pada PATCH ditolak oleh skema Zod `.strict()` (422)
    const resMassAssign = await patchVault(
      new NextRequest("http://localhost:3000/api/v1/vaults/v-1", {
        method: "PATCH",
        headers: owner1Headers,
        body: JSON.stringify({
          name: "Valid Name",
          ownerId: "user-owner-2",
        }),
      }),
      { params: Promise.resolve({ id: "v-1" }) }
    );
    expect(resMassAssign.status).toBe(422);
    expect(resMassAssign.headers.get("Content-Type")).toContain("application/problem+json");

    // 2. Percobaan injeksi SQL pada path parameter ID ditolak 400 sebelum menyentuh query Prisma
    const sqliId = "v-1' OR '1'='1";
    const resSqliPath = await getVaultById(
      new NextRequest(`http://localhost:3000/api/v1/vaults/${encodeURIComponent(sqliId)}`, {
        headers: owner1Headers,
      }),
      { params: Promise.resolve({ id: sqliId }) }
    );
    expect(resSqliPath.status).toBe(400);
    assertNoSensitiveLeak(await resSqliPath.text());
  });
});
