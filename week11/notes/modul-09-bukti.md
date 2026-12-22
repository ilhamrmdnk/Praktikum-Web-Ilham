# Catatan Bukti Praktikum Modul 9 — LastKey

> Catatan sementara berisi bukti eksekusi aktual (tanpa rahasia/kredensial) sebagai bahan penyusunan `docs/praktikum/modul-09.md`.

## 1. Bukti `curl -i` Endpoint `GET /api/v1/cuaca`

### Respons 200 OK (Open-Meteo sehat)
```http
HTTP/1.1 200 OK
Strict-Transport-Security: max-age=63072000; includeSubDomains; preload
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=()
vary: rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch
cache-control: no-store
content-type: application/json
Date: Thu, 10 Dec 2026 18:42:34 GMT
Connection: keep-alive
Keep-Alive: timeout=5
Transfer-Encoding: chunked

{"suhuC":26.5,"waktu":"2026-12-11T01:30"}
```

### Respons 503 Service Unavailable (`application/problem+json`)
```http
HTTP/1.1 503 Service Unavailable
Strict-Transport-Security: max-age=63072000; includeSubDomains; preload
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=()
vary: rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch
content-type: application/problem+json; charset=utf-8
Date: Thu, 10 Dec 2026 18:42:31 GMT
Connection: keep-alive
Keep-Alive: timeout=5
Transfer-Encoding: chunked

{"type":"https://lastkey.local/problems/service-unavailable","title":"Service Unavailable","status":503,"detail":"Layanan cuaca belum dapat dihubungi. Coba lagi beberapa saat.","instance":"/api/v1/cuaca"}
```

Log server saat kegagalan timeout 3 detik terjadi:
```text
cuaca: gagal TimeoutError
 GET /api/v1/cuaca 503 in 3.1s (next.js: 25ms, application-code: 3.1s)
```

---

## 2. Bukti Lint OpenAPI (`npx @redocly/cli lint docs/api/openapi.yaml`)
```text
validating docs/api/openapi.yaml using lint rules for api 'v1'...
docs/api/openapi.yaml: validated in 470ms

Woohoo! Your API description is valid. 🎉
```

---

## 3. Bukti `npm run test:run` & Isolasi Basis Data Pengembangan
```text
Dev DB Vault BEFORE: 9

 RUN  v4.1.12 /media/ilham/Local Disk/Project/LastKey/ilham-project

 ✓ tests/api/vault.test.ts (6 tests) 2494ms
 ✓ tests/api/vault-id.test.ts (7 tests) 4367ms
 ✓ tests/eksternal/cuaca.test.ts (4 tests) 102ms
 ✓ tests/api/cuaca.test.ts (2 tests) 27ms

 Test Files  4 passed (4)
      Tests  19 passed (19)

Dev DB Vault AFTER: 9
```

---

## 4. Bukti Uji Mutasi (Status Validasi POST `422` -> `400` Sementara)

### Saat Mutasi Aktif (Wajib Gagal)
```text
 ❯ tests/api/vault.test.ts (6 tests | 2 failed) 2877ms
   ❯ API /api/v1/vaults (GET daftar & POST buat baru) (6)
     ✓ GET /api/v1/vaults mengembalikan 200 dengan satu data sintetis sesuai openapi.yaml
     ✓ GET /api/v1/vaults?batas=500 mengembalikan 400 Problem Details saat query tidak valid
     ✓ POST /api/v1/vaults mengembalikan 201, header Location sesuai pola, dan memanggil revalidateTag('vault', 'max')
     ✓ POST /api/v1/vaults galat ('JSON rusak') -> 400 application/problem+json tanpa revalidateTag
     × POST /api/v1/vaults galat ('field wajib kosong') -> 422 application/problem+json tanpa revalidateTag
     × POST /api/v1/vaults galat ('nilai enum/status di luar pilihan') -> 422 application/problem+json tanpa revalidateTag

AssertionError: expected 400 to be 422 // Object.is equality

- Expected
+ Received

- 422
+ 400

 Test Files  1 failed (1)
      Tests  2 failed | 4 passed (6)
```

### Setelah Mutasi Dikembalikan (Semua Lulus Kembali)
```text
 Test Files  4 passed (4)
      Tests  19 passed (19)
```
