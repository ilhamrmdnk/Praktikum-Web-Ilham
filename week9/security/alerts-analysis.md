# Security Alerts Analysis (True Positive vs False Positive) — LastKey (Tugas 3 Checkpoint 3)

## 1. Ringkasan Eksekusi Simulasi Deteksi

Pengujian aturan deteksi dilakukan dengan menjalankan skrip simulasi `security/detection/simulate-detection.ts` terhadap aliran log JSON terpusat berformat ISO-8601 UTC (`logs/security-simulation.jsonl`) yang diproduksi oleh `lib/security-logger.ts`:

```bash
npx tsx security/detection/simulate-detection.ts
```

### Statistik Eksekusi Aktual
- **Waktu Eksekusi (UTC)**: `2026-12-09T19:16:36.302Z`
- **Total Event Log Terpusat Diproses**: `29 events`
- **Total Aturan Deteksi Aktif**: `4 rules` (`LK-DET-001` s/d `LK-DET-004` di `security/detection/`)
- **Total Alert Terpicu**: `7 alerts`
  - **True Positive (TP)**: **`5 alerts`** (`71,4%`)
  - **False Positive (FP)**: **`2 alerts`** (`28,6%`)
- **Benign Events Diabaikan dengan Benar (True Negative)**: `3 skenario` (login normal, check-in normal, dan 1x klik hapus keliru di bawah threshold `LK-DET-004`).

---

## 2. Tabel Pemilahan Peringatan (True Positive vs False Positive)

| Alert ID | Rule ID | Severity | Risiko | Aktor & IP | Jumlah / Window | Waktu (UTC) | Klasifikasi | Analisis & Tindak Lanjut |
|---|---|---|---|---|---:|---|---|---|
| **ALT-001** | `LK-DET-001` | `HIGH` | R01 | `owner@example.test` (`203.0.113.45`) | 7x dalam 36 dtk ($\ge 5$/300s) | `19:15:20Z` – `19:15:56Z` | **True Positive** | Pola brute-force cepat dari IP publik eksternal tanpa keberhasilan login. **Aksi**: Blokir IP di UFW/Nginx (`pb-01-credential-compromise.md`). |
| **ALT-002** | `LK-DET-001` | `HIGH` | R01 | `owner2@example.test` (`192.168.10.14`) | 5x dalam 60 dtk ($\ge 5$/300s) | `19:17:00Z` – `19:18:00Z` | **False Positive** | Pengguna sah dari subnet kantor internal salah memasukkan password lama pasca rotasi berkala, lalu tercatat `auth.login.success` pada `19:18:20Z` (20 detik kemudian). **Aksi**: Tutup alert & catat *tuning rule*. |
| **ALT-003** | `LK-DET-002` | `HIGH` | R02 | `owner2@example.test` (`198.51.100.22`) | 4x dalam 24 dtk ($\ge 3$/180s) | `19:19:00Z` – `19:19:24Z` | **True Positive** | Upaya *Horizontal Privilege Escalation* (IDOR) beruntun ke `v-1`, `v-2`, `v-3`, `v-4` milik `owner1` yang ditolak mekanisme Anti-IDOR. **Aksi**: Cabut sesi `owner2`, eskalasi investigasi insiden. |
| **ALT-004** | `LK-DET-002` | `HIGH` | R02 | `qa-automation` (`127.0.0.1`) | 3x dalam 8 dtk ($\ge 3$/180s) | `19:20:10Z` – `19:20:18Z` | **False Positive** | Skrip pengujian API otomatis (uji `404` pada `v-999`, `v-998`, `v-997`) yang berjalan dari loopback `127.0.0.1` pada lingkungan pengujian. **Aksi**: Kecualikan `127.0.0.1` hanya untuk event `404` di lingkungan non-produksi atau pisahkan rule `vault.access.denied` vs `api.vault.not_found`. |
| **ALT-005** | `LK-DET-003` | `CRITICAL` | R02 / R05 | `system-crypto-guard` (`172.18.0.3`) | 1x instan ($\ge 1$) | `19:21:00Z` | **True Positive** | Kegagalan verifikasi *authentication tag* / AAD AES-256-GCM pada `vault:v-1`. Aplikasi bertindak *fail-closed* (tidak mengembalikan ciphertext mentah). **Aksi**: Eskalasi darurat sesuai `pb-02-encryption-key-leak.md`, audit integritas DB PostgreSQL. |
| **ALT-006** | `LK-DET-003` | `CRITICAL` | R03 | `sarah.connor@example.test` (`198.51.100.88`) | 1x instan ($\ge 1$) | `19:21:25Z` | **True Positive** | Akun berperan `RECIPIENT` mencoba memanggil aksi reset *Dead Man's Switch* (`checkin.unauthorized`), yang secara eksplisit hanya milik `OWNER`. **Aksi**: Investigasi akun recipient & aktifkan `pb-03-dead-mans-switch-tampering.md`. |
| **ALT-007** | `LK-DET-004` | `MEDIUM` | R02 | `compromised-api-client` (`203.0.113.99`) | 4x dalam 30 dtk ($\ge 3$/300s) | `19:22:00Z` – `19:22:30Z` | **True Positive** | Percobaan penghapusan berulang terhadap 4 vault aktif (`v-1`..`v-4`) yang ditahan oleh proteksi `409 Conflict` (`count relasi + delete`). **Aksi**: Blokir IP sumber, audit log mutasi API. |

---

## 3. Rekomendasi Tuning Aturan Deteksi (Mengurangi False Positive)

Berdasarkan evaluasi terhadap `ALT-002` dan `ALT-004`, diterapkan rekomendasi *rule tuning* berikut agar rasio *signal-to-noise* meningkat tanpa menurunkan sensitivitas terhadap serangan nyata:

1. **Tuning `LK-DET-001` (Brute-Force Login)**:
   - Tambahkan korelasi status keberhasilan: jika IP eksternal tidak dikenal $\rightarrow$ `HIGH` pada threshold 5; jika IP terdaftar dan segera diikuti `auth.login.success` dalam 60 detik $\rightarrow$ turunkan severity menjadi `LOW (Informational)` dengan label *user-recovery*, namun tetap log sebagai audit.
   - Tingkatkan prioritas menjadi `CRITICAL` apabila `auth.login.failed` $\ge 5$ diikuti `auth.login.success` dari **IP eksternal baru** (*credential stuffing success*).
2. **Tuning `LK-DET-002` (IDOR / Vault Enumeration)**:
   - Pisahkan bobot event `vault.access.denied` (indikasi kuat IDOR lintas pemilik $\rightarrow$ tetap `HIGH` pada threshold 3) dari `api.vault.not_found` (`404` $\rightarrow$ naikkan threshold ke $\ge 10$ dalam 60 detik dan kecualikan runner QA internal di lingkungan non-produksi).
3. **Mempertahankan Threshold Instan pada `LK-DET-003`**:
   - Karena kegagalan dekripsi AES-256-GCM/AAD dan manipulasi *Dead Man's Switch* berdampak langsung pada kerahasiaan dan tujuan utama LastKey (`R02`, `R03`, `R05`), threshold `1` dan severity `CRITICAL` tetap dipertahankan tanpa pengecualian (*zero-tolerance*), serta diperluas untuk mencakup event pencabutan kunci kompromi `crypto.key.compromised_revoked`.

---

## 4. Hasil Verifikasi Implementasi Tuning Aturan v2 (`sec-0.3`)

Seluruh rekomendasi *tuning* di atas telah diimplementasikan secara nyata pada fungsi `evaluateDetectionRulesV2Tuned()` di dalam [`security/detection/simulate-detection.ts`](file:///media/ilham/Local%20Disk/Project/LastKey/ilham-project/security/detection/simulate-detection.ts) dan dievaluasi kembali terhadap dataset log terpusat 29 event yang sama:

| Metrik Evaluasi Deteksi | Sebelum Tuning (`v1 Baseline`) | Sesudah Tuning (`v2 Tuned`) | Perubahan |
| :--- | :---: | :---: | :---: |
| **Total Alert Terpicu** | `7 alerts` | **`5 alerts`** | `-2` *noise alerts* |
| **True Positive (Serangan Nyata Terdeteksi)** | `5 / 5` (`100% recall`) | **`5 / 5` (`100% recall`)** | Sensitivitas tetap 100% |
| **False Positive (Peringatan Palsu)** | `2` (`ALT-002`, `ALT-004`) | **`0`** | **-100% False Positive** |
| **Presisi (*Precision* = `TP / (TP + FP)`)** | `71,4%` | **`100,0%`** | **`+28,6%` peningkatan presisi** |

Kelima skenario serangan nyata (`ALT-V2-001` Brute-Force Eksternal, `ALT-V2-002` Anti-IDOR Enumeration, `ALT-V2-003` AES-GCM Integrity Failure, `ALT-V2-004` Unauthorized Switch Check-in, dan `ALT-V2-005` Repeated Destructive Delete Conflict) tetap memicu peringatan otomatis yang dapat dipicu ulang kapan saja saat demo melalui `npm run demo:detection` (`npx tsx security/detection/simulate-detection.ts`).
