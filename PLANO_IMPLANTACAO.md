# Plano de Implantação — Affiliate Factory OS

Fonte única do planejamento estratégico e técnico do ecossistema. **Toda IA que atuar neste repositório deve ler este arquivo antes de propor ou executar mudanças estruturais.**

---

## 1. Benchmark de Mercado (Por que este sistema existe)

| Critério | Ferramentas Comuns / "Gurus" (Vídeo 1 e 2) | Affiliate Factory OS (Nosso Sistema) |
| :--- | :--- | :--- |
| **Custo Mensal** | R\$ 97 a R\$ 197/mês em wrappers fechados + cursos | R\$ 0 de mensalidade fixa (Open-Source local + APIs diretas sob demanda) |
| **Escolha de Produto** | Manual, olhando tela por tela no celular | Algoritmo **Score Oceano Azul (0–99)** + Previsão Sazonal $T+35$ dias |
| **Risco de "Produto Irrelevante"** | Alto (IA comum redesenha o produto e inventa detalhes) | Zero alucinação no produto: recorte 100% fiel da foto real + cenário ao redor |
| **Compatibilidade Multicanal** | Vídeos reprovados no ML Clips por falarem preço/promoção | **Roteiro Único Multicanal** (1 MP4 = Shopee Vídeo + ML Clips + Instagram Dark) |
| **Segurança do CPF** | Scripts piratas de browser que geram shadowban/banimento | **95% Automático + 5% Revisão Humana Segura** e Guardião ANVISA/CONAR |
| **Clareza Financeira** | Prints brutos sem explicar pendentes ou descontos | Simulador transparente (considera 85% concluídos + 11% INSS PF + pagamento dia 10) |

---

## 2. Regras Inegociáveis do Sistema

1. Cumprimento integral das **12 Regras Canônicas (`RN-01` a `RN-12`)** definidas em `.agents/skills/affiliate-business-rules/SKILL.md`.
2. **Zero Any Policy** em TypeScript (`0` ocorrências de `any` ou `as any`).
3. **Offline-First / Modo Híbrido:** Funcionar integralmente desde o primeiro minuto mesmo sem chaves externas configuradas.
4. **UX Cognitiva & Clareza:** Interface compreensível em segundos por qualquer pessoa, guiada em 4 estações, com `DotMatrixLoader`, `Skeleton`, física tátil e respeito a `prefers-reduced-motion`.
5. **Segurança & Sanitização:** `urlSegura()` em todos os links externos, `sanitizarTextoLivre()` em entradas do usuário e mascaramento de segredos na API.

---

## 3. Fases de Implantação

### Fase 1 — Fundação, Inteligência Sazonal & Fábrica Local 9:16 _(Concluída)_
- [x] Estudo crítico das referências reais de faturamento (Shopee Vídeo, Cookie 7 dias, ML Clips e Páginas Dark). (2026-12-02)
- [x] Banco SQLite multi-nicho e multi-CPF com aplicação automática da Regra 80/20 de Vitrine. (2026-12-02)
- [x] Agente Conselheiro Sazonal (12 meses + janela preditiva $T+35$ dias) + Radar Legal Aberto (Google Trends BR RSS, ML Trends API, Shopee GraphQL SHA256, YouTube Data API v3). (2026-12-02)
- [x] Motor de Compliance Legal (bloqueio de encapsulados/ilegais, modo Flat-Lay automático para moda praia/íntima e sanitização de roteiro para ML Clips). (2026-12-02)
- [x] Pipeline de Vídeo Vertical 9:16 (`1080×1920`, $\ge 11,5\text{s}$, voz neural `edge-tts` PT-BR gratuita, legendas na Safe-Zone via `FFmpeg` + preview interativo em React com **Remotion**). (2026-12-02)

### Fase 2 — Governança Multi-Agente, Regras de Negócio & Redesign Guiado _(Concluída)_
- [x] Instalação das 15 skills em `.agents/skills/` (incluindo `frontend-design`, `theme-factory`, `hyperframes`, `grill-me`, `webapp-testing`, `lgpd-*` e `affiliate-business-rules`). (2026-12-02)
- [x] Documentação viva completa (`CONTEXT.md`, `PROJECT_CONTEXT.md`, `AGENTS.md`, `AI_COLLABORATION.md`, `PLANO_IMPLANTACAO.md`, `AUDITORIA_SISTEMA.md`, `roadmap.md`). (2026-12-02)
- [x] Motor Central `business_rules.py` + Simulador Realista de Renda Líquida (INSS PF 11%, taxa de conclusão, saque mínimo R\$ 10 e pagamento dia 10). (2026-12-02)
- [x] Refatoração completa do Cockpit Web seguindo `frontend-design` e as 20 Leis de UX: Zero Any, Modo Claro Editorial + Modo Estúdio Escuro, `DotMatrixLoader`, barra de Meta Diária de Constância e jornada guiada em 4 estações claras. (2026-12-02)

### Fase 3 — Distribuição Assistida & Automação Oficial de Redes _(Próxima Fase)_
- [ ] Bot do Telegram integrado para receber o pacote diário no celular (MP4 + copy pronta em 1 toque).
- [ ] Integração oficial **Meta Graph API** para publicação agendada de Reels na página Dark + resposta automática de link no Direct ao comentar palavra-chave (`QUERO`).
- [ ] Importação automática de relatório CSV/API de conversões da Shopee por `sub_id` para retroalimentar o Score Oceano Azul com dados reais de vendas da conta.
