# Data Classification & Protection Policy — LastKey (Tugas 3 Checkpoint 2)

## 1. Tujuan & Skema Klasifikasi Data

Dokumen ini menetapkan klasifikasi seluruh data yang diproses, disimpan, dan ditransmisikan oleh **LastKey** (*Secure Digital Vault & Dead Man's Switch*) beserta kontrol perlindungan teknis dan operasional untuk setiap kelas data.

Skema klasifikasi mengacu pada sensitivitas *Confidentiality, Integrity, Availability (CIA)* dari inventaris aset (`security/assets.md`):

| Kelas Data | Tingkat Risiko | Deskripsi Umum | Prinsip Penanganan Utama |
| :--- | :--- | :--- | :--- |
| **Restricted (Sangat Rahasia / Secret)** | Kritis | Kunci kriptografi, secret autentikasi, kredensial DB, kunci privat TLS, dan muatan rahasia vault | Tidak pernah plaintext di Git/log; enkripsi kuat *at rest* & *in transit*; akses *least-privilege* server-only |
| **Confidential (Rahasia)** | Tinggi | Data identitas pengguna, metadata penerima darurat (*recipient*), konten deskripsi vault, dan salinan backup | Enkripsi AES-256-GCM (*at rest*) & TLS 1.2/1.3 (*in transit*); kontrol akses RBAC + Anti-IDOR |
| **Internal (Internal Sistem)** | Sedang | Status heartbeat/check-in, audit log keamanan, metadata file non-rahasia, konfigurasi operasional | Perlindungan integritas (server-side timestamp, append-only logging); akses terbatas |
| **Public (Publik)** | Rendah | Halaman informasi `/about`, aset statis UI publik, dokumentasi OpenAPI (`docs/api/openapi.yaml`) | Tidak memuat PII/secret; tetap disajikan melalui HTTPS + header keamanan |

---

## 2. Matriks Klasifikasi Setiap Data & Perlindungannya

| No | Data / Aset | Lokasi Penyimpanan / Tabel | Kelas Data | Perlindungan *At Rest* | Perlindungan *In Transit* | Kontrol Akses & Retensi | Pemusnahan (*Disposal*) |
|---:|---|---|---|---|---|---|---|
| 1 | **Master Encryption Key** (`LASTKEY_ENCRYPTION_KEY_BASE64`) | Environment variabel server (`.env` / Docker secret, **bukan Git**) | **Restricted** | File `.env` permission `600`; di luar Git (`.gitignore`) & Docker image (`.dockerignore`) | Tidak pernah ditransmisikan ke client (tanpa prefix `NEXT_PUBLIC_`) | Server-only (`crypto/aes-gcm.ts`), *fail-closed* loader | Rotasi berkala 90 hari + zeroize/hapus versi lama pasca re-enkripsi |
| 2 | **Session Signing Secret** (`LASTKEY_SESSION_SECRET`) | Environment variabel server | **Restricted** | Permission `600`, dikecualikan dari VCS | Tidak pernah dikirim ke browser; hanya dipakai verifikasi HMAC-SHA256 | Server-only (`lib/auth.ts`) | Rotasi 90 hari atau segera saat insiden (invalidasi seluruh sesi) |
| 3 | **Database Credentials** (`DATABASE_URL`, `POSTGRES_PASSWORD`) | Environment variabel server | **Restricted** | Permission `600`, isolasi jaringan `lastkey_internal` | Koneksi internal terisolasi antar container `app` $\leftrightarrow$ `db` | Hanya container `app` & `db` non-root (`1001:1001` / `70:70`) | Rotasi 90 hari + `ALTER USER` |
| 4 | **TLS Private Key** (`nginx/certs/lastkey.key`) | Volume read-only container `proxy` (dikecualikan dari Git) | **Restricted** | Permission `600`, diabaikan di `.gitignore` | Digunakan untuk handshake TLS 1.2/1.3 di edge proxy | Hanya service `proxy` (`:ro`) | Revoke & generate baru saat pembaruan sertifikat |
| 5 | **User Password Hash** (`User.passwordHash`) | PostgreSQL tabel `"User"` | **Restricted** | Bcrypt *cost factor* 12 (`bcryptjs`), tanpa plaintext | Login wajib melalui HTTPS (TLS 1.2/1.3 + HSTS) | Hanya dibaca oleh `loginAction` untuk `bcrypt.compare` | Dihapus saat penghapusan akun (`ON DELETE CASCADE`) |
| 6 | **Vault Sensitive Description & Payload** (`Vault.description`) | PostgreSQL tabel `"Vault"` | **Confidential** | **AES-256-GCM** dengan nonce acak 96-bit & AAD kontekstual (`lastkey:v1:vault:<id>:description`) | TLS 1.2/1.3 + HSTS; dekripsi *fail-closed* di server | RBAC (`OWNER` pemilik saja atau `RECIPIENT` tertunjuk) + Anti-IDOR | Dihapus dari DB saat `DELETE` vault (ditolak `409` jika masih berelasi `VaultFile` / `LOCKED`) |
| 7 | **Encrypted File Metadata** (`VaultFile`: `name`, `size`, `cipher`) | PostgreSQL tabel `"VaultFile"` | **Confidential** | Isolasi database internal; penyimpanan file biner dirancang client-side encrypted | TLS 1.2/1.3 + HSTS | Terikat ke `Vault.id` (RBAC + Anti-IDOR) | Penghapusan eksplisit atau `ON DELETE CASCADE` terkendali |
| 8 | **Emergency Recipient PII** (`Recipient`: `name`, `role`, `email`) | PostgreSQL tabel `"Recipient"` | **Confidential** | Isolasi database internal; unique constraint pada `email` | TLS 1.2/1.3 + HSTS | Hanya `OWNER` pemilik (`recipient.ownerId === session.userId`) | Proteksi `ON DELETE RESTRICT` jika masih digunakan Vault aktif |
| 9 | **User Account Profile** (`User`: `name`, `email`, `role`) | PostgreSQL tabel `"User"` | **Confidential** | Isolasi database internal; cookie sesi `HttpOnly`, `SameSite=Lax`, `Secure` | TLS 1.2/1.3 + HSTS | Autentikasi sesi HMAC-SHA256 (`timingSafeEqual`) | Dihapus bersama relasi saat penutupan akun |
| 10 | **Database Backup Archives** (`backups/lastkey-*.sql.gz.enc`) | Direktori backup lokal (`chmod 600`) & salinan off-site | **Confidential** | Kompresi `gzip` + enkripsi **AES-256-CBC (PBKDF2 200.000 iterasi, SHA-256)** + checksum `.sha256` | Transfer off-site terenkripsi (SSH/SFTP/TLS) | Akses terbatas administrator backup; retensi harian 7 hari / mingguan 4 minggu | Hapus otomatis setelah masa retensi berakhir |
| 11 | **Dead Man's Switch Check-in State** (`CheckIn`: `status`, `nextCheckIn`, `verifiedAt`) | PostgreSQL tabel `"CheckIn"` | **Internal** | Server-side timestamp (`new Date()`), isolasi DB internal | TLS 1.2/1.3 + HSTS | Mutasi hanya oleh `OWNER` terautentikasi (Mitigasi R03) | Retensi 1 tahun untuk keperluan audit bukti kehidupan |
| 12 | **Audit & Security Logs** (`Activity`, `logs/security.jsonl`, Nginx JSON log) | PostgreSQL tabel `"Activity"` & centralized log sink | **Internal** | Append-only JSON terstruktur dengan timestamp UTC tersinkron NTP; tanpa kredensial/plaintext secret | Forward log terenkripsi/internal | Akses baca terbatas peran Security Analyst / Incident Commander; retensi 90 hari | Rotasi log (`max-size: 10m`, `max-file: 5`) & arsip |
| 13 | **Static Public Info & API Spec** (`/about`, `docs/api/openapi.yaml`) | Repository Git & bundle statis Next.js | **Public** | Integritas dikontrol via Git commit | TLS 1.2/1.3 + HSTS + CSP | Akses baca publik; tidak memuat data sensitif atau kredensial asli | Pembaruan melalui pull request |

---

## 3. Penyelarasan dengan Risiko Tugas 1 (`R01`–`R05`)

- **R01 (Credential/Session Abuse)**: Kelas *Restricted* untuk `passwordHash` (bcrypt cost 12) dan `LASTKEY_SESSION_SECRET` (HMAC-SHA256 + `HttpOnly` cookie).
- **R02 (Vault Data Disclosure)**: Kelas *Confidential* dengan enkripsi AES-256-GCM + AAD *fail-closed* dan kontrol akses Anti-IDOR.
- **R03 (Check-in Tampering)**: Kelas *Internal* dengan server-side timestamp dan otorisasi `OWNER`.
- **R04 (Recipient Spoofing)**: Kelas *Confidential* dengan validasi Zod, kepemilikan `ownerId`, dan `ON DELETE RESTRICT`.
- **R05 (Encryption Key Disclosure)**: Kelas *Restricted* untuk seluruh kunci kriptografi, dipisahkan dari source code dan diaudit dengan pemindaian riwayat Git (`security/gitleaks.json`).
