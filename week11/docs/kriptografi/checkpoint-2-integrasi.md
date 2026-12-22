# Checkpoint 2 Tugas 3 (Pekan 10): Integrasi Kunci Publik ke Alur Utama LastKey

*(Catatan sesuai ketentuan: Tag `v0.3` belum dibuat pada checkpoint ini; tag `v0.3` akan dibuat saat pengumpulan akhir Tugas 3 pada Pekan 13.)*

---

## 1. Alur Data Integrasi (Dari Masukan Sampai Keluaran yang Dapat Diperiksa)

Mekanisme kunci publik (**Ed25519** + **X25519 ECDH/HKDF-SHA256**) diintegrasikan secara end-to-end ke alur utama **Secure Vault Release** LastKey melalui modul `lib/vault-release.ts` dan endpoint REST API `POST /api/v1/vaults/[id]/release-package` (`app/api/v1/vaults/[id]/release-package/route.ts`).

```text
[INPUT] POST /api/v1/vaults/{id}/release-package
        Body JSON: { "recipientPublicKeyPem": "-----BEGIN PUBLIC KEY----- (X25519)" }
          │
          ▼
[1. Validasi Masukan]
  - Validasi path `id` (`parseVaultIdParam`) & body PEM dengan Zod
  - Ambil data `Vault` + `Recipient` + `VaultFile` dari PostgreSQL (`prisma.vault.findUnique`)
  - Dekripsi `Vault.description` tersimpan via AES-256-GCM + AAD (`decryptVaultField`)
          │
          ▼
[2. Enkripsi Hibrida Payload Release]
  - Bangkitkan per-release `DEK` 256-bit (CSPRNG `generateKey()`)
  - Enkripsi `VaultReleasePayload` dengan `AES-256-GCM` + AAD `lastkey:v1:vault:<id>:release:<recipientId>`
          │
          ▼
[3. Pertukaran Kunci Asimetris & Key Wrapping (X25519 + HKDF-SHA256)]
  - Bangkitkan pasangan kunci `X25519` ephemeral sekali pakai + salt acak 16 byte
  - Turunkan KEK 256-bit via `X25519(ephemeralPriv, recipientPub)` -> `HKDF-SHA256`
  - Bungkus `DEK` dengan `AES-256-GCM` + AAD `lastkey:v1:keywrap:vault:<id>:recipient:<recipientId>`
  - Zeroize `sharedSecret`, `KEK`, dan `DEK` plaintext dari RAM
          │
          ▼
[4. Tanda Tangan Digital (Ed25519)]
  - Susun `SignedReleaseEnvelope` kanonik (metadata vault, recipient, `ephemeralPublicKeyPem`, `wrappedDekPayload`, `encryptedPayload`)
  - Tandatangani amplop kanonik menggunakan `Ed25519` Private Key otoritas/pemilik (`signPayloadEd25519`)
          │
          ▼
[OUTPUT] HTTP 200 OK — `SignedVaultReleaseBundle` JSON
         (berisi `envelope`, `signatureAlgorithm: "Ed25519"`, `signatureBase64`, `signerPublicKeyPem`)
          │
          ▼
[5. Verifikasi & Pembukaan di Sisi Recipient (`verifyAndOpenReleaseBundle`)]
  - Langkah 1 (Verify-then-Decrypt): Verifikasi tanda tangan `Ed25519` menggunakan `trustedSignerPublicKeyPem`
  - Langkah 2: Cocokkan `expectedVaultId` (mencegah *context transplant*)
  - Langkah 3: Unwrap `DEK` menggunakan `recipientPrivateKeyPem` (X25519)
  - Langkah 4: Dekripsi `encryptedPayload` menggunakan `DEK` + verifikasi tag GCM & AAD -> plaintext Vault
```

---

## 2. Tabel Peran Kunci pada Alur Utama

| Peran Kunci | Algoritma | Kunci Publik | Kunci Privat | Pemilik | Tempat Simpan |
|---|---|---|---|---|---|
| **Release Authority Signing Key** | Ed25519 | `signerPublicKeyPem` (`kid`: 16-hex SHA-256) — memverifikasi integritas & keaslian `SignedReleaseEnvelope` | `LASTKEY_SIGNING_PRIVATE_KEY_PEM` (PKCS#8 PEM) — menandatangani amplop kanonik release | **Vault Owner / LastKey Release Authority** | **Publik**: Disertakan & dipin di klien verifikasi Recipient.<br>**Privat**: Server-only secret store (`.env` `chmod 600`, di luar Git). |
| **Recipient Key-Exchange Key** | X25519 | `recipientPublicKeyPem` (SPKI PEM) — masukan API untuk membungkus `DEK` | `recipientPrivateKeyPem` (PKCS#8 PEM) — membuka `DEK` di sisi penerima | **Emergency Recipient** | **Publik**: Profil `Recipient` / request release.<br>**Privat**: Perangkat / *password manager* pribadi milik Recipient (tidak pernah dikirim ke server). |
| **Ephemeral Release Key** | X25519 | `ephemeralPublicKeyPem` — disematkan di `envelope.wrappedKey` | Ephemeral private key — dipakai sekali untuk ECDH lalu dibuang (*forward secrecy*) | **LastKey Release Service** | **Publik**: Di dalam amplop output JSON.<br>**Privat**: Hanya di memori RAM selama eksekusi fungsi. |
| **Per-Release Vault DEK** | AES-256-GCM | *(Simetris — tidak ada kunci publik)* | `dek` (32 byte CSPRNG) — mengenkripsi `VaultReleasePayload` | **Owner $\rightarrow$ Recipient** | Hanya berada dalam `wrappedDekPayload` terenkripsi; plaintext di-`zeroize` (`dek.fill(0)`). |

---

## 3. Hasil Sementara Skenario Uji Integrasi (`tests/public-key-release.test.ts`)

Perintah uji yang dijalankan terhadap database PostgreSQL lokal (`lastkey`):
```bash
npx tsx --test tests/public-key-release.test.ts
```

| Kode | Skenario Uji | Ekspektasi | Hasil Aktual | Durasi | Status |
|---|---|---|---|---:|:---:|
| **PK-01** | End-to-end pembuatan & pembukaan *Signed Release Bundle* untuk Vault nyata `v-1` dari PostgreSQL | Signature Ed25519 valid, X25519 unwrap sukses, payload `Important Documents` & daftar file cocok | Sesuai ekspektasi (`v-1`, `rec-1`, `files.length >= 1`) | `1559 ms` | **PASS** |
| **PK-02** | Modifikasi metadata amplop (`recipientEmail` diubah menjadi `attacker@evil.test`) | Verifikasi Ed25519 menolak (*fail-closed*) sebelum dekripsi berjalan | Error `Ed25519 signature verification failed` | `47 ms` | **PASS** |
| **PK-03** | Verifikasi dengan kunci publik penandatangan (*Owner*) yang tidak dipercaya | Verifikasi Ed25519 gagal (*fail-closed*) | Error `Ed25519 signature verification failed` | `55 ms` | **PASS** |
| **PK-04** | Penerima lain dengan `recipientPrivateKeyPem` X25519 yang salah mencoba membuka DEK | ECDH shared secret berbeda $\rightarrow$ unwrap DEK AES-GCM gagal | Melempar error autentikasi GCM | `40 ms` | **PASS** |
| **PK-05** | *Context Transplant Attack* (mencoba membuka paket `v-1` dengan konteks `expectedVaultId: "v-2"`) | Ditolak karena ketidakcocokan konteks Vault ID & AAD | Error `Vault context mismatch` | `32 ms` | **PASS** |
| **PK-06** | Integrasi HTTP Route Handler `POST /api/v1/vaults/[id]/release-package` | `v-1` valid $\rightarrow$ `200 OK` (paket bisa dibuka Recipient); kunci Ed25519 salah tipe $\rightarrow$ `422` RFC 9457; `v-999` $\rightarrow$ `404` | `200 OK`, `422 application/problem+json`, `404` | `97 ms` | **PASS** |

**Ringkasan Hasil**: **6 / 6 skenario uji berhasil (100%)** — melampaui target minimal 5 skenario dengan minimal 4 berhasil.
