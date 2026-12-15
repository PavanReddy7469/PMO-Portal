#!/usr/bin/env bash
# Daily backup for PostgreSQL (superbee_pmo) and uploaded files outside web root.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/superbee-pmo}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
CONTAINER_NAME="${POSTGRES_CONTAINER:-superbee-postgres}"
DB_USER="${POSTGRES_USER:-superbee}"
DB_NAME="${POSTGRES_DB:-superbee_pmo}"
UPLOAD_DIR="${UPLOAD_DIR:-./storage/uploads}"

mkdir -p "$BACKUP_DIR"

echo "[$TIMESTAMP] Backing up PostgreSQL database..."
docker exec "$CONTAINER_NAME" pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc > "$BACKUP_DIR/db-$TIMESTAMP.dump"

if [ -d "$UPLOAD_DIR" ]; then
  echo "[$TIMESTAMP] Archiving uploaded files..."
  tar -czf "$BACKUP_DIR/uploads-$TIMESTAMP.tar.gz" -C "$UPLOAD_DIR" .
fi

find "$BACKUP_DIR" -type f -mtime +"$RETENTION_DAYS" -delete
echo "[$TIMESTAMP] Backup complete: $BACKUP_DIR"
