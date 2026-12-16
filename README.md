# Affiliate Factory OS 🚀

Ecossistema Semiautônomo de Inteligência Sazonal, Compliance Legal e Produção de Vídeos Verticais (9:16) para **Shopee Afiliados (Shopee Vídeo)**, **Mercado Livre Afiliados (Clips)** e **Páginas Dark (Instagram Reels / TikTok)**.

## Como Iniciar o Ecossistema

Na raiz do projeto (`affiliate-factory-os`), execute:

```powershell
npm run dev
```

Ou em dois terminais separados:
1. **Motor Python (Porta 8000):** `npm run dev:api`
2. **Cockpit Web Next.js + Remotion (Porta 3000):** `npm run dev:web`

Acesse no navegador: **http://localhost:3000**

## Arquitetura do Monorepo

- `services/intelligence-api`: Microserviço Python (FastAPI + SQLite) contendo:
  - **Agente Conselheiro Sazonal** (`app/services/seasonal_calendar.py` & `gemini_brain.py`): Antecipação preditiva de 35 dias + integração `gemini-4-hydrogen`.
  - **Radar Legal Aberto** (`app/services/trends_radar.py`): RSS Google Trends Brasil, API Oficial de Tendências do Mercado Livre (`/sites/MLB/trends/search`), API Oficial GraphQL da Shopee Afiliados (`SHA256`) e Velocidade Viral YouTube.
  - **Guardião de Compliance** (`app/services/compliance_engine.py`): Proteção contra categorias bloqueadas, prevenção de falso-positivo de nudez (modo Flat-Lay) e sanitização automática de roteiro para aprovação simultânea no Shopee Vídeo e Mercado Livre Clips.
  - **Fábrica de Mídia Local** (`app/services/media_pipeline.py`): Isolamento 100% fiel do produto (`rembg` / Flood-Fill), voz neural PT-BR gratuita (`edge-tts`), legendas dinâmicas na *Safe Zone* e renderização `.mp4` 1080x1920 via `FFmpeg`.
- `apps/web-cockpit`: Aplicação Next.js 15 + TypeScript + Tailwind + **Remotion** (`@remotion/player` e `@remotion/cli`).
