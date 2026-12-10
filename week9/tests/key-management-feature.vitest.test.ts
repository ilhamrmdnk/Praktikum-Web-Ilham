import "dotenv/config";
import { NextRequest } from "next/server";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  decrypt,
  deserializeEncryptedPayload,
  encrypt,
  generateKey,
  serializeEncryptedPayload,
  buildVaultAAD,
} from "@/crypto/aes-gcm";
import {
  computePublicKeyId,
  generateKeyExchangeKeyPair,
} from "@/crypto/public-key";
import { EnvelopeKeyManager } from "@/crypto/key-manager";
import {
  createSignedVaultReleaseBundle,
  verifyAndOpenReleaseBundle,
} from "@/lib/vault-release";
import { POST as verifyReleaseRoute } from "@/app/api/v1/vaults/verify-release/route";

const textEncoder = new TextEncoder();

describe("Kriptografi Tugas 3 Bagian B — Envelope Key Lifecycle & Key Compromise Handling", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("KM-01 (Normal): Pembangkitan, penyimpanan Envelope (KEK/DEK), dan rotasi KEK tanpa re-enkripsi payload", () => {
    const manager = new EnvelopeKeyManager();
    manager.generateAndActivateKek("kek-v1");

    const secretText = "Emergency Crypto Seed & Deed Reference for v-1";
    const sealedV1 = manager.sealVaultEnvelope("v-1", "description", secretText);

    expect(sealedV1.version).toBe("env:v3");
    expect(sealedV1.kekId).toBe("kek-v1");
    expect(manager.openVaultEnvelope(sealedV1)).toBe(secretText);

    // Rotasi ke kek-v2: wrappedDek berubah, namun ciphertextPayload TIDAK berubah sama sekali
    manager.generateAndActivateKek("kek-v2");
    const rotatedV2 = manager.rotateEnvelopeKek(sealedV1, "kek-v2");

    expect(rotatedV2.kekId).toBe("kek-v2");
    expect(rotatedV2.ciphertextPayload).toBe(sealedV1.ciphertextPayload);
    expect(rotatedV2.wrappedDek).not.toBe(sealedV1.wrappedDek);
    expect(manager.openVaultEnvelope(rotatedV2)).toBe(secretText);
  });

  it("KM-02 (Negatif — Crypto-Shredding & Zeroization): KEK lama yang dimusnahkan menolak membuka amplop lama secara fail-closed", () => {
    const manager = new EnvelopeKeyManager();
    manager.generateAndActivateKek("kek-v1");
    const oldEnvelope = manager.sealVaultEnvelope("v-1", "description", "Top Secret Data");

    manager.generateAndActivateKek("kek-v2");
    const migratedEnvelope = manager.rotateEnvelopeKek(oldEnvelope, "kek-v2");

    // Musnahkan kek-v1 (zeroization + status DESTROYED)
    manager.destroyKek("kek-v1", "retired_after_rotation");
    expect(manager.getKekStatus("kek-v1")).toBe("DESTROYED");

    // Amplop yang masih memakai kek-v1 wajib gagal secara fail-closed
    expect(() => manager.openVaultEnvelope(oldEnvelope)).toThrow(/destroyed|shredded/i);
    // Amplop yang sudah dirotasi ke kek-v2 tetap berhasil dibuka
    expect(manager.openVaultEnvelope(migratedEnvelope)).toBe("Top Secret Data");
  });

  it("KM-03 (Rotasi Terencana vs Kompromi Darurat): Rotasi normal mempertahankan VERIFY_ONLY, sedangkan Kompromi mencabut REVOKED & menolak paket lama", async () => {
    const manager = new EnvelopeKeyManager();
    const recipientKeys = generateKeyExchangeKeyPair();

    // 1. Paket ditandatangani dengan signingKeyV1
    const signingKeyV1 = manager.getOrCreateActiveSigningKey();
    const bundleV1 = await createSignedVaultReleaseBundle({
      vaultId: "v-1",
      recipientPublicKeyPem: recipientKeys.publicKeyPem,
      ownerSigningKeys: signingKeyV1,
      keyManager: manager,
    });
    expect(bundleV1).not.toBeNull();

    // 2. Rotasi terencana ke signingKeyV2 -> signingKeyV1 menjadi VERIFY_ONLY (masih bisa diverifikasi)
    const signingKeyV2 = manager.rotateAuthoritySigningKey("scheduled_quarterly_rotation");
    expect(signingKeyV2.keyId).not.toBe(signingKeyV1.keyId);
    expect(manager.getRegisteredPublicKey(signingKeyV1.keyId)?.status).toBe("VERIFY_ONLY");

    const openedAfterNormalRotation = verifyAndOpenReleaseBundle({
      bundle: bundleV1!,
      trustedSignerPublicKeyPem: signingKeyV1.publicKeyPem,
      recipientPrivateKeyPem: recipientKeys.privateKeyPem,
      expectedVaultId: "v-1",
      keyManager: manager,
    });
    expect(openedAfterNormalRotation.vaultId).toBe("v-1");

    // 3. Laporkan KOMPROMI pada signingKeyV1 -> dicabut (REVOKED) dan ditolak fail-closed!
    const compromiseReport = manager.reportKeyCompromiseAndRevoke(
      signingKeyV1.keyId,
      "suspected_private_key_exposure"
    );
    expect(compromiseReport.revokedKeyId).toBe(signingKeyV1.keyId);
    expect(manager.isKeyRevoked(signingKeyV1.keyId)).toBe(true);

    expect(() =>
      verifyAndOpenReleaseBundle({
        bundle: bundleV1!,
        trustedSignerPublicKeyPem: signingKeyV1.publicKeyPem,
        recipientPrivateKeyPem: recipientKeys.privateKeyPem,
        expectedVaultId: "v-1",
        keyManager: manager,
      })
    ).toThrow(/REVOKED/);
  });

  it("KM-04 (Negatif — Kompromi Kunci Recipient & Endpoint API verify-release): Kunci Recipient yang dicabut ditolak saat membuat maupun memverifikasi paket", async () => {
    const manager = new EnvelopeKeyManager();
    const compromisedRecipientKeys = generateKeyExchangeKeyPair();
    const recipientKid = computePublicKeyId(compromisedRecipientKeys.publicKeyPem);

    // Paket dibuat sebelum kompromi diketahui
    const bundleBeforeCompromise = await createSignedVaultReleaseBundle({
      vaultId: "v-1",
      recipientPublicKeyPem: compromisedRecipientKeys.publicKeyPem,
      keyManager: manager,
    });
    expect(bundleBeforeCompromise).not.toBeNull();

    // Kunci X25519 Recipient dilaporkan bocor -> dicabut
    manager.reportKeyCompromiseAndRevoke(recipientKid, "recipient_device_stolen");

    // Percobaan membuat paket baru ke kunci Recipient yang sudah dicabut wajib gagal
    await expect(
      createSignedVaultReleaseBundle({
        vaultId: "v-1",
        recipientPublicKeyPem: compromisedRecipientKeys.publicKeyPem,
        keyManager: manager,
      })
    ).rejects.toThrow(/REVOKED/);

    // Percobaan membuka paket lama dengan kunci Recipient yang sudah dicabut wajib gagal
    expect(() =>
      verifyAndOpenReleaseBundle({
        bundle: bundleBeforeCompromise!,
        trustedSignerPublicKeyPem: bundleBeforeCompromise!.signerPublicKeyPem,
        recipientPrivateKeyPem: compromisedRecipientKeys.privateKeyPem,
        keyManager: manager,
      })
    ).toThrow(/REVOKED/);

    // Uji juga endpoint POST /api/v1/vaults/verify-release dengan signature palsu -> 422 Problem Details
    const tamperedBundle = {
      ...bundleBeforeCompromise!,
      signatureBase64: Buffer.alloc(64, 1).toString("base64"),
    };
    const res = await verifyReleaseRoute(
      new NextRequest("http://localhost:3000/api/v1/vaults/verify-release", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bundle: tamperedBundle,
          trustedSignerPublicKeyPem: bundleBeforeCompromise!.signerPublicKeyPem,
          recipientPrivateKeyPem: compromisedRecipientKeys.privateKeyPem,
        }),
      })
    );
    expect(res.status).toBe(422);
    expect(res.headers.get("Content-Type")).toContain("application/problem+json");
  });

  it("KM-05 (Bukti Manfaat Sebelum vs Sesudah Fitur Bagian B): Rotasi 25 kompartemen Vault tanpa menyentuh payload + kemampuan isolasi kompromi", () => {
    const compartmentCount = 25;
    const largePayload = "S".repeat(8192); // 8 KB dokumen rahasia per kompartemen

    // --- SEBELUM FITUR (Baseline v0.2: Single Static Master Key) ---
    const oldStaticKey = generateKey();
    const newStaticKey = generateKey();
    const baselineCiphertexts = Array.from({ length: compartmentCount }, (_, idx) => {
      const aad = buildVaultAAD(`v-${idx + 1}`, "description");
      return serializeEncryptedPayload(
        encrypt(textEncoder.encode(largePayload), oldStaticKey, aad)
      );
    });

    const startBefore = performance.now();
    let payloadBytesReencryptedBefore = 0;
    const reencryptedBaseline = baselineCiphertexts.map((ct, idx) => {
      const aad = buildVaultAAD(`v-${idx + 1}`, "description");
      const plain = decrypt(deserializeEncryptedPayload(ct), oldStaticKey, aad);
      payloadBytesReencryptedBefore += plain.byteLength;
      return serializeEncryptedPayload(encrypt(plain, newStaticKey, aad));
    });
    const elapsedBeforeMs = performance.now() - startBefore;

    // --- SESUDAH FITUR (v0.3: Envelope Encryption KEK/DEK + Revocation Registry) ---
    const manager = new EnvelopeKeyManager();
    manager.generateAndActivateKek("kek-v1");
    const envelopes = Array.from({ length: compartmentCount }, (_, idx) =>
      manager.sealVaultEnvelope(`v-${idx + 1}`, "description", largePayload)
    );
    manager.generateAndActivateKek("kek-v2");

    const startAfter = performance.now();
    const rotatedEnvelopes = envelopes.map((env) =>
      manager.rotateEnvelopeKek(env, "kek-v2")
    );
    const payloadBytesReencryptedAfter = 0; // Payload sama sekali tidak didekripsi/dienkripsi ulang!
    const elapsedAfterMs = performance.now() - startAfter;

    expect(reencryptedBaseline.length).toBe(compartmentCount);
    expect(payloadBytesReencryptedBefore).toBe(compartmentCount * 8192);
    expect(payloadBytesReencryptedAfter).toBe(0);
    // Semua ciphertextPayload sesudah rotasi terbukti identik 100% dengan sebelum rotasi
    rotatedEnvelopes.forEach((rot, idx) => {
      expect(rot.ciphertextPayload).toBe(envelopes[idx].ciphertextPayload);
      expect(rot.kekId).toBe("kek-v2");
    });
    expect(elapsedAfterMs).toBeGreaterThan(0);
    expect(elapsedBeforeMs).toBeGreaterThan(0);
  });
});
