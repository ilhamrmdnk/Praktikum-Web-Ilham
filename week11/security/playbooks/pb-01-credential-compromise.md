# Incident Response Playbook PB-01: Credential Compromise & Session Hijacking

- **ID Playbook**: `PB-01`
- **Risiko Terkait**: `R01` (Penyalahgunaan Credential / Session — Risk Score 9, Tinggi) & `R02` (Kebocoran Data Vault)
- **Aturan Deteksi Pemicu**: `LK-DET-001` (Brute-Force Login) dan `LK-DET-002` (IDOR / Vault Enumeration Probe)
- **Severity Default**: `HIGH` (meningkat menjadi `CRITICAL` apabila disertai keberhasilan login dari IP eksternal anomali)
- **Target RTO (*Recovery Time Objective*)**: **$\le 30$ menit** (pemutusan sesi penyerang, rotasi `LASTKEY_SESSION_SECRET`, blokir IP, dan pemulihan akses akun sah)
- **Target RPO (*Recovery Point Objective*)**: **$\le 24$ jam** dari backup terjadwal (`0 jam` kehilangan data apabila tidak ada mutasi destruktif atau melalui snapshot pra-penahanan `./scripts/backup-db.sh`)

---

## 1. Peran & Tanggung Jawab (Incident Response Roles)

| Peran | Tanggung Jawab Utama |
| :--- | :--- |
| **Incident Commander (IC)** | Memimpin respons, menyetujui *decision point* kritis (mis. rotasi global `LASTKEY_SESSION_SECRET`), dan mengesahkan deklarasi selesai insiden. |
| **Security Analyst (SA)** | Melakukan triase alert `LK-DET-001`/`LK-DET-002`, mengorelasikan log `lastkey-app` dan `nginx-proxy`, membedakan TP vs FP, dan mengumpulkan bukti forensik. |
| **Platform / Backend Engineer (PE)** | Menerapkan blokir IP pada UFW/Nginx, memutar `LASTKEY_SESSION_SECRET`, me-restart container `app`, dan mereset kredensial akun terdampak. |
| **Communications Lead (CL)** | Menyampaikan notifikasi kepada pemilik akun (`OWNER`) yang terdampak dan menyusun ringkasan pasca-insiden. |

---

## 2. Fase Deteksi & Triase (0 – 15 Menit)

1. Terima alert `LK-DET-001` atau `LK-DET-002` dari aliran log terpusat (`logs/security.jsonl` / Fluent Bit).
2. Korelasikan IP sumber dan `actor` di log aplikasi (`lastkey-app`) dengan log akses Nginx (`nginx-proxy`) dalam rentang $\pm 15$ menit (timestamp UTC tersinkron NTP).
3. Periksa apakah rangkaian `auth.login.failed` diikuti oleh `auth.login.success` atau akses `GET /api/v1/vaults/[id]`.

---

## 3. Decision Points (Titik Keputusan Kritis)

| Decision Point | Pertanyaan Evaluasi | Kondisi **YA** (Aksi Eskalasi) | Kondisi **TIDAK** (Aksi Standar) |
| :--- | :--- | :--- | :--- |
| **DP-01 (Triage TP/FP)** | Apakah serangan berasal dari IP eksternal tidak dikenal atau menargetkan beberapa akun/vault lintas pemilik? | Deklarasikan **Insiden Nyata (True Positive)**; lanjut ke Fase Penahanan. | Tandai **False Positive** (mis. salah ketik pasca rotasi), catat di `alerts-analysis.md`, tutup tiket. |
| **DP-02 (Global Session Invalidation)** | Apakah terdapat `auth.login.success` yang mencurigakan atau indikasi kebocoran `LASTKEY_SESSION_SECRET`? | **IC menyetujui rotasi global `LASTKEY_SESSION_SECRET`** (semua sesi pengguna langsung invalid) + aktivasi eskalasi `PB-03` jika ada perubahan recipient/check-in. | Cukup blokir IP penyerang di UFW/Nginx dan paksa reset password untuk akun target saja. |
| **DP-03 (Data Exposure Check)** | Apakah log menunjukkan penyerang sempat mengakses detail `Vault` atau `Recipient` milik `OWNER` lain? | Eskalasi ke `CRITICAL`; aktifkan notifikasi pelanggaran data oleh CL dan audit tabel `"Activity"`. | Lanjutkan ke pemulihan standar tanpa notifikasi kebocoran data. |

---

## 4. Fase Penahanan (*Containment*) (15 – 45 Menit)

1. **Blokir Jaringan**:
   ```bash
   sudo ufw insert 1 deny from <ATTACKER_IP> to any comment 'IR PB-01 attacker block'
   ```
2. **Invalidasi Sesi Global (bila DP-02 = YA)**:
   - Bangkitkan `LASTKEY_SESSION_SECRET` baru (32 byte hex via CSPRNG).
   - Perbarui `.env` server dan restart container aplikasi: `docker compose up -d --force-recreate app`.
3. **Preservasi Bukti**:
   - Salin potongan log terpusat (`lastkey-app` + `nginx-proxy`) dan dump tabel `"Activity"` terkait rentang waktu insiden ke direktori forensik *read-only* beserta hash SHA-256.

---

## 5. Fase Eradikasi & Pemulihan (*Eradication & Recovery*)

1. Paksa reset password akun `OWNER` terdampak menggunakan hash bcrypt baru (*cost factor* 12).
2. Verifikasi seluruh daftar `Recipient`, `Vault`, dan status `CheckIn` milik akun terdampak tidak mengalami perubahan ilegal.
3. Jalankan uji *smoke test* autentikasi (`loginAction` gagal ditolak, login sah berhasil melalui HTTPS TLS 1.2/1.3).
4. Pantau ulang log selama 24 jam pasca-pemulihan untuk memastikan tidak ada percobaan lanjutan dari IP lain (*credential stuffing* terdistribusi).

---

## 6. Pasca-Insiden (*Post-Incident*)

- Perbarui daftar blokir/rate-limit pada Nginx (`limit_req_zone` pada `/login`).
- Dokumentasikan kronologi, root cause, dan metrik *MTTD* / *MTTR* pada laporan insiden.
