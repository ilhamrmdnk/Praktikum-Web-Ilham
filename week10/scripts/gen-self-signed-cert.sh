#!/usr/bin/env bash
set -euo pipefail

CERT_DIR="$(cd "$(dirname "$0")/.." && pwd)/nginx/certs"
mkdir -p "$CERT_DIR"

openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout "$CERT_DIR/lastkey.key" \
  -out "$CERT_DIR/lastkey.crt" \
  -subj "/C=ID/ST=Jakarta/L=Jakarta/O=LastKey Security Lab/CN=lastkey.local" \
  -addext "subjectAltName=DNS:lastkey.local,DNS:localhost,IP:127.0.0.1"

chmod 600 "$CERT_DIR/lastkey.key"
chmod 644 "$CERT_DIR/lastkey.crt"

echo "TLS certificate generated at $CERT_DIR/lastkey.crt (private key excluded from Git)."
