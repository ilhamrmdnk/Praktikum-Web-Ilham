# Centralized Security Logging & Time Synchronization — LastKey (Tugas 3 Checkpoint 3)

## 1. Arsitektur Pengumpulan Log Terpusat

Seluruh komponen **LastKey** menghasilkan log terstruktur (JSON / syslog) dengan format waktu **ISO-8601 UTC (`YYYY-MM-DDTHH:mm:ss.sssZ`)** sehingga korelasi insiden lintas lapisan dapat dilakukan tanpa selisih zona waktu:

| Lapisan / Sumber | Nama Source | Mekanisme Pengumpulan | Data yang Dicatat |
| :--- | :--- | :--- | :--- |
| **Aplikasi Next.js** | `lastkey-app` | `lib/security-logger.ts` $\rightarrow$ `stdout` (Docker `json-file`) & sink `logs/security.jsonl` | Login gagal/sukses, blokir demo switcher, penolakan Anti-IDOR, gagal dekripsi AES-256-GCM/AAD, mutasi check-in & vault |
| **Reverse Proxy Nginx** | `nginx-proxy` | `nginx/default.conf` (`log_format security_json`) $\rightarrow$ Fluent Bit | `client_ip`, `method`, `uri`, `status`, `ssl_protocol`, `ssl_cipher`, `request_time`, `user_agent` |
| **Database PostgreSQL** | `postgres-db` | Docker `json-file` driver (`TZ=UTC`) | Koneksi, autentikasi DB gagal, error constraint FK |
| **Host / VM OS** | `host-ufw` / `sshd` / `auditd` | `rsyslog` / `journald` $\rightarrow$ Fluent Bit (`security/detection/fluent-bit.conf`) | Paket ditolak UFW, login SSH gagal (Fail2ban), modifikasi `/etc/passwd`, `/etc/ssh/sshd_config`, `/etc/ufw/` |

### Proteksi Privasi Log (*No Secrets in Logs*)
Fungsi `sanitizeDetails()` di `lib/security-logger.ts` secara otomatis menyensor (`[REDACTED]`) seluruh properti yang mengandung kata kunci `password`, `secret`, `token`, `key`, `cookie`, `passphrase`, atau `authorization` agar log terpusat tidak pernah membocorkan kredensial atau kunci enkripsi.

---

## 2. Verifikasi Sinkronisasi Waktu (NTP & UTC)

Korelasi aturan deteksi berbasis *sliding time window* (mis. 5 kegagalan login dalam 5 menit) mensyaratkan jam sistem tersinkronisasi NTP.

### Output Verifikasi `timedatectl status` pada Host
```text
               Local time: Thu 2026-12-10 02:09:08 WIB
           Universal time: Wed 2026-12-09 19:09:08 UTC
                 RTC time: Thu 2026-12-10 02:07:04
                Time zone: Asia/Jakarta (WIB, +0700)
System clock synchronized: yes
              NTP service: active
```

- **Status Sinkronisasi Host**: `System clock synchronized: yes`, `NTP service: active` (`systemd-timesyncd` / `chrony`).
- **Standarisasi Container**: Seluruh container pada `docker-compose.yml` (`app`, `db`, `proxy`) dikonfigurasi menggunakan `TZ=UTC` dan seluruh log JSON aplikasi memakai `new Date().toISOString()` (UTC).
- **Konfigurasi Collector**: File pipeline Fluent Bit tersedia pada `security/detection/fluent-bit.conf` untuk menggabungkan log aplikasi, Nginx, dan host ke satu aliran terpusat (`central-security.jsonl`).
