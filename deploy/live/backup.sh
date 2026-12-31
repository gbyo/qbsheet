#!/bin/sh
# Copy Live's data to a folder and keep the newest 14 copies. Run it from cron, at night:
#   15 4 * * * /path/to/deploy/live/backup.sh /path/to/backups
# Live stops for a few seconds, because copying a database while it is being written can spoil the copy.
set -eu
to=$(cd "${1:?Say which folder to keep backups in.}" && pwd)
cd "$(dirname "$0")"
umask 077
name="live-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
trap 'docker compose start live >/dev/null' EXIT
docker compose stop live >/dev/null
docker run --rm --network none -v qbsheet-live_data:/data:ro busybox:1.37 tar -C /data -czf - . > "$to/$name.part"
mv "$to/$name.part" "$to/$name"
ls -1t "$to"/live-*.tar.gz | tail -n +15 | while read -r old; do rm -- "$old"; done
