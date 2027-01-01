#!/usr/bin/env bash
# Sends https://<domain> to the website and https://<domain>/api to the API. Run it after setup-server.sh.
# nginx and a certificate from certbot must be there. Other sites stay as they are.
#
#   sudo ./scripts/setup-nginx.sh
set -euo pipefail
cd "$(dirname "$0")/.."

stop() { echo "$*" >&2; exit 1; }
[ -f .env ] || stop "Run scripts/setup-server.sh first."
setting() { sed -n "s/^$1=//p" .env | tail -n 1; }
domain=$(setting FRONTEND_URL); domain=${domain#https://}
api=$(setting API_HOST_PORT); web=$(setting WEB_HOST_PORT)
[ -n "$domain" ] && [ -n "$api" ] && [ -n "$web" ] || stop "FRONTEND_URL, API_HOST_PORT or WEB_HOST_PORT is missing in .env."
certificate=/etc/letsencrypt/live/$domain
[ -e "$certificate/fullchain.pem" ] || stop "No certificate for $domain. Create one first: certbot certonly --nginx -d $domain -d www.$domain"

site=/etc/nginx/sites-available/$domain
link=/etc/nginx/sites-enabled/$domain
before=$(mktemp)
had_site=no; [ -f "$site" ] && { cp "$site" "$before"; had_site=yes; }
had_link=no; [ -e "$link" ] && had_link=yes

tls="listen 443 ssl;
    listen [::]:443 ssl;
    ssl_certificate $certificate/fullchain.pem;
    ssl_certificate_key $certificate/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;"
headers="proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;"

cat > "$site" << END
# Written by scripts/setup-nginx.sh of humbloo_backend
server {
    server_name $domain;
    $tls
    add_header Strict-Transport-Security "max-age=31536000" always;

    location /api/ {
        proxy_pass http://127.0.0.1:$api;
        $headers
    }

    location / {
        proxy_pass http://127.0.0.1:$web;
        $headers
    }
}

server {
    server_name www.$domain;
    $tls
    return 301 https://$domain\$request_uri;
}

server {
    listen 80;
    listen [::]:80;
    server_name $domain www.$domain;
    return 301 https://$domain\$request_uri;
}
END
[ "$had_link" = yes ] || ln -s "$site" "$link"

if ! nginx -t; then
  if [ "$had_site" = yes ]; then cp "$before" "$site"; else rm -f "$site"; fi
  [ "$had_link" = yes ] || rm -f "$link"
  rm -f "$before"
  stop "nginx did not accept the new site, so the old one is back."
fi
rm -f "$before"
systemctl reload nginx
echo "https://$domain now leads to the website and the API."
