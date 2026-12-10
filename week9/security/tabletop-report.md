# Laporan Gladi Tabletop (Tabletop Exercise Report) — LastKey (Tugas 3 Checkpoint 4)

## 1. Informasi Pelaksanaan Gladi

| Atribut | Detail |
| :--- | :--- |
| **Judul Skenario Gladi** | *"Operation Silent Switch"*: Serangan Brute-Force, Percobaan IDOR, Anomali Check-in oleh Recipient, dan Indikasi Manipulasi Ciphertext Vault |
| **Produk Target** | **LastKey** (Next.js App Router + PostgreSQL + Nginx TLS + AES-256-GCM) |
| **Tanggal & Waktu Pelaksanaan** | `2026-12-09` (Simulasi berbasis waktu UTC `19:15Z – 20:00Z`) |
| **Durasi Gladi** | 45 menit (simulasi alur insiden + 15 menit *debrief* perbaikan) |
| **Playbook yang Diuji** | `PB-01` (Credential Compromise), `PB-02` (Encryption Key / AES-GCM Failure), `PB-03` (Dead Man's Switch Tampering), dan `security/bcp.md` |

### Peserta & Pembagian Peran (Kelompok Kecil)
- **Incident Commander (IC)**: Ilham Ramadhan (Koordinator keputusan, otorisasi *freeze* & rotasi secret)
- **Security Analyst (SA)**: Anggota Kelompok 1 (Pemantauan alert `LK-DET-001..004`, pemilahan TP vs FP, forensik log)
- **Platform / DB Engineer (PE)**: Anggota Kelompok 2 (Blokir UFW/Nginx, rotasi secret, verifikasi integritas & uji restore DB)
- **Communications Lead (CL)**: Anggota Kelompok 3 (Notifikasi *out-of-band* ke `OWNER`, komunikasi status *maintenance*)

---

## 2. Kronologi Gladi (Injects, Respons, & Keputusan)

| Waktu Simulasi (UTC) | Inject / Kejadian yang Muncul | Peran Bertindak | Keputusan & Tindakan yang Diambil | Referensi Playbook / Decision Point |
| :--- | :--- | :--- | :--- | :--- |
| **T+00 (`19:15Z`)** | **Inject 1**: Alert `ALT-001` (`LK-DET-001`, `HIGH`) muncul: 7 percobaan login gagal dalam 36 detik ke `owner@example.test` dari IP eksternal `203.0.113.45`. Bersamaan muncul `ALT-002` dari IP kantor `192.168.10.14` (`owner2@example.test`) yang 20 detik kemudian sukses login. | **SA** | SA mengorelasikan log `lastkey-app` dan `nginx-proxy`. Memilah **`ALT-001` = True Positive** dan **`ALT-002` = False Positive** (salah ketik pasca rotasi password). | `PB-01` (`DP-01`: TP vs FP) |
| **T+06 (`19:21Z`)** | **Inject 2**: PE mengeksekusi blokir `203.0.113.45` di UFW. Namun muncul `ALT-003` (`LK-DET-002`, `HIGH`): akun `owner2@example.test` dari IP baru `198.51.100.22` mencoba mengakses `v-1`..`v-4` milik `owner1` (ditolak Anti-IDOR). | **SA, IC, PE** | **Keputusan 1 (IC)**: Deklarasikan insiden nyata `HIGH`. Karena akun `owner2` digunakan dari IP eksternal anomali (diduga sesi/password terkompromi), **IC mengesahkan `DP-02 = YA`**: rotasi global `LASTKEY_SESSION_SECRET` agar seluruh sesi aktif tercabut seketika. | `PB-01` (`DP-02`: Global Session Invalidation) |
| **T+12 (`19:27Z`)** | **Inject 3**: Muncul alert `ALT-006` (`LK-DET-003`, `CRITICAL`): akun `RECIPIENT` (`sarah.connor@example.test`) dari IP `198.51.100.88` mencoba memanggil reset *Dead Man's Switch* (`checkin.unauthorized`), diikuti `ALT-007` (`LK-DET-004`) 4x `DELETE` vault (`409 Conflict`). | **IC, SA, CL** | RBAC & proteksi `409 Conflict` menahan kedua serangan. **Keputusan 2 (IC)**: Eskalasi ke `PB-03`. Karena `v-1` masih memiliki 6 hari menuju check-in (belum masuk *grace period* < 48 jam), `DP-01` belum butuh *global release*, namun IC memerintahkan audit tabel `"Recipient"` dan `"Activity"`, sementara **CL** menghubungi `owner1` via kanal *out-of-band*. | `PB-03` (`DP-01`, `DP-02`) |
| **T+18 (`19:33Z`)** | **Inject 4**: Muncul alert `ALT-005` (`LK-DET-003`, `CRITICAL`): `vault.decrypt.failed` pada `vault:v-1` (indikasi *auth tag / AAD mismatch* AES-256-GCM). Aplikasi otomatis *fail-closed*. | **IC, PE, SA** | **Keputusan 3 (IC)**: Eskalasi severity ke **`CRITICAL`** (`PB-02`). IC mengesahkan: (1) aktifkan *503 Maintenance Mode* pada Nginx `proxy`, (2) aktifkan **Dead Man's Switch Global Freeze** (+48 jam grace buffer sesuai `bcp.md`), (3) PE mengambil backup forensik sebelum menyentuh DB. | `PB-02` (`DP-01`, `DP-03`) & `bcp.md` |
| **T+26 (`19:41Z`)** | **Inject 5**: Investigasi PE & SA menemukan hanya 1 baris `v-1` yang ciphertext-nya rusak akibat uji injeksi/korupsi, sedangkan file `.env` host tidak diakses pihak luar (`auditd` bersih, Gitleaks 0 true positive). | **SA, PE, IC** | **Keputusan 4 (IC)**: `DP-01 = YA` (restore diperlukan), `DP-02 = TIDAK` (kunci master tidak bocor, namun `LASTKEY_SESSION_SECRET` sudah diputar dan password `owner2` wajib direset). PE memverifikasi checksum `.sha256` arsip harian terakhir dan menjalankan `scripts/restore-db.sh` (tercatat **0,8 detik**). | `PB-02` (`DP-02`) & `backup-restore.md` |
| **T+36 (`19:51Z`)** | PE menyelesaikan verifikasi dekripsi `v-1`, `npm run test:crypto`, dan uji login HTTPS TLS 1.2/1.3. CL mengonfirmasi `owner1` dan `owner2` telah terverifikasi *out-of-band*. | **PE, CL, IC** | **Keputusan 5 (IC)**: Layanan dinyatakan pulih dalam **36 menit** (memenuhi target RTO $\le 2$ jam untuk Check-in & $\le 4$ jam untuk Vault). Nginx `proxy` dibuka kembali, *Dead Man's Switch Freeze* dicabut, dan pemantauan intensif 24 jam dimulai. | `bcp.md` (Recovery Verification) |

---

## 3. Ringkasan Keputusan Utama yang Diambil Selama Gladi

1. **Pemisahan Triage TP vs FP sejak awal**: Tidak memblokir IP kantor (`192.168.10.14`) saat `ALT-002` diikuti login sukses, sehingga tidak mengganggu pengguna sah.
2. **Invalidasi Sesi Global Terukur**: Memilih rotasi `LASTKEY_SESSION_SECRET` ketika aktivitas IDOR berasal dari sesi `owner2` di IP eksternal, memutus akses penyerang secara instan tanpa menunggu masa kedaluwarsa cookie 8 jam.
3. **Preservasi Bukti Sebelum Restore**: Mewajibkan PE menjalankan backup forensik terlebih dahulu sebelum memulihkan backup bersih agar jejak manipulasi `v-1` tidak tertimpa.
4. **Aktivasi *Dead Man's Switch Global Freeze***: Menjamin jeda layanan selama penahanan tidak menimbulkan pelepasan kunci palsu ke recipient.

---

## 4. Celah yang Ditemukan & Perbaikan yang Muncul (*Action Items*)

Selama sesi gladi dan *debrief*, tim mengidentifikasi 4 celah nyata yang perlu diperbaiki sebelum implementasi produksi lanjutan (Tugas 3 final):

| No | Celah yang Ditemukan saat Gladi | Dampak | Rencana Perbaikan Konkret | Pemilik | Target |
|---:|---|---|---|---|---|
| 1 | **Belum ada rate-limiting otomatis di Nginx `/login`** | Saat `ALT-001` terjadi, PE masih harus mengetik `ufw deny` secara manual (jeda ~6 menit). | Tambahkan `limit_req_zone` (mis. `5r/m` per IP) di `nginx/default.conf` untuk endpoint `/login` dan `/api/v1/` agar brute-force tertahan otomatis di detik pertama. | Platform Engineer | Sebelum rilis `sec-0.3` |
| 2 | **Alert `LK-DET-002` masih terpicu oleh uji QA `404` dari localhost (`ALT-004`)** | Menambah beban triase SA di tengah insiden sibuk (*alert fatigue*). | Pisahkan aturan `vault.access.denied` (Anti-IDOR, threshold 3) dari `api.vault.not_found` (`404`, threshold $\ge 10$ dan kecualikan IP uji di non-prod). | Security Analyst | Pekan 13 |
| 3 | **RPO mode lab masih 24 jam (daily dump)** | Jika korupsi DB terjadi pukul `23:00 UTC`, perubahan vault sejak `02:00 UTC` dapat hilang. | Aktifkan PostgreSQL *Write-Ahead Log (WAL) archiving* / *Point-in-Time Recovery (PITR)* untuk menekan RPO riil menjadi $\le 15$ menit sesuai target Tier 1 di `bcp.md`. | Platform / DB Engineer | Fase produksi lanjutan |
| 4 | **Mekanisme *Dead Man's Switch Freeze* masih prosedural manual** | Bergantung pada kecepatan IC/PE mengaktifkan maintenance mode. | Tambahkan flag konfigurasi server (`LASTKEY_SWITCH_FREEZE=true`) di kode aplikasi agar rilis otomatis tertunda secara deterministik saat insiden `CRITICAL`. | Backend Engineer | Fase produksi lanjutan |

---

## 5. Kesimpulan Gladi Tabletop

Gladi tabletop membuktikan bahwa kombinasi kontrol pencegahan (UFW, isolasi jaringan Compose, TLS 1.2/1.3, RBAC, Anti-IDOR, AES-256-GCM *fail-closed*), kontrol deteksi (`LK-DET-001..004`), serta prosedur pemulihan (`PB-01..03`, `scripts/restore-db.sh`) mampu menahan serangan multi-tahap dan memulihkan layanan dalam **36 menit**, jauh di bawah target **RTO 2–4 jam** pada `security/bcp.md`. Empat poin perbaikan yang teridentifikasi telah dicatat sebagai prioritas penguatan berikutnya.
