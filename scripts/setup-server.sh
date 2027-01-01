#!/usr/bin/env bash
# Puts database, API and website on a server with Docker. The humbloo repository must be next to this one.
#
#   ./scripts/setup-server.sh example.org /root/email.env
#
# The second file holds EMAIL_USER and EMAIL_PASSWORD (and EMAIL_HOST, EMAIL_PORT when it is not Gmail).
# Set CORS_ORIGINS=https://someone.github.io when the website also runs on another address.
# Run it again without arguments after a "git pull" to update. Settings and data stay.
set -euo pipefail
cd "$(dirname "$0")/.."

stop() { echo "$*" >&2; exit 1; }
for tool in docker openssl ss; do command -v "$tool" > /dev/null || stop "Install $tool first."; done
docker info > /dev/null 2>&1 || stop "Docker is not running, or this user may not use it. Try again with sudo."
[ -f ../humbloo/Dockerfile ] || stop "The humbloo repository is missing next to this one."

free_port() { local p=$1; while [ -n "$(ss -Hltn "sport = :$p")" ]; do p=$((p + 1)); done; echo "$p"; }
setting() { sed -n "s/^$1=//p" .env | tail -n 1; }

if [ -f .env ]; then
  echo "Using the settings that are already in .env"
else
  domain="${1:-}"; email_file="${2:-}"
  [[ "$domain" =~ ^[a-z0-9.-]+\.[a-z]+$ && -f "$email_file" ]] || stop "Usage: ./scripts/setup-server.sh example.org /root/email.env"
  grep -q '^EMAIL_USER=.' "$email_file" && grep -q '^EMAIL_PASSWORD=.' "$email_file" || stop "$email_file needs EMAIL_USER and EMAIL_PASSWORD."
  umask 077
  {
    echo "COMPOSE_FILE=docker-compose.yml:docker-compose.server.yml"
    echo "COMPOSE_PROFILES=web"
    echo "NODE_ENV=production"
    echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
    echo "JWT_SECRET=$(openssl rand -hex 32)"
    echo "FRONTEND_URL=https://$domain"
    echo "API_BASE_URL=https://$domain/api"
    echo "CORS_ORIGINS=${CORS_ORIGINS:-}"
    echo "API_HOST_PORT=$(free_port 5000)"
    echo "WEB_HOST_PORT=$(free_port 3000)"
    echo "EMAIL_HOST=smtp.gmail.com"
    echo "EMAIL_PORT=465"
    # Single quotes, so that Docker Compose does not change a "$" or "#" in a password.
    sed -nE "s/\r\$//; s/^(EMAIL_(USER|PASSWORD|HOST|PORT))=[\"']?([^\"']+)[\"']?\$/\1='\3'/p" "$email_file"
  } > .env.new
  grep -q "^EMAIL_PASSWORD=" .env.new || { rm .env.new; stop "EMAIL_PASSWORD contains a quote. Write .env by hand."; }
  mv .env.new .env
  echo "Wrote .env with new secrets"
fi

echo "Building and starting. The first time takes a few minutes."
docker compose up -d --build --wait --remove-orphans db api web ||
  stop "Something did not start. Look at: docker compose logs"

echo
echo "Running: API on 127.0.0.1:$(setting API_HOST_PORT), website on 127.0.0.1:$(setting WEB_HOST_PORT)"
