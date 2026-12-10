# Incident Response Playbook PB-02: Encryption Key Leak & AES-GCM Integrity Failure

- **ID Playbook**: `PB-02`
- **Risiko Terkait**: `R05` (Kebocoran Encryption Key — Score 6) & `R02` (Kebocoran / Manipulasi Data Vault — Score 6)
- **Aturan Deteksi Pemicu**: `LK-DET-003` (`vault.decrypt.failed` / `crypto.key.compromised_revoked`) atau temuan Gitleaks / akses tidak sah ke `.env`
- **Severity Default**: `CRITICAL`
- **Target RTO (*Recovery Time Objective*)**: **$\le 30$ menit** (isolasi layanan, verifikasi SHA-256 & restore DB terenkripsi `scripts/restore-db.sh` ~1 detik, pencabutan kunci kompromi `REVOKED`, dan rotasi KEK/kunci)
- **Target RPO (*Recovery Point Objective*)**: **$\le 24$ jam** dari arsip backup harian terenkripsi AES-256 (`0 jam` untuk kompromi kunci tanpa korupsi tabel melalui *forensic snapshot* pra-pemulihan)

---

## 1. Peran & Tanggung Jawab

| Peran | Tanggung Jawab Utama |
| :--- | :--- |
| **Incident Commander (IC)** | Mengesahkan *maintenance mode* darurat, pembekuan Dead Man's Switch, dan prosedur rotasi kunci AES-256-GCM. |
| **Security Analyst (SA)** | Memverifikasi penyebab `vault.decrypt.failed` (apakah korupsi DB, salah env key saat deploy, atau tampering ciphertext) serta memindai kebocoran secret. |
| **Platform / DB Engineer (PE)** | Mengisolasi container `app`/`db`, mengambil backup forensik, menjalankan restore dari arsip terverifikasi SHA-256 bila terjadi tampering, dan mengeksekusi rotasi `LASTKEY_ENCRYPTION_KEY_BASE64`. |
| **Communications Lead (CL)** | Menginformasikan jeda layanan (*maintenance window*) dan status keamanan data kepada pengguna LastKey. |

---

## 2. Fase Deteksi & Triase (0 – 10 Menit)

1. Konfirmasi bahwa mekanisme *fail-closed* di `crypto/aes-gcm.ts` telah menahan pengembalian ciphertext mentah ke client.
2. Periksa log container `lastkey-app` dan waktu deployment terakhir:
   - Apakah baru saja terjadi perubahan `.env` / `LASTKEY_ENCRYPTION_KEY_BASE64`?
   - Apakah ada anomali akses SSH / `auditd` pada host VM (`security/vm-hardening.md`)?
3. Jalankan `gitleaks detect` jika dicurigai terjadi kebocoran kunci ke repository.

---

## 3. Decision Points (Titik Keputusan Kritis)

| Decision Point | Pertanyaan Evaluasi | Kondisi **YA** (Aksi Eskalasi) | Kondisi **TIDAK** (Aksi Standar) |
| :--- | :--- | :--- | :--- |
| **DP-01 (Tampering vs Misconfig)** | Apakah `vault.decrypt.failed` terjadi hanya pada 1 atau beberapa baris `Vault` tertentu (bukan semua vault)? | Indikasi kuat **DB Tampering / Ciphertext Corruption**. Aktifkan mode *read-only/maintenance* segera dan persiapkan restore dari backup bersih (`scripts/restore-db.sh`). | Jika gagal pada **semua** vault pasca deploy, kemungkinan *wrong key env*; periksa checksum env key tanpa menimpa DB. |
| **DP-02 (Key Compromise)** | Apakah ada bukti file `.env` host terbaca pihak tidak berwenang atau kunci bocor ke luar server? | **Wajib rotasi penuh `LASTKEY_ENCRYPTION_KEY_BASE64` + `LASTKEY_SESSION_SECRET` + `POSTGRES_PASSWORD`** (sesuai `security/secrets.md`). | Pertahankan kunci aktif setelah memperbaiki salah konfigurasi / memulihkan baris yang korup. |
| **DP-03 (Dead Man's Switch Freeze)** | Apakah durasi isolasi / pemulihan berpotensi melewati jadwal check-in pengguna? | **Bekukan sementara (*freeze*) eksekusi release Dead Man's Switch** agar downtime tidak memicu pelepasan vault palsu. | Lanjutkan operasi timer normal setelah layanan kembali aktif. |

---

## 4. Fase Penahanan (*Containment*) (10 – 30 Menit)

1. Aktifkan halaman pemeliharaan (*503 Maintenance*) pada Nginx edge proxy (`proxy`) untuk menghentikan seluruh mutasi ke `app` dan `db`.
2. Pastikan container `db` dan `app` tetap terisolasi di `lastkey_internal` (`internal: true`) tanpa akses eksternal.
3. Ambil *forensic snapshot* database saat ini (`./scripts/backup-db.sh`) sebelum melakukan tindakan perbaikan apa pun agar bukti manipulasi tidak hilang.

---

## 5. Fase Eradikasi & Pemulihan (*Eradication & Recovery*)

1. **Jika terjadi Tampering DB (DP-01 = YA)**:
   - Verifikasi integritas arsip backup bersih terakhir (`sha256sum -c backups/<file>.sha256`).
   - Uji pemulihan ke database sementara lalu pulihkan ke `lastkey` menggunakan `scripts/restore-db.sh`.
2. **Jika terjadi Kebocoran Kunci (DP-02 = YA)**:
   - Bangkitkan `LASTKEY_ENCRYPTION_KEY_BASE64` baru (32 byte Base64 CSPRNG).
   - Dekripsi seluruh `Vault.description` dengan kunci lama dan enkripsi ulang menggunakan kunci baru + nonce acak 96-bit baru + AAD `vault.id` dalam transaksi atomik.
   - Rotasi pula `LASTKEY_SESSION_SECRET` dan `POSTGRES_PASSWORD`.
3. Jalankan pengujian otomatis `npm run test:crypto` dan verifikasi dekripsi `GET /api/v1/vaults/v-1`.
4. Buka kembali trafik pada Nginx `proxy` dan cabut status *freeze* Dead Man's Switch.
