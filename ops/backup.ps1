# Windows PowerShell daily backup script for Superbee PMO v2
$ErrorActionPreference = "Stop"

$BackupDir = if ($env:BACKUP_DIR) { $env:BACKUP_DIR } else { "C:\PMO-Backups" }
$Timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$Container = if ($env:POSTGRES_CONTAINER) { $env:POSTGRES_CONTAINER } else { "superbee-postgres" }
$DbUser = if ($env:POSTGRES_USER) { $env:POSTGRES_USER } else { "superbee" }
$DbName = if ($env:POSTGRES_DB) { $env:POSTGRES_DB } else { "superbee_pmo" }
$UploadDir = if ($env:UPLOAD_DIR) { $env:UPLOAD_DIR } else { ".\storage\uploads" }

New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null

$DumpFile = Join-Path $BackupDir "db-$Timestamp.sql"
Write-Host "[$Timestamp] Backing up PostgreSQL ($DbName) to $DumpFile..."
docker exec $Container pg_dump -U $DbUser -d $DbName --clean --if-exists | Out-File -Encoding utf8 $DumpFile

if (Test-Path $UploadDir) {
  $ZipFile = Join-Path $BackupDir "uploads-$Timestamp.zip"
  Write-Host "[$Timestamp] Archiving uploads to $ZipFile..."
  Compress-Archive -Path "$UploadDir\*" -DestinationPath $ZipFile -Force
}

Write-Host "[$Timestamp] Backup completed successfully."
