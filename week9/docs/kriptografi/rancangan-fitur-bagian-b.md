# Rancangan Fitur Bagian B — Pengelolaan Siklus Hidup Kunci Amplop (*Envelope Key Manager*) & Penanganan Kompromi Kunci (*Key Compromise Registry*)

Dokumen ini merumuskan rancangan fitur kriptografi terintegrasi **Tugas 3 Bagian B (Sub-CPMK 5)** pada produk **LastKey — Secure Digital Vault & Dead Man's Switch** (`v0.3`).

---

## 1. Perumusan Masalah Spesifik pada Produk LastKey

Pada Milestone 2 (`v0.2`), LastKey mengenkripsi catatan rahasia kompartemen (`Vault.description`) secara *fail-closed* menggunakan **AES-256-GCM + AAD**, namun masih mengandalkan satu kunci master simetris statis di sisi server (`LASTKEY_ENCRYPTION_KEY_BASE64`). Ketika LastKey diperluas pada Milestone 3 (`v0.3`) untuk mendukung **pelepasan darurat terverifikasi (*Emergency Release*)** kepada ahli waris/wali (*Emergency Recipient*) saat *Dead Man's Switch* jatuh tempo, muncul tiga masalah keamanan nyata yang tidak dapat diselesaikan oleh kunci simetris statis tunggal:

1. **Hambatan Rotasi Kunci Berkala & Darurat**: Dengan kunci statis tunggal, merotasi kunci server mengharuskan aplikasi mendekripsi dan mengenkripsi ulang seluruh *payload* kompartemen Vault di PostgreSQL (berisiko *downtime* dan memperluas paparan *plaintext* di memori).
2. **Dampak Kompromi Kunci Penandatangan atau Kunci Penerima (*Blast Radius*)**: Apabila kunci privat penandatangan **Ed25519** milik otoritas/pemilik atau perangkat penyimpan kunci privat **X25519** milik *Emergency Recipient* dicuri/bocor, sistem tanpa manajemen pencabutan kunci (*revocation*) tetap akan mempercayai paket *release* palsu atau tetap membungkus rahasia Vault ke kunci penerima yang telah dikuasai penyerang.
3. **Ketiadaan Pemusnahan Kriptografis Terarah (*Crypto-Shredding*)**: Ketika suatu versi kunci pembungkus dipensiunkan atau kompartemen dihapus permanen, salinan *ciphertext* lama di cadangan (*backup*) masih berpotensi dibuka apabila kunci lama tidak dimusnahkan secara eksplisit (*zeroization*).

---

## 2. Pengguna yang Dilayani

| Peran Pengguna | Kebutuhan & Manfaat Keamanan dari Fitur Ini |
| :--- | :--- |
| **Vault Owner (`OWNER`)** | Memperoleh isolasi kunci per-kompartemen (*per-vault DEK*), kemudahan rotasi *Key Encryption Key* (`kek-v1` $\rightarrow$ `kek-v2`) dalam hitungan milidetik tanpa menyentuh *ciphertext* data rahasia, serta kemampuan mencabut segera kunci *Emergency Recipient* yang perangkatnya hilang/dicuri sebelum rahasia Vault dilepaskan. |
| **Emergency Recipient (`RECIPIENT`)** | Menerima *Signed & Wrapped Vault Release Bundle* yang hanya dapat didekripsi oleh kunci privat **X25519** miliknya sendiri, dapat memverifikasi keaslian tanda tangan **Ed25519** serta status aktif/pencabutan kunci (`kid`) melalui *Trusted Key Registry*, dan terlindung dari paket palsu apabila kunci lama telah dicabut (*fail-closed*). |
| **Security / Incident Responder** | Dapat mengeksekusi prosedur tanggap insiden kompromi kunci (`PB-02`) secara terprogram melalui `reportKeyCompromiseAndRevoke(kid, reason)` yang langsung mencabut `kid`, memusnahkan buffer kunci privat di RAM (`fill(0)`), merotasi kunci penandatangan aktif secara otomatis, dan mencatat audit log `CRITICAL`. |

---

## 3. Model Ancaman Spesifik Fitur

1. **T1 — Pemalsuan Paket Pelepasan (*Forged Release Attestation*)**: Penyerang mencoba mengirimkan bundel *release* palsu kepada *Recipient* menggunakan kunci Ed25519 yang tidak sah atau kunci lama yang telah bocor.
2. **T2 — Kompromi Perangkat *Emergency Recipient***: Laptop/ponsel *Recipient* yang menyimpan kunci privat X25519 dicuri sebelum *Dead Man's Switch* aktif; penyerang mencoba meminta atau membuka paket *release* dengan kunci tersebut.
3. **T3 — Substitusi Kunci Publik / *Key ID (`kid`) Spoofing***: Penyerang mengganti `signerPublicKeyPem` pada bundel JSON sambil mempertahankan `signerKeyId` asli untuk mengelabui verifikator.
4. **T4 — Kebocoran Kunci Pembungkus Lama pada Cadangan (*Stale KEK Exposure*)**: Penyerang memperoleh *ciphertext* lama dan mencoba membukanya menggunakan versi KEK yang seharusnya sudah dipensiunkan.
5. **T5 — Serangan *Context Transplant***: Penyerang memindahkan `wrappedDek` dari kompartemen `v-1` ke kompartemen `v-2` atau mengganti metadata `vaultId` pada amplop *release*.

---

## 4. Cara Kerja & Penggabungan Mekanisme Kriptografi

Fitur ini diimplementasikan pada [`crypto/key-manager.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/crypto/key-manager.ts) dan diintegrasikan langsung ke alur utama pelepasan Vault pada [`lib/vault-release.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/lib/vault-release.ts), [`app/api/v1/vaults/[id]/release-package/route.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/app/api/v1/vaults/%5Bid%5D/release-package/route.ts), serta [`app/api/v1/vaults/verify-release/route.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/app/api/v1/vaults/verify-release/route.ts).

```mermaid
flowchart TD
    A["1. Pembangkitan Kunci (CSPRNG)"] --> B["KEK Berversi (kek-v1, kek-v2)\n+ Per-Vault DEK 256-bit"]
    A --> C["Ed25519 Authority Signing Keypair\n+ X25519 Recipient Keypair"]
    B --> D["2. Envelope Encryption (AES-256-GCM + AAD)\nDEK -> Payload | KEK -> Wrapped DEK"]
    C --> E["Trusted Public Key Registry\nPinning SHA-256 SPKI Fingerprint (kid)"]
    D --> F["3a. Rotasi KEK (rotateEnvelopeKek)\nUnwrap & Re-wrap 32B DEK tanpa ubah Payload"]
    E --> G["3b. Signed Release Bundle\nX25519 ECDH + HKDF-SHA256 + Ed25519 Sign"]
    E --> H["4. Penanganan Kompromi (reportKeyCompromiseAndRevoke)\nMark REVOKED + Zeroize RAM + Auto-Rotate Signer"]
    H --> I["Verifikasi Fail-Closed\nTolak pembuatan & pembukaan paket ber-kid REVOKED"]
    G --> I
```

### Penggabungan Empat Mekanisme Secara Tepat
1. **Envelope Encryption (`AES-256-GCM` dua lapis dengan AAD berbeda)**:
   - Lapis data: `DEK` (32 byte CSPRNG unik) mengenkripsi data sensitif dengan AAD `lastkey:v1:vault:<vaultId>:<field>`.
   - Lapis pembungkus kunci: `KEK` berversi (`kek-v1`, `kek-v2`) membungkus `DEK` dengan AAD `lastkey:v3:envelope:<kekId>:<vaultId>:<field>`.
   - Saat rotasi KEK (`rotateEnvelopeKek`), hanya `wrappedDek` 32 byte yang dibuka dan dibungkus ulang ke `kek-v2`; `ciphertextPayload` **sama sekali tidak didekripsi atau dienkripsi ulang**.
2. **Pertukaran Kunci Hibrida (`X25519 Ephemeral-Static ECDH` + `HKDF-SHA256` + `AES-256-GCM`)**:
   - Setiap pembuatan paket *release* membangkitkan kunci *ephemeral* X25519 sekali pakai (*forward secrecy*), menurunkan kunci pembungkus via `HKDF-SHA256` dengan `salt` acak 16 byte dan `info = vault:<vaultId>:recipient:<recipientId>`, membungkus DEK *release*, lalu melakukan `sharedSecret.fill(0)` dan `kek.fill(0)`.
3. **Tanda Tangan Digital & Verifikasi Keaslian Kunci Publik (`Ed25519` + `SHA-256 SPKI kid`)**:
   - Seluruh amplop kanonik (`version`, `vaultId`, `recipientId`, `recipientEmail`, `recipientKeyId`, `signerKeyId`, `issuedAt`, `wrappedKey`, `encryptedPayload`) ditandatangani dengan **Ed25519**.
   - Verifikasi menerapkan urutan **Check-Revocation $\rightarrow$ Verify-Signature $\rightarrow$ Verify-Pinned-Fingerprint $\rightarrow$ Unwrap-and-Decrypt** (*Verify-then-Decrypt*, *fail-closed*).
4. **Penanganan Kompromi Kunci (`reportKeyCompromiseAndRevoke`) & Pemusnahan (`destroyKek`)**:
   - Membedakan **rotasi terencana** (`rotateAuthoritySigningKey` menurunkan kunci lama ke `VERIFY_ONLY` agar arsip sah tetap terverifikasi) dari **kompromi darurat** (`reportKeyCompromiseAndRevoke` menandai `kid` sebagai `REVOKED`, menghapus kunci privat dari RAM dengan `Buffer.fill(0)`, merotasi penandatangan aktif secara otomatis, mencatat log `CRITICAL`, dan menolak seluruh paket yang terkait dengan `kid` tersebut secara *fail-closed*).

---

## 5. Asumsi dan Batas Keamanan Eksplisit (*Security Assumptions & Boundaries*)

### Asumsi Keamanan
1. **Integritas Runtime Host & CSPRNG OS**: Sistem operasi Linux dan runtime Node.js diasumsikan menyediakan sumber entropi CSPRNG (`/dev/urandom` / `getrandom(2)`) yang sehat dan tidak disusupi pada level *kernel/root*.
2. **Kerahasiaan Kunci Privat Recipient di Perangkat Klien**: Kunci privat X25519 milik *Emergency Recipient* dibangkitkan dan disimpan oleh *Recipient* (misal di *password manager* lokal); server LastKey hanya menerima dan mem-pin `recipientPublicKeyPem` (SPKI PEM).
3. **Kanal Pendaftaran Awal Kunci Publik (*Trust-On-First-Use / Authenticated Owner Pinning*)**: Saat `Vault Owner` mendaftarkan kunci publik X25519 milik *Emergency Recipient* dalam sesi terautentikasi TLS 1.2/1.3, fingerprint `kid` 16-hex SHA-256 diasumsikan berasal dari *Recipient* yang benar dan dipin ke *Trusted Key Registry*.

### Batas Keamanan (*Security Boundaries* & Keterbatasan)
1. **In-Process Memory Boundary (Bukan Hardware HSM FIPS 140-3)**: Sesuai keputusan arsitektur di [`KEPUTUSAN.md`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/KEPUTUSAN.md), KEK aktif dan kunci penandatangan aktif berada di memori proses Node.js selama operasi berlangsung (dengan *zeroization* eksplisit untuk kunci perantara/DEK). Penyerang yang telah mendapatkan eksekusi kode arbitrer (RCE) atau *memory dump* sebagai `root` pada container aplikasi berada di luar batas proteksi *local envelope encryption* dan memerlukan migrasi ke Cloud KMS / Hardware HSM.
2. **Persistensi Registri Kunci In-Memory vs Database/KMS**: Pada prototipe `v0.3`, status *Key Revocation Registry* dan versi KEK dikelola oleh `EnvelopeKeyManager` pada runtime layanan terpusat (diinisialisasi dari variabel lingkungan server); pada skala multi-node (*horizontal scaling*), registri `REVOKED` perlu disinkronkan ke tabel penyimpanan terdistribusi yang ditandatangani atau layanan KMS eksternal.
3. **Kerahasiaan Pasca-Kompromi Kunci Privat Recipient**: Pencabutan (`REVOKED`) menghentikan pembuatan paket *release* baru dan menolak verifikasi melalui layanan LastKey; namun apabila penyerang telah menyalin baik bundel *offline* lama **maupun** kunci privat X25519 *Recipient* secara bersamaan di luar sistem LastKey, penyerang secara matematis tetap dapat menghitung ulang ECDH secara *offline*. Oleh karena itu, rotasi kunci X25519 *Recipient* sebelum bundel dilepaskan tetap wajib dilakukan segera saat perangkat hilang.
