# Backup and restore

Scripts: `scripts/ops/backup.sh`, `scripts/ops/restore-drill.sh`. Both need `psql`, `pg_dump`/`pg_restore`,
`openssl`, `tar` on the machine that runs them (check them: the slim `postgres` images do not all ship `openssl`).

## What a backup holds
An encrypted database dump, the encrypted attachments folder (`ATTACHMENTS_DIR`; Cloudinary files stay in the
customer's account), row counts, checksums, and **fingerprints** of the application's encryption keys.

## Keys are backed up separately
`ZATCA_KEY_ENCRYPTION_KEY`, `BOT_CREDENTIALS_ENCRYPTION_KEY`, `AI_CREDENTIALS_ENCRYPTION_KEY` and the backup
passphrase are never inside a backup. Keep them in a password manager, apart from the backup files. The drill
stops before restoring when a key is missing or different.

## Nightly
```bash
BACKUP_DATABASE_URL=... BACKUP_DIR=/backups BACKUP_PASSPHRASE_FILE=/keys/backup.pass \
ATTACHMENTS_DIR=/data/attachments scripts/ops/backup.sh
```
Run as a role that can read every table. A non-zero exit must raise an alert.

## Restore drill (quarterly, and after any change to the scripts)
Create an empty database on a scratch instance, then:
```bash
BACKUP_PATH=/backups/<stamp> SCRATCH_DATABASE_URL=... BACKUP_PASSPHRASE_FILE=/keys/backup.pass \
SCRATCH_ATTACHMENTS_DIR=/tmp/drill-files scripts/ops/restore-drill.sh
```
Record date, backup stamp, duration and result.

## Real restore
Same steps into a new empty database, create the `erp_app` role first, then point the application at it.

## Not covered yet
Off-site copy, retention, and point-in-time recovery (WAL archiving) depend on where the system is hosted —
see `tasks/30-weak-sections/BLOCKERS.md`. There is no hash chain on the audit log, so the drill compares only
its row count.
