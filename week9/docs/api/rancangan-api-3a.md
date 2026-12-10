# Checkpoint 3A — Rancangan API, Layanan Eksternal, dan Kontrak Antarmuka (LastKey)

**Mata Kuliah**: Pengembangan Aplikasi Web (PAW) — Pekan 9  
**Produk**: **LastKey** (*Secure Digital Vault & Dead Man's Switch*)  
**Spesifikasi OpenAPI 3.1.0**: [`docs/api/openapi.yaml`](./openapi.yaml)

---

## 1. Daftar Endpoint yang Diturunkan dari Kebutuhan Produk LastKey

Setiap endpoint di bawah `/api/v1` diturunkan langsung dari kebutuhan fungsional dan keamanan utama LastKey (pengelolaan kompartemen terenkripsi `Vault`, inspeksi metadata `VaultFile`, pelepasan darurat kriptografi asimetris, serta sinkronisasi waktu *Dead Man's Switch*):

| No | Kebutuhan Produk LastKey | HTTP Method & Path | Fungsi Utama | Status HTTP |
|---:|---|---|---|---|
| 1 | Melihat daftar kompartemen brankas dengan pencarian, filter status/recipient, dan paginasi | `GET /api/v1/vaults` | Mengambil koleksi `Vault` terpaginasi (`page`/`halaman`, `limit`/`batas` maks. 50) + total melalui `prisma.$transaction` | `200`, `400`, `500` |
| 2 | Membuat kompartemen brankas terenkripsi baru dengan aturan *Dead Man's Switch* | `POST /api/v1/vaults` | Validasi Zod + semantik `gracePeriod` vs `checkInInterval`, enkripsi `description` (AES-256-GCM + AAD), simpan ke PostgreSQL + header `Location` | `201`, `400`, `422`, `500` |
| 3 | Menginspeksi detail kompartemen brankas beserta penerima darurat & daftar file | `GET /api/v1/vaults/{id}` | Validasi path `id` (`^v-[1-9][0-9]*$`), ambil detail `Vault` + `recipient` + `files`, dekripsi `description` *fail-closed* | `200`, `400`, `404`, `500` |
| 4 | Memperbarui sebagian konfigurasi brankas (nama, status, interval, recipient) | `PATCH /api/v1/vaults/{id}` | Pembaruan parsial (menolak `{}`), cek aturan semantik lintas-field, enkripsi ulang `description` bila diubah (`PUT` tidak diimplementasikan $\rightarrow$ `405`) | `200`, `400`, `404`, `409`, `422`, `500` |
| 5 | Menghapus kompartemen brankas secara aman tanpa kehilangan file tak sengaja | `DELETE /api/v1/vaults/{id}` | Hitung relasi `VaultFile` & cek status `LOCKED` (`409 Conflict` bila masih berelasi/terkunci), `204 No Content` tanpa body bila sukses | `204`, `400`, `404`, `409`, `500` |
| 6 | Melihat daftar metadata file terenkripsi milik satu kompartemen brankas | `GET /api/v1/vaults/{id}/files` | Mengambil relasi anak `VaultFile` (`vaultId = id`) dengan filter `cipher`/`search` & paginasi | `200`, `400`, `404`, `500` |
| 7 | Menghasilkan paket pelepasan darurat bertanda tangan & terbungkus kunci publik | `POST /api/v1/vaults/{id}/release-package` | Integrasi Kriptografi: per-release DEK (AES-256-GCM) dibungkus X25519 ECDH+HKDF ke kunci publik Recipient dan ditandatangani Ed25519 | `200`, `400`, `404`, `422`, `500` |
| 8 | Memverifikasi ketepatan waktu UTC *Dead Man's Switch* terhadap sumber waktu eksternal | `GET /api/v1/external/time-sync` | Memanggil layanan eksternal **TimeAPI.io** dengan `timeout` 2500 ms dan *automatic fallback* ke jam NTP lokal server bila gagal | `200`, `500` |

---

## 2. Layanan Eksternal Pilihan (Gratis / Tanpa Kunci Rahasia Berbayar) dan Alasannya

### Layanan Terpilih: **TimeAPI.io Public UTC Time Oracle**
- **Endpoint Eksternal**: `https://timeapi.io/api/time/current/zone?timeZone=UTC`
- **Biaya / Mode**: **Gratis (Public API, tanpa kartu kredit & tanpa secret key)** — cocok untuk prototipe akademis maupun verifikasi produksi.
- **Alasan Pemilihan untuk Produk LastKey**:
  1. **Relevansi Domain (*Dead Man's Switch* & Mitigasi R03)**: Keputusan pelepasan darurat LastKey sangat bergantung pada akurasi waktu UTC agar tidak terjadi pelepasan terlalu dini (*premature release*) maupun manipulasi jam (*clock skew*). Membandingkan jam server lokal terhadap sumber waktu eksternal independen memungkinkan deteksi *clock drift* (`driftMs`).
  2. **Resiliensi & Pola *Timeout + Fallback***: Karena layanan eksternal bisa lambat atau sedang *down*, klien HTTP (`lib/external/time-oracle.ts`) menerapkan `AbortController` dengan batas waktu ketat (`2500 ms`). Jika terjadi timeout, galat jaringan, atau status HTTP `5xx`, endpoint otomatis beralih (*graceful degradation*) ke jam UTC lokal yang tersinkronisasi NTP (`source: "local-ntp-fallback"`, `degraded: true`, header `X-LastKey-Fallback: true`) sehingga layanan Check-in LastKey tetap tersedia 100%.
  3. **Keamanan & Privasi**: Tidak ada PII pengguna, metadata Vault, ataupun secret yang dikirim keluar ke layanan pihak ketiga (hanya permintaan `GET` zona waktu `UTC`).

---

## 3. Kontrak Antarmuka dengan Komponen Kriptografi & Keamanan Komputasi Siber (KKS)

Aplikasi Web (PAW), komponen Kriptografi, dan komponen KKS diimplementasikan dalam satu ekosistem **TypeScript / Next.js App Router** dengan batas kontrak modul yang eksplisit dan terdokumentasi:

### 3.1 Kontrak Antarmuka: PAW API $\leftrightarrow$ Komponen Kriptografi
| Modul Kriptografi | Fungsi Kontrak | Masukan (Input) | Keluaran (Output) & Perilaku Galat |
| :--- | :--- | :--- | :--- |
| `crypto/aes-gcm.ts` | `encryptVaultField(plaintext, vaultId, field)` | `string`, `string`, `string` | String ciphertext terversi `enc:v1:<nonce_b64>:<ct_tag_b64>` (AAD `lastkey:v1:vault:<id>:<field>`); melempar `Error` jika kunci env tidak valid (*fail-closed*). |
| `crypto/aes-gcm.ts` | `decryptVaultField(payload, vaultId, field)` | `string`, `string`, `string` | Plaintext `string`; melempar `Error` jika tag GCM / AAD / format rusak (*fail-closed*). |
| `crypto/public-key.ts` & `lib/vault-release.ts` | `createSignedVaultReleaseBundle({ vaultId, recipientPublicKeyPem })` | `vaultId: string`, X25519 SPKI PEM | Objek `SignedVaultReleaseBundle` (`envelope`, `wrappedKey`, `encryptedPayload`, `signatureBase64` Ed25519, `signerPublicKeyPem`); HTTP `422` jika bukan kunci X25519 valid. |

### 3.2 Kontrak Antarmuka: PAW API $\leftrightarrow$ Komponen KKS (Logging, Deteksi, & Reverse Proxy)
| Komponen KKS | Antarmuka / Format Pertukaran | Kontrak Data |
| :--- | :--- | :--- |
| **Security Logger** (`lib/security-logger.ts`) | Pemanggilan fungsi `logSecurityEvent(entry)` $\rightarrow$ `stdout` JSON Lines (dikonsumsi Fluent Bit `security/detection/fluent-bit.conf`) | JSON terstruktur UTC: `{ timestamp, source, event, severity, outcome, actor, ip, resource, riskId, details }` dengan redaksi otomatis field sensitif (`[REDACTED]`). |
| **Error Format Standar** (`lib/api/problem-details.ts`) | HTTP Response `Content-Type: application/problem+json` (RFC 9457) | `{ type, title, status, detail, instance, errors?, fieldErrors? }` tanpa membocorkan stack trace / kredensial DB. |
| **Reverse Proxy TLS** (`nginx/default.conf`) | HTTP/1.1 internal (`proxy` $\rightarrow$ `http://app:3000` di `lastkey_internal`) | Meneruskan header `X-Real-IP`, `X-Forwarded-For`, dan `X-Forwarded-Proto: https` untuk pencatatan IP asli klien pada log keamanan. |

---

## 4. Ringkasan Draf OpenAPI (`docs/api/openapi.yaml`)

Draf lengkap spesifikasi **OpenAPI 3.1.0** tersedia pada `docs/api/openapi.yaml` (dan bundel HTML statis pada `docs/api/index.html`), mencakup seluruh 8 operasi di atas, skema komponen reusable (`$ref`), respons Problem Details RFC 9457, dan telah divalidasi dengan `npx @redocly/cli lint docs/api/openapi.yaml` tanpa error maupun warning.
