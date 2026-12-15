import { prisma } from "@/lib/prisma";
import {
  buildVaultAAD,
  decrypt,
  decryptVaultField,
  deserializeEncryptedPayload,
  encrypt,
  generateKey,
  isEncryptedPayload,
  serializeEncryptedPayload,
} from "@/crypto/aes-gcm";
import {
  computePublicKeyId,
  signPayloadEd25519,
  unwrapVaultKeyAsRecipient,
  verifyPayloadEd25519,
  wrapVaultKeyForRecipient,
  type PublicKeyPairPem,
  type WrappedVaultKeyPackage,
} from "@/crypto/public-key";
import {
  defaultKeyManager,
  type EnvelopeKeyManager,
} from "@/crypto/key-manager";
import { logSecurityEvent } from "@/lib/security-logger";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface VaultReleasePayload {
  vaultId: string;
  vaultName: string;
  description: string;
  encryptionStatus: string;
  recipient: {
    id: string;
    name: string;
    role: string;
    email: string;
  };
  files: {
    id: string;
    name: string;
    size: string;
    cipher: string;
  }[];
  releasedAt: string;
}

export interface SignedReleaseEnvelope {
  version: "lastkey-release-v1";
  vaultId: string;
  recipientId: string;
  recipientEmail: string;
  recipientKeyId: string;
  signerKeyId: string;
  issuedAt: string;
  wrappedKey: WrappedVaultKeyPackage;
  encryptedPayload: string;
}

export interface SignedVaultReleaseBundle {
  envelope: SignedReleaseEnvelope;
  signatureAlgorithm: "Ed25519";
  signatureBase64: string;
  signerPublicKeyPem: string;
}

/**
 * Serialisasi kanonik deterministik untuk penandatanganan & verifikasi Ed25519.
 */
export function canonicalizeReleaseEnvelope(envelope: SignedReleaseEnvelope): string {
  return JSON.stringify({
    version: envelope.version,
    vaultId: envelope.vaultId,
    recipientId: envelope.recipientId,
    recipientEmail: envelope.recipientEmail,
    recipientKeyId: envelope.recipientKeyId,
    signerKeyId: envelope.signerKeyId,
    issuedAt: envelope.issuedAt,
    wrappedKey: {
      algorithm: envelope.wrappedKey.algorithm,
      ephemeralPublicKeyPem: envelope.wrappedKey.ephemeralPublicKeyPem,
      saltBase64: envelope.wrappedKey.saltBase64,
      wrappedDekPayload: envelope.wrappedKey.wrappedDekPayload,
    },
    encryptedPayload: envelope.encryptedPayload,
  });
}

export function getOrCreateAuthoritySigningKeys(
  keyManager: EnvelopeKeyManager = defaultKeyManager
): PublicKeyPairPem {
  return keyManager.getOrCreateActiveSigningKey();
}

/**
 * Alur Utama LastKey — Membangun Signed & Asymmetrically Wrapped Release Bundle:
 * 1. Validasi siklus hidup kunci: tolak kunci penandatangan atau kunci penerima yang telah dicabut (`REVOKED`).
 * 2. Daftarkan fingerprint SHA-256 SPKI (`kid`) kunci publik penerima ke Trusted Key Registry.
 * 3. Baca Vault + Recipient + VaultFile dari PostgreSQL dan dekripsi description (AES-256-GCM + AAD).
 * 4. Bangkitkan per-release DEK 256-bit (CSPRNG).
 * 5. Enkripsi payload release menggunakan DEK + AES-256-GCM + AAD kontekstual release.
 * 6. Bungkus DEK dengan X25519 Ephemeral-Static ECDH + HKDF-SHA256 ke recipientPublicKeyPem.
 * 7. Tandatangani amplop kanonik menggunakan Ed25519 Private Key otoritas/pemilik.
 * 8. Zeroize DEK plaintext dari memori RAM.
 */
export async function createSignedVaultReleaseBundle(input: {
  vaultId: string;
  recipientPublicKeyPem: string;
  ownerSigningKeys?: PublicKeyPairPem;
  keyManager?: EnvelopeKeyManager;
}): Promise<SignedVaultReleaseBundle | null> {
  const manager = input.keyManager ?? defaultKeyManager;
  const recipientKeyId = computePublicKeyId(input.recipientPublicKeyPem);

  if (manager.isKeyRevoked(recipientKeyId)) {
    throw new Error(
      `Recipient public key '${recipientKeyId}' has been REVOKED due to compromise and cannot receive release bundles.`
    );
  }

  const signingKeys = input.ownerSigningKeys ?? getOrCreateAuthoritySigningKeys(manager);
  manager.assertPublicKeyAuthenticAndUnrevoked(
    signingKeys.keyId,
    signingKeys.publicKeyPem
  );

  const vault = await prisma.vault.findUnique({
    where: { id: input.vaultId },
    include: {
      recipient: true,
      files: { orderBy: { createdAt: "asc" } },
    },
  });

  if (!vault) {
    return null;
  }

  if (!vault.recipient) {
    throw new Error(`Vault '${vault.id}' belum memiliki Emergency Recipient yang ditugaskan.`);
  }

  // Pin fingerprint kunci publik X25519 Recipient ke Trusted Key Registry
  manager.registerTrustedPublicKey({
    publicKeyPem: input.recipientPublicKeyPem,
    algorithm: "X25519",
    creator: vault.recipient.email,
    holder: vault.recipient.name,
    purpose: "RECIPIENT_KEY_EXCHANGE",
  });

  if (input.ownerSigningKeys) {
    manager.registerTrustedPublicKey({
      publicKeyPem: signingKeys.publicKeyPem,
      algorithm: "Ed25519",
      creator: "Vault Owner / Release Authority",
      holder: "LastKey Backend Server",
      purpose: "RELEASE_SIGNING",
    });
  }

  let plainDescription = vault.description ?? "";
  if (plainDescription && isEncryptedPayload(plainDescription)) {
    plainDescription = decryptVaultField(plainDescription, vault.id, "description");
  }

  const issuedAt = new Date().toISOString();
  const releasePayload: VaultReleasePayload = {
    vaultId: vault.id,
    vaultName: vault.name,
    description: plainDescription,
    encryptionStatus: vault.encryptionStatus,
    recipient: {
      id: vault.recipient.id,
      name: vault.recipient.name,
      role: vault.recipient.role,
      email: vault.recipient.email,
    },
    files: vault.files.map((f) => ({
      id: f.id,
      name: f.name,
      size: f.size,
      cipher: f.cipher,
    })),
    releasedAt: issuedAt,
  };

  const contextInfo = `vault:${vault.id}:recipient:${vault.recipient.id}`;
  const releaseAad = buildVaultAAD(vault.id, `release:${vault.recipient.id}`);
  const dek = generateKey();

  try {
    // Enkripsi payload release dengan DEK + AES-256-GCM + AAD
    const encryptedPayloadData = encrypt(
      textEncoder.encode(JSON.stringify(releasePayload)),
      dek,
      releaseAad
    );
    const encryptedPayload = serializeEncryptedPayload(encryptedPayloadData);

    // Bungkus DEK secara asimetris untuk kunci publik X25519 milik Recipient
    const wrappedKey = wrapVaultKeyForRecipient(
      dek,
      input.recipientPublicKeyPem,
      contextInfo
    );

    const envelope: SignedReleaseEnvelope = {
      version: "lastkey-release-v1",
      vaultId: vault.id,
      recipientId: vault.recipient.id,
      recipientEmail: vault.recipient.email,
      recipientKeyId,
      signerKeyId: signingKeys.keyId,
      issuedAt,
      wrappedKey,
      encryptedPayload,
    };

    const canonical = canonicalizeReleaseEnvelope(envelope);
    const signatureBase64 = signPayloadEd25519(canonical, signingKeys.privateKeyPem);

    logSecurityEvent({
      event: "vault.release.packaged",
      severity: "INFO",
      outcome: "SUCCESS",
      actor: "lastkey-release-authority",
      ip: "server",
      resource: `vault:${vault.id}`,
      riskId: "R02",
      details: {
        recipientId: vault.recipient.id,
        signerKeyId: signingKeys.keyId,
        recipientKeyId: envelope.recipientKeyId,
      },
    });

    return {
      envelope,
      signatureAlgorithm: "Ed25519",
      signatureBase64,
      signerPublicKeyPem: signingKeys.publicKeyPem,
    };
  } finally {
    // Zeroize DEK plaintext dari RAM segera setelah dibungkus
    dek.fill(0);
  }
}

/**
 * Sisi Emergency Recipient — Memverifikasi Status Pencabutan Kunci, Tanda Tangan Ed25519,
 * Fingerprint `kid`, lalu Membuka Paket Release:
 * 1. Periksa Key Revocation Registry terhadap signerKeyId, trustedSignerKid, dan recipientKeyId (fail-closed).
 * 2. Verifikasi tanda tangan Ed25519 atas amplop kanonik (Verify-then-Decrypt).
 * 3. Verifikasi kesesuaian fingerprint SHA-256 SPKI (`kid`) terhadap Trusted Key Registry.
 * 4. Validasi expectedVaultId (jika diberikan) untuk mencegah context transplant.
 * 5. Unwrap DEK menggunakan X25519 Private Key milik Recipient.
 * 6. Dekripsi payload Vault menggunakan DEK + AES-256-GCM + AAD dan zeroize DEK.
 */
export function verifyAndOpenReleaseBundle(input: {
  bundle: SignedVaultReleaseBundle;
  trustedSignerPublicKeyPem: string;
  recipientPrivateKeyPem: string;
  expectedVaultId?: string;
  keyManager?: EnvelopeKeyManager;
}): VaultReleasePayload {
  const {
    bundle,
    trustedSignerPublicKeyPem,
    recipientPrivateKeyPem,
    expectedVaultId,
  } = input;
  const manager = input.keyManager ?? defaultKeyManager;

  // 1. Pemeriksaan daftar pencabutan kunci kompromi (Key Compromise Revocation Check — Fail-Closed)
  const trustedSignerKid = computePublicKeyId(trustedSignerPublicKeyPem);
  if (manager.isKeyRevoked(bundle.envelope.signerKeyId)) {
    throw new Error(
      `Signer key '${bundle.envelope.signerKeyId}' has been REVOKED due to compromise.`
    );
  }
  if (manager.isKeyRevoked(trustedSignerKid)) {
    throw new Error(
      `Trusted signer key '${trustedSignerKid}' has been REVOKED due to compromise.`
    );
  }
  if (manager.isKeyRevoked(bundle.envelope.recipientKeyId)) {
    throw new Error(
      `Recipient key '${bundle.envelope.recipientKeyId}' has been REVOKED due to compromise.`
    );
  }

  // 2. Verifikasi tanda tangan digital Ed25519 terlebih dahulu (Verify-then-Decrypt)
  const canonical = canonicalizeReleaseEnvelope(bundle.envelope);
  const isSignatureValid = verifyPayloadEd25519(
    canonical,
    bundle.signatureBase64,
    trustedSignerPublicKeyPem
  );

  if (!isSignatureValid) {
    throw new Error(
      "Ed25519 signature verification failed: bundle tampered or untrusted signer."
    );
  }

  // 3. Verifikasi kesesuaian fingerprint SHA-256 SPKI (`kid`) dan entri Trusted Key Registry
  manager.assertPublicKeyAuthenticAndUnrevoked(
    bundle.envelope.signerKeyId,
    trustedSignerPublicKeyPem
  );

  // 4. Validasi konteks Vault ID bila ditentukan pemanggil
  const vaultId = expectedVaultId ?? bundle.envelope.vaultId;
  if (vaultId !== bundle.envelope.vaultId) {
    throw new Error(
      `Vault context mismatch: expected '${vaultId}', got '${bundle.envelope.vaultId}'.`
    );
  }

  // 5. Unwrap DEK menggunakan X25519 Private Key Recipient
  const contextInfo = `vault:${vaultId}:recipient:${bundle.envelope.recipientId}`;
  const dek = unwrapVaultKeyAsRecipient(
    bundle.envelope.wrappedKey,
    recipientPrivateKeyPem,
    contextInfo
  );

  try {
    // 6. Dekripsi payload Vault dengan verifikasi tag GCM & AAD
    const releaseAad = buildVaultAAD(vaultId, `release:${bundle.envelope.recipientId}`);
    const encryptedData = deserializeEncryptedPayload(bundle.envelope.encryptedPayload);
    const plaintextBytes = decrypt(encryptedData, dek, releaseAad);
    return JSON.parse(textDecoder.decode(plaintextBytes)) as VaultReleasePayload;
  } finally {
    dek.fill(0);
  }
}
