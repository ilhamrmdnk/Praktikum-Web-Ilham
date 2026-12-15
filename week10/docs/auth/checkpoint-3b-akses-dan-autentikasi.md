# Checkpoint 3B — Matriks Akses dan Rancangan Autentikasi (LastKey)

**Mata Kuliah**: Pengembangan Aplikasi Web (PAW) — Pekan 11  
**Cabang Git**: `checkpoint-3b`  
**Produk**: **LastKey** (*Secure Digital Vault & Dead Man's Switch*)

---

## 1. Matriks Akses (Role-Based Access Control + Anti-IDOR)

LastKey menerapkan tiga peran utama:
- **Guest (Unauthenticated)**: Pengunjung yang belum login.
- **RECIPIENT (Emergency Trustee / Penerima Darurat)**: Pihak tertunjuk yang hanya boleh membaca kompartemen Vault yang ditugaskan kepadanya (*least privilege*, *read-only*).
- **OWNER (Pemilik Brankas)**: Pemilik sah yang berhak membuat/mengelola Vault miliknya, mengelola daftar Recipient miliknya, dan mengonfirmasi Check-in *Dead Man's Switch*.

### 1.1 Matriks Akses Halaman UI & Fitur Aplikasi

| Resource / Fitur | Guest (Unauthenticated) | `RECIPIENT` | `OWNER` | Aturan Kepemilikan / Catatan Keamanan |
| :--- | :---: | :---: | :---: | :--- |
| `/about` (Informasi Publik) | Allow (Read) | Allow (Read) | Allow (Read) | Halaman statis publik, tanpa PII |
| `/login` (Autentikasi) | Allow | Allow | Allow | Verifikasi password bcrypt (cost 12) + sesi `HttpOnly` |
| `/` (Dashboard Utama) | Redirect / Restricted | Read (Vault tertunjuk saja) | Read (Vault milik sendiri) | Data difilter di server berdasarkan `session.userId` / `session.email` |
| `/vault` & `/vault/[id]` | Deny (401 / kosong) | Read-Only (hanya Vault yang ditugaskan) | Full CRUD (hanya Vault milik sendiri) | Anti-IDOR: `vault.ownerId === session.userId` atau `vault.recipient.email === session.email` |
| `/recipients` (Manajemen Recipient) | Deny (401) | Deny (403) | Full CRUD (hanya Recipient milik sendiri) | Anti-IDOR: `recipient.ownerId === session.userId` + `ON DELETE RESTRICT` |
| `/check-in` (*Dead Man's Switch*) | Deny (401) | Deny (403 — tidak boleh reset timer) | Read & Execute Check-in | Server-side timestamp (`new Date()`), mencegah manipulasi `R03` |

### 1.2 Matriks Akses Endpoint REST API (`/api/v1/*`)

| Endpoint API | Guest | `RECIPIENT` | `OWNER` (Milik Sendiri) | `OWNER` (Milik Orang Lain — IDOR) | Respons Penolakan |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `GET /api/v1/vaults` | Deny (`401`) | Allow (terfilter `recipient.email`) | Allow (terfilter `ownerId`) | Tidak tampil di koleksi | `401 Unauthorized` (RFC 9457) |
| `POST /api/v1/vaults` | Deny (`401`) | Deny (`403`) | Allow (`201 Created`) | N/A | `401` / `403 Forbidden` |
| `GET /api/v1/vaults/[id]` | Deny (`401`) | Allow (jika tertunjuk) | Allow (`200 OK`) | Deny (`403` / `404`) | `401` / `403` / `404` |
| `PATCH /api/v1/vaults/[id]` | Deny (`401`) | Deny (`403`) | Allow (`200 OK`) | Deny (`403`) | `401` / `403 Forbidden` |
| `DELETE /api/v1/vaults/[id]` | Deny (`401`) | Deny (`403`) | Allow (`204` / `409` jika ada file) | Deny (`403`) | `401` / `403` / `409` |
| `GET /api/v1/vaults/[id]/files` | Deny (`401`) | Allow (jika tertunjuk) | Allow (`200 OK`) | Deny (`403`) | `401` / `403` / `404` |
| `POST /api/v1/vaults/[id]/release-package` | Deny (`401`) | Deny (`403`) | Allow (`200 OK`) | Deny (`403`) | `401` / `403 Forbidden` |
| `GET /api/v1/external/time-sync` | Allow (`200`) | Allow (`200`) | Allow (`200`) | Allow (`200`) | Data waktu UTC publik (non-PII) |

---

## 2. Pilihan Pustaka Autentikasi: **Better Auth 1.x** vs **Auth.js v5**

Untuk meng-upgrade autentikasi LastKey dari implementasi cookie HMAC custom (`lib/auth.ts` pada `v0.2`) menuju standar produksi yang mendukung MFA/Passkey (mitigasi lanjutan `R01`), dilakukan evaluasi terhadap **Better Auth 1.x** dan **Auth.js v5**:

| Aspek Evaluasi | **Better Auth 1.x** *(PILIHAN)* | **Auth.js v5 (`next-auth@5`)** |
| :--- | :--- | :--- |
| **Stabilitas & Ekosistem Next.js 16 + React 19** | Rilis stabil `1.x`, *TypeScript-first*, dukungan resmi Next.js App Router (`toNextJsHandler`, `auth.api.getSession({ headers })`). | Masih berada pada status `beta` jangka panjang dan tim resminya telah mengumumkan transisi ekosistem menuju Better Auth. |
| **Integrasi Prisma 7 + PostgreSQL** | Menyediakan `prismaAdapter(prisma, { provider: "postgresql" })` resmi dengan skema `User`, `Session`, `Account`, `Verification` terstruktur. | Mendukung `@auth/prisma-adapter`, namun konfigurasi `Credentials` provider + database session kurang fleksibel (secara default memaksa strategi JWT). |
| **Dukungan Keamanan Khusus LastKey (`R01`)** | Plugin bawaan resmi untuk **Passkey / WebAuthn**, **Two-Factor Auth (TOTP)**, **Rate Limiting**, dan **RBAC (`admin` / custom `role` field)** tanpa pustaka tambahan rumit. | Memerlukan banyak implementasi manual untuk Credentials + TOTP 2FA + WebAuthn + database session revocation. |
| **Session Revocation (Playbook `PB-01`)** | Mendukung *stateful database session* + *cookie cache*, sehingga pencabutan sesi satu pengguna saat insiden IDOR langsung efektif tanpa perlu memutus semua pengguna lain. | Dengan strategi JWT default pada Credentials provider, pencabutan satu token sesi sulit dilakukan tanpa membangun *blacklist* terpisah. |

**Keputusan**: LastKey memilih **Better Auth 1.x** karena stabilitas versi `1.x`, kompatibilitas langsung dengan Prisma + PostgreSQL, dukungan *database session revocation* (selaras dengan Playbook `PB-01`), serta plugin bawaan **Passkey/WebAuthn & 2FA** yang menjawab langsung keterbatasan `R01` pada `security/control-plan.md`.

---

## 3. Rencana Pemeriksaan Sesi dan Izin (*Defense-in-Depth* di 3 Lapisan)

Sesuai praktik terbaik keamanan Next.js App Router, LastKey **tidak pernah** hanya mengandalkan `middleware.ts` untuk otorisasi. Pemeriksaan sesi dan izin ditegakkan secara berlapis di tiga titik:

### 3.1 Lapisan 1 — Data Access Layer (DAL) (`lib/dal/auth-guard.ts`)
- **Fungsi Terpusat**: `requireSession()`, `requireRole(allowedRoles)`, dan `authorizeVaultAccess(vaultId, mode)`.
- **Cara Kerja**:
  1. Setiap pemanggilan DAL memverifikasi sesi server dari cookie `HttpOnly` (saat ini `getCurrentSession()`, pada migrasi penuh memanggil `auth.api.getSession({ headers: await headers() })` dari Better Auth 1.x).
  2. Menegakkan aturan **RBAC** (`OWNER` vs `RECIPIENT`) dan **Anti-IDOR** (`vault.ownerId === session.userId` atau `vault.recipient.email === session.email`) tepat sebelum query Prisma dijalankan.
  3. Mencatat setiap penolakan (`401`/`403`) ke `logSecurityEvent()` agar langsung terdeteksi aturan `LK-DET-002` & `LK-DET-003`.

### 3.2 Lapisan 2 — Server Actions (`lib/actions/vault-actions.ts`, `recipient-actions.ts`)
- **Wajib Verifikasi di Awal Fungsi**: Setiap Server Action mutasi (`createVaultAction`, `updateVaultAction`, `deleteVaultAction`, `performCheckInAction`, `createRecipientAction`, `deleteRecipientAction`) memanggil `requireRole(["OWNER"])` / `authorizeVaultAccess(id, "write")` sebelum memvalidasi Zod atau menyentuh PostgreSQL.
- **Anti-Mass Assignment**: Field `ownerId` **tidak pernah** diambil dari payload client; `ownerId` selalu ditetapkan secara eksklusif dari `session.userId`.
- **Fail-Closed**: Aksi yang gagal otorisasi langsung mengembalikan `{ success: false, error }` tanpa menyentuh database.

### 3.3 Lapisan 3 — Route Handlers (`app/api/v1/vaults/**`)
- **Proteksi Endpoint Terintegrasi**:
  1. Pada fase integrasi penuh 3B, seluruh endpoint mutasi (`POST`, `PATCH`, `DELETE`, `POST .../release-package`) memanggil `authorizeVaultAccess()` / `requireRole(["OWNER"])` dari `lib/dal/auth-guard.ts`.
  2. Jika `auth.ok === false` dengan `status: 401`, Route Handler mengembalikan **`unauthorizedProblem()`** (`401 Unauthorized`, `application/problem+json` RFC 9457).
  3. Jika `auth.ok === false` dengan `status: 403`, Route Handler mengembalikan **`forbiddenProblem()`** (`403 Forbidden`, `application/problem+json` RFC 9457).
  4. `GET /api/v1/vaults` menerapkan filter `where` berbasis sesi (`{ ownerId: session.userId }` untuk `OWNER`, `{ recipient: { email: session.email } }` untuk `RECIPIENT`) di dalam transaksi Prisma.
- **Endpoint Publik Terbatas**: Hanya `GET /api/v1/external/time-sync` (data waktu UTC non-PII) dan endpoint autentikasi `/api/auth/*` yang dibuka tanpa sesi.
