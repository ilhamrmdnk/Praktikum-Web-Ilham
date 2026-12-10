# Laporan Simulasi Insiden End-to-End & Evaluasi Pascainsiden — LastKey `sec-0.3`

Dokumen ini mendokumentasikan pelaksanaan nyata **Simulasi Insiden End-to-End (Tugas 3 Bagian B.4 — 15 poin, C5)** dari fase deteksi hingga pemulihan penuh menggunakan skrip otomatis [`security/simulate-incident-e2e.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/security/simulate-incident-e2e.ts) (`npm run demo:incident`), mengevaluasi ketercapaian target **RTO/RPO**, dan merangkum perbaikan konkret pascainsiden yang telah diterapkan ke repositori.

---

## 1. Skenario Insiden & Playbook yang Diuji

- **ID Simulasi**: `LASTKEY-IR-SIM-SEC-0.3`
- **Waktu Pelaksanaan (UTC)**: `2026-12-09T20:42:01.372Z`
- **Playbook Acuan**: [`security/playbooks/pb-02-encryption-key-leak.md`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/security/playbooks/pb-02-encryption-key-leak.md) (*Encryption Key Leak & AES-GCM Integrity Failure*) dikombinasikan dengan *Emergency Freeze* dari [`pb-03-dead-mans-switch-tampering.md`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/security/playbooks/pb-03-dead-mans-switch-tampering.md).
- **Deskripsi Kejadian**:
  1. Sebuah paket *Emergency Release* kompartemen `v-1` sebelumnya telah ditandatangani menggunakan kunci penandatangan otoritas `kid = 9a6b5e15c1fa066d`.
  2. Penyerang menyimulasikan kerusakan/manipulasi *ciphertext* AES-256-GCM (`1-byte bit-flip`) pada payload kompartemen `v-1` sekaligus terdapat indikasi kompromi pada kunci penandatangan `9a6b5e15c1fa066d`.
  3. Sistem harus mendeteksi kegagalan integritas kriptografi secara *fail-closed*, memicu alert `LK-DET-003` (`CRITICAL`), membekukan *Dead Man's Switch*, mencabut kunci terkompromi (`REVOKED` + *zeroization* RAM + rotasi kunci baru), memulihkan database PostgreSQL dari backup terenkripsi berverifikasi SHA-256, dan memverifikasi layanan kembali normal.

---

## 2. Kronologi Eksekusi End-to-End (Deteksi $\rightarrow$ Penahanan $\rightarrow$ Pemulihan)

| Fase | Langkah yang Dieksekusi secara Nyata | Bukti Log / Artefak & Hasil Verifikasi | Waktu Kumulatif |
| :--- | :--- | :--- | :---: |
| **1. Deteksi (*Detection*)** | `decryptVaultField()` mendeteksi kegagalan *authentication tag* AES-256-GCM pada ciphertext yang dimodifikasi, menahan data secara *fail-closed*, menulis event `vault.decrypt.failed` (`CRITICAL`, `riskId: R05`) ke `logs/incident-e2e-sec-0.3.jsonl`, dan aturan `LK-DET-003` langsung memicu alert kritis. | `failClosedCiphertextBlocked: true`<br>Rule: `LK-DET-003 (CRITICAL)` | **`MTTD = 1.191 ms`**<br>(`1,19 detik`) |
| **2. Penahanan (*Containment*)** | Mengikuti `DP-01`, `DP-02`, dan `DP-03` pada `PB-02`:<br>1. Mengaktifkan *freeze* pada *Dead Man's Switch*.<br>2. Memanggil `EnvelopeKeyManager.reportKeyCompromiseAndRevoke("9a6b5e15c1fa066d")` yang menandai kunci `REVOKED`, melakukan `Buffer.fill(0)` di RAM, dan otomatis menerbitkan kunci pengganti `8673ad662f7de2b2`.<br>3. Memverifikasi bahwa paket *release* lama ber-`kid` `9a6b5e15c1fa066d` langsung ditolak secara *fail-closed* (`/REVOKED/`). | `deadMansSwitchFrozen: true`<br>`privateKeyZeroizedInRam: true`<br>`revokedCompromisedKeyId: 9a6b5e15c1fa066d`<br>`replacementSigningKeyId: 8673ad662f7de2b2` | **`MTTC = 1.213 ms`**<br>(`1,21 detik`) |
| **3. Eradikasi & Pemulihan (*Recovery*)** | 1. Menjalankan `scripts/backup-db.sh` (`pg_dump` + `gzip -9` + `openssl enc -aes-256-cbc -pbkdf2 -iter 200000` + `sha256sum`).<br>2. Menjalankan `scripts/restore-db.sh` ke database pemulihan bersih `lastkey_restore_test` (lulus `CHECKSUM_OK` & `RESTORE_OK`).<br>3. Memverifikasi dekripsi `AES-256-GCM + AAD` atas `Vault v-1` berhasil.<br>4. Memverifikasi pembuatan & pembukaan paket *release* baru menggunakan kunci pengganti `8673ad662f7de2b2` berhasil 100%. | `encryptedBackupVerifiedSha256: true`<br>`restoredDatabaseTarget: lastkey_restore_test`<br>`postRestoreAesGcmDecryptVerified: true`<br>`postRotationEd25519ReleaseVerified: true` | **`MTTR = 3.707 ms`**<br>(**`3,71 detik`**) |

### Cara Memicu Ulang Simulasi Saat Demo
```bash
npm run demo:incident
# atau: npx tsx security/simulate-incident-e2e.ts
```

---

## 3. Evaluasi Ketercapaian Target RTO dan RPO

Mengacu pada target kesinambungan bisnis pada [`security/bcp.md`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/security/bcp.md) dan ketiga Playbook (`PB-01`, `PB-02`, `PB-03`):

| Parameter Pemulihan | Target Kebijakan (`BCP` & Playbook) | Capaian Aktual Simulasi End-to-End | Status Evaluasi |
| :--- | :---: | :---: | :---: |
| **MTTD (*Mean Time to Detect*)** | $\le 5$ menit (`300 detik`) | **`1,19 detik` (`1.191 ms`)** | **TERCAPAI** (250× lebih cepat dari batas atas) |
| **MTTC (*Mean Time to Contain*)** | $\le 15$ menit (`900 detik`) | **`1,21 detik` (`1.213 ms`)** | **TERCAPAI** (Pencabutan kunci & *zeroization* otomatis) |
| **RTO (*Recovery Time Objective* / MTTR)** | **$\le 30$ menit (`1.800 detik`)** | **`3,71 detik` (`3.707 ms`)** *(otomatis)*;<br>estimasi operasional penuh termasuk persetujuan manual IC & restart container Compose: **`~8 – 12 menit`** | **TERCAPAI (`< 30 menit`)** |
| **RPO (*Recovery Point Objective*)** | **$\le 24$ jam** (backup harian terjadwal) | **`0 record hilang`** pada pemulihan berbasis *pre-containment snapshot*; maksimal `< 24 jam` pada skenario kehilangan total storage | **TERCAPAI** |

---

## 4. Evaluasi Pascainsiden (*Lessons Learned*) & Perbaikan Konkret yang Dihasilkan

Berdasarkan evaluasi *Tabletop Exercise* (Checkpoint 4 — [`security/tabletop-report.md`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/security/tabletop-report.md)) dan simulasi teknis end-to-end di atas, empat perbaikan konkret telah **diimplementasikan langsung** ke kode produksi `sec-0.3` (bukan sekadar rencana di atas kertas):

1. **Implementasi *Rate Limiting* pada Edge Proxy Nginx (`nginx/default.conf`)**:
   - *Temuan*: Sebelumnya blokir *brute-force* masih bergantung pada eksekusi UFW manual setelah alert `LK-DET-001` muncul.
   - *Perbaikan Konkret*: Ditambahkan zona `limit_req_zone` `lastkey_login` (`5r/m`, `burst=5`) pada `/login` dan `lastkey_api` (`60r/m`, `burst=20`) pada `/api/v1/` dengan status `429 Too Many Requests` (telah diverifikasi lulus `nginx -t`).
2. **Otomasi Pencabutan Kunci Kompromi & *RAM Zeroization* (`crypto/key-manager.ts`)**:
   - *Temuan*: Pada `v0.2`, pencabutan kunci penandatangan yang diduga bocor belum memiliki registri status `REVOKED` terprogram.
   - *Perbaikan Konkret*: Dibangun `EnvelopeKeyManager.reportKeyCompromiseAndRevoke()` yang secara atomik menandai `kid` sebagai `REVOKED`, menimpa buffer kunci privat di memori dengan nol (`Buffer.fill(0)`), merotasi kunci penandatangan aktif ke pasangan Ed25519 baru, dan mengintegrasikan penolakan *fail-closed* ke `lib/vault-release.ts`.
3. **Tuning Aturan Deteksi v2 hingga Presisi 100% (`security/detection/simulate-detection.ts`)**:
   - *Temuan*: Evaluasi Checkpoint 3 menemukan 2 *False Positive* (`ALT-002` pemulihan salah ketik user internal & `ALT-004` uji QA `404` dari `127.0.0.1`) yang berisiko memicu *alert fatigue*.
   - *Perbaikan Konkret*: Aturan `LK-DET-001-v2` dan `LK-DET-002-v2` disetel ulang sehingga *False Positive* turun dari `2` menjadi **`0`** dengan seluruh `5` serangan nyata tetap terdeteksi (`100% precision`, `100% recall`).
4. **Penetapan Target RTO/RPO Eksplisit di Setiap Playbook & Penutupan False Positive Gitleaks**:
   - *Perbaikan Konkret*: Target RTO ($\le 30$ menit) dan RPO ($\le 24$ jam) dicantumkan langsung pada `PB-01`, `PB-02`, dan `PB-03`; serta `.gitleaks.toml` diterapkan untuk mengunci triase `HostID` Lynis sehingga pemindaian `gitleaks` pada riwayat penuh bersih 100% (`0 leaks`).
