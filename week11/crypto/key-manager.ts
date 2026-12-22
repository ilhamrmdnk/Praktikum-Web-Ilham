import {
  buildVaultAAD,
  decrypt,
  deserializeEncryptedPayload,
  encrypt,
  generateKey,
  getServerEncryptionKey,
  KEY_LENGTH,
  serializeEncryptedPayload,
} from "./aes-gcm";
import {
  computePublicKeyId,
  generateSigningKeyPair,
  type PublicKeyPairPem,
} from "./public-key";
import { logSecurityEvent } from "@/lib/security-logger";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export type AsymmetricKeyStatus = "ACTIVE" | "VERIFY_ONLY" | "REVOKED";
export type KekStatus = "ACTIVE" | "RETIRED" | "DESTROYED";

export interface TrustedPublicKeyRecord {
  keyId: string;
  algorithm: "Ed25519" | "X25519";
  publicKeyPem: string;
  creator: string;
  holder: string;
  purpose: "RELEASE_SIGNING" | "RECIPIENT_KEY_EXCHANGE";
  status: AsymmetricKeyStatus;
  createdAt: string;
  revokedAt?: string;
  revocationReason?: string;
}

export interface EnvelopeSealedRecord {
  version: "env:v3";
  vaultId: string;
  field: string;
  kekId: string;
  wrappedDek: string;
  ciphertextPayload: string;
}

interface KekEntry {
  kekId: string;
  keyBytes: Uint8Array;
  status: KekStatus;
  createdAt: string;
  destroyedAt?: string;
}

export function buildEnvelopeWrapAAD(
  kekId: string,
  vaultId: string,
  field: string
): Uint8Array {
  return textEncoder.encode(`lastkey:v3:envelope:${kekId}:${vaultId}:${field}`);
}

/**
 * EnvelopeKeyManager — Pengelola Siklus Hidup Kunci Terintegrasi LastKey v0.3
 * Mencakup:
 * 1. Pembangkitan & Penyimpanan KEK berversi (`kek-v1`, `kek-v2`, ...) dan Envelope Encryption DEK per-vault.
 * 2. Registri Keaslian Kunci Publik berbasis fingerprint SHA-256 SPKI (`kid`).
 * 3. Rotasi KEK tanpa re-enkripsi ciphertext payload & rotasi kunci penandatangan Ed25519.
 * 4. Penanganan Kompromi Kunci (Key Compromise Handling): pencabutan (`REVOKED`), rotasi darurat otomatis,
 *    zeroization memori RAM (`fill(0)`), crypto-shredding, dan penolakan fail-closed.
 */
export class EnvelopeKeyManager {
  private keks = new Map<string, KekEntry>();
  private activeKekId: string | null = null;

  private publicKeyRegistry = new Map<string, TrustedPublicKeyRecord>();
  private signingPrivateKeys = new Map<string, Buffer>();
  private activeSigningKeyId: string | null = null;
  private revokedKeyIds = new Map<string, { revokedAt: string; reason: string }>();

  /**
   * Memastikan minimal satu KEK aktif tersedia (membaca `LASTKEY_ENCRYPTION_KEY_BASE64` sebagai `kek-v1`
   * pada runtime aplikasi, atau membangkitkan CSPRNG jika belum ada pada instance terisolasi).
   */
  public ensureInitializedFromServerEnv(): string {
    if (this.activeKekId && this.keks.has(this.activeKekId)) {
      return this.activeKekId;
    }
    const serverMasterKek = getServerEncryptionKey();
    this.registerKek("kek-v1", serverMasterKek, true);
    return "kek-v1";
  }

  public registerKek(
    kekId: string,
    rawKeyBytes: Uint8Array,
    makeActive = true
  ): string {
    if (!kekId.trim()) {
      throw new Error("kekId must be a non-empty string.");
    }
    if (!(rawKeyBytes instanceof Uint8Array) || rawKeyBytes.length !== KEY_LENGTH) {
      throw new Error(`KEK '${kekId}' must be exactly ${KEY_LENGTH} bytes.`);
    }
    const copy = new Uint8Array(KEY_LENGTH);
    copy.set(rawKeyBytes);

    this.keks.set(kekId, {
      kekId,
      keyBytes: copy,
      status: makeActive ? "ACTIVE" : "RETIRED",
      createdAt: new Date().toISOString(),
    });

    if (makeActive) {
      if (this.activeKekId && this.activeKekId !== kekId) {
        const prev = this.keks.get(this.activeKekId);
        if (prev && prev.status === "ACTIVE") {
          prev.status = "RETIRED";
        }
      }
      this.activeKekId = kekId;
    }

    return kekId;
  }

  public generateAndActivateKek(kekId: string): string {
    const freshKek = generateKey();
    try {
      return this.registerKek(kekId, freshKek, true);
    } finally {
      freshKek.fill(0);
    }
  }

  public getActiveKekId(): string {
    return this.ensureInitializedFromServerEnv();
  }

  public getKekStatus(kekId: string): KekStatus | null {
    return this.keks.get(kekId)?.status ?? null;
  }

  /**
   * Enkripsi Amplop (Envelope Encryption):
   * - Membangkitkan DEK 256-bit unik dengan CSPRNG.
   * - Mengenkripsi plaintext dengan DEK + AAD Vault.
   * - Membungkus DEK dengan KEK aktif + AAD Amplop.
   * - Menghapus DEK plaintext dari RAM (`fill(0)`).
   */
  public sealVaultEnvelope(
    vaultId: string,
    field: string,
    plaintext: string
  ): EnvelopeSealedRecord {
    const kekId = this.ensureInitializedFromServerEnv();
    const kekEntry = this.keks.get(kekId);
    if (!kekEntry || kekEntry.status !== "ACTIVE") {
      throw new Error(`Active KEK '${kekId}' is unavailable (fail-closed).`);
    }

    const dek = generateKey();
    try {
      const payloadAad = buildVaultAAD(vaultId, field);
      const ciphertextPayload = serializeEncryptedPayload(
        encrypt(textEncoder.encode(plaintext), dek, payloadAad)
      );

      const wrapAad = buildEnvelopeWrapAAD(kekId, vaultId, field);
      const wrappedDek = serializeEncryptedPayload(
        encrypt(dek, kekEntry.keyBytes, wrapAad)
      );

      return {
        version: "env:v3",
        vaultId,
        field,
        kekId,
        wrappedDek,
        ciphertextPayload,
      };
    } finally {
      dek.fill(0);
    }
  }

  /**
   * Membuka Amplop (Envelope Decryption) secara fail-closed.
   */
  public openVaultEnvelope(record: EnvelopeSealedRecord): string {
    if (record.version !== "env:v3") {
      throw new Error("Unsupported envelope record version.");
    }
    this.ensureInitializedFromServerEnv();
    const kekEntry = this.keks.get(record.kekId);
    if (!kekEntry || kekEntry.status === "DESTROYED") {
      throw new Error(
        `KEK '${record.kekId}' is missing or has been destroyed/shredded (fail-closed).`
      );
    }

    const wrapAad = buildEnvelopeWrapAAD(record.kekId, record.vaultId, record.field);
    const dek = decrypt(
      deserializeEncryptedPayload(record.wrappedDek),
      kekEntry.keyBytes,
      wrapAad
    );

    try {
      const payloadAad = buildVaultAAD(record.vaultId, record.field);
      const plainBytes = decrypt(
        deserializeEncryptedPayload(record.ciphertextPayload),
        dek,
        payloadAad
      );
      return textDecoder.decode(plainBytes);
    } finally {
      dek.fill(0);
    }
  }

  /**
   * Rotasi KEK tanpa mendekripsi atau mengenkripsi ulang payload Vault!
   * Hanya melakukan unwrap & re-wrap atas 32-byte DEK.
   */
  public rotateEnvelopeKek(
    record: EnvelopeSealedRecord,
    targetKekId?: string
  ): EnvelopeSealedRecord {
    this.ensureInitializedFromServerEnv();
    const destinationKekId = targetKekId ?? this.getActiveKekId();
    const oldKek = this.keks.get(record.kekId);
    const newKek = this.keks.get(destinationKekId);

    if (!oldKek || oldKek.status === "DESTROYED") {
      throw new Error(`Source KEK '${record.kekId}' is unavailable for rotation.`);
    }
    if (!newKek || newKek.status === "DESTROYED") {
      throw new Error(`Target KEK '${destinationKekId}' is unavailable for rotation.`);
    }

    const oldWrapAad = buildEnvelopeWrapAAD(record.kekId, record.vaultId, record.field);
    const dek = decrypt(
      deserializeEncryptedPayload(record.wrappedDek),
      oldKek.keyBytes,
      oldWrapAad
    );

    try {
      const newWrapAad = buildEnvelopeWrapAAD(
        destinationKekId,
        record.vaultId,
        record.field
      );
      const rewrappedDek = serializeEncryptedPayload(
        encrypt(dek, newKek.keyBytes, newWrapAad)
      );

      logSecurityEvent({
        event: "crypto.kek.rotated",
        severity: "INFO",
        outcome: "SUCCESS",
        actor: "lastkey-key-manager",
        ip: "server",
        resource: `vault:${record.vaultId}`,
        riskId: "R05",
        details: {
          fromKekId: record.kekId,
          toKekId: destinationKekId,
          payloadReencrypted: false,
        },
      });

      return {
        ...record,
        kekId: destinationKekId,
        wrappedDek: rewrappedDek,
      };
    } finally {
      dek.fill(0);
    }
  }

  /**
   * Pemusnahan KEK lama (Zeroization & Crypto-Shredding).
   */
  public destroyKek(kekId: string, reason = "scheduled_retirement"): void {
    const entry = this.keks.get(kekId);
    if (!entry) {
      throw new Error(`KEK '${kekId}' not found.`);
    }
    entry.keyBytes.fill(0);
    entry.status = "DESTROYED";
    entry.destroyedAt = new Date().toISOString();

    if (this.activeKekId === kekId) {
      this.activeKekId = null;
    }

    logSecurityEvent({
      event: "crypto.kek.destroyed",
      severity: "HIGH",
      outcome: "SUCCESS",
      actor: "lastkey-key-manager",
      ip: "server",
      resource: `kek:${kekId}`,
      riskId: "R05",
      details: { reason, zeroized: true },
    });
  }

  // ==========================================================================
  // REGISTRI KEASLIAN KUNCI PUBLIK (`kid`), ROTASI, & KOMPROMI KUNCI ASIMETRIS
  // ==========================================================================

  public registerTrustedPublicKey(input: {
    publicKeyPem: string;
    algorithm: "Ed25519" | "X25519";
    creator: string;
    holder: string;
    purpose: "RELEASE_SIGNING" | "RECIPIENT_KEY_EXCHANGE";
    status?: AsymmetricKeyStatus;
  }): TrustedPublicKeyRecord {
    const normalizedPem = input.publicKeyPem.trim();
    const keyId = computePublicKeyId(normalizedPem);

    if (this.revokedKeyIds.has(keyId)) {
      throw new Error(`Cannot register key '${keyId}': key has already been revoked.`);
    }

    const existing = this.publicKeyRegistry.get(keyId);
    if (existing && existing.publicKeyPem !== normalizedPem) {
      throw new Error(`Public key fingerprint collision or substitution detected for '${keyId}'.`);
    }

    const record: TrustedPublicKeyRecord = {
      keyId,
      algorithm: input.algorithm,
      publicKeyPem: normalizedPem,
      creator: input.creator,
      holder: input.holder,
      purpose: input.purpose,
      status: input.status ?? "ACTIVE",
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };

    this.publicKeyRegistry.set(keyId, record);
    return record;
  }

  /**
   * Membangkitkan atau memuat kunci penandatangan Ed25519 aktif milik Release Authority.
   */
  public getOrCreateActiveSigningKey(): PublicKeyPairPem {
    if (this.activeSigningKeyId) {
      const pubRecord = this.publicKeyRegistry.get(this.activeSigningKeyId);
      const privBuf = this.signingPrivateKeys.get(this.activeSigningKeyId);
      if (pubRecord && pubRecord.status === "ACTIVE" && privBuf) {
        return {
          keyId: pubRecord.keyId,
          algorithm: "Ed25519",
          publicKeyPem: pubRecord.publicKeyPem,
          privateKeyPem: privBuf.toString("utf8"),
        };
      }
    }

    const envPriv = process.env.LASTKEY_SIGNING_PRIVATE_KEY_PEM?.trim();
    const envPub = process.env.LASTKEY_SIGNING_PUBLIC_KEY_PEM?.trim();

    if (envPriv && envPub) {
      const keyId = computePublicKeyId(envPub);
      if (!this.revokedKeyIds.has(keyId)) {
        this.registerTrustedPublicKey({
          publicKeyPem: envPub,
          algorithm: "Ed25519",
          creator: "LastKey Release Authority (Server Env)",
          holder: "LastKey Backend Server",
          purpose: "RELEASE_SIGNING",
          status: "ACTIVE",
        });
        this.signingPrivateKeys.set(keyId, Buffer.from(envPriv, "utf8"));
        this.activeSigningKeyId = keyId;
        return {
          keyId,
          algorithm: "Ed25519",
          publicKeyPem: envPub,
          privateKeyPem: envPriv,
        };
      }
    }

    return this.rotateAuthoritySigningKey("initial_generation");
  }

  /**
   * Rotasi terencana kunci penandatangan Ed25519:
   * Kunci lama diturunkan statusnya menjadi `VERIFY_ONLY` (bukan dicabut) agar
   * paket historis yang sah tetap dapat diverifikasi, sementara paket baru memakai kunci baru.
   */
  public rotateAuthoritySigningKey(reason = "scheduled_rotation"): PublicKeyPairPem {
    const previousKeyId = this.activeSigningKeyId;
    if (previousKeyId) {
      const prevRecord = this.publicKeyRegistry.get(previousKeyId);
      if (prevRecord && prevRecord.status === "ACTIVE") {
        prevRecord.status = "VERIFY_ONLY";
      }
      const prevPriv = this.signingPrivateKeys.get(previousKeyId);
      if (prevPriv) {
        prevPriv.fill(0);
        this.signingPrivateKeys.delete(previousKeyId);
      }
    }

    const freshPair = generateSigningKeyPair();
    this.registerTrustedPublicKey({
      publicKeyPem: freshPair.publicKeyPem,
      algorithm: "Ed25519",
      creator: "LastKey Release Authority",
      holder: "LastKey Backend Server",
      purpose: "RELEASE_SIGNING",
      status: "ACTIVE",
    });
    this.signingPrivateKeys.set(
      freshPair.keyId,
      Buffer.from(freshPair.privateKeyPem, "utf8")
    );
    this.activeSigningKeyId = freshPair.keyId;

    logSecurityEvent({
      event: "crypto.signing_key.rotated",
      severity: "INFO",
      outcome: "SUCCESS",
      actor: "lastkey-key-manager",
      ip: "server",
      resource: `signing-key:${freshPair.keyId}`,
      riskId: "R05",
      details: {
        previousKeyId: previousKeyId ?? "none",
        newKeyId: freshPair.keyId,
        reason,
      },
    });

    return freshPair;
  }

  /**
   * Penanganan Kompromi Kunci (Key Compromise Handling):
   * 1. Mencabut `keyId` ke dalam daftar hitam pencabutan (`REVOKED`).
   * 2. Melakukan zeroization (`fill(0)`) atas material kunci privat di RAM jika ada.
   * 3. Jika kunci yang bocor adalah kunci penandatangan aktif, otomatis merotasi ke kunci baru.
   * 4. Mencatat alert keamanan `CRITICAL` ke Security Logger.
   */
  public reportKeyCompromiseAndRevoke(
    keyId: string,
    reason: string
  ): {
    revokedKeyId: string;
    revokedAt: string;
    replacementActiveSigningKeyId: string | null;
    privateKeyZeroized: boolean;
  } {
    const normalizedKid = keyId.trim();
    if (!normalizedKid) {
      throw new Error("keyId to revoke must not be empty.");
    }

    const revokedAt = new Date().toISOString();
    this.revokedKeyIds.set(normalizedKid, { revokedAt, reason });

    const pubRecord = this.publicKeyRegistry.get(normalizedKid);
    if (pubRecord) {
      pubRecord.status = "REVOKED";
      pubRecord.revokedAt = revokedAt;
      pubRecord.revocationReason = reason;
    }

    let privateKeyZeroized = false;
    const privBuf = this.signingPrivateKeys.get(normalizedKid);
    if (privBuf) {
      privBuf.fill(0);
      this.signingPrivateKeys.delete(normalizedKid);
      privateKeyZeroized = true;
    }

    let replacementActiveSigningKeyId: string | null = null;
    if (this.activeSigningKeyId === normalizedKid) {
      this.activeSigningKeyId = null;
      const replacement = this.rotateAuthoritySigningKey(
        `emergency_rotation_after_compromise:${normalizedKid}`
      );
      replacementActiveSigningKeyId = replacement.keyId;
    }

    logSecurityEvent({
      event: "crypto.key.compromised_revoked",
      severity: "CRITICAL",
      outcome: "SUCCESS",
      actor: "lastkey-key-manager",
      ip: "server",
      resource: `key:${normalizedKid}`,
      riskId: "R05",
      details: {
        revokedKeyId: normalizedKid,
        reason,
        privateKeyZeroized,
        replacementActiveSigningKeyId: replacementActiveSigningKeyId ?? "not_applicable",
      },
    });

    return {
      revokedKeyId: normalizedKid,
      revokedAt,
      replacementActiveSigningKeyId,
      privateKeyZeroized,
    };
  }

  public isKeyRevoked(keyId: string): boolean {
    return this.revokedKeyIds.has(keyId.trim());
  }

  public getRevocationInfo(
    keyId: string
  ): { revokedAt: string; reason: string } | null {
    return this.revokedKeyIds.get(keyId.trim()) ?? null;
  }

  public getRegisteredPublicKey(keyId: string): TrustedPublicKeyRecord | null {
    return this.publicKeyRegistry.get(keyId.trim()) ?? null;
  }

  /**
   * Memastikan keaslian fingerprint (`kid`) kunci publik dan memastikan kunci
   * belum pernah dicabut akibat kompromi (fail-closed).
   */
  public assertPublicKeyAuthenticAndUnrevoked(
    expectedKeyId: string,
    publicKeyPem: string
  ): void {
    const computedKid = computePublicKeyId(publicKeyPem);
    if (computedKid !== expectedKeyId) {
      throw new Error(
        `Public key fingerprint mismatch: envelope claims kid '${expectedKeyId}', computed '${computedKid}'.`
      );
    }

    const revocation = this.revokedKeyIds.get(computedKid);
    if (revocation) {
      throw new Error(
        `Key '${computedKid}' has been REVOKED due to compromise (${revocation.reason}) and cannot be trusted.`
      );
    }

    const pinned = this.publicKeyRegistry.get(computedKid);
    if (pinned) {
      if (pinned.status === "REVOKED") {
        throw new Error(
          `Key '${computedKid}' is marked REVOKED in the Trusted Key Registry.`
        );
      }
      if (pinned.publicKeyPem !== publicKeyPem.trim()) {
        throw new Error(
          `Public key PEM does not match pinned Trusted Key Registry entry for '${computedKid}'.`
        );
      }
    }
  }
}

export const defaultKeyManager = new EnvelopeKeyManager();
