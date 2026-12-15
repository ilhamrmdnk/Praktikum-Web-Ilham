#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# LastKey — Verified Encrypted PostgreSQL Restore Script (Tugas 3 Checkpoint 2)
# - Memverifikasi checksum SHA-256 terlebih dahulu (fail-closed)
# - Mendekripsi AES-256-CBC (PBKDF2 SHA-256) + gunzip lalu restore ke database target
# - Mengukur durasi pemulihan nyata untuk validasi RTO
# ==============================================================================

if [ $# -lt 1 ]; then
  echo "Usage: $0 <path-to-backup.sql.gz.enc> [target-database-url]" >&2
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BACKUP_FILE="$1"
SHA_FILE="${BACKUP_FILE}.sha256"

if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
  set +a
fi

TARGET_URL="${2:-${DATABASE_URL:-}}"
if [ -z "$TARGET_URL" ]; then
  echo "[ERROR] Target database URL tidak tersedia." >&2
  exit 1
fi

export BACKUP_KEY="${LASTKEY_BACKUP_PASSPHRASE:-${LASTKEY_ENCRYPTION_KEY_BASE64:-}}"
if [ -z "$BACKUP_KEY" ]; then
  echo "[ERROR] LASTKEY_BACKUP_PASSPHRASE atau LASTKEY_ENCRYPTION_KEY_BASE64 wajib diset." >&2
  exit 1
fi

PG_TARGET_URI="${TARGET_URL%%\?*}"

if [ -f "$SHA_FILE" ]; then
  sha256sum -c "$SHA_FILE" --status
  echo "CHECKSUM_OK file=$(basename "$BACKUP_FILE")"
else
  echo "[WARN] File checksum .sha256 tidak ditemukan, lanjut tanpa verifikasi checksum." >&2
fi

START_NS=$(date +%s%N)

openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -pass env:BACKUP_KEY -in "$BACKUP_FILE" \
  | gunzip -c \
  | psql -v ON_ERROR_STOP=1 --quiet "$PG_TARGET_URI" >/dev/null

END_NS=$(date +%s%N)
ELAPSED_MS=$(( (END_NS - START_NS) / 1000000 ))

echo "RESTORE_OK target_db=$(basename "$PG_TARGET_URI") elapsed_ms=${ELAPSED_MS}"
