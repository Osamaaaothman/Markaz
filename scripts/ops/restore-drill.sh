#!/usr/bin/env bash
# Restores one backup into an EMPTY scratch database and checks it. Run at least quarterly.
# Needs: BACKUP_PATH, SCRATCH_DATABASE_URL, BACKUP_PASSPHRASE_FILE, and the application's encryption keys.
# Optional: SCRATCH_ATTACHMENTS_DIR.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
: "${BACKUP_PATH:?}" "${SCRATCH_DATABASE_URL:?}" "${BACKUP_PASSPHRASE_FILE:?}"
fail() { echo "RESTORE DRILL FAILED: $*" >&2; exit 1; }

(cd "$BACKUP_PATH" && sha256sum --quiet -c SHA256SUMS) || fail "backup files do not match their checksums"
# Without the same keys the restored system cannot read ZATCA keys or stored credentials: stop before restoring.
while read -r name expected; do
  [ -n "${!name:-}" ] || fail "$name is not set; restore it from its separate backup"
  actual="$(printf '%s' "${!name}" | sha256sum | cut -d' ' -f1)"
  [ "$actual" = "$expected" ] || fail "$name is not the key this backup was made with"
done < "$BACKUP_PATH/key-fingerprints.txt"

if [ -f "$BACKUP_PATH/attachments.tar.enc" ]; then
  : "${SCRATCH_ATTACHMENTS_DIR:?this backup holds attachments}"
  mkdir -p "$SCRATCH_ATTACHMENTS_DIR"
  [ -z "$(ls -A "$SCRATCH_ATTACHMENTS_DIR")" ] || fail "scratch attachment directory must be empty"
fi

tables="$(psql "$SCRATCH_DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")"
[ "$tables" = "0" ] || fail "the scratch database is not empty; refusing to restore over it"
open_() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$BACKUP_PASSPHRASE_FILE" -in "$1"; }
open_ "$BACKUP_PATH/database.dump.enc" | pg_restore --exit-on-error --no-owner -d "$SCRATCH_DATABASE_URL"
if [ -f "$BACKUP_PATH/attachments.tar.enc" ]; then
  open_ "$BACKUP_PATH/attachments.tar.enc" | tar -C "$SCRATCH_ATTACHMENTS_DIR" -xf -
fi

diff <(psql "$SCRATCH_DATABASE_URL" -v ON_ERROR_STOP=1 -At -f "$here/counts.sql") "$BACKUP_PATH/counts.txt" || fail "row counts or totals differ from the backup"
checks="$(psql "$SCRATCH_DATABASE_URL" -v ON_ERROR_STOP=1 -At -f "$here/integrity.sql")"
echo "$checks"
echo "$checks" | grep -qx 'unbalanced_entries|0' || fail "the restored ledger has unbalanced entries"
echo "$checks" | grep -qx 'number_gaps|0' || echo "WARNING: document number gaps found; explain them before signing the drill off"
echo "RESTORE DRILL PASSED"
