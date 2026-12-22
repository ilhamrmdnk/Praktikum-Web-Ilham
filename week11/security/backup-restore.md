# Backup & Restore Policy and Verification — LastKey (Tugas 3 Checkpoint 2)

## 1. Strategi & Jadwal Backup (Prinsip 3-2-1)

Karena **LastKey** menyimpan metadata kompartemen vault terenkripsi (`Vault`, `VaultFile`), identitas penerima darurat (`Recipient`), dan status *Dead Man's Switch* (`CheckIn`), kehilangan data atau korupsi database dapat menggagalkan fungsi utama produk. Oleh karena itu diterapkan strategi **3-2-1 Backup**:
- **3 salinan data**: 1 database produksi aktif PostgreSQL + 1 arsip lokal terenkripsi + 1 salinan *off-site* terenkripsi.
- **2 media berbeda**: Volume lokal server (`backups/`) dan penyimpanan eksternal terpisah (*off-site object storage / secondary encrypted backup host*).
- **1 salinan di luar lokasi (*off-site*)**: Disinkronkan otomatis setelah backup lokal berhasil dibuat dan terverifikasi checksum SHA-256.

### Jadwal Backup & Retensi

| Jenis Backup | Jadwal (Cron UTC) | Metode & Enkripsi | Lokasi Penyimpanan | Masa Retensi |
| :--- | :--- | :--- | :--- | :--- |
| **Daily Full Encrypted Dump** | Setiap hari pukul `02:00 UTC` (`0 2 * * *`) | `scripts/backup-db.sh` (`pg_dump` $\rightarrow$ `gzip -9` $\rightarrow$ `openssl enc -aes-256-cbc -pbkdf2 -iter 200000`) + `.sha256` | Lokal: `./backups/` (`chmod 600`) & Off-site: `sftp://backup-offsite.lastkey.internal/daily/` | 7 hari |
| **Weekly Snapshot** | Setiap Minggu pukul `03:00 UTC` (`0 3 * * 0`) | Salinan terenkripsi yang sama dengan tag mingguan | Off-site: `sftp://backup-offsite.lastkey.internal/weekly/` | 4 minggu (28 hari) |
| **Pre-Release / Pre-Migration Backup** | Manual sebelum `prisma migrate deploy` atau rotasi kunci | `scripts/backup-db.sh` | Lokal + Off-site | 30 hari |

### Contoh Entri Crontab (Server Produksi / VM)

```cron
# Backup harian terenkripsi LastKey setiap pukul 02:00 UTC
0 2 * * * /opt/lastkey/scripts/backup-db.sh >> /var/log/lastkey-backup.log 2>&1
# Pembersihan arsip lokal > 7 hari setiap pukul 02:30 UTC
30 2 * * * find /opt/lastkey/backups -name "lastkey-*.sql.gz.enc*" -mtime +7 -delete
```

---

## 2. Lokasi Salinan & Keamanan Arsip

1. **Lokasi Lokal (Primary Staging)**: `<repo>/backups/lastkey-<UTC_TIMESTAMP>.sql.gz.enc`
   - Direktori `backups/` dan ekstensi `*.sql.gz.enc` **dikecualikan dari Git** (`.gitignore`) agar salinan database tidak pernah terunggah ke repository.
   - Hak akses file diatur ketat `chmod 600` (hanya pemilik proses backup yang dapat membaca).
2. **Lokasi Salinan Off-Site (Secondary)**: Penyimpanan terpisah di luar host VM utama, ditransfer melalui kanal terenkripsi (SSH/SFTP/TLS).
3. **Perlindungan Kriptografi**:
   - Seluruh arsip backup dienkripsi dengan **AES-256-CBC + PBKDF2-HMAC-SHA256 (200.000 iterasi)** menggunakan `LASTKEY_BACKUP_PASSPHRASE` (atau kunci cadangan terpisah yang disimpan di Password Manager/Vault terpisah dari lokasi arsip).
   - Setiap arsip disertai file integritas `.sha256` yang wajib lulus `sha256sum -c` sebelum proses dekripsi & restore dijalankan (*fail-closed*).

---

## 3. Hasil Uji Backup & Restore Nyata (Dengan Waktu Tercatat)

Pengujian dilakukan langsung pada database lokal PostgreSQL 16 (`lastkey`) menggunakan skrip aktual `scripts/backup-db.sh` dan `scripts/restore-db.sh`, kemudian dipulihkan ke database uji sementara `lastkey_restore_test` untuk memverifikasi kesesuaian seluruh tabel tanpa mengganggu database utama.

### 3.1 Metadata Eksekusi

| Parameter Pengujian | Nilai Aktual Tercatat |
| :--- | :--- |
| **Waktu Uji (UTC)** | `2026-12-09T19:13:08Z` |
| **Database Sumber** | `lastkey` (PostgreSQL 16 lokal) |
| **Database Target Uji Restore** | `lastkey_restore_test` (dibuat bersih lalu dihapus setelah verifikasi) |
| **Nama Berkas Backup** | `lastkey-20261209T191308Z.sql.gz.enc` |
| **Ukuran Berkas Terenkripsi** | `5.472 bytes` (`5,34 KiB`) |
| **Checksum SHA-256** | `a6f7c0246a2f2cc1677da547f9f8bc1b176c211b36701cfac048bb173ebc78a7` |
| **Durasi Backup (Dump + Gzip + AES-256)** | **`683 ms`** (`0,683 detik`) |
| **Durasi Restore (Verify SHA-256 + Decrypt + Gunzip + `psql`)** | **`800 ms`** (`0,800 detik`) |
| **Total Waktu End-to-End Uji Pemulihan** | **`1.483 ms`** (`~1,48 detik`) |

### 3.2 Output Aktual Eksekusi Terminal

```text
BACKUP_OK file=lastkey-20261209T191308Z.sql.gz.enc size_bytes=5472 elapsed_ms=683 sha256=a6f7c0246a2f2cc1677da547f9f8bc1b176c211b36701cfac048bb173ebc78a7
CHECKSUM_OK file=lastkey-20261209T191308Z.sql.gz.enc
RESTORE_OK target_db=lastkey_restore_test elapsed_ms=800
=== ROW COUNT COMPARISON (SOURCE vs RESTORED) ===
source|3|6|8|10|35|1
restored|3|6|8|10|35|1
CLEANUP_OK
```

### 3.3 Verifikasi Integritas Data Pasca-Restore

| Tabel PostgreSQL | Jumlah Baris Sumber (`lastkey`) | Jumlah Baris Hasil Restore (`lastkey_restore_test`) | Status Verifikasi |
| :--- | ---: | ---: | :---: |
| `"User"` | 3 | 3 | **MATCH** |
| `"Recipient"` | 6 | 6 | **MATCH** |
| `"Vault"` (termasuk `description` terenkripsi AES-256-GCM) | 8 | 8 | **MATCH** |
| `"VaultFile"` | 10 | 10 | **MATCH** |
| `"Activity"` | 35 | 35 | **MATCH** |
| `"CheckIn"` | 1 | 1 | **MATCH** |

### 3.4 Evaluasi terhadap Target RTO / RPO

- Durasi pemulihan database aktual (**`800 ms`** pada ukuran dataset saat ini) berada jauh di bawah target **RTO (4 jam)** yang ditetapkan dalam `security/bcp.md`, sehingga menyisakan margin waktu yang sangat memadai untuk pemulihan container, verifikasi kunci enkripsi, dan uji *smoke test* aplikasi pada skenario insiden nyata.
- Pengujian restore berkala dijadwalkan minimal **1 kali per bulan** (di akhir pekan pertama) untuk memastikan integritas arsip dan kesiapan passphrase pemulihan tetap valid.
