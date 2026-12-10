# Incident Response Playbook PB-03: Dead Man's Switch Tampering & Recipient Hijacking

- **ID Playbook**: `PB-03`
- **Risiko Terkait**: `R03` (Manipulasi Check-in — Score 6) & `R04` (Pemalsuan Recipient — Score 6)
- **Aturan Deteksi Pemicu**: `LK-DET-003` (`checkin.unauthorized`) dan `LK-DET-004` (`api.vault.delete_conflict`)
- **Severity Default**: `HIGH` / `CRITICAL`
- **Target RTO (*Recovery Time Objective*)**: **$\le 30$ menit** (aktivasi *Emergency Hold* pada Dead Man's Switch dalam $\le 10$ menit, pemulihan konfigurasi `Recipient` & `CheckIn` dalam $\le 30$ menit)
- **Target RPO (*Recovery Point Objective*)**: **$\le 24$ jam** untuk konfigurasi tabel `"Recipient"` & `"CheckIn"`, dengan **toleransi pelepasan salah = `0` paket** (*zero premature release* melalui pembekuan switch)

---

## 1. Peran & Tanggung Jawab

| Peran | Tanggung Jawab Utama |
| :--- | :--- |
| **Incident Commander (IC)** | Mengesahkan pembekuan darurat (*emergency hold*) pada rilis *Dead Man's Switch* untuk mencegah pelepasan kunci ke penerima palsu. |
| **Security Analyst (SA)** | Mengaudit tabel `"Activity"`, `"CheckIn"`, dan `"Recipient"` untuk mendeteksi perubahan email recipient atau manipulasi status switch. |
| **Platform / DB Engineer (PE)** | Membekukan proses release, mengembalikan konfigurasi `Recipient` yang sah dari backup terverifikasi, dan mencabut sesi/token anomali. |
| **Communications Lead (CL)** | Menghubungi `OWNER` melalui kanal verifikasi sekunder (*out-of-band*) untuk memastikan bukti kehidupan (*proof of life*) yang sah. |

---

## 2. Fase Deteksi & Triase (0 – 15 Menit)

1. Terima alert `LK-DET-003` (`checkin.unauthorized`) atau `LK-DET-004` (percobaan penghapusan berulang vault).
2. Periksa tabel `"Activity"` dan log terpusat (`logs/security.jsonl`) untuk melihat kronologi:
   - Apakah ada perubahan pada tabel `"Recipient"` (`Recipient updated`) sebelum/sesudah alert?
   - Apakah ada perubahan `CheckIn` atau upaya memicu release lebih awal?

---

## 3. Decision Points (Titik Keputusan Kritis)

| Decision Point | Pertanyaan Evaluasi | Kondisi **YA** (Aksi Eskalasi) | Kondisi **TIDAK** (Aksi Standar) |
| :--- | :--- | :--- | :--- |
| **DP-01 (Release Imminent?)** | Apakah terdapat vault yang berada dalam masa *grace period* (< 48 jam menuju release) saat anomali terdeteksi? | **Aktifkan *Emergency Hold* pada Dead Man's Switch seketika** agar shard/akses tidak terkirim ke recipient yang berpotensi dipalsukan. | Lanjutkan investigasi akun sambil memantau status check-in. |
| **DP-02 (Recipient Altered?)** | Apakah email atau data pada tabel `"Recipient"` terbukti diubah tanpa persetujuan `OWNER`? | Kembalikan data `"Recipient"` dari backup bersih terverifikasi, rotasi `LASTKEY_SESSION_SECRET`, dan jalankan `PB-01`. | Pertahankan data recipient; cukup blokir aktor `RECIPIENT`/IP penyerang yang ditolak oleh RBAC. |
| **DP-03 (Owner Proof-of-Life)** | Apakah `OWNER` berhasil dikonfirmasi secara *out-of-band* dan menyatakan akun/status aman? | Cabut *Emergency Hold*, minta `OWNER` melakukan check-in ulang pasca reset password. | Pertahankan *Emergency Hold* hingga verifikasi identitas `OWNER` selesai tuntas. |

---

## 4. Fase Penahanan (*Containment*)

1. Blokir IP sumber anomali pada UFW dan Nginx edge proxy.
2. Pastikan relasi proteksi `ON DELETE RESTRICT` pada `Vault.recipientId` dan pengecekan `count relasi` pada `DELETE /api/v1/vaults/[id]` (`409 Conflict`) berhasil menahan penghapusan destruktif.
3. Aktifkan *Emergency Hold* pada jadwal release apabila `DP-01 = YA`.

---

## 5. Fase Eradikasi & Pemulihan (*Eradication & Recovery*)

1. Pulihkan entri `Recipient` dan `CheckIn` yang sah jika terjadi mutasi tidak berwenang.
2. Wajibkan `OWNER` melakukan rotasi password dan check-in terautentikasi baru (menggunakan *server-side timestamp* `new Date()`).
3. Verifikasi seluruh kontrol RBAC berjalan dengan menjalankan `npm run test:security` (`tests/access-control.test.ts`).
4. Tutup insiden setelah 48 jam pemantauan normal tanpa pengulangan alert `LK-DET-003` / `LK-DET-004`.
