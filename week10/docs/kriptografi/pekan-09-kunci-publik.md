# Latihan Pekan 9 (Checkpoint 1 Tugas 3 Kriptografi): Integrasi Kunci Publik pada LastKey

## 1. Tujuan & Kebutuhan Kunci Publik pada LastKey

Pada Milestone 2 (`v0.2`), LastKey telah menggunakan enkripsi simetris AEAD **AES-256-GCM + AAD** (`crypto/aes-gcm.ts`) untuk melindungi `Vault.description` di PostgreSQL. Namun, untuk skenario **Dead Man's Switch Emergency Release**, kriptografi simetris saja tidak cukup karena:
1. **Kebutuhan Pertukaran Kunci Asimetris (*Asymmetric Key Exchange*)**: Saat terjadi *emergency release*, sistem perlu mengirimkan *Data Encryption Key (DEK)* brankas kepada *Emergency Recipient* tanpa pernah berbagi kunci rahasia bersama sebelumnya secara plaintext.
2. **Kebutuhan Tanda Tangan Digital (*Digital Signature / Authenticity & Non-Repudiation*)**: Penerima darurat harus dapat memverifikasi secara kriptografis bahwa paket pelepasan (*Release Bundle*) benar-benar berasal dari pemilik sah / otoritas LastKey dan tidak dimanipulasi di tengah jalan (Mitigasi `R03` & `R04`).

Untuk menjawab kedua kebutuhan tersebut, diimplementasikan modul **`crypto/public-key.ts`** menggunakan pustaka kriptografi standar bawaan Node.js (`node:crypto` berbasis OpenSSL, tanpa algoritma buatan sendiri):
- **Tanda Tangan Digital**: **Ed25519** (RFC 8032) — cepat, deterministik (bebas risiko *nonce reuse* seperti ECDSA), dan tahan terhadap *side-channel attack*.
- **Pertukaran Kunci**: **Ephemeral-Static X25519 ECDH** (RFC 7748) + **HKDF-SHA256** (RFC 5869) untuk menurunkan *Key Encryption Key (KEK)* 256-bit yang membungkus DEK Vault dengan **AES-256-GCM + AAD**.

---

## 2. Alur Kriptografi Kunci Publik yang Dijalankan (`crypto/public-key.ts`)

1. **Alur Tanda Tangan Digital (Ed25519)**:
   - `generateSigningKeyPair()` membangkitkan pasangan kunci Ed25519 (`SPKI PEM` publik + `PKCS#8 PEM` privat) dan menghitung `keyId` (16-hex SHA-256 fingerprint).
   - `signPayloadEd25519(payload, ownerPrivateKeyPem)` menandatangani data kanonik *release attestation* menghasilkan tanda tangan 64-byte (Base64).
   - `verifyPayloadEd25519(payload, signatureBase64, ownerPublicKeyPem)` memverifikasi keaslian dan integritas payload secara *fail-closed*.
2. **Alur Pertukaran Kunci & Pembungkusan DEK (X25519 + HKDF-SHA256 + AES-256-GCM)**:
   - `wrapVaultKeyForRecipient(dek, recipientPublicKeyPem, contextInfo)` membangkitkan pasangan kunci **X25519 ephemeral** sekali pakai + *salt* acak 16 byte, menghitung *shared secret* ECDH terhadap `recipientPublicKeyPem`, menurunkannya menjadi KEK 32 byte via HKDF-SHA256 (terikat `contextInfo`), mengenkripsi DEK dengan AES-256-GCM + AAD, lalu melakukan `zeroize` (`fill(0)`) atas *shared secret* dan KEK di memori.
   - `unwrapVaultKeyAsRecipient(wrapped, recipientPrivateKeyPem, contextInfo)` menghitung ulang KEK yang identik menggunakan `recipientPrivateKeyPem` + `ephemeralPublicKeyPem` dan membuka DEK hanya jika AAD dan *authentication tag* GCM valid.

---

## 3. Tabel Peran Kunci Produk LastKey

| Jenis Kunci | Algoritma | Kunci Publik | Kunci Privat | Pemilik | Tempat Simpan |
|---|---|---|---|---|---|
| **Release Signing Keypair** | Ed25519 (RFC 8032) | `ownerSigningPublicKey` (SPKI PEM, 32-byte raw) — digunakan oleh Recipient & verifikator untuk memvalidasi keaslian *Release Bundle* | `ownerSigningPrivateKey` (PKCS#8 PEM) — digunakan untuk menandatangani *Release Bundle* / *Attestation* | **Vault Owner / LastKey Release Authority** | **Publik**: Metadata Vault / Profil Publik / Paket Release.<br>**Privat**: Server Secret Store / Environment Server-Only (`.env` `chmod 600`, dikecualikan dari Git) atau *Hardware Token* milik Owner. |
| **Recipient Key-Exchange Keypair** | X25519 ECDH (RFC 7748) | `recipientExchangePublicKey` (SPKI PEM) — digunakan server LastKey untuk membungkus DEK Vault bagi Recipient | `recipientExchangePrivateKey` (PKCS#8 PEM) — digunakan *exclusively* oleh Recipient untuk membuka DEK saat *emergency release* | **Emergency Recipient (`RECIPIENT`)** | **Publik**: Profil `Recipient` pada database PostgreSQL (non-rahasia, diverifikasi fingerprint `keyId`).<br>**Privat**: Perangkat / *Password Manager* pribadi milik Recipient (**tidak pernah disimpan di server LastKey**). |
| **Ephemeral Release Keypair** | X25519 (per-release) | `ephemeralPublicKeyPem` — disertakan di dalam amplop JSON *Release Bundle* | `ephemeralPrivateKey` — hanya berada di RAM saat proses `wrapVaultKeyForRecipient()` lalu dibuang segera (*forward secrecy*) | **LastKey Release Service (sementara)** | **Publik**: Di dalam *Release Bundle*.<br>**Privat**: Tidak pernah disimpan ke disk (memori sementara saja). |
| **Per-Release Vault DEK** | AES-256-GCM (Simetris, 32 byte) | *(Kunci simetris — tidak memiliki pasangan publik)* | `dek` (32 byte CSPRNG) — mengenkripsi payload Vault dan langsung dibungkus ke `recipientExchangePublicKey` | **Vault Owner $\rightarrow$ dilepaskan ke Recipient** | Hanya tersimpan dalam bentuk terbungkus (`wrappedDekPayload`) di dalam *Release Bundle*; DEK plaintext di-`zeroize` dari RAM. |

---

## 4. Hasil Pengujian Unit (`crypto/public-key.test.ts`)

Perintah uji:
```bash
npx tsx --test crypto/public-key.test.ts
```
Seluruh **6/6 kasus uji** (tanda tangan digital Ed25519 positif/negatif & pertukaran kunci X25519+HKDF+AES-GCM positif/negatif) dijalankan dan diverifikasi lulus 100%.
