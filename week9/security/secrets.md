# Secrets Management, Rotation, & Git History Audit — LastKey (Tugas 3 Checkpoint 2)

## 1. Inventaris & Lokasi Seluruh Secrets LastKey

Seluruh nilai rahasia (*secrets*) pada **LastKey** disimpan di luar source code dan di luar riwayat Git, menggunakan environment variabel server-only (`.env` pada host pengembangan/VM yang diabaikan oleh `.gitignore` dan `.dockerignore`, serta diinjeksikan ke container runtime melalui `docker-compose.yml`).

| No | Nama Secret | Fungsi | Lokasi Penyimpanan Aktual | Eksposur Client/Browser | Siklus Rotasi Standar |
|---:|---|---|---|---|---|
| 1 | `LASTKEY_ENCRYPTION_KEY_BASE64` | Master key AES-256-GCM (32 byte Base64) untuk enkripsi `Vault.description` + AAD | `.env` lokal (`chmod 600`) / Docker runtime env (`app` only) | **TIDAK** (tanpa prefix `NEXT_PUBLIC_`, *fail-closed* di `crypto/aes-gcm.ts`) | 90 hari atau segera jika diduga bocor (R05) |
| 2 | `LASTKEY_SESSION_SECRET` | Kunci HMAC-SHA256 ($\ge 32$ byte) untuk tanda tangan cookie sesi `lastkey_session` | `.env` lokal (`chmod 600`) / Docker runtime env (`app` only) | **TIDAK** (verifikasi server-side di `lib/auth.ts`) | 90 hari atau segera saat insiden akun (R01) |
| 3 | `DATABASE_URL` & `POSTGRES_PASSWORD` | Kredensial koneksi Prisma ORM ke PostgreSQL (`lastkey`) | `.env` lokal (`chmod 600`) / Docker runtime env (`app` & `db` di `lastkey_internal`) | **TIDAK** (Prisma server-only) | 90 hari |
| 4 | `LASTKEY_BACKUP_PASSPHRASE` | Passphrase enkripsi AES-256-CBC (PBKDF2) untuk arsip backup PostgreSQL | Password manager terpisah / env backup runner (`scripts/backup-db.sh`) | **TIDAK** | 180 hari atau pasca perubahan personel |
| 5 | `nginx/certs/lastkey.key` | Private key TLS 1.2/1.3 untuk Nginx reverse proxy | Volume read-only `/etc/nginx/certs/lastkey.key` (`chmod 600`, diabaikan `.gitignore`) | **TIDAK** | Tahunan (self-signed lab) / 90 hari otomatis (Let's Encrypt ACME) |
| 6 | `LASTKEY_SEED_PASSWORD` | Password sintetis khusus `prisma/seed.ts` di environment dev/test lokal | `.env` lokal (tidak dipakai pada `NODE_ENV=production`) | **TIDAK** | Setiap reset lingkungan uji |

### Kontrol Pencegahan Kebocoran Secrets
1. **`.gitignore`**: Mengecualikan `.env*` (kecuali template `.env.example`), `*.pem`, `nginx/certs/*.key`, `nginx/certs/*.crt`, dan `backups/`.
2. **`.dockerignore` & `Dockerfile`**: Memastikan `.env*` tidak pernah disalin ke build context maupun runtime image (`rm -f /app/.env* /app/.next/standalone/.env*`).
3. **Fail-Closed Loaders**: `crypto/aes-gcm.ts` dan `lib/auth.ts` menolak berjalan tanpa secret yang valid (tidak ada *hardcoded fallback secret*).

---

## 2. Prosedur Rotasi Secrets

### 2.1 Rotasi `LASTKEY_SESSION_SECRET` (Session Signing Key)
1. Bangkitkan secret baru 32 byte acak dengan CSPRNG:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
2. Perbarui nilai `LASTKEY_SESSION_SECRET` pada environment host/secret manager (`.env` dengan `chmod 600`).
3. Restart container aplikasi (`docker compose up -d --force-recreate app`).
4. **Efek keamanan**: Seluruh cookie sesi `lastkey_session` lama otomatis menjadi tidak valid (*immediate global logout*) sehingga token sesi yang dicuri tidak dapat digunakan kembali.

### 2.2 Rotasi `LASTKEY_ENCRYPTION_KEY_BASE64` (AES-256-GCM Master Key)
Karena `Vault.description` di PostgreSQL dienkripsi menggunakan `LASTKEY_ENCRYPTION_KEY_BASE64` dengan AAD kontekstual (`lastkey:v1:vault:<id>:description`), rotasi dilakukan dengan pola **Backup $\rightarrow$ Re-encrypt $\rightarrow$ Cutover**:
1. Buat backup terenkripsi terlebih dahulu (`./scripts/backup-db.sh`) dan catat checksum SHA-256.
2. Bangkitkan kunci baru 256-bit (32 byte Base64):
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```
3. Aktifkan *maintenance mode* singkat pada reverse proxy (`proxy`) agar tidak ada mutasi vault selama re-enkripsi.
4. Jalankan skrip re-enkripsi di server: baca seluruh baris `"Vault"` yang memiliki `description`, dekripsi memakai `OLD_KEY` (validasi tag GCM + AAD `vault.id`), lalu enkripsi ulang memakai `NEW_KEY` dengan nonce 96-bit baru dalam transaksi PostgreSQL (`prisma.$transaction`).
5. Ganti `LASTKEY_ENCRYPTION_KEY_BASE64` dengan `NEW_KEY`, restart `app`, lakukan verifikasi baca/tulis pada satu vault uji, lalu musnahkan `OLD_KEY` dari memori/env.

### 2.3 Rotasi `POSTGRES_PASSWORD` & `DATABASE_URL`
1. Bangkitkan password DB baru (minimal 24 karakter acak).
2. Jalankan `ALTER USER lastkey_user WITH PASSWORD '<NEW_PASSWORD>';` di PostgreSQL.
3. Perbarui `POSTGRES_PASSWORD` dan `DATABASE_URL` pada environment server.
4. Restart service `app` dan verifikasi healthcheck serta query API `GET /api/v1/vaults?batas=1`.

### 2.4 Rotasi Private Key & Sertifikat TLS (`nginx/certs/lastkey.key`)
1. Bangkitkan keypair dan sertifikat baru (`./scripts/gen-self-signed-cert.sh` untuk lab, atau `certbot renew` untuk produksi).
2. Uji konfigurasi Nginx (`docker exec lastkey-proxy nginx -t`), lalu reload tanpa downtime (`docker exec lastkey-proxy nginx -s reload`).
3. Verifikasi ulang TLS 1.2/1.3 & HSTS sesuai `security/tls-check.txt`.

---

## 3. Hasil Pemindaian Riwayat Git (`security/gitleaks.json`)

Pemindaian seluruh riwayat Git dilakukan menggunakan **Gitleaks** (`zricethezav/gitleaks:latest` via Docker) pada `2026-12-09T19:14Z`:

```bash
docker run --rm -v "$PWD:/repo" zricethezav/gitleaks:latest detect \
  --source /repo \
  --report-format json \
  --report-path /repo/security/gitleaks.json \
  --verbose
```

### Ringkasan Hasil Pemindaian Aktual
- **Jumlah Commit Dipindai**: `20 commits` (seluruh riwayat Git sampai Checkpoint 1)
- **Total Data Dipindai**: `2.632.682 bytes` (`2,63 MB`) dalam `7,44 detik`
- **Total Temuan Mentah (`security/gitleaks.json`)**: `2`
- **True Positive (Kebocoran Secret Nyata)**: **`0`**
- **False Positive**: **`2`**

### Analisis Triage Temuan (`security/gitleaks.json`)

| No | RuleID | File & Baris | Commit | Nilai Terdeteksi | Klasifikasi Triage | Alasan Teknis |
|---:|---|---|---|---|---|---|
| 1 | `sourcegraph-access-token` | `security/evidence/vm-hardening/lynis-log-final.txt:2898` | `8051150` | `HostID: adb374db...ddc6` (40-hex SHA-1) | **False Positive** | Merupakan identifier mesin (*HostID* SHA-1 40 karakter) yang dihasilkan otomatis oleh auditor sistem Lynis di dalam VM, bukan token Sourcegraph maupun kredensial aplikasi LastKey. |
| 2 | `sourcegraph-access-token` | `security/evidence/vm-hardening/lynis-log-final.txt:2906` | `8051150` | `HostID adb374db...ddc6` | **False Positive** | Entri log kedua untuk `HostID` Lynis yang sama pada proses validasi internal Lynis. |

### Tindak Lanjut Finalisasi `sec-0.3` (`.gitleaks.toml` & Verifikasi Riwayat Penuh Bersih)
Untuk menindaklanjuti hasil triase Checkpoint 2 secara permanen tanpa mematikan aturan default Gitleaks pada berkas lain, ditambahkan konfigurasi [`.gitleaks.toml`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/.gitleaks.toml) yang menggunakan `[extend] useDefault = true` dan hanya mendaftarkan kedua *fingerprint* SHA-1 `HostID` Lynis di atas ke dalam `allowlist`.

Pemindaian ulang `gitleaks` pada seluruh riwayat Git penuh (`sec-0.3`) menghasilkan:
- **Status Keluaran Gitleaks**: **`no leaks found` (Exit Code `0`)**
- **Isi `security/gitleaks.json`**: **`[]` (`0` kebocoran secret pada seluruh riwayat Git penuh)**

**Kesimpulan Audit Riwayat Git**: Tidak ditemukan satu pun kebocoran `.env`, `DATABASE_URL`, `LASTKEY_ENCRYPTION_KEY_BASE64`, `LASTKEY_SESSION_SECRET`, password akun, kunci privat Ed25519/X25519, maupun private key TLS di seluruh riwayat commit repository **LastKey**.
