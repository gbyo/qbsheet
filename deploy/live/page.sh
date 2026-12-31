#!/bin/sh
# Look after pages on the hosted copy:
#   ./page.sh list
#   ./page.sh remove  LINK-OR-ID    take a page down. Its director cannot put it back
#   ./page.sh restore LINK-OR-ID    let its director use it again
set -eu
cd "$(dirname "$0")"
token=$(sed -n 's/^OWNER_TOKEN=//p' .env)
at="${LIVE_ADDRESS:-https://live-api.qbsheet.com}/qblive/v1/owner/tournaments"
# The token goes in through a file descriptor, so it never shows in the list of running programs.
ask() { printf 'header = "Authorization: Bearer %s"\n' "$token" | curl -sS --fail-with-body -K - "$@"; echo; }
case "${1:-}" in
  list) ask "$at" ;;
  remove | restore)
    id=$(printf '%s' "${2:?Give the page’s link or id.}" | sed -E 's#.*/t/##; s#[?/].*##')
    ask -X POST "$at/$id/$1" ;;
  *) sed -n '2,5s/^# \{0,1\}//p' "$0"; exit 1 ;;
esac
