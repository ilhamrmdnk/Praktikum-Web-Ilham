#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# LastKey — Automated Encrypted PostgreSQL Backup Script (Tugas 3 Checkpoint 2)
# - Menggunakan pg_dump (format SQL) + gzip + enkripsi AES-256-CBC (PBKDF2 SHA-256)
# - Tidak pernah menampilkan password atau passphrase ke stdout/log
# - Membuat checksum SHA-256 untuk verifikasi integritas sebelum restore
# ==============================================================================

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$ROOT_DIR/backups}"
mkdir -p "$BACKUP_DIR"

if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
  set +a
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "[ERROR] DATABASE_URL tidak ditemukan pada environment atau .env" >&2
  exit 1
fi

export BACKUP_KEY="${LASTKEY_BACKUP_PASSPHRASE:-${LASTKEY_ENCRYPTION_KEY_BASE64:-}}"
if [ -z "$BACKUP_KEY" ]; then
  echo "[ERROR] LASTKEY_BACKUP_PASSPHRASE atau LASTKEY_ENCRYPTION_KEY_BASE64 wajib diset." >&2
  exit 1
fi

# Strip query string (?schema=public) agar kompatibel dengan pg_dump
PG_URI="${DATABASE_URL%%\?*}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="$BACKUP_DIR/lastkey-${TIMESTAMP}.sql.gz.enc"
SHA_FILE="${OUT_FILE}.sha256"

START_NS=$(date +%s%N)

pg_dump --no-owner --no-privileges --format=plain "$PG_URI" \
  | gzip -9 \
  | openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 -md sha256 -pass env:BACKUP_KEY -out "$OUT_FILE"

chmod 600 "$OUT_FILE"
sha256sum "$OUT_FILE" > "$SHA_FILE"
chmod 600 "$SHA_FILE"

END_NS=$(date +%s%N)
ELAPSED_MS=$(( (END_NS - START_NS) / 1000000 ))
FILE_SIZE=$(stat -c%s "$OUT_FILE")

echo "BACKUP_OK file=$(basename "$OUT_FILE") size_bytes=${FILE_SIZE} elapsed_ms=${ELAPSED_MS} sha256=$(awk '{print $1}' "$SHA_FILE")"
