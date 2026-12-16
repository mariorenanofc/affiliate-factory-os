# AI Collaboration & Handshake Log (Bastão de Revezamento) — Affiliate Factory OS

> **AVISO A QUALQUER IA / AGENTE (Antigravity, Claude, Cursor, Lovable, ChatGPT):**
> Este arquivo é o canal vivo de continuidade entre sessões e modelos neste repositório.
>
> ⚠️ **AO INICIAR SESSÃO:** Ler `AI_COLLABORATION.md` → `AGENTS.md` → `PROJECT_CONTEXT.md` → `PLANO_IMPLANTACAO.md` e verificar `.agents/README.md`.
> ⚠️ **AO CONCLUIR SESSÃO:** Validar `npx tsc --noEmit` (0 erros), testar `/api/health` e registrar o que foi entregue abaixo.

---

## 🔒 Travas Arquiteturais Congeladas (Intocáveis)

1. **Zero Any Policy:** `0` ocorrências de `any` ou `as any` em `apps/web-cockpit/src/`. Tudo tipado em `src/types/domain.ts`.
2. **12 Regras Canônicas do Negócio (`RN-01` a `RN-12`):** Centralizadas em `.agents/skills/affiliate-business-rules/SKILL.md` e `services/intelligence-api/app/services/business_rules.py`.
3. **Arquitetura Offline-First / Modo Híbrido:** O sistema nunca pode travar nem exigir chaves pagas para funcionar no Dia 1.
4. **Segurança do CPF (95% Automático + 5% Humano):** Proibido adicionar robôs piratas de upload forçado que violem termos da Shopee ou do Mercado Livre.
5. **Sanitização e Loaders:** Uso obrigatório de `urlSegura()`, `sanitizarTextoLivre()`, `<DotMatrixLoader />`, `<Skeleton className="shimmer-skeleton" />`, `.press-feedback`, `.hover-lift` e respeito a `prefers-reduced-motion`.

---

## 🚩 1. Estado Atual & Último Agente

- **Último Agente:** Antigravity (Google DeepMind)
- **Data/Hora:** 2026-12-02 19:25 BRT
- **Status de Tipos & Build:** `npx tsc --noEmit` 0 erros | Backend Python FastAPI (`:8000`) operacional | Cockpit Next.js 15 + Remotion (`:3000`) operacional com 200 OK.

---

## 📦 2. O que foi Entregue / Concluído nesta Rodada

1. **Instalação Completa do Ecossistema `.agents/skills/` (15 Skills Ativas):**
   - Importadas e catalogadas em `.agents/README.md` as skills de referência do ecossistema do Mário (`frontend-design`, `theme-factory`, `canvas-design`, `hyperframes`, `webapp-testing`, `agent-browser`, `grill-me`, `find-skills`, `pdf` e suíte `lgpd-*`);
   - Criada a skill proprietária de domínio `.agents/skills/affiliate-business-rules/SKILL.md` formalizando as regras `RN-01` a `RN-12`.
2. **Governança Documental Completa na Raiz:**
   - Criados e alinhados `CONTEXT.md`, `PROJECT_CONTEXT.md`, `AGENTS.md`, `AI_COLLABORATION.md`, `PLANO_IMPLANTACAO.md`, `AUDITORIA_SISTEMA.md`, `roadmap.md` e `README.md`.
3. **Motor Central de Regras de Negócio & Simulador Financeiro Realista (`business_rules.py`):**
   - Endpoints `/api/business-rules` e `/api/simulate-income` expondo as 12 regras oficiais e calculando faturamento real com taxa de conclusão de pedidos (`85%`), retenção de INSS Pessoa Física (`11%`), saque mínimo (`R$ 10,00`) e janela de pagamento (`dia 10`);
   - Sanitização backend de entradas livres e URLs.
4. **Redesign Editorial & Cognitivo Completo do Cockpit Web (`apps/web-cockpit`):**
   - Aplicadas rigorosamente a skill `frontend-design` e as 20 Leis de UX/Motion: tipografia `Plus Jakarta Sans` + `JetBrains Mono` (`tabular-nums`), Modo Claro Editorial de alta legibilidade por padrão + botão de **Modo Estúdio Escuro**, eliminação total de `any` (**Zero Any Policy**), utilitários `urlSegura()` e `sanitizarTextoLivre()`, `<DotMatrixLoader />` e `<Skeleton className="shimmer-skeleton" />`;
   - Interface reorganizada em **4 Estações Sequenciais Autoguiadas** em linguagem humana simples + Barra de Meta Diária de Constância (`goal-progress-sheen`).

---

## 🎯 3. Próxima Ação Imediata (Sugerida para a Próxima Sessão)

1. Testar o uso prático diário publicando os primeiros lotes reais na Shopee Vídeo e no Mercado Livre Clips.
2. Quando o usuário obtiver aprovação da `Shopee Affiliate Open API` (`AppId` e `AppSecret`) e `GEMINI_API_KEY`, conectar na Estação 4 e ativar cenários fotorealistas via `gemini-nano-banana-2.1`.
3. Evoluir Fase 3 do `PLANO_IMPLANTACAO.md`: Bot de aprovação rápida no Telegram + Webhook oficial da Meta Graph API para resposta automática nos comentários do Instagram Dark (`Comente QUERO`).
