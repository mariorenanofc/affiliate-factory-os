#!/usr/bin/env bash
set -euo pipefail

# Auto-update seguro da API FastAPI na VM Hetzner com rollback automatico.
# - Nunca reinicia o whatsapp-worker automaticamente.
# - Usa flock para evitar execucao paralela.
# - Respeita kill switch (auto_update_paused) e janela critica (status='sending').
# - Verifica /health local e publico por ate 120s; se falhar, faz rollback automatico.

APP_DIR="${APP_DIR:-/opt/affiliate-factory-os}"
API_DIR="${APP_DIR}/services/intelligence-api"
ENV_FILE="${API_DIR}/.env"
LOCK_FILE="${LOCK_FILE:-/tmp/affiliate-factory-api-autoupdate.lock}"
LOG_FILE="${LOG_FILE:-/var/log/affiliate-factory-autoupdate.jsonl}"
LOCAL_HEALTH_URL="${LOCAL_HEALTH_URL:-http://127.0.0.1:8000/health}"
PUBLIC_HEALTH_URL="${PUBLIC_HEALTH_URL:-https://api.mariorenanofc.com.br/health}"
HEALTH_TIMEOUT_SEC="${HEALTH_TIMEOUT_SEC:-120}"
SIMULATE_BROKEN=0

if [ "${1:-}" = "--simulate-broken" ] || [ "${AUTO_UPDATE_SIMULATE_BROKEN:-0}" = "1" ]; then
  SIMULATE_BROKEN=1
fi

exec 9>"${LOCK_FILE}"
if ! flock -n 9; then
  echo "[auto-update] Outra execucao ja esta em andamento; saindo."
  exit 0
fi

START_TS="$(date +%s)"
MCP_TOKEN=""
if [ -f "${ENV_FILE}" ]; then
  MCP_TOKEN="$(grep -E '^MCP_ACCESS_TOKEN=' "${ENV_FILE}" | head -n1 | cut -d'=' -f2- | tr -d '"' | tr -d "'" | xargs || true)"
fi

_api_get() {
  local path="$1"
  if [ -n "${MCP_TOKEN}" ]; then
    curl -fsS --max-time 8 -H "X-MCP-Token: ${MCP_TOKEN}" "http://127.0.0.1:8000${path}" 2>/dev/null || true
  else
    curl -fsS --max-time 8 "http://127.0.0.1:8000${path}" 2>/dev/null || true
  fi
}

_record_event() {
  local outcome="$1"
  local prev_sha="$2"
  local target_sha="$3"
  local reason="$4"
  local local_ok="$5"
  local public_ok="$6"
  local dur=$(( $(date +%s) - START_TS ))
  local ts_utc
  ts_utc="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  local payload
  payload="$(python3 -c '
import json, sys
print(json.dumps({
    "timestamp_utc": sys.argv[1],
    "outcome": sys.argv[2],
    "prev_commit": sys.argv[3],
    "target_commit": sys.argv[4],
    "reason": sys.argv[5],
    "local_health_ok": sys.argv[6] == "1",
    "public_health_ok": sys.argv[7] == "1",
    "duration_s": int(sys.argv[8]),
}, ensure_ascii=False))
' "${ts_utc}" "${outcome}" "${prev_sha}" "${target_sha}" "${reason}" "${local_ok}" "${public_ok}" "${dur}")"

  mkdir -p "$(dirname "${LOG_FILE}")" 2>/dev/null || true
  echo "${payload}" >> "${LOG_FILE}" 2>/dev/null || true
  echo "[auto-update] ${payload}"

  if [ -n "${MCP_TOKEN}" ]; then
    curl -fsS --max-time 10 -X POST \
      -H "Content-Type: application/json" \
      -H "X-MCP-Token: ${MCP_TOKEN}" \
      -d "${payload}" \
      "http://127.0.0.1:8000/api/system/auto-update/report" >/dev/null 2>&1 || true
  fi
}

_wait_for_health() {
  local deadline=$(( $(date +%s) + HEALTH_TIMEOUT_SEC ))
  local l_ok=0
  local p_ok=0
  while [ "$(date +%s)" -le "${deadline}" ]; do
    l_ok=0
    p_ok=0
    if curl -fsS --max-time 5 "${LOCAL_HEALTH_URL}" | grep -q '"online"'; then
      l_ok=1
    fi
    if [ "${l_ok}" = "1" ]; then
      if [ -z "${PUBLIC_HEALTH_URL}" ] || curl -fsS --max-time 8 "${PUBLIC_HEALTH_URL}" | grep -q '"online"'; then
        p_ok=1
      fi
    fi
    if [ "${l_ok}" = "1" ] && [ "${p_ok}" = "1" ]; then
      echo "1 1"
      return 0
    fi
    sleep 5
  done
  echo "${l_ok} ${p_ok}"
  return 1
}

PREV_COMMIT="$(git -C "${APP_DIR}" rev-parse --short HEAD 2>/dev/null || echo 'unknown')"

# 1. Verifica kill switch e janela critica antes de mexer na API
STATUS_JSON="$(_api_get "/api/system/auto-update/status")"
if [ -n "${STATUS_JSON}" ]; then
  CHECK_RES="$(python3 -c '
import json, sys
try:
    d = json.loads(sys.argv[1])
    if d.get("paused"):
        print("PAUSED")
    elif int(d.get("sending_count") or 0) > 0:
        print("DEFERRED")
    else:
        print("OK")
except Exception:
    print("OK")
' "${STATUS_JSON}")"
  if [ "${CHECK_RES}" = "PAUSED" ]; then
    echo "[auto-update] Pausado via kill switch (auto_update_paused=1)."
    exit 0
  fi
  if [ "${CHECK_RES}" = "DEFERRED" ]; then
    _record_event "deferred" "${PREV_COMMIT}" "${PREV_COMMIT}" "Atualizacao adiada: disparo WhatsApp em andamento (status=sending)." "1" "1"
    exit 0
  fi
fi

# 2. Modo simulacao de rollback (para teste controlado de aceite)
if [ "${SIMULATE_BROKEN}" = "1" ]; then
  echo "[auto-update] Modo --simulate-broken ativo: simulando falha de health e rollback para ${PREV_COMMIT}..."
  git -C "${APP_DIR}" reset --hard "${PREV_COMMIT}" >/dev/null 2>&1 || true
  systemctl restart affiliate-factory-api
  read -r L_OK P_OK <<< "$(_wait_for_health || true)"
  _record_event "rolled_back" "${PREV_COMMIT}" "${PREV_COMMIT}-sim" "Teste simulado de rollback: health falhou, revertido para ${PREV_COMMIT}." "${L_OK:-0}" "${P_OK:-0}"
  exit 0
fi

# 3. Busca commits novos em origin/main
git -C "${APP_DIR}" fetch origin main --quiet
TARGET_COMMIT="$(git -C "${APP_DIR}" rev-parse --short origin/main)"
FULL_PREV="$(git -C "${APP_DIR}" rev-parse HEAD)"
FULL_TARGET="$(git -C "${APP_DIR}" rev-parse origin/main)"

if [ "${FULL_PREV}" = "${FULL_TARGET}" ]; then
  echo "[auto-update] Ja atualizado em ${PREV_COMMIT}."
  exit 0
fi

echo "[auto-update] Novo commit detectado: ${PREV_COMMIT} -> ${TARGET_COMMIT}. Aplicando..."

REQ_CHANGED=0
if ! git -C "${APP_DIR}" diff --quiet "${FULL_PREV}" "${FULL_TARGET}" -- services/intelligence-api/requirements.txt; then
  REQ_CHANGED=1
fi

if ! git -C "${APP_DIR}" pull --ff-only origin main; then
  git -C "${APP_DIR}" reset --hard "${FULL_PREV}" >/dev/null 2>&1 || true
  _record_event "rolled_back" "${PREV_COMMIT}" "${TARGET_COMMIT}" "git pull --ff-only falhou; mantido em ${PREV_COMMIT}." "1" "1"
  exit 1
fi

if [ "${REQ_CHANGED}" = "1" ] && [ -x "${API_DIR}/.venv/bin/pip" ]; then
  if ! "${API_DIR}/.venv/bin/pip" install --no-cache-dir -r "${API_DIR}/requirements.txt"; then
    git -C "${APP_DIR}" reset --hard "${FULL_PREV}" >/dev/null 2>&1 || true
    _record_event "rolled_back" "${PREV_COMMIT}" "${TARGET_COMMIT}" "pip install falhou; revertido para ${PREV_COMMIT}." "1" "1"
    exit 1
  fi
fi

# Reinicia SOMENTE affiliate-factory-api (NUNCA whatsapp-worker)
systemctl restart affiliate-factory-api

if read -r L_OK P_OK <<< "$(_wait_for_health)"; then
  _record_event "updated" "${PREV_COMMIT}" "${TARGET_COMMIT}" "Atualizado com sucesso para ${TARGET_COMMIT} (/health local e publico OK)." "${L_OK}" "${P_OK}"
  exit 0
fi

echo "[auto-update] FALHA no /health apos ${TARGET_COMMIT}! Executando rollback automatico para ${PREV_COMMIT}..."
git -C "${APP_DIR}" reset --hard "${FULL_PREV}"
if [ "${REQ_CHANGED}" = "1" ] && [ -x "${API_DIR}/.venv/bin/pip" ]; then
  "${API_DIR}/.venv/bin/pip" install --no-cache-dir -r "${API_DIR}/requirements.txt" >/dev/null 2>&1 || true
fi
systemctl restart affiliate-factory-api
read -r RL_OK RP_OK <<< "$(_wait_for_health || true)"
_record_event "rolled_back" "${PREV_COMMIT}" "${TARGET_COMMIT}" "Health falhou em ate ${HEALTH_TIMEOUT_SEC}s no commit ${TARGET_COMMIT}; rollback automatico para ${PREV_COMMIT}." "${RL_OK:-0}" "${RP_OK:-0}"
exit 1
