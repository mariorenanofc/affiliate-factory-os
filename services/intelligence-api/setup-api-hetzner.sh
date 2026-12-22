#!/usr/bin/env bash
set -euo pipefail

# Instalador da API FastAPI (intelligence-api) na mesma VM Hetzner do whatsapp-worker
# - venv Python + uvicorn (1 worker, 127.0.0.1:8000)
# - systemd com MemoryMax=800M e OOMScoreAdjust=200 (protege whatsapp-worker com OOMScoreAdjust=-200)
# - Caddy HTTPS em api.<IP>.sslip.io
# - Backup diario estendido (whatsapp session + API .env + media/)

if [ "$(id -u)" -ne 0 ]; then
  echo "Execute como root (sudo bash setup-api-hetzner.sh)"
  exit 1
fi

APP_DIR="/opt/affiliate-factory-os"
API_DIR="${APP_DIR}/services/intelligence-api"
WA_DIR="${APP_DIR}/services/whatsapp-worker"
BACKUP_DIR="/var/backups/whatsapp-worker"

echo "==> 1/5 Atualizando repositorio e instalando Python 3 venv..."
apt-get update -y
apt-get install -y python3 python3-venv python3-pip ffmpeg fonts-dejavu-core
git -C "${APP_DIR}" pull --ff-only

echo "==> 2/5 Criando venv e instalando dependencias da API..."
cd "${API_DIR}"
python3 -m venv .venv
.venv/bin/pip install --upgrade pip
.venv/bin/pip install --no-cache-dir -r requirements.txt
mkdir -p "${API_DIR}/media"

echo "==> 3/5 Preparando .env da API (com SCHEDULER_ENABLED=false para teste seguro)..."
if [ ! -f "${API_DIR}/.env" ]; then
  cat > "${API_DIR}/.env" <<'EOF'
PORT=8000
SCHEDULER_ENABLED=false
WA_WORKER_URL=http://127.0.0.1:8090
WA_WORKER_SECRET=PREENCHA_IGUAL_AO_WHATSAPP_WORKER
DATABASE_URL=PREENCHA_COM_NEON_POOLER_URL
MCP_ACCESS_TOKEN=PREENCHA_COM_TOKEN_ADMIN_DO_RENDER
GEMINI_API_KEY=PREENCHA_COM_CHAVE_GEMINI
MEDIA_WORKER_URL=https://affiliate-factory-media-worker-e7rcg65r5q-uc.a.run.app
MEDIA_WORKER_SECRET=PREENCHA_IGUAL_AO_CLOUD_RUN
ALLOWED_ORIGINS=https://affiliatefactory.vercel.app,http://localhost:3000
EOF
  chmod 600 "${API_DIR}/.env"
  echo "AVISO: Edite ${API_DIR}/.env com os segredos reais antes de iniciar o servico!"
fi

echo "==> 4/5 Configurando systemd (API MemoryMax=800M + OOMScoreAdjust=200)..."
cat > /etc/systemd/system/affiliate-factory-api.service <<EOF
[Unit]
Description=Affiliate Factory Intelligence API (FastAPI)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${API_DIR}
EnvironmentFile=${API_DIR}/.env
ExecStart=${API_DIR}/.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000 --workers 1
Restart=always
RestartSec=5
MemoryMax=800M
OOMScoreAdjust=200

[Install]
WantedBy=multi-user.target
EOF

# Protege a sessao do whatsapp-worker contra OOM killer
if [ -f /etc/systemd/system/whatsapp-worker.service ] && ! grep -q "OOMScoreAdjust=" /etc/systemd/system/whatsapp-worker.service; then
  sed -i '/\[Service\]/a OOMScoreAdjust=-200' /etc/systemd/system/whatsapp-worker.service
fi

systemctl daemon-reload
systemctl enable affiliate-factory-api
if ! grep -q "PREENCHA_" "${API_DIR}/.env"; then
  systemctl restart affiliate-factory-api
  systemctl restart whatsapp-worker || true
fi

echo "==> 5/5 Configurando Caddy HTTPS (api.<IP>.sslip.io) e backup diario estendido..."
PUBLIC_IP="$(curl -fsS https://api.ipify.org)"
API_DOMAIN="api.${PUBLIC_IP}.sslip.io"
if ! grep -q "${API_DOMAIN}" /etc/caddy/Caddyfile 2>/dev/null; then
  cat >> /etc/caddy/Caddyfile <<EOF

${API_DOMAIN} {
    reverse_proxy 127.0.0.1:8000
}
EOF
  systemctl reload caddy
fi

cat > /usr/local/bin/backup-whatsapp-worker.sh <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
STAMP="$(date -u +%Y%m%d-%H%M%S)"
mkdir -p /var/backups/whatsapp-worker
tar -czf "/var/backups/whatsapp-worker/af-backup-${STAMP}.tar.gz" \
  -C /opt/affiliate-factory-os \
  services/whatsapp-worker/session_data \
  services/whatsapp-worker/.env \
  services/intelligence-api/.env \
  services/intelligence-api/media 2>/dev/null || true
ls -1t /var/backups/whatsapp-worker/af-backup-*.tar.gz 2>/dev/null | tail -n +8 | xargs -r rm -f
EOF
chmod +x /usr/local/bin/backup-whatsapp-worker.sh

echo ""
echo "================================================================"
echo "API preparada na Hetzner!"
echo "Host HTTPS da API: https://${API_DOMAIN}"
echo "Proximos passos:"
echo "  1. Preencha ${API_DIR}/.env (copie os valores do Render)"
echo "  2. sudo systemctl restart affiliate-factory-api"
echo "  3. Teste paralelo: curl -fsS https://${API_DOMAIN}/health"
echo "     (deve retornar scheduler_enabled: false)"
echo "================================================================"
