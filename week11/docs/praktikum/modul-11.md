# Dokumen Teknis Modul 11 — Laboratorium Keamanan Aplikasi Web

- **Nama/NIM**   : Ilham Ramadhan / 105224014
- **Repositori** : https://github.com/ilhamrmdnk/105224014-LastKey
- **Branch**     : `praktikum/modul-11`

---

## 1. Pernyataan Batas Etis dan Lingkungan Uji

### Pernyataan Batas Etis
Seluruh pengujian keamanan pada Modul 11 ini dilakukan **hanya** terhadap produk **LastKey** milik sendiri yang berjalan secara lokal di `http://localhost:3000`. Seluruh akun dan data uji merupakan data sintetis rekaan dengan domain `@contoh.test` (tanpa data pribadi nyata). Tidak ada payload uji yang dikirimkan ke produk teman, situs kampus, deployment pihak lain, maupun layanan publik mana pun. Apabila di kemudian hari ditemukan celah pada kode/repositori milik orang lain, tindakan yang diambil adalah melaporkannya secara pribadi kepada pemilik repositori atau asisten praktikum (*responsible disclosure*) tanpa melakukan eksploitasi. Seluruh potongan kode rentan bertanda `// LAB, RENTAN` hanya dipakai sementara pada branch lokal `praktikum/modul-11` untuk mereproduksi bukti *sebelum*, dan telah dihapus sepenuhnya sebelum *commit*.

### Lingkungan Uji dan Versi Perangkat
- **Target** : `http://localhost:3000` (basis data PostgreSQL lokal)
- **Node.js**: `v20.20.2`
- **Next.js**: `16.4.1` (saat awal praktikum) → **`16.5.3`** (sesudah `npm audit fix` non-breaking)
- **Better Auth**: `1.7.30` (`@better-auth/prisma-adapter@1.7.30`)
- **Prisma ORM**: `@prisma/client@7.10.1`
- **Vitest**: `4.1.12`
- **Folder sementara cookie**: `.lab/` (tercantum di `.gitignore`, tidak pernah masuk repositori)

### Akun dan Data Sintetis
| Nama | Email | Peran DB | Kata Sandi Lab | Data Sintetis |
| :--- | :--- | :--- | :--- | :--- |
| Ani Lab | `ani@contoh.test` | `PENGGUNA` | `Lab-Ani-2026!` | Item `#1` `Panel Surya Darurat` (`tersedia: true`), Item `#2` `Arsip Kunci Rahasia Ani` (`tersedia: false`) |
| Budi Lab | `budi@contoh.test` | `PENGGUNA` | `Lab-Budi-2026!` | Tidak memiliki item (digunakan untuk uji IDOR terhadap item Ani) |
| Admin Lab | `admin@contoh.test` | `ADMIN` | `Lab-Admin-2026!` | Dipromosikan ke `ADMIN` langsung di PostgreSQL untuk uji cakupan dinamis |

---

## 2. Matriks Akses dan Uji Akses Tidak Sah (A01)

### Matriks Akses (Diperbarui dari Modul 10)
Varian produk menggunakan **Multi-Role Access Control** (`PENGGUNA` dan `ADMIN`) berbasis **Better Auth 1.7.30** dengan verifikasi sesi otoritatif di DAL (`lib/dal.ts`) dan filter cakupan Prisma (`cakupanItem(p)`).

| Aksi / Operasi | Rute / Endpoint / Server Action | Tanpa Sesi | `PENGGUNA` (Milik Sendiri) | `PENGGUNA` (Milik Orang Lain) | `ADMIN` |
| :--- | :--- | :---: | :---: | :---: | :---: |
| Buat item | `/dasbor` (Server Action `buatItem`) | Dialihkan `/masuk` | `200` (`pemilikId = p.id`) | — | `200` (`pemilikId = p.id`) |
| Baca daftar item | `/dasbor` (`daftarItemMilik`) | Dialihkan `/masuk` | `200` (terfilter `pemilikId`) | Tidak tampil | `200` (seluruh item) |
| Baca katalog publik | `GET /api/v1/items?q=` | `200` (`tersedia: true` saja) | `200` (`tersedia: true` saja) | `tersedia: false` tersembunyi | `200` (`tersedia: true` saja) |
| Baca detail item | `GET /api/v1/items/[id]` | `401` | `200` | `404` | `200` |
| Ubah item | `PATCH /api/v1/items/[id]` | `401` | `200` | **`404` + log `akses_ditolak`** | `200` (cakupan `{}`) |
| Hapus item | `DELETE /api/v1/items/[id]` | `401` | `204` | `404` | `204` |
| Lihat daftar pengguna | `GET /api/v1/pengguna` | `401` | `403` | `403` | `200` (DTO minimal) |

### Uji `PATCH` Budi terhadap Item `#1` Milik Ani
- **Bukti Sebelum** (`docs/bukti/a01-sebelum.txt`): handler sementara hanya memanggil `ambilSesi()` lalu `prisma.item.update({ where: { id } })` tanpa filter `pemilikId`. Permintaan Budi menghasilkan:
  ```text
  HTTP/1.1 200 OK
  content-type: application/json

  {"data":{"id":1,"nama":"Diubah oleh Budi",...,"pemilikId":"1eJ2IvunpCmNtn1meJ1N1EADwfd1JurB",...}}
  ```
  Setelah bukti disimpan, judul item `#1` dikembalikan ke `"Panel Surya Darurat"` menggunakan akun Ani (`200`).
- **Bukti Sesudah** (`docs/bukti/a01-sesudah.txt`): handler diperbaiki di `app/api/v1/items/[id]/route.ts` menggunakan validasi Zod `z.coerce.number().int().positive()` dan `z.strictObject(...)` (`422` bila tidak valid), cakupan dinamis `const cakupan = p.peran === "ADMIN" ? {} : { pemilikId: p.id };`, `prisma.item.updateMany`, serta logging `catatKejadian("akses_ditolak", ...)` saat `count === 0`:
  ```text
  HTTP/1.1 404 Not Found
  content-type: application/problem+json; charset=utf-8

  {"type":"https://lastkey.local/problems/not-found","title":"Resource Not Found","status":404,"detail":"Item tidak ditemukan.","instance":"/api/v1/items/1"}
  ```
- **Verifikasi Akses Sah**: Ani (`PENGGUNA`, pemilik `#1`) tetap memperoleh `200`, dan Admin (`ADMIN`) tetap memperoleh `200`.

### Keluaran `npx vitest run tests/api/item-idor.test.ts`
Menguji tiga skenario wajib (ditambah skenario validasi `422` untuk ID/body/mass-assignment `pemilikId`) dengan mock `server-only`, `@/lib/dal`, `@/lib/prisma`, dan `@/lib/log-keamanan`:
```text
 ✓ tests/api/item-idor.test.ts (4 tests) 85ms
   ✓ PATCH /api/v1/items/[id] — Uji Regresi A01 IDOR & Cakupan ADMIN (4)
     ✓ tanpa sesi menghasilkan 401 23ms
     ✓ Budi (PENGGUNA) tidak dapat mengubah item milik Ani (IDOR) -> 404 dengan filter pemilikId 43ms
     ✓ ADMIN dapat mengubah item milik Ani -> 200 tanpa pembatasan pemilikId 6ms
     ✓ parameter id atau body tidak valid menghasilkan 422 9ms

 Test Files  1 passed (1)
      Tests  4 passed (4)
```

### Keputusan Teknis A01
- **Mengapa `updateMany` + `pemilikId` dibanding `findUnique` lalu `update`?** `updateMany` menggabungkan pemeriksaan kepemilikan dan pembaruan dalam satu query SQL atomik (`WHERE id = $1 AND pemilikId = $2`), sehingga tidak ada celah *time-of-check to time-of-use* (TOCTOU) dan query tidak pernah menyentuh baris milik pengguna lain.
- **Mengapa mengembalikan `404` alih-alih `403`?** Dengan mengembalikan `404 Not Found` (`"Item tidak ditemukan."`) baik untuk item yang tidak ada maupun item milik orang lain, penyerang tidak dapat memetakan/mengenumerasi ID item mana saja yang valid di basis data.
- **Mengapa `z.strictObject`?** Menolak properti tambahan ilegal (seperti percobaan *mass-assignment* `pemilikId`) dengan status `422`.

---

## 3. Analisis dan Mitigasi Injection (A05)

### 3.1 SQL Injection (`GET /api/v1/items?q=`)
- **Kode Rentan (hanya sementara untuk reproduksi lab di `lib/dal/item.ts`)**:
  ```ts
  // LAB, RENTAN: masukan disambung ke teks SQL
  export async function cariItem(q: string) {
    return prisma.$queryRawUnsafe(
      `SELECT id, nama, kategori, tersedia FROM "Item" WHERE tersedia = true AND nama ILIKE '%${q}%'`
    );
  }
  ```
- **Payload**: `q=%' OR 1=1 -- ` (dikirim dengan `curl -s -G --data-urlencode`). Klausa `WHERE` berubah menjadi `tersedia = true AND nama ILIKE '%%' OR 1=1 -- %'`. Karena operator `AND` dievaluasi sebelum `OR`, kondisi menjadi selalu benar sehingga item yang seharusnya tersembunyi (`tersedia = false`) ikut terbaca.
- **Bukti Sebelum** (`docs/bukti/a05-sql-sebelum.txt`):
  - Pencarian normal `q=Panel`: `[{"id":1,"nama":"Panel Surya Darurat","kategori":"Perangkat","tersedia":true}]`
  - Payload `q=%' OR 1=1 -- `:
    ```json
    [{"id":2,"nama":"Arsip Kunci Rahasia Ani","kategori":"Rahasia","tersedia":false},{"id":1,"nama":"Panel Surya Darurat","kategori":"Perangkat","tersedia":true}]
    ```
- **Kode Perbaikan (`lib/dal/item.ts` + validasi Zod di `app/api/v1/items/route.ts`)**:
  ```ts
  export async function cariItem(q: string) {
    return prisma.item.findMany({
      where: {
        tersedia: true,
        nama: { contains: q, mode: "insensitive" },
      },
      select: { id: true, nama: true, kategori: true, tersedia: true },
      orderBy: { id: "asc" },
      take: 50,
    });
  }
  ```
  Selain itu disediakan contoh aman `cariItemRaw(q)` menggunakan *tagged template* `prisma.$queryRaw` sehingga `${pola}` selalu dikirim sebagai parameter *prepared statement*. Pada handler `GET`, parameter `q` dibatasi dengan `z.string().trim().max(50)`.
- **Bukti Sesudah** (`docs/bukti/a05-sql-sesudah.txt`):
  ```json
  []
  ```
  Sementara pencarian normal `q=Panel` tetap mengembalikan item `#1` (`tersedia: true`).

### 3.2 Stored XSS (`app/katalog/[id]/page.tsx`)
- **Payload Uji**: `<img src=x onerror="alert('XSS ' + document.domain)">` disimpan pada kolom `deskripsi` item `#1` milik Ani.
- **Bukti Sebelum** (`docs/bukti/a05-xss-sebelum.txt`): saat halaman sementara memakai `dangerouslySetInnerHTML`, respons HTML memuat tag `<img>` mentah dengan atribut `onerror`:
  ```html
  <p class="mt-2 text-sm text-zinc-300"><img src=x onerror="alert('XSS ' + document.domain)"></p>
  ```
  *(Catatan keterbatasan lingkungan: pada sesi otomatis ini Chrome DevTools remote debugging port `9222` tidak aktif sehingga tangkapan layar GUI tidak dapat diambil secara otomatis; bukti diambil langsung dari markup SSR HTML yang diterima klien. Apabila diperlukan untuk lampiran e-learning, tangkapan layar manual dapat diambil dengan membuka `http://localhost:3000/katalog/1` di peramban — saat ini payload sudah aman ter-escape sebagai teks biasa.)*
- **Kode Perbaikan**: `dangerouslySetInnerHTML` dihapus dan diganti rendering teks standar React dengan kelas Tailwind `whitespace-pre-line` untuk mempertahankan baris baru tanpa HTML mentah:
  ```tsx
  <p className="mt-2 whitespace-pre-line text-sm text-zinc-300">
    {item.deskripsi ?? ""}
  </p>
  ```
- **Bukti Sesudah** (`docs/bukti/a05-xss-sesudah.txt`):
  ```html
  <p class="mt-2 whitespace-pre-line text-sm text-zinc-300">&lt;img src=x onerror=&quot;alert(&#x27;XSS &#x27; + document.domain)&quot;&gt;</p>
  ```
  Seluruh karakter `<`, `>`, `"`, dan `'` di-escape oleh React menjadi entitas HTML sehingga tidak ada elemen `<img>` yang terbentuk maupun skrip yang dieksekusi.
- **Audit Statis Sisa Sink Berbahaya**:
  `git grep -n "dangerouslySetInnerHTML\|queryRawUnsafe\|executeRawUnsafe"` menghasilkan **kosong (0 temuan)**.

---

## 4. Konfigurasi dan Rantai Pasok (A02, A03)

### 4.1 Security Headers dan Content Security Policy (A02)
- **Skrip Pemeriksaan**: `scripts/cek-header.mjs` memeriksa `content-security-policy`, `x-content-type-options`, `referrer-policy`, `permissions-policy`, serta memastikan `x-powered-by` tidak dikirim.
- **Bukti Sebelum** (`docs/bukti/a02-sebelum.txt`, exit code `1`):
  ```text
  HILANG content-security-policy
  OK     x-content-type-options
  OK     referrer-policy
  OK     permissions-policy
  ```
  *(Catatan: `poweredByHeader: false`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options`, `Referrer-Policy`, dan `Permissions-Policy` sudah terpasang sejak Milestone 2/3, namun `Content-Security-Policy` belum dipasang.)*
- **Konfigurasi Sesudah (`next.config.ts`)**:
  ```ts
  const isDev = process.env.NODE_ENV === "development";
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  ```
- **Bukti Sesudah** (`docs/bukti/a02-sesudah.txt`, exit code `0`):
  ```text
  OK     content-security-policy
  OK     x-content-type-options
  OK     referrer-policy
  OK     permissions-policy
  ```
  Header aktual pada `curl -sI http://localhost:3000/` juga mengonfirmasi `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, dan ketiadaan `X-Powered-By`.
- **Keputusan Teknis CSP Statis vs Nonce**: CSP statis di `next.config.ts` dipilih agar halaman statis tetap dapat di-*prerender* (kompatibel dengan `cacheComponents: true` di Next.js 16) sekaligus langsung menutup *clickjacking* (`frame-ancestors 'none'`), plugin berbahaya (`object-src 'none'`), dan pembajakan `<base>`/`<form>`. Konsekuensinya, `'unsafe-inline'` masih diperlukan pada `script-src` sehingga belum memblokir *inline event handler* apabila terjadi bug XSS; peningkatan ke CSP berbasis *nonce* per-request di `proxy.ts` (yang menjadikan seluruh halaman dinamis) dicatat sebagai penguatan lanjutan. Nilai `'unsafe-eval'` hanya aktif pada mode `development` untuk kebutuhan *debugging* React dan otomatis hilang saat build produksi.

### 4.2 Pemeriksaan Secrets dan Audit Dependensi (A03)
- **Pemeriksaan Secrets**:
  - `git ls-files | grep -i "\.env"` → hanya `.env.example` (tidak ada `.env` / `.env.local` terlacak).
  - `git log --all --oneline -- .env .env.local` → **kosong** (tidak pernah ter-commit).
  - `grep -c '^NEXT_PUBLIC_' .env .env.local` → `.env:0`, `.env.local:0` (tidak ada rahasia berawalan `NEXT_PUBLIC_`).
- **Bukti `npm audit --omit=dev --audit-level=high` Sebelum** (`docs/bukti/a03-sebelum.txt`):
  **8 vulnerabilities (2 moderate, 5 high, 1 critical)**: `cross-spawn` (critical), `ws` (high), `next@16.4.1` (moderate, 7 advisori), `semver` (moderate), serta `effect` (high) dan `mysql2` (high) transitif dari CLI `prisma`.
- **Perbaikan**: dijalankan `npm audit fix` **tanpa `--force`** (agar tidak menurunkan versi mayor Prisma 7 → 6 secara merusak). Hasilnya `cross-spawn`, `ws`, `semver`, dan **`next` (`16.4.1` → `16.5.3`)** berhasil diperbaiki.
- **Bukti Sesudah** (`docs/bukti/a03-sesudah.txt`):
  Tersisa **4 high severity vulnerabilities** yang seluruhnya berasal dari dependensi transitif CLI `prisma@7.10.1` (`effect` via `@prisma/config`, dan `mysql2`):
  - **Triase**: Perbaikan otomatis hanya tersedia lewat `npm audit fix --force` yang memaksa *downgrade* ke `prisma@6.19.3` (*breaking change* terhadap skema & adapter Prisma 7). Selain itu aplikasi LastKey menggunakan **PostgreSQL** (`@prisma/adapter-pg`), bukan MySQL, dan paket `@prisma/config` hanya dijalankan saat *build/migration* CLI, bukan oleh input pengguna di runtime. Tindak lanjut: pantau rilis minor/patch `prisma@7.x` berikutnya untuk memperbarui `effect` dan `mysql2` tanpa *downgrade*.
- **Verifikasi Tanda Tangan Paket** (`docs/bukti/a03-signatures.txt`, exit code `0`):
  `590 packages have verified registry signatures`, `192 packages have verified attestations`.

---

## 5. Autentikasi dan Log Keamanan (A07, A09)

### 5.1 Rate Limiting Login & Anti User-Enumeration (A07)
- **Konfigurasi Better Auth (`lib/auth.ts`)**:
  ```ts
  rateLimit: {
    enabled: true, // bawaan Better Auth hanya aktif di produksi
    window: 60,
    max: 100,
    customRules: {
      "/sign-in/email": { window: 60, max: 5 },
    },
  },
  ```
- **Bukti Sebelum** (`docs/bukti/a07-sebelum.txt`): 8 percobaan kata sandi salah ke `POST /api/auth/sign-in/email` (`budi@contoh.test`) seluruhnya dijawab **`401`**:
  ```text
  401
  401
  401
  401
  401
  401
  401
  401
  ```
- **Uji Pesan Galat Seragam (Anti User-Enumeration)**:
  - `budi@contoh.test` (kata sandi salah): `{"message":"Invalid email or password","code":"INVALID_EMAIL_OR_PASSWORD"}`
  - `tidakada@contoh.test`: `{"message":"Invalid email or password","code":"INVALID_EMAIL_OR_PASSWORD"}`
  Pesan dan kode galat identik sehingga keberadaan akun tidak bocor.
- **Bukti Sesudah** (`docs/bukti/a07-sesudah.txt`):
  ```text
  401
  401
  401
  401
  401
  429
  429
  429
  ```
  Pada percobaan ke-9, server mengembalikan `HTTP/1.1 429 Too Many Requests` dengan header **`x-retry-after: 59`**.
- **Keputusan Teknis Batas Rate Limit**: Batas **5 percobaan per 60 detik per IP** pada `/sign-in/email` cukup longgar bagi pengguna sah yang salah ketik kata sandi beberapa kali, namun secara efektif memperlambat *brute-force* dan *credential stuffing* dibanding *default* tanpa batas di mode dev maupun batas global 100/60s. Penyimpanan *default* Better Auth bersifat in-memory sehingga hitungan reset saat server dimulai ulang (memadai untuk satu node; deployment multi-instance perlu penyimpanan bersama seperti Redis/PostgreSQL).

### 5.2 Log Keamanan Terstruktur (A09)
- **Implementasi**: `lib/log-keamanan.ts` (`catatKejadian` + `samarkanEmail`), dipanggil dari `hooks.after` Better Auth pada `lib/auth.ts` untuk `login_gagal` dan dari `app/api/v1/items/[id]/route.ts` untuk `akses_ditolak`.
- **Bukti Sesudah** (`docs/bukti/a09-sesudah.txt` — disalin dari keluaran server `npm run dev`):
  ```json
  {"waktu":"2026-12-22T04:08:22.874Z","jenis":"login_gagal","email":"b***@contoh.test","rute":"/sign-in/email"}
  {"waktu":"2026-12-22T04:08:24.971Z","jenis":"login_gagal","email":"b***@contoh.test","rute":"/sign-in/email"}
  {"waktu":"2026-12-22T04:08:26.513Z","jenis":"login_gagal","email":"b***@contoh.test","rute":"/sign-in/email"}
  {"waktu":"2026-12-22T04:08:27.354Z","jenis":"login_gagal","email":"b***@contoh.test","rute":"/sign-in/email"}
  {"waktu":"2026-12-22T04:08:28.301Z","jenis":"login_gagal","email":"b***@contoh.test","rute":"/sign-in/email"}
  {"waktu":"2026-12-22T04:08:44.167Z","jenis":"akses_ditolak","userId":"DdJC7XLRsS6mqfto3JMIWhfLvlutqqb3","itemId":1,"rute":"PATCH /api/v1/items/[id]"}
  ```
- **Data yang Dicatat**: `jenis`, `waktu` (ISO 8601 UTC), `userId`, `itemId`, `rute`, dan email tersamar (`b***@contoh.test`).
- **Data yang Sengaja Tidak Dicatat**: kata sandi, isi cookie sesi, token sesi, `BETTER_AUTH_SECRET` / `LASTKEY_SESSION_SECRET`, dan alamat email lengkap. `JSON.stringify` memastikan satu kejadian per baris dan meng-escape karakter baris baru (*anti log-injection*). Pemeriksaan otomatis `grep -iE 'password|token|cookie|secret|budi@contoh\.test|ani@contoh\.test|salah-' docs/bukti/a09-sesudah.txt` tidak menemukan data sensitif apa pun.

---

## 6. Ringkasan Risiko dan Hasil Uji Regresi

Tabel risiko lengkap enam kategori OWASP Top 10:2025 (A01, A02, A03, A05 SQL & XSS, A07, A09) beserta tautan bukti *sebelum* dan *sesudah* dapat dilihat pada [`docs/keamanan.md`](../keamanan.md) (Bagian 3.1).

### Hasil Uji Regresi Bersih
| Pemeriksaan | Perintah | Hasil |
| :--- | :--- | :--- |
| TypeScript check | `npx tsc --noEmit` | **Exit `0`** (termasuk perbaikan tipe `DetailKejadianAudit` di `lib/audit.ts`) |
| ESLint | `npm run lint` | **Exit `0`** (0 error, 0 warning) |
| Seluruh suite Vitest | `npx vitest run` | **7 file / 33 test lulus** (termasuk `tests/api/item-idor.test.ts` 4/4; ditambah `vi.mock("server-only", () => ({}))` di `tests/api/vault.test.ts` & `vault-id.test.ts`) |
| Security Headers & CSP | `node scripts/cek-header.mjs` | **Exit `0`** (semua header wajib `OK`) |
| Signature paket npm | `npm audit signatures` | **Exit `0`** (590 signatures, 192 attestations) |
| Audit sink berbahaya | `git grep -n "dangerouslySetInnerHTML\|queryRawUnsafe\|executeRawUnsafe"` | **Kosong** (0 temuan; tidak ada komentar `LAB, RENTAN` tersisa) |

### Risiko yang Belum Ditutup (Risiko Sisa)
1. **Dependensi Transitif `prisma@7.10.1` CLI (`effect` & `mysql2`)**: 4 temuan *high* masih tersisa di `docs/bukti/a03-sesudah.txt` karena perbaikan otomatis memerlukan *downgrade* breaking ke `prisma@6.19.3`. Aplikasi menggunakan PostgreSQL, sehingga `mysql2` tidak pernah dipanggil saat runtime; perlu ditinjau ulang saat pembaruan `prisma@7.x` tersedia.
2. **CSP Statis dengan `'unsafe-inline'`**: Belum memblokir *inline event handler* bila kelak muncul bug XSS baru. Mitigasi lanjutan adalah migrasi ke CSP berbasis *nonce* di `proxy.ts`.
3. **Penyimpanan Rate Limit In-Memory**: Hitungan batas percobaan login hilang ketika server dimulai ulang dan tidak terbagi lintas *instance* container. Untuk deployment multi-replica diperlukan penyimpanan terdistribusi (Redis/DB).
4. **Belum Ada MFA Perangkat Keras & Pemeriksaan Header `Origin` Menyeluruh**: Belum mewajibkan FIDO2/WebAuthn pada login dan pemeriksaan eksplisit `Origin` CSRF pada seluruh endpoint mutasi custom.
5. **Tangkapan Layar GUI XSS**: Pada eksekusi otomatis ini port remote debugging Chrome `9222` tidak aktif; bukti XSS berbasis respons HTML SSR telah lengkap di `docs/bukti/a05-xss-sebelum.txt` dan `a05-xss-sesudah.txt`.

---

## 7. Catatan Pemanfaatan AI

- **Alat**: Antigravity (AI coding agent) dengan akses editor dan terminal lokal pada repositori proyek LastKey.
- **Perintah Utama**: Meminta AI mengikuti panduan Modul 11 (*Proyek Dengan Peran Admin*) mulai dari persiapan akun sintetis, reproduksi bukti *sebelum* untuk A01/A05/A02/A03/A07, penerapan seluruh mitigasi, pengujian regresi, pembaruan `docs/keamanan.md`, hingga penyusunan `docs/praktikum/modul-11.md`.
- **Bagian / Berkas yang Dibuat atau Diubah dengan Bantuan AI**:
  - `app/api/v1/items/[id]/route.ts`, `app/api/v1/items/route.ts`, `lib/dal/item.ts`, `app/katalog/[id]/page.tsx`
  - `lib/log-keamanan.ts`, `lib/auth.ts`, `lib/audit.ts`, `next.config.ts`, `scripts/cek-header.mjs`
  - `tests/api/item-idor.test.ts`, `tests/api/vault.test.ts`, `tests/api/vault-id.test.ts`
  - `package.json`, `package-lock.json` (melalui `npm audit fix` tanpa `--force`)
  - `docs/bukti/*`, `docs/keamanan.md`, `docs/praktikum/modul-11.md`
- **Cara Memverifikasi**: Seluruh hasil dijalankan dan diperiksa secara nyata di lingkungan lokal (`http://localhost:3000`):
  - Pendaftaran akun `@contoh.test`, uji `curl` *sebelum* dan *sesudah* (A01 `200`→`404`, A05 SQLi bocor→`[]`, A05 XSS mentah→ter-escape, A07 `8×401`→`5×401, 3×429` + `x-retry-after: 59`, A09 JSON log bersih tanpa data sensitif).
  - `node scripts/cek-header.mjs` (`exit 0`), `npm audit --omit=dev --audit-level=high`, `npm audit signatures` (`exit 0`).
  - `npx vitest run` (7 file / 33 test lulus), `npx tsc --noEmit` (`exit 0`), `npm run lint` (`exit 0`), dan `git grep` sink berbahaya (kosong).
