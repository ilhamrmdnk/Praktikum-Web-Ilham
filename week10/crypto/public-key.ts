import nodeCrypto from "node:crypto";
import {
  decrypt,
  deserializeEncryptedPayload,
  encrypt,
  KEY_LENGTH,
  serializeEncryptedPayload,
} from "./aes-gcm";

const textEncoder = new TextEncoder();

export interface PublicKeyPairPem {
  keyId: string;
  algorithm: "Ed25519" | "X25519";
  publicKeyPem: string;
  privateKeyPem: string;
}

export interface WrappedVaultKeyPackage {
  algorithm: "X25519-HKDF-SHA256-AES256GCM";
  ephemeralPublicKeyPem: string;
  saltBase64: string;
  wrappedDekPayload: string;
}

/**
 * Menghitung Key Identifier (fingerprint 16 karakter hex dari SHA-256 SPKI PEM)
 * untuk keperluan pelacakan siklus hidup kunci (`kid`) dan audit.
 */
export function computePublicKeyId(publicKeyPem: string): string {
  return nodeCrypto
    .createHash("sha256")
    .update(publicKeyPem.trim(), "utf8")
    .digest("hex")
    .slice(0, 16);
}

// ============================================================================
// 1. TANDA TANGAN DIGITAL (Ed25519 — RFC 8032)
//    Digunakan oleh Pemilik Vault / Otoritas LastKey untuk menandatangani
//    Release Attestation & bukti integritas paket Dead Man's Switch.
// ============================================================================

export function generateSigningKeyPair(): PublicKeyPairPem {
  const { publicKey, privateKey } = nodeCrypto.generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

  return {
    keyId: computePublicKeyId(publicKey),
    algorithm: "Ed25519",
    publicKeyPem: publicKey,
    privateKeyPem: privateKey,
  };
}

export function signPayloadEd25519(
  payload: string | Uint8Array,
  privateKeyPem: string
): string {
  if (!privateKeyPem || !privateKeyPem.includes("PRIVATE KEY")) {
    throw new Error("Invalid Ed25519 private key PEM.");
  }
  const data = typeof payload === "string" ? Buffer.from(payload, "utf8") : Buffer.from(payload);
  const keyObj = nodeCrypto.createPrivateKey(privateKeyPem);
  if (keyObj.asymmetricKeyType !== "ed25519") {
    throw new Error(`Expected Ed25519 private key, received ${keyObj.asymmetricKeyType ?? "unknown"}`);
  }
  const signature = nodeCrypto.sign(null, data, keyObj);
  return signature.toString("base64");
}

export function verifyPayloadEd25519(
  payload: string | Uint8Array,
  signatureBase64: string,
  publicKeyPem: string
): boolean {
  try {
    if (!publicKeyPem || !signatureBase64) return false;
    const data = typeof payload === "string" ? Buffer.from(payload, "utf8") : Buffer.from(payload);
    const signature = Buffer.from(signatureBase64, "base64");
    if (signature.length !== 64) {
      return false;
    }
    const keyObj = nodeCrypto.createPublicKey(publicKeyPem);
    if (keyObj.asymmetricKeyType !== "ed25519") {
      return false;
    }
    return nodeCrypto.verify(null, data, keyObj, signature);
  } catch {
    return false;
  }
}

// ============================================================================
// 2. PERTUKARAN KUNCI ASIMETRIS (X25519 ECDH + HKDF-SHA256 — RFC 7748 & 5869)
//    Digunakan untuk membungkus (wrap) Data Encryption Key (DEK) Vault secara
//    hibrida kepada kunci publik Emergency Recipient saat Secure Release.
// ============================================================================

export function generateKeyExchangeKeyPair(): PublicKeyPairPem {
  const { publicKey, privateKey } = nodeCrypto.generateKeyPairSync("x25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

  return {
    keyId: computePublicKeyId(publicKey),
    algorithm: "X25519",
    publicKeyPem: publicKey,
    privateKeyPem: privateKey,
  };
}

export function deriveWrappingKeyX25519(
  ownPrivateKeyPem: string,
  peerPublicKeyPem: string,
  salt: Uint8Array,
  contextInfo: string
): Uint8Array {
  const privateKeyObj = nodeCrypto.createPrivateKey(ownPrivateKeyPem);
  const publicKeyObj = nodeCrypto.createPublicKey(peerPublicKeyPem);

  if (privateKeyObj.asymmetricKeyType !== "x25519") {
    throw new Error(`Expected X25519 private key, got ${privateKeyObj.asymmetricKeyType ?? "unknown"}`);
  }
  if (publicKeyObj.asymmetricKeyType !== "x25519") {
    throw new Error(`Expected X25519 public key, got ${publicKeyObj.asymmetricKeyType ?? "unknown"}`);
  }
  if (!(salt instanceof Uint8Array) || salt.length < 16) {
    throw new Error("HKDF salt must be at least 16 bytes.");
  }

  const sharedSecret = nodeCrypto.diffieHellman({
    privateKey: privateKeyObj,
    publicKey: publicKeyObj,
  });

  try {
    const derivedArrayBuffer = nodeCrypto.hkdfSync(
      "sha256",
      sharedSecret,
      salt,
      Buffer.from(contextInfo, "utf8"),
      KEY_LENGTH
    );
    return new Uint8Array(derivedArrayBuffer);
  } finally {
    // Zeroize shared secret buffer segera setelah KEK selesai diturunkan
    sharedSecret.fill(0);
  }
}

/**
 * Membungkus DEK 32-byte untuk Emergency Recipient menggunakan Ephemeral-Static
 * X25519 ECDH + HKDF-SHA256 + AES-256-GCM (dengan AAD pengikat konteks release).
 */
export function wrapVaultKeyForRecipient(
  dek: Uint8Array,
  recipientPublicKeyPem: string,
  contextInfo: string
): WrappedVaultKeyPackage {
  if (!(dek instanceof Uint8Array) || dek.length !== KEY_LENGTH) {
    throw new Error(`DEK must be a Uint8Array of exactly ${KEY_LENGTH} bytes.`);
  }

  const ephemeral = generateKeyExchangeKeyPair();
  const salt = new Uint8Array(nodeCrypto.randomBytes(16));
  const kek = deriveWrappingKeyX25519(
    ephemeral.privateKeyPem,
    recipientPublicKeyPem,
    salt,
    contextInfo
  );

  try {
    const aad = textEncoder.encode(`lastkey:v1:keywrap:${contextInfo}`);
    const encryptedDek = encrypt(dek, kek, aad);
    return {
      algorithm: "X25519-HKDF-SHA256-AES256GCM",
      ephemeralPublicKeyPem: ephemeral.publicKeyPem,
      saltBase64: Buffer.from(salt).toString("base64"),
      wrappedDekPayload: serializeEncryptedPayload(encryptedDek),
    };
  } finally {
    kek.fill(0);
  }
}

/**
 * Membuka (unwrap) DEK 32-byte di sisi Emergency Recipient menggunakan X25519 Private Key
 * miliknya. Gagal secara fail-closed jika private key, salt, ciphertext, atau contextInfo salah.
 */
export function unwrapVaultKeyAsRecipient(
  wrapped: WrappedVaultKeyPackage,
  recipientPrivateKeyPem: string,
  contextInfo: string
): Uint8Array {
  const saltBuf = Buffer.from(wrapped.saltBase64, "base64");
  const salt = new Uint8Array(saltBuf.buffer, saltBuf.byteOffset, saltBuf.byteLength);
  const kek = deriveWrappingKeyX25519(
    recipientPrivateKeyPem,
    wrapped.ephemeralPublicKeyPem,
    salt,
    contextInfo
  );

  try {
    const aad = textEncoder.encode(`lastkey:v1:keywrap:${contextInfo}`);
    const encryptedDek = deserializeEncryptedPayload(wrapped.wrappedDekPayload);
    const dek = decrypt(encryptedDek, kek, aad);
    if (dek.length !== KEY_LENGTH) {
      throw new Error("Unwrapped DEK has unexpected byte length.");
    }
    return dek;
  } finally {
    kek.fill(0);
  }
}
