# Dokumen Teknis Modul 10 — Autentikasi dan Otorisasi

## Identitas

| Keterangan | Isi |
| :--- | :--- |
| **Nama / NIM** | Moh Ilham Ramadhan K / 105224014 |
| **Produk** | LastKey — Secure Digital Vault |
| **Repositori** | https://github.com/ilhamrmdnk/105224014-LastKey.git |
| **Branch** | `praktikum/modul-10` |
| **Versi `better-auth`** | `1.7.30` (terverifikasi melalui `npm ls better-auth`) |
| **Stack Terkait** | Next.js `16.4.1`, Prisma ORM `7.10.1`, PostgreSQL `16`, Zod `4.6.7`, Vitest `4.1.12` |

---

## 1. Rancangan Autentikasi

Konfigurasi inti autentikasi ditempatkan pada `lib/auth.ts` dan diekspos melalui catch-all Route Handler `app/api/auth/[...all]/route.ts` (`toNextJsHandler(auth)`):

1. **Metode Masuk Email & Kata Sandi**:
   - Diaktifkan melalui `emailAndPassword: { enabled: true, minPasswordLength: 8, maxPasswordLength: 128 }`.
   - Kata sandi di-hash secara otomatis oleh Better Auth menggunakan algoritma **`scrypt`** (dengan salt unik per kata sandi) dan disimpan pada tabel `Account.password` di PostgreSQL — tidak pernah dalam bentuk *plaintext*.
   - Alur pendaftaran (`daftar`), masuk (`masuk`), dan keluar (`keluar`) tersedia sebagai Server Action pada `app/(auth)/actions.ts` yang memvalidasi input menggunakan Zod (`SkemaDaftar` dan `SkemaMasuk` dari `.pick({ email: true, password: true })`), membuang kunci ekstra secara otomatis, mengembalikan pesan galat netral `"Email atau kata sandi salah."` (mencegah enumerasi akun), serta memanggil `redirect("/dasbor")` / `redirect("/masuk")` di luar blok `try...catch`.
2. **Sesi Database 7 Hari & Cookie Aman**:
   - Sesi dikelola di basis data PostgreSQL melalui tabel `Session` (beserta `User`, `Account`, dan `Verification` hasil migrasi `20261216031800_auth_dan_pemilik`) dengan masa berlaku default **7 hari** (`Max-Age=604800`).
   - Cookie sesi bernama **`better-auth.session_token`** dikirim dengan atribut **`HttpOnly`**, **`SameSite=Lax`**, dan **`Path=/`**. Plugin `nextCookies()` dipasang sebagai elemen terakhir array `plugins` agar Server Actions dapat menyetel dan menghapus cookie sesi dengan benar.
   - Saat pengguna keluar (`POST /api/auth/sign-out` atau Server Action `keluar` melalui `components/TombolKeluar.tsx` pada header situs), sesi dihapus dari database dan cookie kedaluwarsa (`Max-Age=0`).
3. **Pembuatan Akun `ADMIN` via Skrip & Proteksi `input: false` pada Kolom `role`**:
   - Pada `lib/auth.ts`, `user.additionalFields.role` didefinisikan bertipe `["PENGGUNA", "ADMIN"]` dengan `defaultValue: "PENGGUNA"`, `required: false`, dan **`input: false`**.
   - Pengaturan `input: false` memastikan nilai `role` yang disisipkan pada payload pendaftaran publik (`POST /api/auth/sign-up/email` dengan `"role": "ADMIN"`) diabaikan oleh Better Auth sehingga akun baru tetap tersimpan sebagai **`PENGGUNA`**.
   - Promosi akun menjadi `ADMIN` hanya dapat dilakukan oleh operator melalui skrip CLI sisi server `prisma/jadikan-admin.ts` (`npx tsx prisma/jadikan-admin.ts admin@contoh.test`) yang memakai `PrismaPg` dan `PrismaClient`.

---

## 2. Matriks Akses (RBAC & Kepemilikan Objek)

Prinsip yang digunakan adalah **deny-by-default**: seluruh izin didefinisikan eksplisit pada `lib/otorisasi.ts` (`IZIN`, `boleh(p, izin)`, dan `cakupanItem(p)`). Tabel matriks akses yang sama juga telah disalin ke `docs/keamanan.md`.

### Tabel Izin `resource:aksi` (Tamu vs `PENGGUNA` vs `ADMIN`)

| Izin / Aksi (`resource:aksi`) | Tamu (Tanpa Sesi) | `PENGGUNA` | `ADMIN` | Catatan Kepemilikan & Status Penolakan |
| :--- | :---: | :---: | :---: | :--- |
| `item:buat` | Ditolak (`401` / redirect `/masuk`) | Diizinkan | Diizinkan | `pemilikId` selalu diisi otomatis dari `p.id` sesi server |
| `item:baca` / `item:ubah` / `item:hapus` (milik sendiri) | Ditolak (`401`) | Diizinkan (`pemilikId === p.id`) | Diizinkan | Filter atomik `cakupanItem(p)` di `lib/layanan/item.ts` |
| `item:baca` / `item:ubah` / `item:hapus` (milik orang lain) | Ditolak (`401`) | **Ditolak (`404` / `"Item tidak ditemukan."`)** | Diizinkan | Mencegah IDOR & enumerasi ID |
| `item:kelola-semua` | Ditolak (`401`) | Ditolak (`403` / `404`) | Diizinkan | `cakupanItem(ADMIN)` mengembalikan `{}` |
| `pengguna:lihat` (`GET /api/v1/pengguna`) | Ditolak (`401`) | **Ditolak (`403 Forbidden`)** | Diizinkan (`200`) | DTO minimal `{ id, name, email, role }` |
| `pengguna:ubah-peran` | Ditolak (`401`) | Ditolak (`403`) | Diizinkan | Promosi awal melalui `prisma/jadikan-admin.ts` |

### Aturan Kepemilikan `pemilikId` dan Kode Status Penolakan
- **Kepemilikan (`pemilikId`)**: Model `Item` memiliki relasi `pemilikId String?` ke `User(id)` (`onDelete: Cascade`) dengan indeks `@@index([pemilikId])`. Fungsi `cakupanItem(p)` mengembalikan `{}` hanya jika `boleh(p, "item:kelola-semua")` bernilai `true` (`ADMIN`), dan `{ pemilikId: p.id }` untuk selainnya (`PENGGUNA`).
- **Kode Status Penolakan**:
  - **`401 Unauthorized`** (`application/problem+json`): tidak ada sesi valid (`ambilSesi() === null`).
  - **`403 Forbidden`** (`application/problem+json`): sesi valid, tetapi peran tidak memiliki izin pada matriks `IZIN` (misalnya `PENGGUNA` mengakses `GET /api/v1/pengguna`).
  - **`404 Not Found`** (`application/problem+json`): sesi valid, tetapi `Item` tidak ditemukan atau bukan milik pengguna aktif (`cakupanItem(p)` tidak cocok), sehingga eksistensi ID milik pengguna lain tidak bocor.

---

## 3. Penegakan di Server (*Defense-in-Depth*)

| Titik Masuk | Berkas | Pemeriksaan Sesi | Pemeriksaan Izin (`IZIN`) | Pemeriksaan Kepemilikan (`pemilikId`) |
| :--- | :--- | :--- | :--- | :--- |
| Proxy Optimistik | `proxy.ts` | `getSessionCookie(request)` pada `/dasbor/:path*` & `/admin/:path*` | — (optimistik saja) | — (ditegakkan di DAL) |
| Halaman Masuk & Daftar | `app/(auth)/masuk/page.tsx`, `app/(auth)/daftar/page.tsx` | Publik (dikecualikan dari `proxy.ts`) | Publik | — |
| Halaman Dasbor | `app/dasbor/page.tsx` | `sesiWajib()` di dalam `<Suspense>` (redirect `/masuk`) | Berdasarkan peran di DAL | `daftarItemMilik(p)` memakai `cakupanItem(p)` |
| Server Action Auth | `app/(auth)/actions.ts` | `daftar`, `masuk`, `keluar` via `auth.api.*` + Zod strip extra keys | `input: false` cegah injeksi `role` | — |
| Server Action `buatItem` | `app/dasbor/actions.ts` | `ambilSesi()` di baris awal | `boleh(p, "item:buat")` | `buatItemMilik(p, ...)` paksa `pemilikId: p.id` |
| Server Action `hapusItem` | `app/dasbor/actions.ts` | `ambilSesi()` di baris awal | Validasi `id` positif via Zod | `hapusItemMilik(p, id)` (`deleteMany` + `cakupanItem(p)`) |
| Route Handler `GET/PATCH/DELETE /api/v1/items/[id]` | `app/api/v1/items/[id]/route.ts` | `ambilSesi()` → `401` bila `null` | Validasi `id` (`400`) & body Zod (`422`) | `ambilItemMilik` / `perbaruiItemMilik` / `hapusItemMilik` → `404` bila bukan milik |
| Route Handler `GET /api/v1/pengguna` | `app/api/v1/pengguna/route.ts` | `ambilSesi()` → `401` bila `null` | `boleh(p, "pengguna:lihat")` → `403` | DTO minimal `{ id, name, email, role }` |

### Peran Optimistik `proxy.ts` & Hasil Pengujian Cookie Palsu
- `proxy.ts` hanya memeriksa keberadaan cookie sesi menggunakan `getSessionCookie(request)` tanpa melakukan query database agar respons awal tetap cepat. Rute `/masuk`, `/daftar`, dan `/api/auth` tidak dimasukkan ke `config.matcher` guna mencegah *redirect loop*.
- **Uji Tamu (tanpa cookie) ke `/dasbor`**: langsung dialihkan oleh `proxy.ts` dengan `HTTP/1.1 307 Temporary Redirect` (`location: /masuk`).
- **Uji Cookie Palsu (`Cookie: better-auth.session_token=cookie-palsu-tidak-valid`) ke `/dasbor`**: permintaan lolos pemeriksaan optimistik `proxy.ts`, tetapi **tetap ditolak secara otoritatif oleh `sesiWajib()` di `lib/dal.ts`** karena token tidak ada di tabel `Session` PostgreSQL, sehingga server mengalirkan perintah pengalihan ke `/masuk` tanpa pernah menjalankan `daftarItemMilik()` atau membocorkan data item apa pun.

---

## 4. Bukti Uji Akses Tidak Sah

### A. Tabel 10 Skenario Uji Otomatis Modul 10 (Vitest)

| No | Berkas Uji | Target | Skenario | Harapan | Hasil |
| :-: | :--- | :--- | :--- | :--- | :---: |
| 1 | `tests/api/akses-item.test.ts` | `DELETE /api/v1/items/[id]` | Tanpa sesi (`null`) | `401` (`application/problem+json`), sisa baris DB `1` | **PASS** |
| 2 | `tests/api/akses-item.test.ts` | `DELETE /api/v1/items/[id]` | Pengguna lain `B` (IDOR) | `404` (`application/problem+json`), sisa baris DB `1` | **PASS** |
| 3 | `tests/api/akses-item.test.ts` | `DELETE /api/v1/items/[id]` | Pemilik sah `A` | `204`, sisa baris DB `0` | **PASS** |
| 4 | `tests/api/akses-item.test.ts` | `DELETE /api/v1/items/[id]` | `ADMIN` | `204`, sisa baris DB `0` | **PASS** |
| 5 | `tests/api/akses-item.test.ts` | `GET /api/v1/pengguna` | Tanpa sesi (`null`) | `401` (`application/problem+json`) | **PASS** |
| 6 | `tests/api/akses-item.test.ts` | `GET /api/v1/pengguna` | `PENGGUNA` `A` | `403` (`application/problem+json`) | **PASS** |
| 7 | `tests/api/akses-item.test.ts` | `GET /api/v1/pengguna` | `ADMIN` | `200`, 3 pengguna dengan DTO `{ email, id, name, role }` | **PASS** |
| 8 | `tests/aksi/hapus-item.test.ts` | Server Action `hapusItem` | Tanpa sesi (`null`) | `berhasil: false`, sisa baris DB `1` | **PASS** |
| 9 | `tests/aksi/hapus-item.test.ts` | Server Action `hapusItem` | Pengguna lain `B` (IDOR) | `berhasil: false`, `"Item tidak ditemukan."`, sisa baris DB `1` | **PASS** |
| 10 | `tests/aksi/hapus-item.test.ts` | Server Action `hapusItem` | Pemilik sah `A` | `berhasil: true`, `revalidatePath("/dasbor")`, sisa baris DB `0` | **PASS** |

### B. Salinan Keluaran `npx vitest run` (10 Uji Modul 10 + 19 Uji Modul 9 = 29 Lulus)
```text
 RUN  v4.1.12 /media/ilham/Local Disk/Project/LastKey/ilham-project

 ✓ tests/api/akses-item.test.ts (7 tests) 3906ms
 ✓ tests/aksi/hapus-item.test.ts (3 tests) 1222ms
 ✓ tests/api/vault-id.test.ts (7 tests) 1940ms
 ✓ tests/api/vault.test.ts (6 tests) 2071ms
 ✓ tests/eksternal/cuaca.test.ts (4 tests) 83ms
 ✓ tests/api/cuaca.test.ts (2 tests) 50ms

 Test Files  6 passed (6)
      Tests  29 passed (29)
```

### C. Salinan Keluaran Uji Regresi IDOR (Saat `cakupanItem()` Sementara Mengembalikan `{}`)
```text
 ❯ tests/api/akses-item.test.ts (7 tests | 1 failed) 3529ms
     ✓ DELETE /api/v1/items/[id] — 'tanpa sesi (401)'
     × DELETE /api/v1/items/[id] — 'pengguna lain B / IDOR (404)'
     ✓ DELETE /api/v1/items/[id] — 'pemilik sah A (204)'
     ✓ DELETE /api/v1/items/[id] — 'ADMIN (204)'
     ✓ GET /api/v1/pengguna — 'tanpa sesi (401)'
     ✓ GET /api/v1/pengguna — 'PENGGUNA A (403)'
     ✓ GET /api/v1/pengguna — 'ADMIN (200)'

 ❯ tests/aksi/hapus-item.test.ts (3 tests | 1 failed) 2545ms
     ✓ hapusItem — 'tanpa sesi ditolak dan baris DB tetap…'
     × hapusItem — 'pengguna lain B (IDOR) mendapat \'Ite…'
     ✓ hapusItem — 'pemilik sah A berhasil menghapus dan …'

 FAIL  tests/api/akses-item.test.ts > Matriks Akses Route Handler — DELETE /api/v1/items/[id] > DELETE /api/v1/items/[id] — 'pengguna lain B / IDOR (404)'
AssertionError: expected 204 to be 404 // Object.is equality
- Expected: 404
+ Received: 204

 FAIL  tests/aksi/hapus-item.test.ts > Matriks Akses Server Action — hapusItem > hapusItem — 'pengguna lain B (IDOR) mendapat \'Ite…'
AssertionError: expected true to be false // Object.is equality
- Expected: false
+ Received: true

 Test Files  2 failed (2)
      Tests  2 failed | 8 passed (10)
```
Setelah `cakupanItem()` dikembalikan ke kondisi semula, `npx vitest run` (29/29 lulus), `npx tsc --noEmit` (0 galat), dan `npm run lint` (0 galat) seluruhnya bersih.

### D. Salinan Keluaran `curl -i` (`401`, `403`, `200`) & Uji Injeksi `role="ADMIN"` (Tanpa Kebocoran Cookie/Secret)

#### 1) `GET /api/v1/pengguna` — Tanpa Cookie (`401`)
```http
HTTP/1.1 401 Unauthorized
content-type: application/problem+json; charset=utf-8

{"type":"https://lastkey.local/problems/unauthorized","title":"Unauthorized","status":401,"detail":"Autentikasi diperlukan.","instance":"/api/v1/pengguna"}
```

#### 2) `GET /api/v1/pengguna` — Cookie Sesi `PENGGUNA` (`403`)
```http
HTTP/1.1 403 Forbidden
content-type: application/problem+json; charset=utf-8

{"type":"https://lastkey.local/problems/forbidden","title":"Forbidden","status":403,"detail":"Hanya ADMIN yang diizinkan melihat daftar pengguna.","instance":"/api/v1/pengguna"}
```

#### 3) `GET /api/v1/pengguna` — Cookie Sesi `ADMIN` (`200`, DTO Minimal)
```http
HTTP/1.1 200 OK
cache-control: no-store
content-type: application/json

{"data":[
  {"id":"user-owner-1","name":"Ilham Ramadhan","email":"owner@example.test","role":"OWNER"},
  {"id":"user-owner-2","name":"Raka Pratama","email":"owner2@example.test","role":"OWNER"},
  {"id":"user-recipient-1","name":"Sarah Connor","email":"sarah.connor@example.test","role":"RECIPIENT"},
  {"id":"lqFDTum4S2Q7t99iyGgHdutB7zEYfgzZ","name":"Pengguna A","email":"a@contoh.test","role":"PENGGUNA"},
  {"id":"1cLITxTuHg6XfIvyVl7Qn73FYMZv3BPn","name":"Pengguna B","email":"b@contoh.test","role":"PENGGUNA"},
  {"id":"FfubQkjGtlBmjwyG4AJ8u5CnHUI2aUJA","name":"Admin Utama","email":"admin@contoh.test","role":"ADMIN"},
  {"id":"QlRn1fRm7SOF9OtZHOFNXdI3R7OdJBpS","name":"Penyusup","email":"injeksi@contoh.test","role":"PENGGUNA"}
]}
```

#### 4) Uji Injeksi Peran (`POST /api/auth/sign-up/email` dengan `"role": "ADMIN"`) & Cookie `HttpOnly`
```http
HTTP/1.1 200 OK
content-type: application/json
set-cookie: better-auth.session_token=<REDACTED>; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax

{"token":"<REDACTED>","user":{"name":"Penyusup","email":"injeksi@contoh.test","emailVerified":false,"image":null,"role":"PENGGUNA","id":"QlRn1fRm7SOF9OtZHOFNXdI3R7OdJBpS"}}
```
Verifikasi database PostgreSQL mengonfirmasi `injeksi@contoh.test` tersimpan dengan `role = 'PENGGUNA'` (bukan `ADMIN`), sedangkan `admin@contoh.test` menjadi `ADMIN` hanya setelah `npx tsx prisma/jadikan-admin.ts admin@contoh.test`. Saat keluar (`POST /api/auth/sign-out`), server mengirim `set-cookie: better-auth.session_token=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax`.

---

## 5. Keputusan Teknis

1. **Mengapa Better Auth 1.x Dipilih Dibanding Auth.js v5**:
   - **Stabil & kompatibel penuh dengan Next.js 16 + Prisma 7**: Better Auth `1.7.30` menyediakan rilis stabil v1.x dengan plugin resmi `nextCookies()` untuk Next.js App Router/Server Actions serta `prismaAdapter(prisma, { provider: "postgresql" })`, sedangkan Auth.js v5 masih berada di status beta dengan riwayat pemecahan API pada App Router.
   - **Sesi database & keamanan bawaan**: Better Auth mendukung sesi database (*stateful*, dapat dicabut seketika saat keluar/insiden), hashing `scrypt` bawaan untuk email & kata sandi (yang sengaja dibatasi di Auth.js Credentials provider dengan sesi database), serta fitur deklaratif `additionalFields.role` dengan `input: false` untuk memblokir *mass-assignment* peran.
   - **Integrasi optimistik dengan `proxy.ts`**: Menyediakan utilitas ringan `getSessionCookie(request)` untuk pengalihan optimistik di `proxy.ts` tanpa mengganggu verifikasi otoritatif di DAL (`lib/dal.ts`).
2. **Mengapa Status `404 Not Found` Dipilih Dibanding `403 Forbidden` untuk Akses Objek Milik Pengguna Lain**:
   - Mengembalikan `403 Forbidden` pada `DELETE /api/v1/items/[id]` atau `GET /api/v1/items/[id]` ketika `id` dimiliki oleh pengguna lain secara tidak langsung **membocorkan eksistensi ID tersebut** (memungkinkan penyerang melakukan enumerasi ID yang valid di database).
   - Dengan memadukan kueri atomik `where: { id, ...cakupanItem(p) }` dan mengembalikan **`404 Not Found`** (serta pesan `"Item tidak ditemukan."` di Server Action), respons untuk ID yang tidak ada dan ID milik pengguna lain menjadi **tidak dapat dibedakan**, menutup celah IDOR sekaligus mencegah *object enumeration*. Status `403 Forbidden` tetap digunakan untuk penolakan berbasis peran pada endpoint kolektif seperti `GET /api/v1/pengguna`.

---

## 6. Kendala dan Penyelesaian

1. **Drift Riwayat Migrasi pada Database Pengembangan (`lastkey`)**:
   - Saat menjalankan `prisma migrate dev`, Prisma mendeteksi satu migrasi historis lama di database `lastkey` yang tidak ada di direktori lokal dan menawarkan `migrate reset` yang berisiko menghapus data pengembangan.
   - **Penyelesaian**: Menghasilkan skrip SQL migrasi presisi menggunakan `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` terhadap `produk_test`, menyimpannya sebagai `prisma/migrations/20261216031800_auth_dan_pemilik/migration.sql`, lalu menerapkan `prisma migrate deploy` ke `lastkey` dan `produk_test` tanpa kehilangan satu baris data pun.
2. **Kompatibilitas Kolom `User.passwordHash` antara Better Auth dan Kode LastKey Eksisting**:
   - Better Auth menyimpan hash kata sandi (`scrypt`) di tabel `Account.password` sehingga `User.passwordHash` bernilai `null` untuk akun baru.
   - **Penyelesaian**: Mengubah `User.passwordHash` menjadi opsional (`String?`) pada `prisma/schema.prisma` serta menyesuaikan penanganan null pada `lib/actions/auth-actions.ts` dan `tests/access-control.test.ts` sehingga seluruh kode Modul 8–9 dan Modul 10 berjalan berdampingan tanpa galat tipe.
3. **Koeksistensi `lib/auth.ts` dan `lib/dal.ts` dengan Modul Eksisting**:
   - Proyek sudah memiliki helper sesi HMAC di `lib/auth.ts` dan `lib/dal/auth-guard.ts`.
   - **Penyelesaian**: Mengekspor `auth` (Better Auth) di `lib/auth.ts` sembari mempertahankan ekspor eksisting, serta menempatkan DAL Modul 10 di `lib/dal.ts` yang berdampingan bersih dengan `lib/dal/auth-guard.ts`.

---

## 7. Catatan Pemanfaatan AI

- **Alat AI**: Antigravity AI Coding Assistant (Google DeepMind — Gemini)
- **Ringkasan Penggunaan per Prompt (1–7)**:
  1. **Prompt 1**: Memverifikasi kelulusan 19 uji Vitest Modul 9, membuat branch `praktikum/modul-10`, memasang `better-auth@1.7.30`, mencatat versi di `README.md`, dan menyiapkan `BETTER_AUTH_SECRET` + `BETTER_AUTH_URL` di `.env` / `.env.example`.
  2. **Prompt 2**: Mengonfigurasi `betterAuth` di `lib/auth.ts`, membuat `app/api/auth/[...all]/route.ts`, menambahkan tabel `Session`, `Account`, `Verification`, dan `Item` (`pemilikId` + `@@index([pemilikId])`) ke `prisma/schema.prisma`, serta menerapkan migrasi ke DB dev dan `produk_test`.
  3. **Prompt 3**: Membangun Server Actions `app/(auth)/actions.ts`, formulir `/masuk` & `/daftar`, `components/TombolKeluar.tsx`, `prisma/jadikan-admin.ts`, serta menguji injeksi `role="ADMIN"` dan cookie `HttpOnly`.
  4. **Prompt 4 & 5**: Mengimplementasikan `lib/otorisasi.ts`, `lib/dal.ts`, `proxy.ts`, `lib/layanan/item.ts`, `app/dasbor/*`, `app/api/v1/items/[id]/route.ts`, dan `app/api/v1/pengguna/route.ts`.
  5. **Prompt 6 & 7**: Menulis 10 uji akses & IDOR (`tests/data-uji.ts`, `tests/api/akses-item.test.ts`, `tests/aksi/hapus-item.test.ts`), menjalankan uji regresi IDOR, dan menyusun `docs/praktikum/modul-10.md` serta memperbarui `docs/keamanan.md`.
- **Cara Verifikasi**:
  - Menjalankan `npx vitest run` (6/6 berkas uji, 29/29 tes lulus, termasuk 10/10 tes Modul 10 pada `produk_test`).
  - Menjalankan uji regresi IDOR dengan melepas sementara filter `pemilikId` di `cakupanItem()` hingga 2 tes IDOR gagal (`expected 204 to be 404` & `expected true to be false`), lalu mengembalikan kode dan mengonfirmasi semua tes lulus kembali.
  - Menjalankan `npx tsc --noEmit` dan `npm run lint` (0 galat).
  - Melakukan verifikasi *live* via `curl -i` untuk `GET /api/auth/get-session` (`null`), pendaftaran 3 akun + promosi `ADMIN`, uji injeksi `role: "ADMIN"`, cookie `HttpOnly` saat masuk/keluar, pengalihan `/dasbor` (tamu & cookie palsu), serta `GET /api/v1/pengguna` (`401`, `403`, `200`).
