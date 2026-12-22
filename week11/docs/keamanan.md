# Dokumentasi Keamanan Aplikasi Web (`docs/keamanan.md`) — LastKey Milestone 3 (`v0.3`)

Dokumen ini mendokumentasikan arsitektur autentikasi, manajemen sesi, matriks akses berbasis peran (*RBAC*) dan kepemilikan objek (*Anti-IDOR*), pemetaan risiko **OWASP Top 10:2025**, laporan hasil pengujian keamanan otomatis, serta keterbatasan dan risiko sisa pada produk **LastKey — Secure Digital Vault & Dead Man's Switch** (`v0.3`).

---

## 1. Arsitektur Autentikasi, Manajemen Sesi, dan Konfigurasi Aman

### 1.1 Mekanisme Kredensial & Sesi (`lib/auth.ts` & `lib/actions/auth-actions.ts`)
- **Penyimpanan Kata Sandi**: Kata sandi pengguna **tidak pernah disimpan dalam bentuk plaintext** di PostgreSQL maupun kode sumber. Kolom `User.passwordHash` menyimpan hash **bcrypt (`cost factor = 12`)** yang diverifikasi secara *constant-time* melalui `verifyPassword()`.
- **Token Sesi Bertanda Tangan (`lastkey_session`)**: Saat login berhasil, server menerbitkan token sesi berumur terbatas (**TTL 8 jam / 28.800 detik**) berisi klaim minimal (`userId`, `name`, `email`, `role`, `iat`, `exp`) yang ditandatangani dengan **HMAC-SHA256** menggunakan `LASTKEY_SESSION_SECRET` ($\ge 32$ karakter, *fail-closed* bila kosong) dan diverifikasi menggunakan `crypto.timingSafeEqual()`.
- **Atribut Cookie Aman & Dukungan API**:
  - Pada browser, sesi disimpan dalam cookie `lastkey_session` dengan atribut **`HttpOnly: true`** (anti-pencurian via XSS), **`SameSite: "lax"`** (mitigasi CSRF lintas situs), **`Secure: true`** di produksi HTTPS, dan `Path: "/"`.
  - Pada klien REST API / pengujian otomatis, `getSessionFromRequest()` pada [`lib/auth.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/lib/auth.ts) juga mendukung header `Authorization: Bearer <token>` dengan verifikasi HMAC-SHA256 dan kedaluwarsa `exp` yang identik.

### 1.2 Pertahanan Berlapis di Sisi Server (*Defense-in-Depth*)
Pemeriksaan akses **tidak pernah hanya mengandalkan penyembunyian tombol UI**:
1. **Lapisan Edge / Proxy Next.js 16 (`proxy.ts`)**: Menggunakan konvensi resmi Next.js 16 `proxy.ts` (menggantikan `middleware.ts` yang *deprecated*) untuk mengarahkan akses tanpa sesi pada `/vault/**`, `/recipients/**`, dan `/check-in/**` ke `/login?callbackUrl=...`, serta menolak akses tanpa sesi ke `/api/v1/vaults/**` dengan `401 Unauthorized` (`application/problem+json`).
2. **Lapisan Server Components**: Halaman [`app/vault/page.tsx`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/app/vault/page.tsx), [`app/vault/[id]/page.tsx`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/app/vault/%5Bid%5D/page.tsx), dan [`app/recipients/page.tsx`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/app/recipients/page.tsx) memverifikasi `getCurrentSession()` di sisi server sebelum memuat data.
3. **Lapisan Data Access Layer (`lib/dal/auth-guard.ts`) & Route Handlers (`app/api/v1/vaults/**`)**: Fungsi `requireSession()`, `requireRole()`, dan `authorizeVaultAccess()` memvalidasi sesi, peran (`OWNER` vs `RECIPIENT`), dan kecocokan kepemilikan (`vault.ownerId === session.userId` atau penugasan email `RECIPIENT`) langsung terhadap PostgreSQL pada setiap permintaan.
4. **Lapisan Server Actions (`lib/actions/vault-actions.ts` & `lib/actions/recipient-actions.ts`)**: Seluruh mutasi (`createVaultAction`, `updateVaultAction`, `deleteVaultAction`, `performCheckInAction`, CRUD `Recipient`) memeriksa sesi `OWNER` dan `ownerId` sebelum menjalankan query Prisma.

### 1.3 Pengelolaan Konfigurasi & Rahasia Lingkungan
- Seluruh rahasia (`DATABASE_URL`, `LASTKEY_SESSION_SECRET`, `LASTKEY_ENCRYPTION_KEY_BASE64`, `LASTKEY_BACKUP_PASSPHRASE`) disimpan eksklusif di `.env` sisi server (**tanpa awalan `NEXT_PUBLIC_`**) dan dikecualikan melalui `.gitignore`.
- Pemindaian penuh riwayat Git menggunakan `gitleaks` memverifikasi **0 kebocoran secret** di repositori; akun uji hanya menggunakan domain sintetis `@example.test`.

---

## 2. Matriks Akses Berbasis Peran (RBAC) & Kepemilikan Objek (Anti-IDOR)

LastKey menerapkan tiga kategori aktor dengan aturan kepemilikan objek yang ketat:
- **`Anonymous` (Belum Login)**: Tidak memiliki sesi valid.
- **`OWNER` (Pemilik Vault, mis. `owner@example.test` & `owner2@example.test`)**: Hanya berkuasa penuh atas `Vault`, `VaultFile`, `Recipient`, dan `CheckIn` yang memiliki `ownerId === session.userId`.
- **`RECIPIENT` (Ahli Waris / Wali Darurat, mis. `sarah.connor@example.test`)**: Akses **baca-saja (*read-only*)** terbatas **hanya** pada kompartemen Vault yang secara eksplisit menunjuk emailnya sebagai *Emergency Recipient*; dilarang melakukan mutasi apa pun.

| Rute / Endpoint / Operasi | `Anonymous` | `RECIPIENT` (Vault Ditugaskan) | `RECIPIENT` (Vault Lain) | `OWNER` (Milik Sendiri) | `OWNER` Lain (Lintas User / IDOR) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `GET /`, `GET /about`, `GET /login` | `200 OK` | `200 OK` | `200 OK` | `200 OK` | `200 OK` |
| `GET /vault`, `GET /recipients`, `GET /check-in` | `307 -> /login` | `200` (Terfilter) | Tidak tampil | `200` (Milik sendiri) | Tidak tampil |
| `GET /api/v1/vaults` | `401` | `200` (Hanya vault ditugaskan) | Tidak tampil | `200` (Hanya `ownerId` sendiri) | Tidak tampil |
| `POST /api/v1/vaults` (+ tautan `recipientId`) | `401` | `403 Forbidden` | `403 Forbidden` | `201 Created` | `403` (Bila `recipientId` milik owner lain) |
| `GET /api/v1/vaults/{id}` | `401` | `200 OK` | `403 Forbidden` | `200 OK` | **`403 Forbidden` (Anti-IDOR)** |
| `PATCH /api/v1/vaults/{id}` | `401` | `403 Forbidden` | `403 Forbidden` | `200 OK` | **`403 Forbidden` (Anti-IDOR)** |
| `DELETE /api/v1/vaults/{id}` | `401` | `403 Forbidden` | `403 Forbidden` | `204` / `409` | **`403 Forbidden` (Anti-IDOR)** |
| `GET /api/v1/vaults/{id}/files` | `401` | `200 OK` | `403 Forbidden` | `200 OK` | **`403 Forbidden` (Anti-IDOR)** |
| `POST /api/v1/vaults/{id}/release-package` | `401` | `403 Forbidden` | `403 Forbidden` | `200 OK` | **`403 Forbidden` (Anti-IDOR)** |
| `POST /api/v1/vaults/verify-release` | `200` / `422` | `200` / `422` | `422` (Gagal kunci X25519) | `200` / `422` | `422` (Gagal kunci X25519) |
| `GET /api/v1/external/time-sync` | `200 OK` | `200 OK` | `200 OK` | `200 OK` | `200 OK` |
| Server Actions Mutasi (`create/update/deleteVaultAction`) | Ditolak | Ditolak (`Denied`) | Ditolak (`Denied`) | Diizinkan | **Ditolak (Anti-IDOR)** |

### 2.1 Matriks Akses Better Auth 1.x & Kepemilikan `Item` (Modul 10 — `lib/otorisasi.ts`)

Selain matriks Vault di atas, proyek menerapkan autentikasi **Better Auth `1.7.30`** (sesi database 7 hari, cookie `HttpOnly` `better-auth.session_token`, hash `scrypt` 8–128 karakter, proteksi `input: false` pada `role`) beserta matriks izin RBAC *deny-by-default* (`lib/otorisasi.ts`) dan isolasi kepemilikan `pemilikId` melalui Data Access Layer (`lib/dal.ts`):

| Izin / Aksi (`resource:aksi`) | Tamu (Tanpa Sesi) | `PENGGUNA` | `ADMIN` | Aturan Kepemilikan & Kode Status Penolakan |
| :--- | :---: | :---: | :---: | :--- |
| `item:buat` | Ditolak (`401` / `/masuk`) | Diizinkan | Diizinkan | `pemilikId` diisi otomatis dari `p.id` sesi server |
| `item:baca` / `item:ubah` / `item:hapus` (milik sendiri) | Ditolak (`401`) | Diizinkan (`pemilikId === p.id`) | Diizinkan | Filter atomik `cakupanItem(p)` pada `lib/layanan/item.ts` |
| `item:baca` / `item:ubah` / `item:hapus` (milik orang lain) | Ditolak (`401`) | **Ditolak (`404` / `"Item tidak ditemukan."`)** | Diizinkan | Mencegah IDOR & enumerasi ID |
| `item:kelola-semua` | Ditolak (`401`) | Ditolak (`403` / `404`) | Diizinkan | `cakupanItem(ADMIN)` mengembalikan `{}` |
| `pengguna:lihat` (`GET /api/v1/pengguna`) | Ditolak (`401`) | **Ditolak (`403 Forbidden`)** | Diizinkan (`200`) | DTO minimal `{ id, name, email, role }` |
| `pengguna:ubah-peran` | Ditolak (`401`) | Ditolak (`403`) | Diizinkan | Promosi peran melalui skrip server `prisma/jadikan-admin.ts` |

---

## 3. Pemetaan Risiko & Mitigasi OWASP Top 10:2025

Berikut enam kategori risiko **OWASP Top 10:2025** yang paling relevan terhadap domain *Secure Digital Vault* LastKey beserta kontrol mitigasi dan bukti implementasinya:

| Kategori OWASP Top 10:2025 | Ancaman Spesifik pada LastKey | Kontrol Mitigasi yang Diterapkan | Bukti Implementasi Kode | Alasan & Efektivitas Kontrol |
| :--- | :--- | :--- | :--- | :--- |
| **1. `A01:2025 — Broken Access Control`** | Penyerang (`owner2` atau `RECIPIENT`) memanipulasi parameter `/api/v1/vaults/v-1` untuk membaca/mengubah/menghapus Vault milik `owner1` (IDOR) atau mengeskalasi hak mutasi. | Penegakan sesi & RBAC terpusat di `proxy.ts` + DAL `authorizeVaultAccess()`, filter `where: { ownerId: session.userId }`, serta pemeriksaan kepemilikan `recipientId` lintas pengguna. | [`proxy.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/proxy.ts), [`lib/dal/auth-guard.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/lib/dal/auth-guard.ts), [`app/api/v1/vaults/[id]/route.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/app/api/v1/vaults/%5Bid%5D/route.ts) | Memastikan otorisasi diverifikasi terhadap sumber kebenaran kepemilikan di PostgreSQL pada setiap request, bukan dari klaim klien. |
| **2. `A02:2025 — Security Misconfiguration`** | Eksposur port database/app internal, ketiadaan security headers HTTP, atau kebocoran *stack trace* / variabel lingkungan pada pesan galat API. | Header keamanan ketat (`Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `CSP`, `Referrer-Policy`), format galat seragam RFC 9457 tanpa *stack trace*, serta jaringan Docker `internal: true`. | [`next.config.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/next.config.ts), [`lib/api/problem-details.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/lib/api/problem-details.ts), [`docker-compose.yml`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/docker-compose.yml), [`nginx/default.conf`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/nginx/default.conf) | Menutup permukaan serangan jaringan langsung ke PostgreSQL/Node.js dan mencegah penyerang memanen informasi internal dari pesan error. |
| **3. `A04:2025 — Cryptographic Failures`** | Kebocoran catatan rahasia Vault saat database bocor, serangan *ciphertext transplant* antar-Vault, atau penyalahgunaan kunci *release* yang telah terkompromi. | Enkripsi `AES-256-GCM` + nonce CSPRNG 96-bit + AAD `vaultId`; tanda tangan `Ed25519` + pembungkusan DEK `X25519-HKDF-SHA256`; serta *Envelope Key Manager* dengan pencabutan `REVOKED` & `fill(0)` *zeroization* (*fail-closed*). | [`crypto/aes-gcm.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/crypto/aes-gcm.ts), [`crypto/public-key.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/crypto/public-key.ts), [`crypto/key-manager.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/crypto/key-manager.ts), [`lib/vault-release.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/lib/vault-release.ts) | Menggabungkan kerahasiaan, keaslian, keterikatan konteks, *forward secrecy*, dan respons pencabutan kunci tanpa algoritma kustom. |
| **4. `A05:2025 — Injection`** | Injeksi SQL melalui parameter path/query (`id`, `search`) atau *mass-assignment* properti terlarang (`ownerId`) pada payload JSON `PATCH`. | Query berparameter melalui Prisma ORM (tanpa raw SQL), validasi regex ketat `vaultIdSchema` (`^v-[1-9]\d*$`), batas paginasi maks. 50, dan skema Zod `.strict()` yang menolak field tak dikenal (`422`). | [`lib/validation/vault-schema.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/lib/validation/vault-schema.ts), [`app/api/v1/vaults/route.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/app/api/v1/vaults/route.ts) | Menolak input berbahaya sebelum menyentuh layer database dan mustahil mengubah `ownerId` lewat body JSON. |
| **5. `A07:2025 — Authentication Failures`** | Pemalsuan cookie sesi untuk menaikkan peran dari `RECIPIENT` menjadi `OWNER`, *credential brute-force* pada `/login`, atau pencurian cookie sesi lewat skrip. | Hashing `bcrypt` (cost 12), verifikasi tanda tangan sesi HMAC-SHA256 `timingSafeEqual` + masa kedaluwarsa `exp` 8 jam, cookie `HttpOnly` + `SameSite=Lax`, serta *rate limiting* Nginx pada `/login`. | [`lib/auth.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/lib/auth.ts), [`lib/actions/auth-actions.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/lib/actions/auth-actions.ts), [`nginx/default.conf`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/nginx/default.conf) | Mencegah modifikasi klaim token tanpa `LASTKEY_SESSION_SECRET` dan membatasi laju tebakan kredensial. |
| **6. `A09:2025 — Security Logging and Alerting Failures`** | Percobaan *brute-force*, pelanggaran akses IDOR, atau pencabutan kunci kompromi tidak tercatat atau justru membocorkan password/kunci ke dalam file log. | Logger keamanan JSON terstruktur berstempel waktu UTC (`logSecurityEvent`) dengan **redaksi otomatis** field sensitif (`password`, `token`, `secret`, `key`, `cipher`) + aturan deteksi terpusat. | [`lib/security-logger.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/lib/security-logger.ts), [`security/detection/`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/security/detection) | Menjamin jejak audit insiden yang akurat bagi pendeteksian anomali sekaligus mematuhi kebijakan zero-secret-in-logs. |

---

## 3.1 Tabel Bukti Laboratorium Modul 11 (OWASP Top 10:2025 — Sebelum vs Sesudah)

Seluruh pengujian laboratorium dilakukan pada lingkungan lokal (`http://localhost:3000`) menggunakan data dan akun sintetis `@contoh.test`. Berkas bukti berada di `docs/bukti/` dan dapat diulang otomatis:

| Kategori | Ancaman pada produk | Kontrol | Bukti sebelum | Bukti sesudah |
| :--- | :--- | :--- | :--- | :--- |
| **A01** | Budi (`PENGGUNA`) mengubah Item milik Ani lewat `PATCH /api/v1/items/1` (IDOR) | `updateMany` + filter dinamis `cakupan = p.peran === "ADMIN" ? {} : { pemilikId: p.id }`, validasi Zod `strictObject`, respons `404` | [`docs/bukti/a01-sebelum.txt`](bukti/a01-sebelum.txt) (`200 OK`, judul berubah) | [`docs/bukti/a01-sesudah.txt`](bukti/a01-sesudah.txt) (`404 Not Found`), [`tests/api/item-idor.test.ts`](../tests/api/item-idor.test.ts) (4/4 pass) |
| **A05 SQL** | Payload `%' OR 1=1 -- ` pada `GET /api/v1/items?q=` membocorkan item `tersedia = false` | Query builder `prisma.item.findMany` (`contains`, `insensitive`, `take: 50`) + `z.string().trim().max(50)` + alternatif tagged template `$queryRaw` | [`docs/bukti/a05-sql-sebelum.txt`](bukti/a05-sql-sebelum.txt) (item #2 `tersedia: false` bocor) | [`docs/bukti/a05-sql-sesudah.txt`](bukti/a05-sql-sesudah.txt) (`[]`) |
| **A05 XSS** | Payload `<img src=x onerror="alert('XSS ' + document.domain)">` di `item.deskripsi` pada `/katalog/[id]` | Render teks standar React `{item.deskripsi}` + `whitespace-pre-line` tanpa `dangerouslySetInnerHTML` | [`docs/bukti/a05-xss-sebelum.txt`](bukti/a05-xss-sebelum.txt) (tag `<img>` + `onerror` ter-render mentah) | [`docs/bukti/a05-xss-sesudah.txt`](bukti/a05-xss-sesudah.txt) (seluruh tag ter-escape sebagai teks biasa `&lt;img ...&gt;`) |
| **A02** | Header `Content-Security-Policy` hilang (meski `X-Powered-By` sudah nonaktif sejak v0.2) | `headers()` di `next.config.ts` dengan CSP statis (`isDev` kondisional `'unsafe-eval'`) + `poweredByHeader: false` | [`docs/bukti/a02-sebelum.txt`](bukti/a02-sebelum.txt) (`HILANG content-security-policy`, exit `1`) | [`docs/bukti/a02-sesudah.txt`](bukti/a02-sesudah.txt) (semua `OK`, exit `0`) |
| **A03** | Dependensi rentan pada `package-lock.json` (8 temuan: 1 critical, 5 high, 2 moderate) | `npm audit fix` (tanpa `--force`), verifikasi `npm audit signatures` (590 paket), triase manual `prisma` CLI | [`docs/bukti/a03-sebelum.txt`](bukti/a03-sebelum.txt) (8 kerentanan: `cross-spawn` critical, `ws` high, `next` moderate, dll.) | [`docs/bukti/a03-sesudah.txt`](bukti/a03-sesudah.txt) (`next@16.5.3`, `cross-spawn`, `ws`, `semver` teratasi; tersisa 4 high transitif `prisma` CLI terdokumentasi), [`docs/bukti/a03-signatures.txt`](bukti/a03-signatures.txt) |
| **A07** | Tebak kata sandi berulang tanpa batas pada `POST /api/auth/sign-in/email` | Better Auth `rateLimit: { enabled: true, customRules: { "/sign-in/email": { window: 60, max: 5 } } }` + pesan galat seragam | [`docs/bukti/a07-sebelum.txt`](bukti/a07-sebelum.txt) (8× `401`) | [`docs/bukti/a07-sesudah.txt`](bukti/a07-sesudah.txt) (5× `401`, 3× `429`, header `x-retry-after: 59`) |
| **A09** | Percobaan login gagal dan akses ditolak tidak tercatat dalam log terstruktur | Modul `lib/log-keamanan.ts` (`catatKejadian` JSON satu baris + `samarkanEmail`) dipanggil dari hook Better Auth & handler `PATCH /api/v1/items/[id]` | Tidak ada log `login_gagal` / `akses_ditolak` pada keluaran server dev | [`docs/bukti/a09-sesudah.txt`](bukti/a09-sesudah.txt) (5 baris `login_gagal` email tersamar + 1 baris `akses_ditolak` tanpa kata sandi/cookie/token) |

---

## 4. Laporan Pengujian Keamanan Otomatis (`Vitest`)

Pengujian keamanan dijalankan secara otomatis menggunakan **Vitest** melalui perintah:
```bash
npx vitest run tests/security-owasp.vitest.test.ts
```
serta dilengkapi suite CLI akses kontrol mendalam pada `npx tsx --test tests/access-control.test.ts`.

| ID Uji | Skenario Pengujian Keamanan | Hasil yang Diharapkan (*Expected*) | Hasil Aktual (*Actual*) | Status |
| :--- | :--- | :--- | :--- | :---: |
| **`SEC-01`** | **Akses Tanpa Sesi (*Unauthenticated*)**: Request tanpa cookie/token ke `/vault` (via `proxy.ts`) serta `GET`, `POST`, `PATCH`, `DELETE` pada `/api/v1/vaults` & `/api/v1/vaults/v-1`. | `/vault` diarahkan `307` ke `/login?callbackUrl=%2Fvault`; seluruh endpoint API menolak dengan **`401 Unauthorized`** (`application/problem+json`) tanpa kebocoran data. | `proxy(/vault)` $\rightarrow$ `307` ke `/login`; kelima operasi API mengembalikan `401` (`application/problem+json`), `assertNoSensitiveLeak` lulus. | **PASS** |
| **`SEC-02`** | **Pemalsuan & Kedaluwarsa Token Sesi (`A07:2025`)**: Modifikasi payload token `RECIPIENT` menjadi `OWNER` tanpa secret HMAC, serta pengiriman token yang telah melewati `exp`. | Kedua token ditolak oleh `verifySessionToken()` dengan **`401 Unauthorized`**. | Token termodifikasi $\rightarrow$ `401`; token kedaluwarsa $\rightarrow$ `401`. | **PASS** |
| **`SEC-03`** | **Akses Salah Peran / RBAC (`A01:2025`)**: Login sebagai `RECIPIENT` (`sarah.connor@example.test`), uji baca `v-1` (ditugaskan), baca `v-2` (tidak ditugaskan), serta mutasi `POST`, `PATCH`, `DELETE`, `release-package`, dan Server Actions. | `GET /v-1` diizinkan (`200`); `GET /v-2` ditolak (`403`); seluruh mutasi API (`POST`, `PATCH`, `DELETE`, `release-package`) ditolak **`403 Forbidden`**; Server Actions mutasi gagal (`success: false`). | `GET /v-1` $\rightarrow$ `200`; koleksi terfilter hanya milik Sarah; `GET /v-2` $\rightarrow$ `403`; seluruh mutasi API $\rightarrow$ `403`; Server Actions $\rightarrow$ ditolak. | **PASS** |
| **`SEC-04`** | **Akses Objek Lintas Pengguna / Anti-IDOR (`A01:2025`)**: Login sebagai `OWNER` kedua (`owner2@example.test`), mencoba `GET`, `GET /files`, `PATCH`, `DELETE`, `POST /release-package` pada `v-1` milik `owner1`, serta menautkan `rec-1` milik `owner1` saat `POST /vaults`. | Seluruh 6 percobaan lintas pemilik ditolak tegas dengan **`403 Forbidden`** tanpa membocorkan deskripsi/file `v-1`. | Keenam percobaan mengembalikan `403 Forbidden` (`application/problem+json`), log `vault.access.denied` tercatat, tidak ada kebocoran isi Vault. | **PASS** |
| **`SEC-05`** | **Injeksi Parameter & *Mass-Assignment* (`A05:2025`)**: `PATCH /api/v1/vaults/v-1` dengan properti tambahan ilegal `{"ownerId":"user-owner-2"}` dan `GET /api/v1/vaults/v-1'%20OR%20'1'='1`. | Payload *mass-assignment* ditolak skema `.strict()` dengan **`422 Unprocessable Content`**; path SQLi ditolak **`400 Bad Request`**. | *Mass-assignment* `ownerId` $\rightarrow$ `422`; path SQLi $\rightarrow$ `400` tanpa menyentuh query SQL. | **PASS** |

---

## 5. Keterbatasan dan Risiko Sisa (*Limitations & Residual Risks*)

1. **Pencabutan Sesi Stateless Sebelum TTL Habis**: Token sesi HMAC-SHA256 bersifat *stateless* selama masa berlaku 8 jam; apabila diperlukan pemutusan paksa seluruh sesi aktif secara seketika saat insiden kompromi kredensial (`PB-01`), administrator merotasi `LASTKEY_SESSION_SECRET` pada server sehingga seluruh token lama otomatis menjadi tidak valid.
2. **Penyimpanan KEK di Memori Proses Lokal**: Sesuai keputusan pada `KEPUTUSAN.md`, *Envelope Key Manager* menjalankan KEK di memori proses backend yang dikeraskan (bukan Hardware HSM eksternal). Risiko kompromi memori tingkat `root` pada host tetap menjadi risiko sisa yang dimitigasi oleh isolasi jaringan Docker `internal: true`, container non-root, dan firewall UFW.
3. **Ketergantungan Jam Sinkronisasi Eksternal**: Layanan eksternal `TimeAPI.io` tidak memiliki SLA berbayar; apabila layanan tersebut mengalami gangguan atau *rate-limit* publik, aplikasi secara otomatis beralih ke mode terdegradasi aman menggunakan jam NTP lokal server (`local-ntp-fallback`, timeout `2500 ms`) tanpa menghentikan fitur *Check-in*.
