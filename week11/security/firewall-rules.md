# Firewall Rules & Network Segmentation — LastKey (Tugas 3 Checkpoint 1)

## 1. Tujuan & Ruang Lingkup

Dokumen ini mendokumentasikan aturan firewall host/VM (**UFW — Uncomplicated Firewall**) dan segmentasi jaringan **Docker Compose** untuk aplikasi **LastKey** (*Secure Digital Vault & Dead Man's Switch*).

Target keamanan pada Checkpoint 1:
1. Membatasi akses masuk ke VM/server hanya pada port yang benar-benar diperlukan (**SSH 22/tcp**, **HTTP 80/tcp** untuk redirect, dan **HTTPS 443/tcp** untuk terminasi TLS).
2. Memastikan layanan internal aplikasi (**Next.js port 3000/tcp**) dan database (**PostgreSQL port 5432/tcp**) **tidak pernah terekspos ke jaringan publik atau host eksternal**.
3. Mengisolasi container `app` dan `db` sepenuhnya pada jaringan internal Docker Compose (`lastkey_internal` dengan `internal: true`), dengan satu-satunya pintu masuk melalui container reverse proxy Nginx (`proxy`).

---

## 2. Arsitektur Segmentasi Jaringan (`docker-compose.yml`)

```text
[Client / Browser / API Consumer]
          │
          │  HTTPS :443 (TLS 1.2 / 1.3 + HSTS)
          │  HTTP  :80  (301 Redirect -> HTTPS)
          ▼
┌───────────────────────────────────────────┐
│   Host / VM Firewall (UFW: Default DENY)  │
│   ALLOW: 22/tcp (SSH), 80/tcp, 443/tcp    │
│   DENY : 3000/tcp, 5432/tcp, lainnya      │
└─────────────────────┬─────────────────────┘
                      │  Network: lastkey_edge (bridge)
                      ▼
        ┌───────────────────────────┐
        │   proxy (nginx:1.27)      │  ports: 80:80, 443:443
        │   TLS Termination + HSTS  │
        └─────────────┬─────────────┘
                      │  Network: lastkey_internal (internal: true)
         ┌────────────┴────────────┐
         ▼                         ▼
┌─────────────────┐       ┌─────────────────┐
│  app (Next.js)  │──────▶│ db (PostgreSQL) │
│  expose: 3000   │ 5432  │  expose: 5432   │
│  NO host ports  │       │  NO host ports  │
└─────────────────┘       └─────────────────┘
```

### Verifikasi Isolasi Compose (`docker-compose.yml`)

| Service | Container Name | Jaringan Terhubung | Published Host Ports | Internal Expose | Keterangan |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `proxy` | `lastkey-proxy` | `lastkey_edge`, `lastkey_internal` | `80:80`, `443:443` | — | Satu-satunya titik masuk publik; terminasi TLS 1.2/1.3 & HSTS |
| `app` | `lastkey-app` | `lastkey_internal` (`internal: true`) | **Tidak ada** | `3000` | Hanya dapat dijangkau oleh `proxy` via `http://app:3000` |
| `db` | `lastkey-db` | `lastkey_internal` (`internal: true`) | **Tidak ada** | `5432` | Hanya dapat dijangkau oleh `app` via `db:5432` |

---

## 3. Aturan Firewall UFW (Ubuntu Server VM `Ubuntu-Server-Hardening`)

Melanjutkan baseline hardening VM pada `security/vm-hardening.md` (yang sebelumnya sudah mengaktifkan `ufw` untuk SSH `22/tcp`), aturan diperluas secara ketat untuk mendukung reverse proxy HTTPS tanpa membuka port internal:

### 3.1 Perintah Konfigurasi UFW

```bash
# 1. Reset kebijakan default: tolak semua trafik masuk, izinkan keluar, nonaktifkan routing antar-interface
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw default deny routed

# 2. Aktifkan logging firewall untuk korelasi deteksi (Checkpoint 3)
sudo ufw logging medium

# 3. Izinkan SSH dengan rate-limiting (perlindungan tambahan selain Fail2ban)
sudo ufw limit 22/tcp comment 'SSH administration with rate limit'

# 4. Izinkan HTTP (hanya untuk 301 redirect ke HTTPS) dan HTTPS (TLS 1.2/1.3)
sudo ufw allow 80/tcp comment 'HTTP redirect to HTTPS (LastKey Nginx edge)'
sudo ufw allow 443/tcp comment 'HTTPS TLS 1.2/1.3 (LastKey Nginx edge)'

# 5. Tolak secara eksplisit port internal aplikasi & database dari akses eksternal
sudo ufw deny 3000/tcp comment 'Block direct access to Next.js app port'
sudo ufw deny 5432/tcp comment 'Block direct access to PostgreSQL port'

# 6. Aktifkan dan verifikasi aturan
sudo ufw enable
sudo ufw status numbered
```

### 3.2 Tabel Aturan UFW Aktif

| No | To | Action | From | Komentar / Tujuan Keamanan |
|---:|---|---|---|---|
| 1 | `22/tcp` | `LIMIT IN` | `Anywhere` | Akses administrasi SSH (key-only + rate limit + Fail2ban) |
| 2 | `80/tcp` | `ALLOW IN` | `Anywhere` | Menerima HTTP semata-mata untuk `301 Moved Permanently` ke HTTPS |
| 3 | `443/tcp` | `ALLOW IN` | `Anywhere` | Menerima trafik terenkripsi TLS 1.2/1.3 pada Nginx reverse proxy |
| 4 | `3000/tcp` | `DENY IN` | `Anywhere` | Mencegah bypass reverse proxy langsung ke Next.js |
| 5 | `5432/tcp` | `DENY IN` | `Anywhere` | Mencegah eksposur langsung database PostgreSQL (Mitigasi R02, R05) |
| 6 | `Anywhere` | `DENY IN` | `Anywhere` | Kebijakan default fail-closed (*implicit deny all*) |

> **Catatan Docker & UFW**: Karena Docker secara default memodifikasi rantai `iptables` (`DOCKER-USER`), kita menerapkan dua lapisan pertahanan (*defense in depth*):
> 1. Service `app` dan `db` di `docker-compose.yml` **tidak menggunakan `ports:`** sama sekali dan berada pada jaringan `lastkey_internal` dengan `internal: true`.
> 2. Hanya `proxy` yang mempublikasikan port `80` dan `443`, sehingga tidak ada port `3000` atau `5432` yang di-NAT oleh Docker ke antarmuka host.

---

## 4. Ringkasan Perbandingan Pemindaian Port Sebelum vs Sesudah

Bukti mentah tersimpan pada:
- `security/scan-before.txt` (kondisi sebelum segmentasi Compose & firewall ketat)
- `security/scan-after.txt` (kondisi sesudah penerapan UFW, isolasi `lastkey_internal`, dan reverse proxy TLS)

| Port / Protokol | Layanan | Status Sebelum (`scan-before.txt`) | Status Sesudah (`scan-after.txt`) | Penjelasan |
| :--- | :--- | :--- | :--- | :--- |
| `22/tcp` | OpenSSH | `open` | `open` (key-only + `LIMIT`) | Administrasi server terautentikasi kunci publik |
| `80/tcp` | Nginx Edge | `closed` | `open` (`301 -> HTTPS`) | Redirect paksa ke HTTPS; tidak melayani konten plaintext |
| `443/tcp` | Nginx TLS | `closed` | `open` (TLS 1.2/1.3 + HSTS) | Satu-satunya titik masuk aplikasi LastKey |
| `3000/tcp` | Next.js App | `open` (terekspos langsung) | `filtered / closed` (internal-only) | Terisolasi penuh di `lastkey_internal` |
| `5432/tcp` | PostgreSQL | `open` (listen pada host/DB) | `filtered / closed` (internal-only) | Terisolasi penuh di `lastkey_internal`; hanya bisa diakses `app` |

---

## 5. Verifikasi Konfigurasi

1. Validasi sintaks Docker Compose: `docker compose config --quiet` $\rightarrow$ **VALID (exit code 0)**.
2. Validasi sintaks Nginx reverse proxy: `docker exec lastkey-tls-verify nginx -t` $\rightarrow$ **syntax is ok / test is successful**.
3. Validasi protokol TLS & HSTS: tercatat lengkap pada `security/tls-check.txt`.
