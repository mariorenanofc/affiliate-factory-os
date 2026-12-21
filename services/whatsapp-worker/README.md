# Affiliate Factory OS — WhatsApp Server Worker (Fase 3)

Serviço isolado em Node.js (`@whiskeysockets/baileys`) para envio automático no grupo próprio do dono sem precisar manter o PC ou Chrome abertos.

> **Aviso de risco (AGENTS.md):** Esta é uma automação não oficial. O risco de restrição/banimento do número é mitigado pelas travas obrigatórias (janela 08h–22h BRT, intervalo ≥ 45 min, limite diário, aquecimento gradual, variação de copy e claim atômico), mas **não eliminado**. Use **exclusivamente um número WhatsApp Business dedicado** (nunca seu número pessoal) e mantenha um número administrador reserva no grupo.

## Hospedagem Always-On & Custos Reais

> **Não** rode sessão persistente do WhatsApp no Render Free nem no Cloud Run (eles hibernam e apagam disco efêmero, derrubando a sessão).

1. **Opção Zero Custo (Recomendada): Oracle Cloud Always Free (VM ARM Ampere A1)**
   - **Custo:** **R$ 0/mês** para sempre (até 4 OCPUs ARM, 24 GB RAM, 200 GB disco persistente).
   - **Nota:** Em horários de pico na região São Paulo (`sa-saopaulo-1`), a criação de VM ARM gratuita pode acusar *"Out of host capacity"*; tente `us-ashburn-1` / `us-phoenix-1` ou use a opção paga mínima abaixo.
2. **Opção Paga Mais Barata (caso Oracle esteja sem capacidade):**
   - **Hetzner CX22 (~€ 3,79/mês ≈ R$ 22–25/mês)** ou **Contabo / RackNerd (~US$ 4–5/mês)**: VM Linux 24h com volume persistente.

## Como configurar em 5 minutos

```bash
cd services/whatsapp-worker
npm install
```

Crie as variáveis de ambiente (ou exporte antes de rodar):

```bash
export PORT=8090
export API_BASE="https://affiliate-factory-api.onrender.com"
export MEDIA_WORKER_BASE="https://affiliate-factory-media-worker-e7rcg65r5q-uc.a.run.app"
export MEDIA_WORKER_SECRET="SEU_SEGREDO_COMPARTILHADO"
export WA_WORKER_SECRET="SEU_SEGREDO_COMPARTILHADO"
export SESSION_DIR="./session_data"
npm start
```

No **Render (`affiliate-factory-api` → Environment)**, adicione:
- `WA_WORKER_URL=http://SEU_IP_OU_DOMINIO:8090`
- `WA_WORKER_SECRET=SEU_SEGREDO_COMPARTILHADO`

## Como pausar tudo e o que fazer se cair
- **Pausar na hora:** Clique em **"Pausar Tudo (Kill Switch)"** na aba *Agendar & Piloto → Grupos de Disparo*. O worker para de consumir a fila em menos de 1 minuto.
- **Se a instância cair:** O worker reconecta automaticamente com backoff exponencial. Se ficar > 15 min offline, o painel exibe alerta vermelho. Enquanto isso, a **Extensão Chrome v1.4.1** continua funcionando como fallback manual sem risco de duplicar (o claim atômico no backend garante um único enviador).
