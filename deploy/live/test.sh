#!/bin/bash
# Builds the container and tries everything README.md tells the owner to do, on this computer. Needs Docker on Linux,
# and `npm ci` at the top of the repository. It uses the same names as a real installation, so never run it on the server.
set -euo pipefail
cd "$(dirname "$0")"
root=$(cd ../.. && pwd)
[ ! -e .env ] || { echo 'There is a .env here. This looks like a real installation.'; exit 1; }
copies=$(mktemp -d)
finish() { docker compose logs live | tail -20; docker compose down -v >/dev/null 2>&1; rm -rf .env "$copies"; }
trap finish EXIT
printf 'LIVE_VERSION=test\nCLOUDFLARED_VERSION=none\nTUNNEL_TOKEN=none\nOWNER_TOKEN=%s\n' "$(openssl rand -hex 32)" > .env
docker build -q -f Dockerfile -t ghcr.io/gbyo/qbsheet-live:test "$root"
npm run build --prefix "$root" --workspace=@qbsheet/qblive-protocol --workspace=@qbsheet/qblive-conformance >/dev/null

at() { docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$(docker compose ps -q live)"; }
ready() {
  for _ in $(seq 40); do
    LIVE_ADDRESS="http://$(at):8787"
    curl -sf -m 2 "$LIVE_ADDRESS/health" >/dev/null && { export LIVE_ADDRESS; return; }
    sleep 0.5
  done
  echo 'Live did not start'; exit 1
}
has() { [ "$(curl -s -o /dev/null -w '%{http_code}' "$LIVE_ADDRESS/qblive/v1/tournaments/$1/snapshot")" = "$2" ]; }
load() { node "$root/packages/qblive-conformance/dist/load/cli.js" --origin "$LIVE_ADDRESS" --publication "$1" --management-token "$2" --viewers 300 --seconds 15 --update-ms 5000; }

docker compose up -d live
ready
if [ -e /etc/systemd/system/qbsheet.slice ]; then
  group=/sys/fs/cgroup/qbsheet.slice
  own="$group/docker-$(docker compose ps -q --no-trunc live).scope"
  is() { [ "$(cat "$1")" = "$2" ] || { echo "$1 is $(cat "$1"), not $2"; exit 1; }; }
  is "$group/memory.low" $((1152 * 1024 * 1024))
  is "$group/cpu.weight" 1000
  is "$own/memory.low" $((1024 * 1024 * 1024))
  is "$own/memory.max" $((4 * 1024 * 1024 * 1024))
  is "$own/cpu.max" 'max 100000'
  is "/proc/$(docker inspect -f '{{.State.Pid}}' "$(docker compose ps -q live)")/oom_score_adj" -500
  echo 'ok: Live has its memory and comes before other programs'
fi
read -r id key < <(node start-page.mjs "$LIVE_ADDRESS")
node "$root/packages/qblive-conformance/dist/cli.js" --origin "$LIVE_ADDRESS" --publication "$id" --management-token "$key"
echo 'ok: it follows the protocol'

read -r id key < <(node start-page.mjs "$LIVE_ADDRESS")
load "$id" "$key"
docker stats --no-stream --format 'memory with 300 viewers: {{.MemUsage}}' "$(docker compose ps -q live)"

if docker compose exec -T live /bin/sh -c true 2>/dev/null; then echo 'There should be no shell in it'; exit 1; fi
./backup.sh "$copies"
ready && has "$id" 200
echo 'ok: a backup stops it for a moment, and nothing is lost'

docker compose down -v && docker compose up -d live
ready && has "$id" 404
./restore.sh "$copies"/live-*.tar.gz
ready && has "$id" 200
echo 'ok: a backup can be restored after losing everything'

./page.sh list | grep -q "$id"
./page.sh remove "https://live.qbsheet.com/t/$id?b=x&v=1" >/dev/null
has "$id" 410
./page.sh restore "$id" >/dev/null
echo 'ok: the owner can take a page down'
