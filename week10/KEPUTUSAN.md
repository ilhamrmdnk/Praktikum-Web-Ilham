# Keputusan Desain Kriptografi — LastKey (Milestone 2 / v0.2)

Dokumen ini menjelaskan keputusan arsitektur dan implementasi komponen kriptografi pada aplikasi **LastKey** (Secure Digital Vault & Dead Man's Switch) untuk memenuhi kebutuhan Milestone 2 (`v0.2`).

---

## 1. Kebutuhan Keamanan Data LastKey

LastKey berfungsi sebagai brankas digital (*digital vault*) yang menyimpan informasi sensitif pemilik untuk diwariskan atau dilepaskan kepada penerima darurat (*emergency recipient*) melalui mekanisme *Dead Man's Switch*. Oleh karena itu, data yang disimpan di dalam basis data PostgreSQL membutuhkan tiga jaminan keamanan kriptografis utama:

1. **Confidentiality (Kerahasiaan):** Data sensitif di dalam kompartemen Vault tidak boleh tersimpan dalam bentuk *plaintext* di tabel PostgreSQL (`R02 — Kebocoran File/Data Vault`). Apabila terjadi kebocoran *database dump* atau akses langsung ke tabel penyimpanan, penyerang tidak dapat membaca isi deskripsi/catatan rahasia tanpa kunci enkripsi.
2. **Integrity & Authenticity (Integritas dan Keaslian):** Setiap modifikasi bit pada *ciphertext*, *nonce*, atau *authentication tag* di basis data harus terdeteksi secara otomatis dan ditolak sebelum data dikembalikan ke aplikasi.
3. **Context Binding (Pengikatan Konteks Antar-Vault):** *Ciphertext* dari satu kompartemen Vault (misalnya `v-1`) tidak boleh dapat disalin atau dipindahkan oleh penyerang ke kompartemen Vault lain (misalnya `v-2` milik pengguna lain) dan didekripsi secara sah.

---

## 2. Data yang Perlu Dilindungi

| Kategori Data | Kolom / Entitas | Strategi Perlindungan pada v0.2 | Status Penyimpanan di PostgreSQL |
|---|---|---|---|
| **Konten / Deskripsi Rahasia Vault** | `Vault.description` | Dienkripsi dengan **AES-256-GCM** + **AAD kontekstual (`vault.id`)** sebelum disimpan ke PostgreSQL | Disimpan sebagai *ciphertext* berformat `enc:v1:<nonce_b64>:<ciphertext_b64>` |
| **Kunci Enkripsi Server** | `LASTKEY_ENCRYPTION_KEY_BASE64` | Disimpan khusus di *environment variable* sisi server (32 byte dari CSPRNG), tidak pernah di-commit ke Git (`R05`) | Tidak disimpan di database maupun kode sumber |
| **Password Akun Pengguna** | `User.passwordHash` | Di-hash satu arah menggunakan **bcrypt** (*cost factor* 12) (`R01`) | Disimpan sebagai *bcrypt hash* (`$2b$12$...`), bukan *plaintext* |
| **Token Sesi Autentikasi** | Cookie `lastkey_session` | Ditandatangani dengan **HMAC-SHA256** menggunakan `LASTKEY_SESSION_SECRET` (`R01`) | Cookie `httpOnly`, `sameSite=lax` |
| **Metadata Relasional & Operasional** | `Vault.id`, `Vault.name`, `Vault.status`, `Vault.recipientId`, `Vault.ownerId`, `CheckIn` | Tetap berupa metadata non-rahasia agar dapat di-index, di-filter, dan menjaga *referential integrity* melalui Prisma ORM | Plaintext tervalidasi (Zod 4 & RBAC) |

---

## 3. Mekanisme AEAD yang Dipilih

Mekanisme yang dipilih adalah **Authenticated Encryption with Associated Data (AEAD)** menggunakan algoritma **AES-256-GCM** (*Advanced Encryption Standard* dengan panjang kunci 256-bit dalam *Galois/Counter Mode*), yang diimplementasikan melalui pustaka teraudit **`@noble/ciphers` (`@noble/ciphers/aes.js`)** versi `^2.4.0`.

Tidak ada algoritma kriptografi buatan sendiri (*custom cryptography*) yang digunakan.

---

## 4. Alasan Pemilihan AES-256-GCM

1. **Perlindungan Ganda (Kerahasiaan + Integritas sekaligus):** AES-GCM menggabungkan penyandian *Counter Mode (CTR)* untuk kerahasiaan dan *Galois Message Authentication Code (GMAC/GHASH)* untuk otentikasi integritas dalam satu operasi terpadu, sehingga terhindar dari kerentanan *padding oracle* yang sering terjadi pada mode `AES-CBC`.
2. **Dukungan Native terhadap AAD (*Additional Authenticated Data*):** Mode GCM memungkinkan pengikatan metadata konteks (seperti ID Vault dan jenis field) ke dalam perhitungan *authentication tag* tanpa perlu mengenkripsi ID Vault tersebut.
3. **Standarisasi Industri:** AES-256-GCM distandarisasi dalam **NIST SP 800-38D** dan digunakan secara luas pada protokol keamanan modern (TLS 1.3, penyimpanan brankas digital).
4. **Kualitas Pustaka `@noble/ciphers`:** Pustaka `@noble/ciphers` merupakan implementasi TypeScript/JavaScript murni yang bebas dari ketergantungan *supply-chain* berlapis, mudah diaudit, dan memiliki perilaku deterministik lintas lingkungan Node.js maupun kontainer Docker.

---

## 5. Panjang Key

- **Panjang Kunci:** **256 bit (32 byte)**.
- **Validasi Ketat:** Fungsi `encrypt()` dan `decrypt()` di `crypto/aes-gcm.ts` serta fungsi `getServerEncryptionKey()` memvalidasi bahwa kunci wajib berupa `Uint8Array` dengan panjang tepat `32 byte` (`KEY_LENGTH = 32`). Jika panjang kunci kurang atau lebih dari 32 byte (misalnya 16 byte atau 64 byte), fungsi langsung melempar `Error` dan membatalkan operasi.

---

## 6. Sumber Random / CSPRNG

- **Sumber Entropi:** Seluruh pembangkitan nilai acak kriptografis (*key generation* melalui `generateKey()` dan pembuatan *nonce* unik setiap enkripsi) menggunakan **CSPRNG (*Cryptographically Secure Pseudo-Random Number Generator*)** bawaan platform melalui Web Crypto API standar:
  ```ts
  crypto.getRandomValues(bytes)
  ```
- Pada saat membangkitkan kunci melalui CLI untuk `.env`, digunakan modul CSPRNG Node.js:
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  ```
- Fungsi `Math.random()` **tidak pernah digunakan** di bagian mana pun.

---

## 7. Nonce / IV

- **Panjang Nonce:** **96 bit (12 byte)** (`NONCE_LENGTH = 12`), sesuai rekomendasi utama NIST SP 800-38D untuk efisiensi dan keamanan GHASH optimal tanpa derivasi `J0` tambahan.
- **Keunikan Nonce:** Setiap pemanggilan `encrypt()` atau `encryptVaultField()` membangkitkan *nonce* 12 byte baru secara acak menggunakan CSPRNG (`crypto.getRandomValues`). Bahkan ketika *plaintext* yang sama dienkripsi berulang kali menggunakan kunci yang sama (atau saat *Vault* diperbarui melalui `updateVaultAction`), *nonce* baru selalu dibangkitkan sehingga menghasilkan *ciphertext* dan *nonce* yang berbeda.
- **Penyimpanan Nonce:** *Nonce* tidak bersifat rahasia tetapi wajib unik dan utuh; *nonce* dikodekan ke Base64 dan disimpan bersama *ciphertext* di dalam format amplop terstruktur `enc:v1:<nonce_base64>:<ciphertext_base64>`.

---

## 8. AAD (*Additional Authenticated Data*) dan Konteksnya

Pada LastKey `v0.2`, **AAD** digunakan untuk mengikat *ciphertext* dengan konteks kompartemen Vault tempat data tersebut berada. Fungsi `buildVaultAAD(vaultId, field)` pada `crypto/aes-gcm.ts` membentuk byte UTF-8 dengan format kanonik:

```text
lastkey:v1:vault:<vaultId>:<field>
```

Contoh untuk deskripsi kompartemen `v-1`:
```text
lastkey:v1:vault:v-1:description
```

**Manfaat Keamanan AAD pada LastKey:**
- Saat `v-1` dienkripsi, AAD `lastkey:v1:vault:v-1:description` dimasukkan ke `gcm(key, nonce, aad)`.
- Saat `v-1` dibaca kembali dari PostgreSQL, server merekonstruksi AAD dari `vault.id` baris tersebut (`lastkey:v1:vault:v-1:description`) dan memasukkannya ke `gcm(key, nonce, aad).decrypt(ciphertext)`.
- Apabila penyerang menyalin nilai kolom `description` terenkripsi dari `v-1` ke `v-2` di database (*ciphertext transplant attack*), proses dekripsi pada `v-2` akan menggunakan AAD `lastkey:v1:vault:v-2:description`. Karena AAD berbeda dengan saat enkripsi, verifikasi *authentication tag* GCM otomatis gagal dan sistem menolak mendekripsi data.

---

## 9. Authentication Tag

- **Panjang Tag:** **128 bit (16 byte)** (`TAG_LENGTH = 16`).
- **Perilaku Pustaka `@noble/ciphers`:** Berdasarkan implementasi dan definisi tipe `@noble/ciphers/aes.js`, instans `gcm(key, nonce, aad)` menghasilkan *authentication tag* 16 byte tetap (`tagLength = 16`) dan **menggabungkannya secara langsung di bagian akhir (*appended*) dari array `ciphertext`** yang dikembalikan oleh `cipher.encrypt(plaintext)`.
  - Dengan demikian, panjang `ciphertext` yang dihasilkan selalu `plaintext.length + 16` byte.
  - Saat `decrypt()` dipanggil, fungsi memvalidasi bahwa `ciphertext.length >= 16` sebelum menyerahkan `ciphertext` ke `cipher.decrypt()`, yang memisahkan 16 byte terakhir sebagai *tag*, menghitung ulang GHASH atas AAD dan *ciphertext*, serta membandingkan *tag* secara *constant-time*.

---

## 10. Representasi Input dan Output

1. **Level Primitif (`crypto/aes-gcm.ts`):**
   - **Input `encrypt(plaintext, key, aad?)`:**
     - `plaintext`: `Uint8Array`
     - `key`: `Uint8Array` (wajib 32 byte)
     - `aad` (opsional): `Uint8Array`
   - **Output (`EncryptedData`):**
     - `ciphertext`: `Uint8Array` (berisi *raw ciphertext* + 16-byte *authentication tag*)
     - `nonce`: `Uint8Array` (12 byte)
     - `aad` (jika diberikan): `Uint8Array`

2. **Level Penyimpanan Database (`serializeEncryptedPayload` & `encryptVaultField`):**
   - String teks UTF-8 diubah menjadi `Uint8Array` menggunakan `TextEncoder`.
   - Hasil enkripsi diserialisasi menjadi string berformat versi eksplisit:
     ```text
     enc:v1:<nonce_base64>:<ciphertext_and_tag_base64>
     ```
   - Saat deserialisasi (`deserializeEncryptedPayload`), format diverifikasi secara ketat: harus memiliki awalan `enc:v1:`, tepat 4 segmen yang dipisahkan titik dua (`:`), kedua segmen berupa string Base64 yang valid, panjang *nonce* hasil decode tepat 12 byte, dan panjang *ciphertext* minimal 16 byte.

---

## 11. Tempat Penyimpanan Kunci

- Kunci enkripsi utama disimpan pada variabel lingkungan (*environment variable*) **khusus sisi server**:
  ```text
  LASTKEY_ENCRYPTION_KEY_BASE64
  ```
- **Aturan Perlindungan Kunci (`R05`):**
  1. Variabel ini **tidak** menggunakan awalan `NEXT_PUBLIC_`, sehingga Next.js menjamin nilai kunci hanya tersedia di lingkungan Node.js server (Server Components & Server Actions) dan tidak pernah dibundel ke JavaScript peramban.
  2. File `.env` terdaftar di `.gitignore` sehingga kunci tidak pernah masuk ke dalam *commit* atau repositori GitHub.
  3. Repositori hanya menyediakan template `.env.example` yang berisi *placeholder* tanpa nilai kunci asli.

---

## 12. Penanganan Kegagalan (*Fail-Closed*)

Seluruh operasi kriptografi pada LastKey menerapkan prinsip **Fail-Closed**:

1. **Kunci Tidak Tersedia atau Tidak Valid:** Jika `LASTKEY_ENCRYPTION_KEY_BASE64` kosong, bukan Base64 yang sah, atau hasil decode tidak berukuran 32 byte, `getServerEncryptionKey()` langsung melempar `Error` dan menghentikan operasi. Sistem **tidak pernah** menggunakan *fallback key* statis atau kunci *default*.
2. **Kegagalan Verifikasi Tag / Ciphertext Termodifikasi / AAD Tidak Cocok:** Jika `decryptVaultField()` mendeteksi perubahan satu bit pun pada *nonce*, *ciphertext*, *tag*, atau ketidakcocokan AAD (`vault.id`), pustaka `@noble/ciphers` melempar pengecualian (`Error`).
3. **Pencegahan Kebocoran Ciphertext:** Pada `lib/actions/vault-actions.ts` (`getVaultsFromDb` dan `getVaultByIdFromDb`), apabila dekripsi sebuah kompartemen gagal, server menolak mengembalikan kompartemen tersebut (`return null` pada detail vault) dan **tidak pernah** mengembalikan string `enc:v1:...` mentah sebagai *plaintext* kepada pengguna.

---

## 13. Keterbatasan Implementasi v0.2 dan Rencana Pengembangan

1. **Single Master Key Server-Side:** Pada `v0.2`, seluruh kompartemen menggunakan satu kunci enkripsi tingkat aplikasi (`LASTKEY_ENCRYPTION_KEY_BASE64`) yang dikombinasikan dengan *nonce* unik per operasi dan AAD unik per `vault.id`. Pada tahap berikutnya, direncanakan penerapan *Envelope Encryption* (setiap Vault memiliki *Data Encryption Key / DEK* tersendiri yang dibungkus oleh *Key Encryption Key / KEK* atau KMS).
2. **Rotasi Kunci (*Key Rotation*):** Format payload sudah menyertakan penanda versi (`enc:v1:...`) untuk memfasilitasi migrasi ke `enc:v2:...` saat dilakukan rotasi kunci di masa mendatang, namun mekanisme *automated re-encryption job* belum diimplementasikan pada `v0.2`.
3. **Enkripsi File Biner & Shamir Secret Sharing:** Pada `v0.2`, fokus integrasi kriptografi ke PostgreSQL berada pada atribut data sensitif Vault (`Vault.description`), sedangkan penyimpanan objek file biner terenkripsi penuh dan pembagian kunci *Shamir's Secret Sharing* kepada *Recipient* saat *grace period* habis merupakan cakupan pengembangan *secure release* pada tahap selanjutnya.

---

# Bagian B — Keputusan Arsitektur Pengelolaan Siklus Hidup Kunci (`v0.3`)

Bagian ini mendokumentasikan keputusan final arsitektur pengelolaan siklus hidup kunci (*Key Management Lifecycle*) untuk **Tugas 3 Bagian B (Sub-CPMK 5)** yang telah diimplementasikan secara terintegrasi pada [`crypto/key-manager.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/crypto/key-manager.ts) dan [`lib/vault-release.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/lib/vault-release.ts).

---

## 14. Kebutuhan Siklus Hidup Kunci pada LastKey

Dengan masuknya mekanisme kunci publik (**Ed25519** untuk tanda tangan digital *Release Bundle* dan **X25519 ECDH + HKDF-SHA256** untuk pembungkusan kunci kepada *Emergency Recipient*) melengkapi **AES-256-GCM** dari `v0.2`, LastKey mengelola empat kelompok kunci:
1. **Key Encryption Key (KEK)** (`AES-256`, server-only) — membungkus DEK Vault.
2. **Data Encryption Key (DEK)** (`AES-256`, per-vault / per-release) — mengenkripsi konten sensitif Vault.
3. **Release Signing Keypair** (`Ed25519`) — menandatangani amplop *Emergency Release*.
4. **Recipient Key-Exchange Keypair** (`X25519`) — pertukaran kunci asimetris antara LastKey dan *Emergency Recipient*.

Kebutuhan keamanan yang wajib dipenuhi pada keempat fase siklus hidup kunci:

| Fase Siklus Hidup | Kebutuhan Fungsional & Keamanan pada LastKey |
| :--- | :--- |
| **1. Pembangkitan (*Generation*)** | Semua kunci wajib dibangkitkan dari CSPRNG terstandar (`crypto.getRandomValues` / `node:crypto.generateKeyPairSync` untuk Ed25519 & X25519) dengan panjang minimum 256-bit (simetris) atau kurva modern 25519, serta diberi penanda unik `kid` (16-hex SHA-256 fingerprint). |
| **2. Penyimpanan (*Storage*)** | Kunci privat/KEK tidak pernah masuk ke Git, Docker image, log, maupun client bundle. Kunci privat X25519 milik *Emergency Recipient* disimpan eksklusif di sisi *Recipient*; server hanya menyimpan kunci publik SPKI PEM. |
| **3. Rotasi & Pencabutan (*Rotation & Revocation*)** | Rotasi KEK harus dapat dilakukan secara berkala (90 hari) atau darurat **tanpa perlu mendekripsi dan mengenkripsi ulang seluruh payload Vault** (*re-wrap DEK only*). Kunci penandatangan Ed25519 atau kunci publik Recipient yang terkompromi harus dapat dicabut segera melalui *Key Revocation Registry* berdasarkan `kid`. |
| **4. Pemusnahan (*Destruction*)** | Buffer kunci sementara di memori RAM (`sharedSecret`, `kek`, `dek` plaintext) wajib di-`zeroize` (`Uint8Array.fill(0)`) segera pada blok `finally`. Penghapusan permanen Vault atau pensiun KEK lama menerapkan *crypto-shredding* (menghapus kunci pembungkus sehingga ciphertext tidak dapat dipulihkan lagi). |

---

## 15. Alternatif Pengelolaan Kunci yang Dibandingkan

Tiga alternatif arsitektur pengelolaan kunci dievaluasi untuk kebutuhan LastKey `v0.3`:

### Alternatif 1 — *Single Static Server Master Key* di `.env` (Baseline `v0.2`)
- Satu kunci simetris statis `LASTKEY_ENCRYPTION_KEY_BASE64` mengenkripsi seluruh `Vault.description` secara langsung, dan satu pasangan Ed25519 disimpan statis di `.env` tanpa `kid` atau lapisan pembungkusan DEK.
- **Kelebihan**: Implementasi paling sederhana, biaya nol, tanpa perubahan tabel database.
- **Kekurangan**: Rotasi kunci mewajibkan *downtime/maintenance* untuk mendekripsi & mengenkripsi ulang seluruh baris Vault di PostgreSQL; satu kebocoran kunci berdampak ke semua kompartemen (*blast radius* maksimum); tidak mendukung pencabutan kunci berbasis `kid`.

### Alternatif 2 — *Local Envelope Encryption* (KEK di Server Env + Per-Vault DEK Terbungkus + `kid` & Revocation Registry)
- Setiap kompartemen Vault memiliki **DEK 256-bit unik** yang mengenkripsi payload Vault, lalu DEK tersebut dibungkus oleh **KEK berversi (`kek-v1`, `kek-v2`)** menggunakan AES-256-GCM + AAD (`lastkey:envelope:<kekId>:<vaultId>`).
- Kunci publik Ed25519 & X25519 dikelola dengan identifier `kid` dan daftar pencabutan (*Revocation List*) sehingga kunci terkompromi langsung ditolak pada verifikasi.
- **Kelebihan**: Rotasi KEK sangat cepat (*re-wrap* 32-byte DEK saja tanpa menyentuh payload, terukur `< 1 ms` pada eksperimen); mendukung *crypto-shredding* per-vault; tidak ada biaya cloud tambahan; berjalan 100% lokal di Docker Compose + PostgreSQL.
- **Kekurangan**: KEK masih berada di memori proses server aplikasi saat runtime (belum terisolasi dalam HSM fisik), sehingga tetap bergantung pada hardening VM & container (`docker-compose.yml` + UFW).

### Alternatif 3 — *External Cloud KMS / Managed HSM* (AWS KMS / GCP Cloud KMS / HashiCorp Vault Enterprise)
- KEK dan operasi penandatanganan Ed25519/ECDSA disimpan sepenuhnya di dalam layanan KMS/HSM eksternal; kunci privat tidak pernah keluar dari modul HSM, dan aplikasi memanggil API KMS melalui mTLS/IAM.
- **Kelebihan**: Isolasi kunci tingkat perangkat keras (FIPS 140-3), rotasi KEK otomatis terkelola, *audit trail* bawaan tingkat enterprise.
- **Kekurangan**: Membutuhkan akun cloud berbayar / infrastruktur tambahan di luar container lokal, menambah latensi jaringan pada setiap operasi kriptografi, serta menimbulkan ketergantungan eksternal (*vendor lock-in* & ketersediaan internet) yang tidak sesuai dengan environment praktikum/self-hosted lokal LastKey saat ini.

---

## 16. Kriteria Evaluasi & Matriks Perbandingan

Setiap alternatif dinilai pada skala **1 (Kurang)** hingga **5 (Sangat Baik)** dengan bobot yang mencerminkan prioritas risiko LastKey (`R02`, `R05`):

| Kriteria Evaluasi | Bobot | Alternatif 1 (Static `.env` Key) | Alternatif 2 (Local Envelope + `kid` Revocation) | Alternatif 3 (External Cloud KMS / HSM) |
| :--- | :---: | :---: | :---: | :---: |
| **1. Keamanan & Isolasi Dampak Kompromi (*Blast Radius*)** | 30% | 2 (0,60) — 1 kunci untuk semua data | 4 (1,20) — DEK unik per-vault + AAD + zeroization | 5 (1,50) — Isolasi HSM penuh |
| **2. Kemudahan Rotasi, Pencabutan, & Pemusnahan (*Crypto-Shredding*)** | 25% | 1 (0,25) — Wajib re-enkripsi semua data | 5 (1,25) — Re-wrap DEK `< 1 ms` + revocation `kid` | 5 (1,25) — Rotasi otomatis terkelola |
| **3. Kesesuaian Skala, Biaya, & Kemandirian Self-Hosted/Lokal** | 20% | 5 (1,00) — Gratis & offline | 5 (1,00) — Gratis, lokal, tanpa cloud eksternal | 1 (0,20) — Berbayar & butuh cloud/internet |
| **4. Kompleksitas Implementasi & Integrasi Docker/Prisma** | 15% | 5 (0,75) — Sudah ada di `v0.2` | 4 (0,60) — Minimal, kompatibel penuh dengan `@noble/ciphers` & `node:crypto` | 2 (0,30) — Butuh SDK cloud, IAM, & jaringan eksternal |
| **5. Auditabilitas & Kepatuhan *Fail-Closed*** | 10% | 3 (0,30) — Tanpa versi `kid` | 4 (0,40) — Versi `kekId`/`signerKeyId` tercatat di log JSON | 5 (0,50) — Audit log HSM terpisah |
| **Total Skor Terbobot (Maks. 5,00)** | **100%** | **2,90** | **4,45 (TERPILIH)** | **3,75** |

---

## 17. Keputusan Akhir & Bukti Eksperimen

**Keputusan**: LastKey memilih **Alternatif 2 — *Local Envelope Encryption* (KEK/DEK berversi) + *Key ID (`kid`) & Revocation Registry*** sebagai desain resmi pengelolaan siklus hidup kunci menuju **`v0.3`**, dengan antarmuka abstraksi (*key provider interface*) agar di masa depan KEK dapat dipindahkan ke **Alternatif 3 (Cloud KMS/HSM)** untuk deployment enterprise tanpa mengubah format enkripsi payload Vault.

### Ringkasan Rancangan Siklus Hidup Kunci Terpilih
1. **Pembangkitan**: CSPRNG 256-bit untuk KEK & per-vault DEK; `Ed25519` & `X25519` melalui `node:crypto.generateKeyPairSync`; setiap kunci publik ditandai `kid` 16-hex SHA-256.
2. **Penyimpanan**: KEK & Ed25519 private key di server secret store (`.env` `chmod 600` / Docker env, di luar Git); DEK tersimpan hanya dalam bentuk terbungkus (`wrappedDek`) di database/release bundle; X25519 private key disimpan eksklusif oleh *Emergency Recipient*.
3. **Rotasi & Pencabutan**:
   - Rotasi KEK berkala tiap 90 hari cukup melakukan *unwrap* + *re-wrap* atas 32-byte DEK (`kek-v1` $\rightarrow$ `kek-v2`) tanpa mengubah ciphertext payload.
   - Pencabutan kunci penandatangan Ed25519 atau kunci Recipient dilakukan dengan menambahkan `kid` ke *Revocation Registry* sehingga verifikasi langsung menolak secara *fail-closed*.
4. **Pemusnahan**: `fill(0)` (*zeroization*) segera atas buffer `sharedSecret`, `kek`, dan `dek` plaintext di RAM pada blok `finally`, serta penghancuran DEK/KEK usang (*crypto-shredding*) saat vault dihapus permanen.

### Verifikasi Eksperimen & Integrasi Produk (`crypto/key-manager.ts` & `tests/key-management-feature.vitest.test.ts`)
Eksperimen awal diverifikasi melalui `npx tsx crypto/key-lifecycle-experiment.ts`, lalu diimplementasikan penuh ke dalam modul produksi [`crypto/key-manager.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/crypto/key-manager.ts) yang terhubung ke [`lib/vault-release.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/lib/vault-release.ts) serta diuji otomatis melalui `npx vitest run tests/key-management-feature.vitest.test.ts` (`KM-01` s.d. `KM-05`).

---

## 18. Konsekuensi Keputusan & Pemicu Peninjauan Ulang (*Review Triggers*)

### Konsekuensi Positif & Trade-off yang Diterima
1. **Rotasi KEK Tanpa Re-enkripsi Payload Data**: Merotasi `kek-v1` ke `kek-v2` hanya membuka dan membungkus ulang DEK 32-byte per kompartemen (`payloadReencrypted: false`), menghilangkan risiko korupsi *ciphertext* payload dan memangkas paparan *plaintext* di memori server menjadi nol byte.
2. **Pemisahan Tegas Rotasi Terencana vs Kompromi Darurat**: Rotasi kuartalan menurunkan kunci penandatangan lama ke status `VERIFY_ONLY` sehingga paket *release* historis yang sah tetap dapat diverifikasi, sedangkan pelaporan kompromi (`reportKeyCompromiseAndRevoke`) menandai `kid` sebagai `REVOKED`, melakukan `fill(0)` atas kunci privat di RAM, merotasi kunci penandatangan aktif secara otomatis, dan menolak seluruh paket ber-`kid` tersebut secara *fail-closed*.
3. **Konsekuensi Operasional yang Harus Dikelola**: Karena KEK aktif berada pada memori proses backend (bukan HSM perangkat keras eksternal), perlindungan host/container (`docker-compose.yml` jaringan `internal: true`, container non-root, izin `.env` `chmod 600`, dan pemindaian `gitleaks`) menjadi prasyarat mutlak yang wajib dijaga bersama kontrol KKS (`sec-0.3`). Selain itu, memusnahkan versi KEK lama (`destroyKek`) bersifat permanen (*crypto-shredding*), sehingga seluruh amplop aktif wajib dipastikan telah dimigrasikan ke versi KEK terbaru sebelum `destroyKek` dieksekusi.

### Pemicu Peninjauan Ulang (*Review Triggers*)
Keputusan menggunakan **Alternatif 2 (*Local Envelope Encryption + `kid` Revocation Registry*)** wajib ditinjau ulang untuk migrasi ke **Alternatif 3 (*External Cloud KMS / FIPS 140-3 HSM*)** apabila salah satu kondisi berikut terpenuhi:
1. **Perubahan Skala Arsitektur (*Multi-Node Horizontal Scaling*)**: Deployment LastKey berkembang dari satu node Docker Compose menjadi lebih dari satu replika server aktif (*load-balanced cluster*) yang membutuhkan sinkronisasi status `REVOKED` dan versi KEK lintas node secara *real-time*.
2. **Tuntutan Regulasi / Kepatuhan Eksternal**: Produk mulai menyimpan dokumen wasiat bernilai hukum atau aset finansial nyata yang mensyaratkan sertifikasi penyimpanan kunci tingkat perangkat keras (**FIPS 140-3 Level 3** atau setara) di mana material KEK tidak pernah boleh berada di RAM proses aplikasi.
3. **Volume Kompartemen Melebihi Ambang Batch Lokal**: Jumlah kompartemen aktif melampaui `100.000` Vault sehingga orkestrasi rotasi `wrappedDek` membutuhkan antrean pekerjaan terkelola (*managed KMS automatic key rotation*).
4. **Insiden Keamanan Host**: Terjadi insiden kompromi tingkat container/OS pada server aplikasi (eksekusi Playbook `PB-02`), atau terbitnya advisori kriptografi baru terhadap pustaka/primitif yang digunakan.

---

## 19. Bukti Pengukuran & Hasil Pengujian Pendukung Keputusan

Keputusan pemilihan Alternatif 2 didukung oleh dua pengukuran nyata yang dapat diulang otomatis di repositori:

1. **Eksperimen Siklus Hidup Kunci (`npx tsx crypto/key-lifecycle-experiment.ts`)**:
   - Status seluruh asersi: `ALL_ASSERTIONS_PASSED`.
   - Waktu rotasi amplop tunggal (`kek-v1` $\rightarrow$ `kek-v2`): **`~0,4 – 3,2 ms`** dengan `payloadReencryptedDuringKekRotation: false` dan `zeroizationVerified: true`.
2. **Uji Komparatif Sebelum vs Sesudah Fitur pada 25 Kompartemen @ 8 KB (`KM-05` di `tests/key-management-feature.vitest.test.ts`)**:
   - **Sebelum Fitur (Alternatif 1 — Static Master Key `v0.2`)**: Rotasi kunci memaksa dekripsi dan enkripsi ulang penuh sebesar **`204.800 byte` (200 KB)** *plaintext* rahasia di RAM.
   - **Sesudah Fitur (Alternatif 2 — Envelope KEK/DEK `v0.3`)**: Rotasi `kek-v1` $\rightarrow$ `kek-v2` memproses **`0 byte`** *plaintext* payload (`ciphertextPayload` tetap identik 100%, hanya 32-byte DEK per kompartemen yang dibungkus ulang) serta lulus seluruh uji negatif *crypto-shredding* (`KM-02`) dan pencabutan kompromi kunci `Ed25519`/`X25519` (`KM-03`, `KM-04`).



