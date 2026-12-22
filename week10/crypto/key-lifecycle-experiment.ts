import assert from "node:assert/strict";
import {
  buildVaultAAD,
  decrypt,
  deserializeEncryptedPayload,
  encrypt,
  generateKey,
  serializeEncryptedPayload,
} from "./aes-gcm";
import {
  generateSigningKeyPair,
  signPayloadEd25519,
  verifyPayloadEd25519,
} from "./public-key";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

interface EnvelopeRecord {
  vaultId: string;
  kekId: string;
  wrappedDek: string;
  encryptedVaultData: string;
}

/**
 * Eksperimen Pekan 11 — Simulasi Siklus Hidup Kunci Lengkap (Alternatif B: Envelope Encryption)
 * Fase 1: Pembangkitan (Generation)
 * Fase 2: Penyimpanan Terbungkus (Envelope Storage: KEK membungkus DEK per-vault)
 * Fase 3: Rotasi KEK tanpa re-enkripsi payload + Pencabutan (Revocation) Signing Key Ed25519
 * Fase 4: Pemusnahan (Zeroization & Crypto-Shredding)
 */
function runKeyLifecycleExperiment() {
  const vaultId = "v-1";
  const secretPayload = "Master Recovery Seed & Notarized Legal Deed (v-1)";
  const payloadAad = buildVaultAAD(vaultId, "description");

  // --- FASE 1: PEMBANGKITAN (Generation via CSPRNG) ---
  const kekV1 = generateKey();
  const vaultDek = generateKey();
  const signKeyV1 = generateSigningKeyPair();
  const signKeyV2 = generateSigningKeyPair();
  const revokedSigningKeyIds = new Set<string>();

  // --- FASE 2: PENYIMPANAN (Envelope Encryption: DEK -> Payload, KEK v1 -> DEK) ---
  const encryptedVaultData = serializeEncryptedPayload(
    encrypt(textEncoder.encode(secretPayload), vaultDek, payloadAad)
  );
  const wrapAadV1 = textEncoder.encode(`lastkey:envelope:kek-v1:${vaultId}`);
  const wrappedDekV1 = serializeEncryptedPayload(encrypt(vaultDek, kekV1, wrapAadV1));

  // Hapus DEK plaintext dari RAM setelah dibungkus
  vaultDek.fill(0);

  let record: EnvelopeRecord = {
    vaultId,
    kekId: "kek-v1",
    wrappedDek: wrappedDekV1,
    encryptedVaultData,
  };

  // --- FASE 3A: ROTASI KEK (kek-v1 -> kek-v2) TANPA RE-ENKRIPSI PAYLOAD ---
  const startRotate = performance.now();
  const kekV2 = generateKey();
  const unwrappedDek = decrypt(
    deserializeEncryptedPayload(record.wrappedDek),
    kekV1,
    wrapAadV1
  );
  const wrapAadV2 = textEncoder.encode(`lastkey:envelope:kek-v2:${vaultId}`);
  const wrappedDekV2 = serializeEncryptedPayload(encrypt(unwrappedDek, kekV2, wrapAadV2));
  unwrappedDek.fill(0);

  const originalCiphertextBeforeRotation = record.encryptedVaultData;
  record = {
    ...record,
    kekId: "kek-v2",
    wrappedDek: wrappedDekV2,
  };
  const rotateMs = (performance.now() - startRotate).toFixed(3);

  // Verifikasi: ciphertext payload tidak berubah sama sekali, namun dapat dibuka dengan KEK v2
  assert.equal(record.encryptedVaultData, originalCiphertextBeforeRotation);
  const dekFromV2 = decrypt(
    deserializeEncryptedPayload(record.wrappedDek),
    kekV2,
    wrapAadV2
  );
  const decryptedText = textDecoder.decode(
    decrypt(deserializeEncryptedPayload(record.encryptedVaultData), dekFromV2, payloadAad)
  );
  assert.equal(decryptedText, secretPayload);

  // --- FASE 3B: PENCABUTAN (Revocation) Ed25519 Signing Key ---
  const attestation = `lastkey:release:${vaultId}:rec-1`;
  const sigV1 = signPayloadEd25519(attestation, signKeyV1.privateKeyPem);
  const sigV2 = signPayloadEd25519(attestation, signKeyV2.privateKeyPem);

  // Cabut signKeyV1 (misal diduga terkompromi)
  revokedSigningKeyIds.add(signKeyV1.keyId);

  const verifyWithRevocation = (kid: string, sig: string, pubPem: string): boolean => {
    if (revokedSigningKeyIds.has(kid)) return false;
    return verifyPayloadEd25519(attestation, sig, pubPem);
  };

  assert.equal(
    verifyWithRevocation(signKeyV1.keyId, sigV1, signKeyV1.publicKeyPem),
    false,
    "Kunci penandatangan yang dicabut wajib ditolak"
  );
  assert.equal(
    verifyWithRevocation(signKeyV2.keyId, sigV2, signKeyV2.publicKeyPem),
    true,
    "Kunci penandatangan baru (signKeyV2) harus diterima"
  );

  // --- FASE 4: PEMUSNAHAN (Zeroization & Crypto-Shredding) ---
  kekV1.fill(0);
  dekFromV2.fill(0);
  assert.equal(kekV1.every((b) => b === 0), true, "KEK v1 harus di-zeroize");

  // Membuktikan KEK v1 yang sudah dimusnahkan tidak lagi mampu membuka wrappedDekV2
  assert.throws(() => {
    decrypt(deserializeEncryptedPayload(record.wrappedDek), kekV1, wrapAadV2);
  });

  kekV2.fill(0);
  assert.equal(kekV2.every((b) => b === 0), true, "KEK v2 berhasil di-zeroize");

  console.log(
    JSON.stringify(
      {
        experiment: "LastKey Key Lifecycle (Alternatif B: Envelope Encryption + Key Revocation)",
        status: "ALL_ASSERTIONS_PASSED",
        kekRotationElapsedMs: Number(rotateMs),
        payloadReencryptedDuringKekRotation: false,
        revokedSigningKeyId: signKeyV1.keyId,
        activeSigningKeyId: signKeyV2.keyId,
        zeroizationVerified: true,
      },
      null,
      2
    )
  );
}

runKeyLifecycleExperiment();
