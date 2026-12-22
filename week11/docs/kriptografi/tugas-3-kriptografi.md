# Dokumentasi Teknis Tugas 3 Kriptografi (`v0.3`) — Integrasi Kriptografi Kunci Publik dan Manajemen Kunci

Dokumen ini menyatukan ketertelusuran lengkap **Tugas 3 Kriptografi (Sub-CPMK 4 & Sub-CPMK 5)** pada produk **LastKey (`v0.3`)**.

---

## Bagian A — Integrasi Kunci Publik pada Alur Utama Aplikasi (Sub-CPMK 4)

### 1. Alur Utama yang Dilindungi: *Signed & Asymmetrically Wrapped Emergency Vault Release*

LastKey menggunakan kombinasi tiga algoritma resmi berstandar industri tanpa algoritma buatan sendiri:
- **Tanda Tangan Digital**: `Ed25519` (RFC 8032, `node:crypto`, kunci publik SPKI PEM, kunci privat PKCS#8 PEM, tanda tangan 64 byte).
- **Pertukaran Kunci & Pembungkusan DEK**: `X25519 Ephemeral-Static ECDH` (RFC 7748) + `HKDF-SHA256` (RFC 5869, `salt` CSPRNG 16 byte, `info = vault:<vaultId>:recipient:<recipientId>`, keluaran 32 byte) + `AES-256-GCM` dengan AAD `lastkey:v1:keywrap:vault:<vaultId>:recipient:<recipientId>`.
- **Enkripsi Payload Terautentikasi**: `AES-256-GCM` (`@noble/ciphers/aes.js`, kunci 256-bit, nonce CSPRNG 96-bit, tag 128-bit) dengan AAD `lastkey:v1:vault:<vaultId>:release:<recipientId>`.

### 2. Diagram Alur Data (Masukan hingga Keluaran yang Dapat Diperiksa)

```mermaid
sequenceDiagram
    autonumber
    participant Owner as Vault Owner / Release Trigger
    participant API as LastKey Server (lib/vault-release.ts)
    participant KM as EnvelopeKeyManager (Trusted Key Registry)
    participant DB as PostgreSQL (Vault + Recipient + Files)
    participant Rec as Emergency Recipient (Verifier)

    Owner->>API: POST /api/v1/vaults/{id}/release-package (recipientPublicKeyPem)
    API->>KM: Cek status pencabutan (REVOKED?) & pin SHA-256 kid Recipient
    API->>DB: Baca Vault + dekripsi Vault.description (AES-256-GCM + AAD)
    API->>API: Bangkitkan DEK release 256-bit (CSPRNG) & enkripsi payload JSON
    API->>API: X25519 Ephemeral ECDH + HKDF-SHA256 -> bungkus DEK (zeroize secret & DEK)
    API->>API: Kanonikalisasi amplop & tandatangani dengan Ed25519 Authority Key
    API-->>Rec: Keluaran: SignedVaultReleaseBundle (JSON)
    Rec->>API: verifyAndOpenReleaseBundle() / POST /api/v1/vaults/verify-release
    API->>KM: 1. Tolak fail-closed bila signerKeyId / recipientKeyId berstatus REVOKED
    API->>API: 2. Verifikasi tanda tangan Ed25519 & cocokkan fingerprint SHA-256 kid
    API->>API: 3. Validasi expectedVaultId, unwrap DEK via X25519, dekripsi AES-256-GCM
    API-->>Rec: Keluaran Terverifikasi: VaultReleasePayload (atau 422 Problem Details fail-closed)
```

### 3. Tabel Peran Kunci Produk & Mekanisme Verifikasi Keaslian Kunci Publik

| Nama & Algoritma Kunci | Pembuat (*Creator*) | Pemegang (*Holder*) | Tujuan Penggunaan (*Purpose*) | Tempat Penyimpanan (*Storage Location*) | Cara Memastikan Keaslian Kunci Publik (*Public-Key Authenticity*) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Authority / Owner Release Signing Keypair (`Ed25519`)** | Layanan Otoritas LastKey (`generateSigningKeyPair()` / `rotateAuthoritySigningKey()`) | **Kunci Privat**: Backend Server LastKey<br>**Kunci Publik**: Server, *Trusted Key Registry*, & *Emergency Recipient* | Menandatangani amplop kanonik `SignedReleaseEnvelope` (keaslian pengirim, integritas metadata & ciphertext, nirpenyangkalan) | **Privat**: Server secret store (`.env` `chmod 600` di luar Git / memori terkelola dengan `fill(0)` saat rotasi/pencabutan)<br>**Publik**: *Trusted Key Registry* & `signerPublicKeyPem` | Fingerprint **SHA-256 SPKI 16-hex (`signerKeyId` / `kid`)** dipin di `EnvelopeKeyManager.publicKeyRegistry`; saat verifikasi, `assertPublicKeyAuthenticAndUnrevoked()` mencocokkan ulang `SHA-256(publicKeyPem)` terhadap `signerKeyId` terpin dan menolak kunci tidak dikenal/tercabut. |
| **Recipient Key-Exchange Keypair (`X25519`)** | *Emergency Recipient* di perangkatnya (`generateKeyExchangeKeyPair()`) | **Kunci Privat**: Eksklusif *Emergency Recipient*<br>**Kunci Publik**: *Vault Owner* & Backend LastKey | Menurunkan kunci pembungkus DEK melalui ECDH X25519 sehingga hanya *Recipient* sah yang mampu membuka DEK *release* | **Privat**: Perangkat / *password manager* milik *Recipient* (**tidak pernah disimpan di server LastKey**)<br>**Publik**: Didaftarkan pada *Trusted Key Registry* saat pelepasan | *Vault Owner* mendaftarkan `recipientPublicKeyPem` melalui sesi TLS terautentikasi; server menghitung & mem-pin fingerprint **SHA-256 SPKI (`recipientKeyId`)** ke *Trusted Key Registry* serta menandatanganinya di dalam amplop Ed25519 agar tidak dapat disubstitusi pihak ketiga (anti-MITM). |
| **Ephemeral Release Keypair (`X25519`, sekali pakai)** | Layanan Release LastKey otomatis per-paket (`wrapVaultKeyForRecipient()`) | **Kunci Privat**: Proses RAM sementara saat pembungkusan<br>**Kunci Publik**: Penerima paket (`ephemeralPublicKeyPem`) | Menyediakan *forward secrecy* per-paket pada perhitungan ECDH + `HKDF-SHA256` | **Privat**: Hanya hidup sesaat di RAM lalu dibuang bersama `sharedSecret.fill(0)`<br>**Publik**: Field `wrappedKey.ephemeralPublicKeyPem` di amplop JSON | Keaslian `ephemeralPublicKeyPem`, `saltBase64`, dan `wrappedDekPayload` dijamin karena ketiganya tercakup langsung di dalam serialisasi kanonik `canonicalizeReleaseEnvelope()` yang ditandatangani oleh **Ed25519** milik Otoritas/Pemilik. |
| **Per-Release / Per-Vault DEK (`AES-256-GCM`, 32 byte)** | Layanan Kriptografi LastKey (`generateKey()` via CSPRNG) | Sementara di RAM server (saat enkripsi) & RAM *Recipient* (saat dekripsi) | Mengenkripsi *payload* rahasia Vault dengan nonce 96-bit unik dan AAD pengikat `vaultId` | **Tidak pernah disimpan plaintext**; hanya tersimpan sebagai `wrappedDekPayload` (`enc:v1:...`) yang dibungkus KEK atau kunci turunan X25519 | Integritas & keterikatan konteks DEK terbungkus diverifikasi melalui **128-bit GCM Authentication Tag** beserta AAD `lastkey:v1:keywrap:...` / `lastkey:v3:envelope:...` (*fail-closed*). |
| **Versioned Master KEK (`AES-256-GCM`, `kek-v1`, `kek-v2`)** | Administrator / `EnvelopeKeyManager` (`generateAndActivateKek()`) | Eksklusif Backend Server LastKey | Membungkus (*wrap*) dan merotasi DEK amplop Vault tanpa mendekripsi ulang *ciphertext* data | Variabel lingkungan server (`LASTKEY_ENCRYPTION_KEY_BASE64`, tanpa `NEXT_PUBLIC_`, di luar Git) & memori `EnvelopeKeyManager` | Kunci simetris internal server (tidak memiliki kunci publik); versi diidentifikasi melalui `kekId` yang diikat ke dalam AAD amplop `lastkey:v3:envelope:<kekId>:<vaultId>:<field>`. |

### 4. Ringkasan Pengujian Otomatis Bagian A ($\ge 5$ Skenario, Termasuk $\ge 2$ Uji Negatif)

Seluruh pengujian Bagian A dapat diulang otomatis melalui dua berkas uji (total **12 skenario otomatis**, mencakup **8 uji negatif**):
1. [`crypto/public-key.test.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/crypto/public-key.test.ts) (`npx tsx --test crypto/public-key.test.ts` — 6 skenario: 2 normal + 4 negatif):
   - Verifikasi tanda tangan Ed25519 normal; penolakan payload termodifikasi; penolakan kunci publik Ed25519 salah; wrap/unwrap DEK X25519+HKDF normal; penolakan kunci privat X25519 penyerang; penolakan AAD `contextInfo` transplant.
2. [`tests/public-key-release.test.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/tests/public-key-release.test.ts) (`npx tsx --test tests/public-key-release.test.ts` — 6 skenario end-to-end dengan PostgreSQL: `PK-01` normal + `PK-02..PK-06` negatif & REST API).

---

## Bagian B — Perancangan Fitur & Pengelolaan Siklus Hidup Kunci (Sub-CPMK 5)

| Komponen Rubrik Bagian B | Berkas Utama di Repositori | Ringkasan Pemenuhan |
| :--- | :--- | :--- |
| **B1. Rancangan Fitur & Asumsi/Batas Keamanan (15 poin)** | [`docs/kriptografi/rancangan-fitur-bagian-b.md`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/docs/kriptografi/rancangan-fitur-bagian-b.md) | Merumuskan masalah rotasi & kompromi kunci LastKey, pengguna (`OWNER`, `RECIPIENT`, Responder), 5 ancaman (`T1`–`T5`), alur penggabungan *Envelope KEK/DEK* + *Ed25519/X25519* + *Revocation Registry*, serta asumsi & batas keamanan eksplisit. |
| **B2. Keputusan Manajemen Kunci (10 poin)** | [`KEPUTUSAN.md`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/KEPUTUSAN.md) (Bagian B, Seksi 14–19) | Membandingkan 3 alternatif dengan matriks bobot, memilih *Alternatif 2 (Local Envelope + `kid` Revocation)*, lengkap dengan **konsekuensi**, **pemicu peninjauan ulang (*review triggers*)**, dan **bukti pengukuran kuantitatif**. |
| **B3. Implementasi Fitur & Siklus Hidup Kunci (15 poin)** | [`crypto/key-manager.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/crypto/key-manager.ts), [`lib/vault-release.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/lib/vault-release.ts), [`app/api/v1/vaults/verify-release/route.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/app/api/v1/vaults/verify-release/route.ts) | Terintegrasi penuh ke alur utama; mencakup pembangkitan CSPRNG, penyimpanan amplop, rotasi KEK & signing key, pemusnahan (`destroyKek` + `fill(0)`), serta penanganan kompromi kunci (`reportKeyCompromiseAndRevoke`). |
| **B4. Pengujian Fitur & Bukti Manfaat (10 poin)** | [`tests/key-management-feature.vitest.test.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/tests/key-management-feature.vitest.test.ts) (`npx vitest run tests/key-management-feature.vitest.test.ts`) | 5 pengujian otomatis (`KM-01` s.d. `KM-05`), mencakup uji normal rotasi KEK, uji negatif *crypto-shredding*, uji negatif pencabutan kunci kompromi (`REVOKED`), serta bukti kuantitatif manfaat sebelum vs sesudah fitur (0 byte payload didekripsi ulang saat rotasi 25 kompartemen). |
