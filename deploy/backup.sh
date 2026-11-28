#!/usr/bin/env bash
# Nightly online SQLite backup, keeps 14 days. Run by turf-backup.timer.
set -euo pipefail
SRC=/var/lib/turf/turf.db
DIR=/var/backups/turf
mkdir -p "$DIR"
[ -f "$SRC" ] || { echo "No database yet."; exit 0; }
OUT="$DIR/turf-$(date +%Y%m%d-%H%M).db"
sqlite3 "$SRC" ".backup '$OUT'"
sqlite3 "$OUT" 'PRAGMA integrity_check;' | grep -q '^ok$'
gzip -f "$OUT"
find "$DIR" -name 'turf-*.db.gz' -mtime +14 -delete
echo "Backup written: $OUT.gz"
