#!/bin/bash
# Seed the Umami website entries after a fresh database init.
# Runs inside the db container; safe to re-run (uses ON CONFLICT DO NOTHING).
#
# Usage:  docker compose exec db bash /seed-umami.sh
# Or:     docker compose cp seed-umami.sh db:/seed-umami.sh && docker compose exec db bash /seed-umami.sh

set -euo pipefail

# The ids the pages carry: index.html and scripts/lib/two-sites.mjs.
HOME_ID="4ff13f8a-d93f-45bb-9121-ae9a899a6da6"
GLOBAL_ID="ecf38048-31d9-4a6a-bc42-a46d68427a0e"
ADMIN_USER_ID="41e2b680-648e-4b09-bcd7-3e2b10c06264"

# Wait for Umami's tables to exist (created by Umami on first start)
echo "Waiting for Umami schema..."
for i in $(seq 1 30); do
  if psql -U umami -d umami -c "SELECT 1 FROM website LIMIT 0" &>/dev/null; then
    break
  fi
  if [ "$i" -eq 30 ]; then
    echo "Error: website table not found after 30s. Is Umami running?"
    exit 1
  fi
  sleep 1
done

psql -U umami -d umami <<EOSQL
INSERT INTO website (website_id, name, domain, user_id, created_at, updated_at)
VALUES
  ('${HOME_ID}'::uuid, 'naapurustot.fi', 'naapurustot.fi', '${ADMIN_USER_ID}'::uuid, now(), now()),
  ('${GLOBAL_ID}'::uuid, 'kindofplace.com', 'kindofplace.com', '${ADMIN_USER_ID}'::uuid, now(), now())
ON CONFLICT (website_id) DO NOTHING;
EOSQL

echo "Done. Websites naapurustot.fi and kindofplace.com are in Umami."
