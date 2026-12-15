import "dotenv/config";
import assert from "node:assert/strict";
import { test, after } from "node:test";
import { NextRequest } from "next/server";
import { prisma } from "../lib/prisma";
import { createSessionToken } from "../lib/auth";
import {
  generateKeyExchangeKeyPair,
  generateSigningKeyPair,
} from "../crypto/public-key";
import {
  createSignedVaultReleaseBundle,
  verifyAndOpenReleaseBundle,
  type SignedVaultReleaseBundle,
} from "../lib/vault-release";
import { POST as postReleasePackage } from "../app/api/v1/vaults/[id]/release-package/route";

after(async () => {
  await prisma.$disconnect();
});

test("PK-01: Alur utama end-to-end membuat dan membuka Signed Release Bundle untuk Vault v-1", async () => {
  const ownerSigningKeys = generateSigningKeyPair();
  const recipientExchangeKeys = generateKeyExchangeKeyPair();

  const bundle = await createSignedVaultReleaseBundle({
    vaultId: "v-1",
    recipientPublicKeyPem: recipientExchangeKeys.publicKeyPem,
    ownerSigningKeys,
  });

  assert.ok(bundle, "Bundle untuk v-1 harus berhasil dibuat");
  assert.equal(bundle.envelope.vaultId, "v-1");
  assert.equal(bundle.signatureAlgorithm, "Ed25519");
  assert.equal(bundle.envelope.wrappedKey.algorithm, "X25519-HKDF-SHA256-AES256GCM");

  const opened = verifyAndOpenReleaseBundle({
    bundle,
    trustedSignerPublicKeyPem: ownerSigningKeys.publicKeyPem,
    recipientPrivateKeyPem: recipientExchangeKeys.privateKeyPem,
    expectedVaultId: "v-1",
  });

  assert.equal(opened.vaultId, "v-1");
  assert.equal(opened.vaultName, "Important Documents");
  assert.ok(opened.description.length > 0);
  assert.equal(opened.recipient.id, "rec-1");
  assert.ok(opened.files.length >= 1);
});

test("PK-02: Modifikasi metadata amplop (tampered recipientEmail) ditolak verifikasi Ed25519", async () => {
  const ownerSigningKeys = generateSigningKeyPair();
  const recipientExchangeKeys = generateKeyExchangeKeyPair();

  const bundle = await createSignedVaultReleaseBundle({
    vaultId: "v-1",
    recipientPublicKeyPem: recipientExchangeKeys.publicKeyPem,
    ownerSigningKeys,
  });
  assert.ok(bundle);

  const tamperedBundle: SignedVaultReleaseBundle = {
    ...bundle,
    envelope: {
      ...bundle.envelope,
      recipientEmail: "attacker@evil.test",
    },
  };

  assert.throws(
    () =>
      verifyAndOpenReleaseBundle({
        bundle: tamperedBundle,
        trustedSignerPublicKeyPem: ownerSigningKeys.publicKeyPem,
        recipientPrivateKeyPem: recipientExchangeKeys.privateKeyPem,
      }),
    /Ed25519 signature verification failed/
  );
});

test("PK-03: Verifikasi dengan kunci publik penandatangan (Owner) yang salah ditolak", async () => {
  const realOwnerKeys = generateSigningKeyPair();
  const untrustedSignerKeys = generateSigningKeyPair();
  const recipientExchangeKeys = generateKeyExchangeKeyPair();

  const bundle = await createSignedVaultReleaseBundle({
    vaultId: "v-1",
    recipientPublicKeyPem: recipientExchangeKeys.publicKeyPem,
    ownerSigningKeys: realOwnerKeys,
  });
  assert.ok(bundle);

  assert.throws(
    () =>
      verifyAndOpenReleaseBundle({
        bundle,
        trustedSignerPublicKeyPem: untrustedSignerKeys.publicKeyPem,
        recipientPrivateKeyPem: recipientExchangeKeys.privateKeyPem,
      }),
    /Ed25519 signature verification failed/
  );
});

test("PK-04: Penerima tidak berhak (wrong X25519 private key) gagal membuka DEK terbungkus", async () => {
  const ownerSigningKeys = generateSigningKeyPair();
  const legitimateRecipient = generateKeyExchangeKeyPair();
  const attackerRecipient = generateKeyExchangeKeyPair();

  const bundle = await createSignedVaultReleaseBundle({
    vaultId: "v-1",
    recipientPublicKeyPem: legitimateRecipient.publicKeyPem,
    ownerSigningKeys,
  });
  assert.ok(bundle);

  assert.throws(() =>
    verifyAndOpenReleaseBundle({
      bundle,
      trustedSignerPublicKeyPem: ownerSigningKeys.publicKeyPem,
      recipientPrivateKeyPem: attackerRecipient.privateKeyPem,
    })
  );
});

test("PK-05: Serangan Context Transplant (membuka paket v-1 sebagai v-2) ditolak", async () => {
  const ownerSigningKeys = generateSigningKeyPair();
  const recipientExchangeKeys = generateKeyExchangeKeyPair();

  const bundle = await createSignedVaultReleaseBundle({
    vaultId: "v-1",
    recipientPublicKeyPem: recipientExchangeKeys.publicKeyPem,
    ownerSigningKeys,
  });
  assert.ok(bundle);

  assert.throws(
    () =>
      verifyAndOpenReleaseBundle({
        bundle,
        trustedSignerPublicKeyPem: ownerSigningKeys.publicKeyPem,
        recipientPrivateKeyPem: recipientExchangeKeys.privateKeyPem,
        expectedVaultId: "v-2",
      }),
    /Vault context mismatch/
  );
});

test("PK-06: Endpoint REST API POST /api/v1/vaults/[id]/release-package (200 valid, 422 key salah, 404 tidak ada)", async () => {
  const ownerToken = createSessionToken({
    userId: "user-owner-1",
    name: "Ilham Ramadhan",
    email: "owner@example.test",
    role: "OWNER",
  });
  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${ownerToken}`,
  };
  const recipientExchangeKeys = generateKeyExchangeKeyPair();
  const wrongAlgoKeys = generateSigningKeyPair(); // Ed25519 alih-alih X25519 -> harus ditolak 422

  // 6a. Valid request -> 200 OK + dapat diverifikasi & dibuka oleh recipient
  const resOk = await postReleasePackage(
    new NextRequest("http://localhost:3000/api/v1/vaults/v-1/release-package", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        recipientPublicKeyPem: recipientExchangeKeys.publicKeyPem,
      }),
    }),
    { params: Promise.resolve({ id: "v-1" }) }
  );
  assert.equal(resOk.status, 200);
  const bodyOk = (await resOk.json()) as { data: SignedVaultReleaseBundle };
  const opened = verifyAndOpenReleaseBundle({
    bundle: bodyOk.data,
    trustedSignerPublicKeyPem: bodyOk.data.signerPublicKeyPem,
    recipientPrivateKeyPem: recipientExchangeKeys.privateKeyPem,
    expectedVaultId: "v-1",
  });
  assert.equal(opened.vaultId, "v-1");

  // 6b. Wrong key type (Ed25519 dikirim ke slot X25519) -> 422 Problem Details
  const resInvalidKey = await postReleasePackage(
    new NextRequest("http://localhost:3000/api/v1/vaults/v-1/release-package", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        recipientPublicKeyPem: wrongAlgoKeys.publicKeyPem,
      }),
    }),
    { params: Promise.resolve({ id: "v-1" }) }
  );
  assert.equal(resInvalidKey.status, 422);
  assert.match(resInvalidKey.headers.get("Content-Type") ?? "", /application\/problem\+json/);

  // 6c. Non-existent vault v-999 -> 404 Problem Details
  const resNotFound = await postReleasePackage(
    new NextRequest("http://localhost:3000/api/v1/vaults/v-999/release-package", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        recipientPublicKeyPem: recipientExchangeKeys.publicKeyPem,
      }),
    }),
    { params: Promise.resolve({ id: "v-999" }) }
  );
  assert.equal(resNotFound.status, 404);
});
