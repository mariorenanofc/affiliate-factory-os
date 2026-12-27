#!/usr/bin/env bash
set -euo pipefail

# Instala o timer systemd de auto-update seguro da affiliate-factory-api (a cada 10 min).
# Uso (rodar uma vez na VM Hetzner como root):
#   sudo bash /opt/affiliate-factory-os/services/intelligence-api/install-auto-update.sh

if [ "$(id -u)" -ne 0 ]; then
  echo "Execute como root (sudo bash install-auto-update.sh)"
  exit 1
fi

APP_DIR="/opt/affiliate-factory-os"
SCRIPT_PATH="${APP_DIR}/services/intelligence-api/auto-update-api.sh"
chmod +x "${SCRIPT_PATH}"
git config --global --add safe.directory "${APP_DIR}" 2>/dev/null || true

cat > /etc/systemd/system/affiliate-factory-api-autoupdate.service <<EOF
[Unit]
Description=Affiliate Factory API Safe Auto-Update (with Rollback)
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/bin/env bash ${SCRIPT_PATH}
StandardOutput=journal
StandardError=journal
EOF

cat > /etc/systemd/system/affiliate-factory-api-autoupdate.timer <<EOF
[Unit]
Description=Check Affiliate Factory API updates every 10 minutes

[Timer]
OnBootSec=3min
OnUnitActiveSec=10min
Persistent=true
Unit=affiliate-factory-api-autoupdate.service

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl enable --now affiliate-factory-api-autoupdate.timer

echo "Auto-update seguro instalado! Status do timer:"
systemctl status affiliate-factory-api-autoupdate.timer --no-pager || true
echo ""
echo "Para testar rollback simulado agora:"
echo "  sudo bash ${SCRIPT_PATH} --simulate-broken"
