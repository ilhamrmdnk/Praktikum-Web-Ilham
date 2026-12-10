# Dokumen Teknis Modul 9 — Konsumsi Layanan dan Pengujian API

**Nama/NIM** : Moh Ilham Ramadhan K / 105224014  
**Repositori** : https://github.com/ilhamrmdnk/praktikum-web-ilham.git  
**Branch** : `week9`  
**Produk** : LastKey — Secure Digital Vault (entitas utama: `Vault`, endpoint: `/api/v1/vaults`)

---

## 1. Layanan Eksternal

- **Nama Layanan**: Open-Meteo Weather Forecast API
- **URL Dokumentasi**: https://open-meteo.com/en/docs
- **Data yang Diambil**: Suhu udara terkini pada ketinggian 2 meter (`current.temperature_2m`) dan waktu pengamatan lokal (`current.time`) pada koordinat sekitar kampus Universitas Pertamina (`latitude=-6.23`, `longitude=106.78`, `timezone=Asia/Jakarta`).
- **Ketentuan Pemakaian**: API publik gratis tanpa kunci API (*non-commercial use*), cukup menyertakan atribusi sumber (`sumber Open-Meteo`) serta tidak melakukan pemanggilan berlebihan (dipanggil hanya di sisi server saat diperlukan dan tidak dibundel ke klien).
- **Nama Environment Variable (tanpa nilai rahasia)**:
  - `CUACA_API_URL` (server-only, tanpa awalan `NEXT_PUBLIC_`, disimpan di `.env.local` dan `.env.test`)
  - `CUACA_API_KEY` (server-only, disiapkan sebagai komentar/placeholder bila beralih ke layanan berkunci)
- **Isi `.env.example` (relevan Modul 9 & LastKey, tanpa rahasia)**:
  ```env
  DATABASE_URL="postgresql://POSTGRES_USER:POSTGRES_PASSWORD@localhost:5432/lastkey?schema=public"
  LASTKEY_ENCRYPTION_KEY_BASE64="GANTI_DENGAN_BASE64_32_BYTE_DARI_CSPRNG"
  LASTKEY_SESSION_SECRET="GANTI_DENGAN_HEX_SECRET_MINIMAL_32_BYTE"
  LASTKEY_SEED_PASSWORD="GANTI_DENGAN_PASSWORD_UJI_SINTETIS"
  CUACA_API_URL=
  CUACA_API_KEY=
  ```
- **Perlindungan Server-Only, Timeout, Validasi, dan Fallback (`lib/eksternal/cuaca.ts`)**:
  - Baris pertama mengimpor `import "server-only"` agar build gagal jika modul tanpa sengaja terimpor ke Client Component.
  - Batas waktu (*timeout*) menggunakan `AbortSignal.timeout(3000)` (3 detik).
  - Memeriksa `res.ok` secara eksplisit karena `fetch()` tidak menolak respons HTTP 4xx/5xx; bila `!res.ok`, mencatat `console.error("cuaca: status", res.status)` dan mengembalikan `null`.
  - Validasi respons menggunakan skema Zod (`{ current: { time: z.string(), temperature_2m: z.number() } }`) melalui `safeParse()`; bila format berubah, mencatat `console.error("cuaca: format respons berubah")` dan mengembalikan `null`.
  - Seluruh kegagalan jaringan/DNS (`TypeError`) atau `TimeoutError` ditangkap di blok `catch`, dicatat melalui `console.error("cuaca: gagal", namaGalat)`, dan fungsi `ambilCuaca()` mengembalikan `null` tanpa melempar galat.
  - Endpoint `GET /api/v1/cuaca` (`app/api/v1/cuaca/route.ts`) mengembalikan `200 OK` dengan header `Cache-Control: no-store` bila berhasil, dan `503 Service Unavailable` berformat Problem Details RFC 9457 (`application/problem+json`) bila `ambilCuaca()` mengembalikan `null`.

### Keluaran `curl -i` Aktual (`GET /api/v1/cuaca`)

#### 1) Respons `200 OK`
```http
HTTP/1.1 200 OK
Strict-Transport-Security: max-age=63072000; includeSubDomains; preload
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=()
vary: rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch
cache-control: no-store
content-type: application/json
Date: Thu, 10 Dec 2026 18:42:34 GMT
Connection: keep-alive
Keep-Alive: timeout=5
Transfer-Encoding: chunked

{"suhuC":26.5,"waktu":"2026-12-11T01:30"}
```

#### 2) Respons `503 Service Unavailable` (`application/problem+json`)
```http
HTTP/1.1 503 Service Unavailable
Strict-Transport-Security: max-age=63072000; includeSubDomains; preload
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=()
vary: rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch
content-type: application/problem+json; charset=utf-8
Date: Thu, 10 Dec 2026 18:42:31 GMT
Connection: keep-alive
Keep-Alive: timeout=5
Transfer-Encoding: chunked

{"type":"https://lastkey.local/problems/service-unavailable","title":"Service Unavailable","status":503,"detail":"Layanan cuaca belum dapat dihubungi. Coba lagi beberapa saat.","instance":"/api/v1/cuaca"}
```

Log server saat kegagalan:
```text
cuaca: gagal TimeoutError
 GET /api/v1/cuaca 503 in 3.1s (next.js: 25ms, application-code: 3.1s)
```

---

## 2. Strategi Cache

### Konfigurasi `next.config.ts`
```ts
import type { NextConfig } from "next";

const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  output: "standalone",
  poweredByHeader: false,
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default nextConfig;
```

### Klasifikasi Data: Bersama (Cached) vs Per Pengguna / Real-Time (Uncached)

| Jenis Data | Fungsi / Komponen | Boleh Di-cache? | Profil `cacheLife` | `cacheTag` | Fungsi Pembatalan | Batas Streaming |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- |
| Ringkasan katalog publik `Vault` (hanya metadata non-sensitif: `id`, `name`, `status`, `encryptionStatus`, `checkInInterval`, `gracePeriod`, `lastUpdated`) | `daftarVaultPublik()` di `lib/layanan/vault.ts` | **Ya** (`"use cache"`) | `cacheLife("hours")` (Revalidate `1h`, Expire `1d`) | `cacheTag("vault")` | `revalidateTag("vault", "max")` pada Route Handler `POST`, `PATCH`, `DELETE` | Prerendered dalam shell `/vault` |
| Data suhu kampus Open-Meteo (real-time) | `KartuCuaca` di `components/KartuCuaca.tsx` | **Tidak** (`cache: "no-store"`) | — | — | — | `<Suspense fallback="Memuat suhu kampus…">` |
| Data sesi pengguna & daftar `Vault` terdekripsi milik pengguna | `VaultSessionSection` di `app/vault/page.tsx` | **Tidak** (data privat per pengguna) | — | — | — | `<Suspense>` terpisah pada `/vault` |

### Hasil Pengamatan Empat Waktu "Data diambil pukul" di Browser (`/vault`)

| Tahap Pengamatan | Waktu "Data diambil pukul ... WIB" | Keterangan |
| :--- | :--- | :--- |
| Muat awal (kunjungan 1) | [ISI: catat waktu HH.MM.SS WIB dari browser pada `/vault`] | Data diambil dan masuk cache |
| Muat ulang 2 & 3 (sebelum `PATCH`) | [ISI: catat waktu HH.MM.SS WIB — harus tetap sama dengan kunjungan 1] | Cache hit (`cacheLife("hours")`) |
| Muat ulang ke-1 setelah `PATCH /api/v1/vaults/[id]` | [ISI: catat waktu HH.MM.SS WIB — masih menampilkan waktu lama] | Perilaku *stale-while-revalidate* dari `revalidateTag("vault", "max")` |
| Muat ulang ke-2 setelah `PATCH /api/v1/vaults/[id]` | [ISI: catat waktu HH.MM.SS WIB — berubah ke waktu terbaru] | Data hasil revalidasi latar belakang aktif |

---

## 3. Kondisi Antarmuka

Implementasi kondisi antarmuka pada rute `/vault`:
- **Kondisi Memuat (`app/vault/loading.tsx`)**: Kerangka (*skeleton*) `<main aria-busy="true">` dengan teks `sr-only` `"Memuat katalog…"` serta blok judul, 4 kartu statistik, dan grid kartu `Vault` menggunakan `animate-pulse`.
- **Kondisi Sebagian (`components/KartuCuaca.tsx` + `<Suspense>` di `app/vault/page.tsx`)**: `KartuCuaca` dipasang di dalam `<Suspense fallback="Memuat suhu kampus…">`. Saat `ambilCuaca()` mengembalikan `null`, kartu menampilkan `<p role="status">` dengan bingkai amber `"Data suhu kampus belum tersedia. Katalog tetap dapat digunakan."` sementara daftar `Vault` tetap dapat diakses penuh.
- **Kondisi Galat (`app/vault/error.tsx`)**: Client Component (`"use client"`) menerima props `error` dan `retry` (API stabil Next.js 16.4), mencatat `console.error("galat katalog", error.digest)` di `useEffect`, menampilkan `<main role="alert">` berjudul `"Katalog gagal dimuat"` dan pesan `"Periksa koneksi Anda, lalu coba lagi."`, serta tombol `"Coba lagi"` yang memanggil `retry()`.

### Tangkapan Layar Tiga Kondisi
- **1. Kondisi Memuat (`loading.tsx` / Suspense fallback)**: [ISI: sisipkan tangkapan layar kondisi memuat `/vault`]
- **2. Kondisi Sebagian (`CUACA_API_URL` ke domain `.invalid`, katalog tetap tampil)**: [ISI: sisipkan tangkapan layar kondisi sebagian kartu suhu amber]
- **3. Kondisi Galat (`error.tsx` dengan tombol "Coba lagi")**: [ISI: sisipkan tangkapan layar tampilan `error.tsx`]

---

## 4. Pengujian API

Pengujian otomatis menggunakan **Vitest 4.1.12** (`vitest.config.mts`) terhadap basis data PostgreSQL terpisah **`produk_test`** (`.env.test`) dengan `fileParallelism: false`, `unstubGlobals: true`, dan `loadEnv(mode, process.cwd(), "")`. Seluruh nilai harapan diturunkan dari spesifikasi `docs/api/openapi.yaml`.

### Tabel Rencana & Hasil Uji (`openapi.yaml` -> Vitest)

| No | Berkas Uji | Endpoint / Unit | Skenario | Status / Harapan (`openapi.yaml`) | Hasil |
| :-: | :--- | :--- | :--- | :--- | :---: |
| 1 | `tests/api/vault.test.ts` | `GET /api/v1/vaults` | Mengambil daftar vault sintetis | `200`, `data` berisi 1 vault, `meta.total = 1` | **PASS** |
| 2 | `tests/api/vault.test.ts` | `GET /api/v1/vaults?batas=500` | Query `limit`/`batas` melebihi batas 50 | `400`, `application/problem+json` | **PASS** |
| 3 | `tests/api/vault.test.ts` | `POST /api/v1/vaults` | Membuat vault sintetis valid | `201`, header `Location: /api/v1/vaults/<id>`, `revalidateTag("vault", "max")` | **PASS** |
| 4 | `tests/api/vault.test.ts` | `POST /api/v1/vaults` | Body JSON rusak | `400`, `application/problem+json`, `revalidateTag` tidak dipanggil | **PASS** |
| 5 | `tests/api/vault.test.ts` | `POST /api/v1/vaults` | Field wajib kosong (`name: ""`) | `422`, `application/problem+json`, `revalidateTag` tidak dipanggil | **PASS** |
| 6 | `tests/api/vault.test.ts` | `POST /api/v1/vaults` | Nilai enum `status` di luar pilihan (`ARCHIVED`) | `422`, `application/problem+json`, `revalidateTag` tidak dipanggil | **PASS** |
| 7 | `tests/api/vault-id.test.ts` | `GET /api/v1/vaults/v-1` | Detail vault sintetis valid | `200`, `data.id = "v-1"` | **PASS** |
| 8 | `tests/api/vault-id.test.ts` | `GET /api/v1/vaults/v-999` | ID tidak ditemukan | `404`, `application/problem+json` | **PASS** |
| 9 | `tests/api/vault-id.test.ts` | `GET /api/v1/vaults/abc` | Format ID tidak sesuai pola `^v-[1-9][0-9]*$` | `400`, `application/problem+json` | **PASS** |
| 10 | `tests/api/vault-id.test.ts` | `PATCH /api/v1/vaults/v-1` | Pembaruan parsial `name` & `status` valid | `200`, `revalidateTag("vault", "max")` dipanggil | **PASS** |
| 11 | `tests/api/vault-id.test.ts` | `PATCH /api/v1/vaults/v-1` | Body kosong `{}` | `422`, `application/problem+json`, `revalidateTag` tidak dipanggil | **PASS** |
| 12 | `tests/api/vault-id.test.ts` | `DELETE /api/v1/vaults/v-1` | Hapus vault valid lalu cek `GET` | `204` (`revalidateTag` dipanggil), `GET` berikutnya `404` | **PASS** |
| 13 | `tests/api/vault-id.test.ts` | `DELETE /api/v1/vaults/v-999` | Hapus ID tidak ditemukan | `404`, `application/problem+json`, `revalidateTag` tidak dipanggil | **PASS** |
| 14 | `tests/eksternal/cuaca.test.ts` | `ambilCuaca()` | Respons Open-Meteo valid | `{ suhuC: 31.2, waktu: "2026-10-16T15:30" }`, URL berisi `current=temperature_2m` | **PASS** |
| 15 | `tests/eksternal/cuaca.test.ts` | `ambilCuaca()` | Status HTTP 503 dari upstream | `null` | **PASS** |
| 16 | `tests/eksternal/cuaca.test.ts` | `ambilCuaca()` | Format JSON berubah (`{ current: { temp: "panas" } }`) | `null` (gagal `safeParse`) | **PASS** |
| 17 | `tests/eksternal/cuaca.test.ts` | `ambilCuaca()` | `fetch` melempar `DOMException(..., "TimeoutError")` | `null` | **PASS** |
| 18 | `tests/api/cuaca.test.ts` | `GET /api/v1/cuaca` | Layanan cuaca tiruan mengembalikan data | `200`, `Cache-Control: no-store`, body sesuai tiruan | **PASS** |
| 19 | `tests/api/cuaca.test.ts` | `GET /api/v1/cuaca` | Layanan cuaca tiruan mengembalikan `null` | `503`, `Content-Type` berisi `application/problem+json` | **PASS** |

### Keluaran `npm run test:run`, Isolasi DB Pengembangan, dan Lint

```text
Dev DB Vault BEFORE: 9

 RUN  v4.1.12 /media/ilham/Local Disk/Project/LastKey/ilham-project

 ✓ tests/api/vault.test.ts (6 tests) 2494ms
 ✓ tests/api/vault-id.test.ts (7 tests) 4367ms
 ✓ tests/eksternal/cuaca.test.ts (4 tests) 102ms
 ✓ tests/api/cuaca.test.ts (2 tests) 27ms

 Test Files  4 passed (4)
      Tests  19 passed (19)

Dev DB Vault AFTER: 9
```

Keluaran `npx @redocly/cli lint docs/api/openapi.yaml`:
```text
validating docs/api/openapi.yaml using lint rules for api 'v1'...
docs/api/openapi.yaml: validated in 470ms

Woohoo! Your API description is valid. 🎉
```

Keluaran `npx tsc --noEmit` & `npm run lint`: **0 errors, 0 warnings**.

### Tautan Koleksi Postman / API Client
- [ISI: tautan atau lokasi koleksi Postman / Bruno / Thunder Client bila digunakan]

### Bukti Uji Mutasi (Sebelum & Sesudah)

Mutasi disuntikkan sementara pada `app/api/v1/vaults/route.ts` dengan mengubah status kegagalan validasi Zod pada `POST` dari `422` menjadi `400`:

- **Saat mutasi aktif (`npx vitest run tests/api/vault.test.ts`) — uji gagal mendeteksi kerusakan**:
  ```text
   × POST /api/v1/vaults galat ('field wajib kosong') -> 422 application/problem+json tanpa revalidateTag
   × POST /api/v1/vaults galat ('nilai enum/status di luar pilihan') -> 422 application/problem+json tanpa revalidateTag

  AssertionError: expected 400 to be 422 // Object.is equality
  - Expected: 422
  + Received: 400

   Test Files  1 failed (1)
        Tests  2 failed | 4 passed (6)
  ```
- **Setelah mutasi dikembalikan (`npm run test:run`) — seluruh uji lulus kembali**:
  ```text
   Test Files  4 passed (4)
        Tests  19 passed (19)
  ```

---

## 5. Keputusan Teknis

1. **Mengapa Profil `cacheLife("hours")` Dipilih**:
   - Ringkasan katalog publik `Vault` relatif jarang berubah dibanding frekuensi pembacaan halaman `/vault`, sehingga penyimpanan cache berdurasi jam (`Revalidate: 1h`, `Expire: 1d`) mengurangi beban query PostgreSQL sekaligus tetap diperbarui secara tepat waktu saat ada mutasi melalui `revalidateTag("vault", "max")`.
   - Data sensitif per pengguna (`description` terenkripsi, sesi RBAC) dan data real-time (`KartuCuaca`) tidak dimasukkan ke fungsi `"use cache"` untuk mencegah kebocoran data lintas pengguna dan menjaga kesegaran suhu kampus.
2. **Mengapa `revalidateTag("vault", "max")` dan Bukan `{ expire: 0 }`**:
   - Profil `"max"` menerapkan pola *stale-while-revalidate*: permintaan pertama setelah mutasi segera mendapat respons cepat dari cache lama sambil memicu revalidasi di latar belakang, sehingga permintaan berikutnya memperoleh data baru tanpa menahan (*blocking*) latensi pengguna. Sebaliknya, `{ expire: 0 }` memaksa permintaan berikutnya menunggu proses revalidasi selesai (dan bentuk satu argumen `revalidateTag(tag)` sudah *deprecated* di Next.js 16). Sementara `updateTag()` hanya dapat dipanggil dari Server Action, bukan Route Handler.
3. **Teknik Tiruan (*Mocking*) yang Dipakai**:
   - `vi.stubGlobal("fetch", vi.fn(...))` pada `tests/eksternal/cuaca.test.ts` mengganti fungsi global `fetch` untuk menguji logika `ambilCuaca()` (respons valid, 503, format berubah, `TimeoutError`) tanpa panggilan jaringan asli.
   - `vi.mock("@/lib/eksternal/cuaca", ...)` pada `tests/api/cuaca.test.ts` mengganti seluruh modul layanan cuaca agar Route Handler `GET /api/v1/cuaca` dapat diuji secara terisolasi untuk jalur 200 dan 503.
   - `vi.mock("next/cache", ...)` pada `tests/api/vault.test.ts` dan `tests/api/vault-id.test.ts` meniru runtime cache Next.js sekaligus memverifikasi bahwa `revalidateTag("vault", "max")` hanya dipanggil pada mutasi yang berhasil dan tidak pernah dipanggil pada cabang galat.
   - `vi.mock("server-only", () => ({}))` pada `tests/eksternal/cuaca.test.ts` mencegah paket `server-only` melempar galat saat dijalankan di luar runtime server Next.js.

---

## 6. Kendala dan Penyelesaian

- **Kendala 1 — Konflik `export const dynamic = "force-dynamic"` dengan `cacheComponents: true` di Next.js 16.4**:
  - Saat mengaktifkan `cacheComponents: true` dan `partialPrefetching: true` di `next.config.ts`, beberapa halaman sebelumnya (`app/vault/page.tsx`, `app/vault/[id]/page.tsx`, `app/recipients/page.tsx`, `app/login/page.tsx`) menggunakan `export const dynamic = "force-dynamic"` yang tidak lagi diperbolehkan pada mode Cache Components.
  - **Penyelesaian**: Menghapus ekspor `dynamic`/`dynamicParams` tersebut dan memindahkan pembacaan sesi/data per permintaan ke komponen anak async di dalam batas `<Suspense>`, sehingga `next build` berhasil melakukan *Partial Prerender* (`◐`) dengan profil `Revalidate: 1h, Expire: 1d` pada `/vault` tanpa peringatan `blocking-route`.
- **Kendala 2 — Isolasi Basis Data Uji `produk_test` terhadap Basis Data Pengembangan `lastkey`**:
  - Proyek sebelumnya menjalankan Vitest menggunakan `.env` (basis data pengembangan).
  - **Penyelesaian**: Membuat basis data PostgreSQL terpisah `produk_test`, menulis `.env.test` (diabaikan `.gitignore`), menambahkan skrip `"db:test": "dotenv -e .env.test -- prisma migrate deploy --config prisma7.config.ts"`, menggunakan `loadEnv(mode, process.cwd(), "")` di `vitest.config.mts`, serta menambahkan penjaga (`ensureTestDatabase()`) di `beforeEach`.
- **Kendala Pribadi Tambahan**: [ISI: tambahkan kendala pribadi saat pengamatan manual browser atau pengujian lokal jika ada]

---

## 7. Catatan Pemanfaatan AI

- **Alat AI**: Antigravity AI Coding Assistant (Google DeepMind — Gemini)
- **Ringkasan Perintah / Prompt Utama per Bagian**:
  1. **Audit & Persiapan (Prompt 0–1)**: Memeriksa kesesuaian repositori LastKey terhadap seluruh target Modul 9, membuat branch `praktikum/modul-09`, memasang `server-only`, `vite-tsconfig-paths`, dan `dotenv-cli`, serta menyiapkan basis data uji `produk_test` dan `.env.test`.
  2. **Layanan Eksternal (Prompt 2)**: Membuat `lib/eksternal/cuaca.ts`, endpoint `app/api/v1/cuaca/route.ts`, menambahkan spesifikasi `/cuaca` di `docs/api/openapi.yaml`, serta memverifikasi respons `200` dan `503` via `curl -i` dan Redocly CLI.
  3. **Cache Components & Revalidasi (Prompt 3)**: Mengaktifkan `cacheComponents: true` dan `partialPrefetching: true` di `next.config.ts`, membuat `lib/layanan/vault.ts` (`daftarVaultPublik`), memperbarui `app/vault/page.tsx`, dan menambahkan `revalidateTag("vault", "max")` pada Route Handler `POST`, `PATCH`, dan `DELETE`.
  4. **Kondisi Antarmuka (Prompt 4)**: Membuat `components/KartuCuaca.tsx`, memasangnya di dalam `<Suspense>` pada `app/vault/page.tsx`, serta memperbarui `app/vault/loading.tsx` dan `app/vault/error.tsx` (memakai prop `retry`).
  5. **Pengujian API, Mock, & Uji Mutasi (Prompt 5–6)**: Menyusun `vitest.config.mts` dan 4 berkas uji (19 kasus uji) di `tests/api/` dan `tests/eksternal/`, melakukan uji mutasi `422 -> 400`, serta mengonfirmasi jumlah baris DB pengembangan tetap utuh.
  6. **Dokumen Teknis (Prompt 8)**: Menyusun `notes/modul-09-bukti.md` dan `docs/praktikum/modul-09.md` berdasarkan keluaran aktual repositori dan penanda `[ISI: ...]` untuk pengamatan manual mahasiswa.
- **Bagian yang Digunakan**: Struktur kode awal layanan Open-Meteo, konfigurasi Cache Components, komponen UI kondisi memuat/galat/sebagian, skrip pengujian Vitest + mock, dan kerangka laporan teknis.
- **Cara Verifikasi**:
  - Menjalankan `npm run test:run` (19/19 uji lulus pada `produk_test`) dan mengecek jumlah baris `Vault` pada basis data pengembangan `lastkey` (sebelum: 9, sesudah: 9).
  - Menjalankan `npx tsc --noEmit`, `npm run lint`, `npx @redocly/cli lint docs/api/openapi.yaml`, dan `npm run build` (berhasil kompilasi dan *Partial Prerender* 14/14 halaman).
  - Menjalankan uji mutasi sementara (`422 -> 400`) untuk membuktikan kegagalan `expected 400 to be 422`, lalu mengembalikan kode dan memeriksa `git diff`.
  - [ISI: tambahkan verifikasi manual yang Anda lakukan sendiri di browser dan pembacaan ulang seluruh berkas uji sebelum mengumpulkan]
