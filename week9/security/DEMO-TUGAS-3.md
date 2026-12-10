# Panduan Demo Langsung Tugas 3 (`sec-0.3` & `v0.3`) — LastKey

Dokumen ini merangkum perintah siap-pakai untuk mendemonstrasikan seluruh persyaratan **Keamanan Komputasi dan Siber (`sec-0.3`)**, **Kriptografi (`v0.3`)**, dan **Pengembangan Aplikasi Web (`v0.3`)** saat sesi pemeriksaan/demo.

---

## 1. Verifikasi Segmentasi Jaringan (`app:3000` & `db:5432` Tidak Terekspos), TLS 1.2/1.3, & HSTS
```bash
# 1. Periksa konfigurasi jaringan internal Compose (app & db hanya di lastkey_internal: internal: true)
cat docker-compose.yml

# 2. Uji validitas konfigurasi hardened Nginx (TLS 1.2/1.3, HSTS, rate-limit /login & /api/v1/)
./scripts/gen-self-signed-cert.sh
docker run --rm -v "$PWD/nginx/default.conf:/etc/nginx/conf.d/default.conf:ro" \
  -v "$PWD/nginx/certs:/etc/nginx/certs:ro" nginx:latest nginx -t
```

## 2. Verifikasi Gitleaks pada Riwayat Git Penuh (Bersih — 0 Kebocoran Secret)
```bash
docker run --rm -v "$PWD:/repo" zricethezav/gitleaks:latest detect \
  --source /repo --config /repo/.gitleaks.toml --verbose
```

## 3. Memicu Ulang Minimal 3 Skenario Serangan & Aturan Deteksi (`5 TP, 0 FP`)
```bash
npm run demo:detection
# Menjalankan 4 aturan deteksi (Brute-Force Login, Anti-IDOR Enumeration, AES-GCM Tamper & Unauthorized Switch Check-in, Repeated Delete Conflict) dan menampilkan perbandingan Sebelum Tuning (71.4%) vs Sesudah Tuning v2 (100% precision).
```

## 4. Menjalankan Simulasi Insiden End-to-End (Deteksi -> Containment -> Encrypted Backup/Restore -> Evaluasi RTO/RPO)
```bash
npm run demo:incident
# Menjalankan simulasi PB-02 + PB-03 end-to-end dengan backup AES-256 + verifikasi SHA-256 + restore PostgreSQL nyata (MTTR ~3.7 detik << Target RTO 30 menit).
```

## 5. Menjalankan Seluruh Suite Pengujian Otomatis (REST API, Kriptografi Kunci Publik & Manajemen Kunci, serta Keamanan OWASP)
```bash
# Vitest (23 skenario: API v1 + TimeAPI fallback, Envelope Key Lifecycle & Compromise Revocation, OWASP Auth/RBAC/Anti-IDOR)
npm run test:vitest

# Node Test Runner (Primitif AES-256-GCM, Ed25519/X25519, Signed Release Bundle)
npm run test:crypto
npm run test:public-key
```
