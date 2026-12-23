#!/usr/bin/env bash
set -euo pipefail

# Instalador 1-comando para Ubuntu 24.04 (Hetzner CX22)
# Configura: Node 22 + whatsapp-worker (systemd em 127.0.0.1:8090) + Caddy HTTPS (<IP>.sslip.io) + Firewall + Backup diario

if [ "$(id -u)" -ne 0 ]; then
  echo "Execute como root (sudo bash setup-hetzner.sh)"
  exit 1
fi

APP_DIR="/opt/affiliate-factory-os"
WORKER_DIR="${APP_DIR}/services/whatsapp-worker"
BACKUP_DIR="/var/backups/whatsapp-worker"

echo "==> 1/6 Atualizando pacotes e instalando Node 22 + Caddy + UFW..."
apt-get update -y
apt-get install -y curl git ufw debian-keyring debian-archive-keyring apt-transport-https

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if ! command -v caddy >/dev/null 2>&1; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  apt-get update -y
  apt-get install -y caddy
fi

echo "==> 2/6 Clonando/atualizando repositorio..."
if [ -d "${APP_DIR}/.git" ]; then
  git -C "${APP_DIR}" pull --ff-only
else
  git clone https://github.com/mariorenanofc/affiliate-factory-os.git "${APP_DIR}"
fi

cd "${WORKER_DIR}"
npm install --omit=dev

echo "==> 3/6 Configurando .env seguro..."
if [ ! -f "${WORKER_DIR}/.env" ]; then
  WA_SECRET="${WA_WORKER_SECRET:-$(openssl rand -hex 24)}"
  MEDIA_SECRET="${MEDIA_WORKER_SECRET:-}"
  if [ -z "${MEDIA_SECRET}" ]; then
    read -r -p "Cole o MEDIA_WORKER_SECRET (ou deixe vazio se nao usar midia protegida): " MEDIA_SECRET
  fi
  cat > "${WORKER_DIR}/.env" <<EOF
PORT=8090
API_BASE=http://127.0.0.1:8000
MEDIA_WORKER_BASE=https://affiliate-factory-media-worker-e7rcg65r5q-uc.a.run.app
MEDIA_WORKER_SECRET=${MEDIA_SECRET}
WA_WORKER_SECRET=${WA_SECRET}
SESSION_DIR=${WORKER_DIR}/session_data
EOF
  chmod 600 "${WORKER_DIR}/.env"
fi

echo "==> 4/6 Configurando servico systemd (whatsapp-worker)..."
cat > /etc/systemd/system/whatsapp-worker.service <<EOF
[Unit]
Description=Affiliate Factory WhatsApp Worker (Baileys)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${WORKER_DIR}
EnvironmentFile=${WORKER_DIR}/.env
ExecStart=/usr/bin/node ${WORKER_DIR}/index.js
Restart=always
RestartSec=10
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now whatsapp-worker

echo "==> 5/6 Configurando HTTPS automatico com Caddy (<IP>.sslip.io) e UFW..."
PUBLIC_IP="$(curl -fsS https://api.ipify.org)"
WA_DOMAIN="${WA_DOMAIN:-${PUBLIC_IP}.sslip.io}"

cat > /etc/caddy/Caddyfile <<EOF
${WA_DOMAIN} {
    reverse_proxy 127.0.0.1:8090
}
EOF

systemctl enable --now caddy
systemctl reload caddy

ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw deny 8090/tcp || true
ufw --force enable

echo "==> 6/6 Configurando backup diario da sessao em ${BACKUP_DIR}..."
mkdir -p "${BACKUP_DIR}"
cat > /usr/local/bin/backup-whatsapp-worker.sh <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
STAMP="$(date -u +%Y%m%d-%H%M%S)"
mkdir -p /var/backups/whatsapp-worker
tar -czf "/var/backups/whatsapp-worker/wa-session-${STAMP}.tar.gz" \
  -C /opt/affiliate-factory-os/services/whatsapp-worker session_data .env 2>/dev/null || true
ls -1t /var/backups/whatsapp-worker/wa-session-*.tar.gz 2>/dev/null | tail -n +8 | xargs -r rm -f
EOF
chmod +x /usr/local/bin/backup-whatsapp-worker.sh

cat > /etc/cron.d/whatsapp-worker-backup <<EOF
15 3 * * * root /usr/local/bin/backup-whatsapp-worker.sh
EOF

WA_SECRET_PRINT="$(grep '^WA_WORKER_SECRET=' "${WORKER_DIR}/.env" | cut -d= -f2-)"
echo ""
echo "================================================================"
echo "WhatsApp Worker instalado com HTTPS na Hetzner!"
echo "Adicione no .env da API (services/intelligence-api/.env):"
echo "  WA_WORKER_URL=http://127.0.0.1:8090"
echo "  WA_WORKER_SECRET=${WA_SECRET_PRINT}"
echo "================================================================"
