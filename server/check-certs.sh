#!/bin/bash
# Every address Caddy serves must answer over HTTPS. Run by deploy-server.yml, last.
#
# On 2026-12-24 four new hosts got their certificates from Let's Encrypt and Caddy never served
# them, while the deploy was green: HTTPS failed for all four, most likely because the deploy
# reloaded Caddy a second after starting it. A restart makes Caddy read its stored certificates
# again. One restart only: Let's Encrypt issues five identical certificates
# a week, so a loop could lock a host out.
#
# The hosts come from the running config, so a new site block needs no change here.
set -u
wait_s=${CERT_WAIT:-90}

# Site blocks are the host matchers in front of a subroute; a matcher inside a block
# (`@next host …`) is followed by another handler and is not an address of its own.
hosts=$(docker compose exec -T caddy caddy adapt --config /etc/caddy/Caddyfile --adapter caddyfile 2>/dev/null |
  grep -oE '"match":\[\{"host":\[[^]]*\]\}\],"handle":\[\{"handler":"subroute"' |
  sed -E 's/.*"host":\[([^]]*)\].*/\1/' | tr -d '"' | tr ',' '\n' | sort -u)
if [ -z "$hosts" ]; then
  echo "::error:: check-certs: no hosts found in the Caddy config"
  exit 1
fi

missing() {
  for h in $hosts; do
    # Asked on this machine, so the answer does not depend on DNS. Any HTTP status will do.
    # shellcheck disable=SC2086
    curl -s -o /dev/null -m 10 --noproxy "*" ${CURL_ARGS:-} --resolve "$h:443:127.0.0.1" "https://$h/" || echo "$h"
  done
}

wait_for_all() {
  local end=$((SECONDS + wait_s))
  while :; do
    left=$(missing)
    [ -z "$left" ] && return 0
    [ $SECONDS -ge $end ] && return 1
    sleep 5
  done
}

# Certificate lines only: other log lines hold visitors' IP addresses, and this output is a CI log.
cert_log() { docker compose logs --no-log-prefix --tail=400 caddy | grep -E '"logger":"tls' | tail -60; }

if ! wait_for_all; then
  echo "No HTTPS for: $(echo $left). Caddy's certificate log:"
  cert_log
  echo "Restarting Caddy once."
  docker compose restart caddy
  if ! wait_for_all; then
    echo "::error:: still no HTTPS for: $(echo $left)"
    cert_log
    exit 1
  fi
fi
echo "HTTPS answers for: $(echo $hosts)"
