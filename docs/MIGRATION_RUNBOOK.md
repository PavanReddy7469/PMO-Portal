# Go-Live & Migration Runbook (Days 5–12)

## 1. Dry-Run Migration (Days 5–6)
1. Take a snapshot of the old MySQL database (`superbee_ims`) and `data/files/`.
2. Run the migration in dry-run mode to verify source row counts:
   ```bash
   MYSQL_URL="mysql://user:pass@host:3306/superbee_ims" \
   KANBOARD_DATA_DIR="/path/to/kanboard/data" \
   npx tsx scripts/migrate-from-kanboard.ts --dry-run
   ```
3. Run against staging PostgreSQL and compare the source vs target row count tables. Spot-check 10 tasks by hand (codes, priorities, dates, attachments, completion reports, comments, and timesheets).

## 2. Cutover (Day 12)
1. Announce a short maintenance window and set the old Kanboard server to read-only.
2. Take a final backup of the old MySQL database and `data/`.
3. Run the final migration:
   ```bash
   MYSQL_URL="mysql://user:pass@host:3306/superbee_ims" \
   KANBOARD_DATA_DIR="/path/to/kanboard/data" \
   npx tsx scripts/migrate-from-kanboard.ts
   ```
4. Start the production stack:
   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   ```
5. Verify `/api/health` with `X-Healthcheck-Token` (`node ops/uptime-check.mjs`), run the Acceptance Checklist in `docs/REBUILD_PLAN.md`, and test a backup/restore (`ops/backup.sh` & `ops/restore.sh`).
6. Keep the old server read-only for 30 days as a fallback before archiving.
