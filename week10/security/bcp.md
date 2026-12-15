# Business Continuity Plan (BCP) — LastKey (Tugas 3 Checkpoint 4)

## 1. Tujuan & Konteks Produk LastKey

**LastKey** adalah *Secure Digital Vault* dengan mekanisme **Dead Man's Switch**. Berbeda dari aplikasi e-commerce biasa, gangguan ketersediaan (*downtime*) pada LastKey memiliki risiko domain spesifik yang sangat krusial:
1. Pengguna (`OWNER`) **tidak dapat melakukan check-in** saat jadwal *heartbeat* hampir habis, yang dapat menyebabkan pelepasan darurat palsu (*false-positive emergency release*).
2. Penerima darurat (`RECIPIENT`) atau pemilik tidak dapat mengakses kompartemen terenkripsi saat dibutuhkan dalam kondisi darurat.

Oleh karena itu, BCP ini menetapkan **Recovery Time Objective (RTO)**, **Recovery Point Objective (RPO)**, dan kebijakan **Fail-Safe Dead Man's Switch Freeze** yang realistis untuk arsitektur LastKey (Next.js + PostgreSQL + Nginx TLS dalam Docker Compose).

---

## 2. Target RTO & RPO per Komponen Kritis

| Komponen / Fungsi Bisnis | Tingkat Kekritisan | Target **RTO** (Maks. Waktu Pemulihan) | Target **RPO** (Maks. Kehilangan Data) | Justifikasi untuk Produk LastKey |
| :--- | :--- | :--- | :--- | :--- |
| **Layanan Check-in & Autentikasi** (`/login`, `/check-in`, `CheckIn` table) | **Tier 1 (Kritis)** | **$\le 2$ jam** | **$\le 15$ menit** (dengan WAL archiving) / **$\le 24$ jam** (daily dump pada mode lab saat ini) | Interval minimum check-in LastKey adalah `7 days` dengan `gracePeriod` minimal `24 hours`. RTO 2 jam menjamin pengguna selalu memiliki jendela aman untuk check-in jauh sebelum masa tenggang 24 jam berakhir. |
| **Core Vault & REST API** (`/vault`, `/api/v1/vaults`, `Vault`, `VaultFile`, `Recipient`) | **Tier 1 (Kritis)** | **$\le 4$ jam** | **$\le 24$ jam** (target produksi lanjutan: $\le 15$ menit via PostgreSQL PITR/WAL) | Mutasi kompartemen vault bersifat periodik (bukan transaksi per detik); daily encrypted backup (`02:00 UTC`) sudah memenuhi RPO $\le 24$ jam untuk tahap lab, sementara pengujian restore aktual membuktikan pemulihan DB hanya memerlukan **`0,8 detik`**. |
| **Reverse Proxy TLS & Firewall** (`proxy` Nginx + UFW) | **Tier 1 (Kritis)** | **$\le 1$ jam** | **0 (Stateless / IaC di Git)** | Seluruh konfigurasi tersimpan sebagai *Infrastructure-as-Code* (`docker-compose.yml`, `nginx/default.conf`, `security/firewall-rules.md`) sehingga dapat dibangun ulang dalam hitungan menit. |
| **Centralized Logging & Detection** (`Fluent Bit`, `security/detection/`) | **Tier 2 (Penting)** | **$\le 4$ jam** | **$\le 1$ jam** | Dibutuhkan segera pasca-pemulihan untuk memantau serangan susulan dan menjaga audit trail. |
| **Halaman Informasi Statis & Dokumentasi API** (`/about`, `docs/api/index.html`) | **Tier 3 (Rendah)** | **$\le 24$ jam** | **0 (Di Git)** | Tidak memengaruhi keamanan vault maupun siklus check-in. |

---

## 3. Kebijakan Khusus Domain: *Fail-Safe Dead Man's Switch Outage Freeze*

Untuk menjamin gangguan infrastruktur **tidak pernah memicu pelepasan vault palsu**:
1. Apabila layanan `/check-in` mengalami *downtime* terverifikasi lebih dari **30 menit**, **Incident Commander** mengaktifkan status **Dead Man's Switch Global Freeze**.
2. Selama status *Freeze* aktif, seluruh *grace period* yang jatuh tempo diperpanjang otomatis minimal **+48 jam** setelah layanan pulih penuh.
3. Seluruh `OWNER` yang memiliki jadwal check-in dalam 72 jam berikutnya menerima pemberitahuan bahwa layanan telah pulih dan waktu tenggang telah diperpanjang.

---

## 4. Prosedur Pemulihan Bencana (*Disaster Recovery Runbook*)

### Skenario A: Kerusakan / Korupsi Database PostgreSQL
1. Aktifkan *maintenance mode* pada Nginx `proxy` dan *Dead Man's Switch Freeze* (bila downtime > 30 menit).
2. Ambil arsip backup terenkripsi terakhir yang terverifikasi dari `./backups/` atau penyimpanan *off-site*.
3. Verifikasi integritas checksum:
   ```bash
   sha256sum -c backups/lastkey-<timestamp>.sql.gz.enc.sha256
   ```
4. Jalankan skrip pemulihan (`scripts/restore-db.sh`) — durasi terukur pada uji Checkpoint 2 adalah **`800 ms`** untuk seluruh 6 tabel (`User`, `Recipient`, `Vault`, `VaultFile`, `Activity`, `CheckIn`).
5. Jalankan *smoke test* aplikasi (`GET /api/v1/vaults`, uji dekripsi AES-256-GCM pada `v-1`, uji login).
6. Nonaktifkan *maintenance mode* dan pantau log selama 2 jam.

### Skenario B: Kehilangan Total Host VM
1. Sediakan VM Ubuntu Server 24.04 baru dan terapkan baseline hardening (`security/vm-hardening-guide.md` + `security/firewall-rules.md`).
2. Clone repository `105224014-LastKey` pada tag/commit stabil terakhir.
3. Pulihkan file `.env` (berisi `LASTKEY_ENCRYPTION_KEY_BASE64`, `LASTKEY_SESSION_SECRET`, `DATABASE_URL`) dari *offline encrypted secrets vault* dan pasang sertifikat TLS di `nginx/certs/`.
4. Jalankan `docker compose up -d` untuk membentuk ulang `proxy`, `app`, dan `db` dengan isolasi `lastkey_internal`.
5. Pulihkan data PostgreSQL dari arsip backup *off-site* menggunakan `scripts/restore-db.sh`.
6. Verifikasi TLS (`security/tls-check.txt`), kesehatan API, dan sinkronisasi waktu NTP (`timedatectl status`).

---

## 5. Jadwal Pengujian & Pemeliharaan BCP

- **Uji Restore Database Terukur**: 1 kali per bulan (terakhir lulus pada `2026-12-09T19:13:08Z`, waktu restore `0,800 detik`).
- **Gladi Tabletop Incident Response**: 1 kali per semester / sebelum rilis mayor (tercatat pada `security/tabletop-report.md`).
- **Tinjauan Target RTO/RPO**: Setiap ada perubahan arsitektur penyimpanan atau penambahan fitur *automated release*.
