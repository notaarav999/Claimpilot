#!/usr/bin/env bash
# Starts the compose stack with secrets generated on first use and kept outside the repo (mode 600).
# Reruns reuse them, so databases in existing volumes still accept their credentials. A secret added by a newer
# version of the project is appended to an existing file; existing values are never changed.
# Extra arguments go to `docker compose up` (for example --build). Add Prometheus and Grafana with
#   COMPOSE_PROFILES=observability ./scripts/up.sh
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE=${CLAIMPILOT_ENV_FILE:-$HOME/.config/claimpilot/compose.env}
mkdir -p "$(dirname "$ENV_FILE")"
touch "$ENV_FILE"
chmod 600 "$ENV_FILE" 2> /dev/null || true

ensure() { # ensure NAME COMMAND...: append NAME=<output> unless NAME is already set
  local name=$1
  shift
  if ! grep -q "^${name}=" "$ENV_FILE"; then
    echo "${name}=$("$@")" >> "$ENV_FILE"
    echo "added ${name} to $ENV_FILE"
  fi
}
ensure CLAIMPILOT_DB_PASSWORD openssl rand -hex 24
ensure CLAIMPILOT_S3_ACCESS_KEY bash -c 'echo cp$(openssl rand -hex 8)'
ensure CLAIMPILOT_S3_SECRET_KEY openssl rand -hex 24
ensure CLAIMPILOT_PARTY_HMAC_KEY openssl rand -hex 32
ensure CLAIMPILOT_DATA_KEY openssl rand -base64 32   # AES-256 key for field encryption; losing it loses that data
ensure CLAIMPILOT_REDIS_PASSWORD openssl rand -hex 24
ensure CLAIMPILOT_GRAFANA_PASSWORD openssl rand -hex 12
ensure CLAIMPILOT_AI_KEY openssl rand -hex 24
exec docker compose --env-file "$ENV_FILE" up -d --wait --wait-timeout "${WAIT:-300}" "$@"
