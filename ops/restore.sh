#!/usr/bin/env bash
# Restore script for verifying backups on a spare machine or staging server.
# Usage: ./ops/restore.sh /var/backups/superbee-pmo/db-YYYYMMDD-HHMMSS.dump [/var/backups/superbee-pmo/uploads-YYYYMMDD-HHMMSS.tar.gz]
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: $0 <db-dump-file> [uploads-tar-gz]"
  exit 1
fi

DUMP_FILE="$1"
UPLOADS_ARCHIVE="${2:-}"
CONTAINER_NAME="${POSTGRES_CONTAINER:-superbee-postgres}"
DB_USER="${POSTGRES_USER:-superbee}"
DB_NAME="${POSTGRES_DB:-superbee_pmo}"
UPLOAD_DIR="${UPLOAD_DIR:-./storage/uploads}"

echo "Restoring PostgreSQL database from $DUMP_FILE..."
cat "$DUMP_FILE" | docker exec -i "$CONTAINER_NAME" pg_restore -U "$DB_USER" -d "$DB_NAME" --clean --if-exists

if [ -n "$UPLOADS_ARCHIVE" ]; then
  mkdir -p "$UPLOAD_DIR"
  echo "Restoring uploads to $UPLOAD_DIR..."
  tar -xzf "$UPLOADS_ARCHIVE" -C "$UPLOAD_DIR"
fi

echo "Restore completed successfully."
