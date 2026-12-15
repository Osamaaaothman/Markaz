#!/usr/bin/env bash
# Encrypted backup of the database and (when stored locally) the attached documents. See docs/BACKUP-AND-RESTORE.md.
# Needs: BACKUP_DATABASE_URL, BACKUP_DIR, BACKUP_PASSPHRASE_FILE. Optional: ATTACHMENTS_DIR.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
: "${BACKUP_DATABASE_URL:?}" "${BACKUP_DIR:?}" "${BACKUP_PASSPHRASE_FILE:?}"
[ -s "$BACKUP_PASSPHRASE_FILE" ] || { echo "ERROR: passphrase file is empty or missing" >&2; exit 1; }

out="$BACKUP_DIR/$(date -u +%Y%m%dT%H%M%SZ)"
umask 077
mkdir -p "$BACKUP_DIR"
mkdir "$out"
seal() { openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass "file:$BACKUP_PASSPHRASE_FILE" -out "$1"; }

# Note: counts are read just before the dump, not in the same snapshot; run the backup in a quiet window or a
# busy system will report a difference of a few rows on the drill.
psql "$BACKUP_DATABASE_URL" -v ON_ERROR_STOP=1 -At -f "$here/counts.sql" > "$out/counts.txt"
pg_dump --format=custom "$BACKUP_DATABASE_URL" | seal "$out/database.dump.enc"
if [ -n "${ATTACHMENTS_DIR:-}" ]; then
  tar -C "$ATTACHMENTS_DIR" -cf - . | seal "$out/attachments.tar.enc"
fi

# Fingerprints (never the keys) of the keys that stored credentials are encrypted with. They are kept elsewhere.
: > "$out/key-fingerprints.txt"
for name in ZATCA_KEY_ENCRYPTION_KEY BOT_CREDENTIALS_ENCRYPTION_KEY AI_CREDENTIALS_ENCRYPTION_KEY; do
  if [ -n "${!name:-}" ]; then
    printf '%s %s\n' "$name" "$(printf '%s' "${!name}" | sha256sum | cut -d' ' -f1)" >> "$out/key-fingerprints.txt"
  fi
done
(cd "$out" && sha256sum -- * > SHA256SUMS)
echo "backup written to $out"
