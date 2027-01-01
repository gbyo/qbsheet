#!/bin/sh
# Put a copy made by backup.sh back:   ./restore.sh /path/to/backups/live-….tar.gz
# Everything Live has now is replaced.
set -eu
from=$(cd "$(dirname "${1:?Say which copy to restore.}")" && pwd)/$(basename "$1")
cd "$(dirname "$0")"
gzip -t "$from"
docker compose stop live >/dev/null
trap 'docker compose up -d live >/dev/null' EXIT
docker run --rm -i --network none -v qbsheet-live_data:/data busybox:1.37 \
  sh -c 'find /data -mindepth 1 -delete && tar -C /data -xzf -' < "$from"
