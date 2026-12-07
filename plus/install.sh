#!/usr/bin/env bash
# Start the checked-out release; preserve an existing installation and volume.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
if (( $# > 1 )); then
  printf 'Usage: bash plus/install.sh [https://your-domain.example]\n' >&2
  exit 2
fi
origin=${1:-}
if [[ -n "$origin" && ! "$origin" =~ ^https://[^[:space:]/?#@]+$ ]]; then
  printf 'Provide an exact HTTPS origin without a path or trailing slash.\n' >&2
  exit 2
fi
command -v docker >/dev/null || { printf 'Install Docker Engine and Docker Compose first.\n' >&2; exit 1; }
docker compose version >/dev/null
docker info >/dev/null
umask 077
if [[ -L .env || ( -e .env && ! -f .env ) ]]; then
  printf 'Refusing non-regular .env.\n' >&2; exit 1
fi
if [[ ! -e .env ]]; then
  command -v openssl >/dev/null || { printf 'Install openssl first.\n' >&2; exit 1; }
  password=$(openssl rand -hex 24)
  (
    set -o noclobber
    printf 'SERVER_PASS=%s\nPUBLIC_ORIGIN=%s\nPLUS_HOST_PORT=5577\n' "$password" "$origin" > .env
  )
  unset password
else
  printf 'Existing .env preserved; edit it directly to change startup settings.\n'
  if [[ -n "$origin" ]]; then
    printf 'The supplied origin is only used for a new installation.\n'
  fi
fi
chmod 600 .env
docker compose config --quiet
# Ignore COMPOSE_PROFILES from the host so a normal installation starts only
# the application. The separate experimental renderer is explicitly opt-in.
COMPOSE_PROFILES= docker compose up -d --build --wait --wait-timeout 180 electerm
docker compose ps electerm
printf '\nInstalled. The administrator password is in the private .env file (SERVER_PASS).\n'
printf 'The application binds to host loopback. Use a local browser or SSH forwarding; for public HTTPS configure the reverse proxy and PUBLIC_ORIGIN.\n'
printf 'Default address: http://127.0.0.1:5577 (or the configured PLUS_HOST_PORT).\n'
