import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKey } from "./aes-gcm";
import {
  generateKeyExchangeKeyPair,
  generateSigningKeyPair,
  signPayloadEd25519,
  unwrapVaultKeyAsRecipient,
  verifyPayloadEd25519,
  wrapVaultKeyForRecipient,
} from "./public-key";

test("1. Ed25519: menandatangani dan memverifikasi attestation Dead Man's Switch berhasil", () => {
  const ownerSigningKeys = generateSigningKeyPair();
  const payload = JSON.stringify({
    vaultId: "v-1",
    recipientId: "rec-1",
    action: "EMERGENCY_RELEASE",
    issuedAt: "2026-12-09T19:30:00.000Z",
  });

  const signature = signPayloadEd25519(payload, ownerSigningKeys.privateKeyPem);
  const valid = verifyPayloadEd25519(payload, signature, ownerSigningKeys.publicKeyPem);

  assert.equal(valid, true);
  assert.equal(ownerSigningKeys.keyId.length, 16);
});

test("2. Ed25519: modifikasi 1 karakter pada payload menyebabkan verifikasi tanda tangan gagal", () => {
  const ownerSigningKeys = generateSigningKeyPair();
  const originalPayload = "lastkey:release:v-1:rec-1";
  const tamperedPayload = "lastkey:release:v-1:rec-9";

  const signature = signPayloadEd25519(originalPayload, ownerSigningKeys.privateKeyPem);
  assert.equal(verifyPayloadEd25519(tamperedPayload, signature, ownerSigningKeys.publicKeyPem), false);
});

test("3. Ed25519: verifikasi menggunakan kunci publik penandatangan yang salah gagal", () => {
  const owner1 = generateSigningKeyPair();
  const attacker = generateSigningKeyPair();
  const payload = "lastkey:release:v-1:rec-1";

  const signature = signPayloadEd25519(payload, owner1.privateKeyPem);
  assert.equal(verifyPayloadEd25519(payload, signature, attacker.publicKeyPem), false);
});

test("4. X25519 + HKDF-SHA256 + AES-256-GCM: wrap dan unwrap DEK Vault untuk Recipient berhasil", () => {
  const recipientKeys = generateKeyExchangeKeyPair();
  const originalDek = generateKey();
  const context = "vault:v-1:recipient:rec-1";

  const wrapped = wrapVaultKeyForRecipient(originalDek, recipientKeys.publicKeyPem, context);
  const unwrappedDek = unwrapVaultKeyAsRecipient(wrapped, recipientKeys.privateKeyPem, context);

  assert.deepEqual(unwrappedDek, originalDek);
});

test("5. X25519: penerima lain dengan private key berbeda gagal membuka DEK terbungkus", () => {
  const legitimateRecipient = generateKeyExchangeKeyPair();
  const unauthorizedUser = generateKeyExchangeKeyPair();
  const originalDek = generateKey();
  const context = "vault:v-1:recipient:rec-1";

  const wrapped = wrapVaultKeyForRecipient(originalDek, legitimateRecipient.publicKeyPem, context);

  assert.throws(() => {
    unwrapVaultKeyAsRecipient(wrapped, unauthorizedUser.privateKeyPem, context);
  });
});

test("6. X25519: ketidakcocokan contextInfo (AAD) menyebabkan unwrap DEK ditolak (fail-closed)", () => {
  const recipientKeys = generateKeyExchangeKeyPair();
  const originalDek = generateKey();

  const wrapped = wrapVaultKeyForRecipient(
    originalDek,
    recipientKeys.publicKeyPem,
    "vault:v-1:recipient:rec-1"
  );

  assert.throws(() => {
    unwrapVaultKeyAsRecipient(
      wrapped,
      recipientKeys.privateKeyPem,
      "vault:v-2:recipient:rec-1"
    );
  });
});
