# Migração da API FastAPI para a VM Hetzner (CPX12)

Guia completo para rodar `services/intelligence-api` junto ao `services/whatsapp-worker` na VM Hetzner (`Ubuntu 24.04`), com **zero custo adicional**, sem cold start e com rollback seguro no Render.

---

## 1. Unit systemd, módulo ASGI e limites de memória

- **Pasta da API no repo:** `services/intelligence-api`
- **Módulo ASGI exato:** `app.main:app` (rodando com `--workers 1 --host 127.0.0.1 --port 8000`)
- **Instalador:** `sudo bash /opt/affiliate-factory-os/services/intelligence-api/setup-api-hetzner.sh`
- **Proteção de memória (CPX12 2 GB RAM):**
  - `affiliate-factory-api.service`: `MemoryMax=800M` e `OOMScoreAdjust=200`
  - `whatsapp-worker.service`: `OOMScoreAdjust=-200` (garante que a API nunca derrube a sessão do WhatsApp).
- **Disco local:** ao contrário do Render, o disco da VM persiste. Banco fica no **Neon (PostgreSQL)**, vídeos pesados no **Google Drive** (via Media Worker no Cloud Run) e Stories/assets locais em `services/intelligence-api/media`.

---

## 2. Variáveis de ambiente da API (`services/intelligence-api/.env`)

| Variável | Para que serve | Muda na VM? |
|---|---|---|
| `DATABASE_URL` | String PostgreSQL do Neon (`-pooler`) | Não (copiar do Render) |
| `MCP_ACCESS_TOKEN` | Token admin (painel, extensão, ponte, MCP) | Não (copiar do Render) |
| `GEMINI_API_KEY` | Chave Gemini fallback | Não (copiar do Render) |
| `MEDIA_WORKER_URL` | URL do Media Worker no Cloud Run | Não (copiar do Render) |
| `MEDIA_WORKER_SECRET` | Segredo compartilhado com o Media Worker | Não (copiar do Render) |
| `WA_WORKER_URL` | Endereço do `whatsapp-worker` | **SIM → `http://127.0.0.1:8090`** |
| `WA_WORKER_SECRET` | Segredo do `whatsapp-worker` | Igual ao `.env` do worker na VM |
| `SCHEDULER_ENABLED` | Liga/desliga o loop de fila/Piloto Automático | **`false` no teste em paralelo → `true` no corte** |
| `ALLOWED_ORIGINS` | Domínios permitidos no CORS | `https://affiliatefactory.vercel.app,http://localhost:3000` |
| `PORT` | Porta local atrás do Caddy | `8000` |

---

## 3. Trava anti-duplicação do scheduler (`SCHEDULER_ENABLED`)

- Quando `SCHEDULER_ENABLED=false`, a API **não** inicia `_automation_scheduler_loop()` e recusa `POST /api/dispatch-groups/auto-fill` com `503`.
- A fila já possui `claim` atômico + `idempotency_key` no Neon, mas **nunca** deixe Render e VM com o scheduler ligado ao mesmo tempo:
  1. **Teste em paralelo:** VM com `SCHEDULER_ENABLED=false` (Render continua com `true` e o `whatsapp-worker` continua apontando para o Render).
  2. **No corte:** suspenda o Render (ou sete `SCHEDULER_ENABLED=false` lá) **antes** de mudar `SCHEDULER_ENABLED=true` na VM e apontar `API_BASE=http://127.0.0.1:8000` no `.env` do `whatsapp-worker`.

---

## 4. Arquivos gerados pela API e Backup diário

- Stories PNG (`story_*.png`) e mídias locais ficam em `services/intelligence-api/media` (persistente na VM).
- O script `/usr/local/bin/backup-whatsapp-worker.sh` (cron diário `03:15 UTC`, retenção de 7 dias em `/var/backups/whatsapp-worker/`) inclui:
  - `services/whatsapp-worker/session_data` e `.env`
  - `services/intelligence-api/.env`
  - `services/intelligence-api/media`

---

## 5. Onde a URL do Render está fixa (atualizar no corte)

1. **Painel Vercel:** Environment Variable `NEXT_PUBLIC_API_URL` (e `NEXT_API_URL` se usada) → `https://api.62.238.116.186.sslip.io` + Redeploy.
2. **Fallback no painel:** `apps/web-cockpit/src/app/oferta/[id]/page.tsx` (linha 21).
3. **Extensão Chrome:** `apps/chrome-extension/popup.js` (`const API = ...`) — `manifest.json` já inclui `https://api.62.238.116.186.sslip.io/*` em `host_permissions`.
4. **Scripts / Ponte / Android (.exe):**
   - `scripts/agent_bridge.py` (ou `AFFILIATE_API_URL` no ambiente)
   - `scripts/android_draft_bridge.py` (`AFFILIATE_API_URL`)
   - `services/whatsapp-worker/.env` (`API_BASE=http://127.0.0.1:8000`)
5. **Keep-alive do Render:** `.github/workflows/keep-alive.yml` (pode ser desativado após suspender o Render).

---

## 6. Health, CORS e Segurança pós-corte

- `GET https://api.62.238.116.186.sslip.io/health` retorna `status: "online"` e `scheduler_enabled`.
- CORS já libera `https://affiliatefactory.vercel.app` via `ALLOWED_ORIGINS` e `allow_origin_regex`.
- Rotas internas/de escrita retornam `401/403` sem `X-MCP-Token` (fail-closed).
