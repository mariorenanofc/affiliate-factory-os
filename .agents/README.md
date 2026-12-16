# Catálogo Central de Customizações & Skills Multi-Agente — Affiliate Factory OS

Este diretório (`.agents/`) concentra a base unificada de **Agent Skills, Regras de Domínio e Runbooks Especializados** do ecossistema **Affiliate Factory OS**, compatível com **Antigravity, Claude Code, Cursor, Lovable, Codex e Gemini CLI**.

---

## 🏗️ 1. Arquitetura do Diretório

```text
.agents/
├── README.md                        # Este catálogo e protocolo universal de ativação
└── skills/
    ├── affiliate-business-rules/    # ⭐ Regras canônicas RN-01 a RN-12 (Shopee, ML Clips, Cookie 7d, INSS)
    ├── frontend-design/             # Direção estética editorial, corte de clichês IA e escrita clara
    ├── theme-factory/               # Curadoria de paletas, contrastes e tokens tipográficos
    ├── canvas-design/               # Peças visuais estáticas, capas e selos promocionais
    ├── hyperframes/                 # Renderização determinística de vídeos MP4 via código web
    ├── webapp-testing/              # Validação automatizada de UI, screenshots e fluxos com Playwright
    ├── agent-browser/               # Navegação e inspeção rápida via árvore de acessibilidade CDP
    ├── grill-me/                    # Sabatina técnica pré-código em 5 pilares (Matt Pocock)
    ├── find-skills/                 # Descoberta de novas skills abertas no ecossistema skills.sh
    ├── pdf/                         # Relatórios financeiros mensais e dossiês em PDF de alta fidelidade
    ├── lgpd-audit/                  # Auditoria geral de privacidade e conformidade de dados
    ├── lgpd-data-mapping/           # Inventário de dados (perfis CPF, chaves de API locais)
    ├── lgpd-encryption-keys/        # Proteção de segredos (`AppSecret`, `GEMINI_API_KEY`) em repouso
    ├── lgpd-anonymization/          # Mascaramento seguro de CPFs e chaves sensíveis na interface
    └── lgpd-privacy-policy/         # Governança de transparência em automações de Direct/redes sociais
```

---

## 🎯 2. Gatilhos Mandatórios de Ativação por Contexto

| Skill | Finalidade no Affiliate Factory OS | Gatilhos Automáticos |
| :--- | :--- | :--- |
| **`affiliate-business-rules`** | Garante cumprimento das 12 Regras Canônicas (`RN-01` a `RN-12`): Score Oceano Azul, Cookie 7d, Vitrine 80/20, Multi-CPF, Anti-"Produto Irrelevante", Safe-Zone 9:16 e cálculo líquido INSS PF. | Qualquer alteração em produtos, cálculo de comissão, roteiros, vídeos ou regras de negócio. |
| **`frontend-design`** | Elimina visual genérico de template IA, aplica clareza centrada no usuário, verbos ativos em português simples e hierarquia limpa. | Criação ou refatoração de telas, botões, cards, formulários e textos da interface (`apps/web-cockpit`). |
| **`theme-factory`** | Harmonização de cores e tipografia entre o Modo Claro Editorial e o Modo Estúdio Escuro. | Ajustes de paleta, contraste WCAG AA e tokens em `globals.css` / `tailwind.config.js`. |
| **`hyperframes`** | Complementa o **Remotion** e `FFmpeg` para vinhetas determinísticas e animações comerciais em MP4. | Criação de novos templates de vídeo vertical 9:16 e transições animadas. |
| **`webapp-testing` / `agent-browser`** | Validação visual em 393px (mobile) e desktop, inspeção de layout e zero erros no console. | Testes de ponta a ponta da interface em `http://localhost:3000`. |
| **`grill-me`** | Sabatina arquitetural antes de construir integrações complexas (ex.: Meta Graph API Auto-DM, Bot Telegram). | `/grill-me`, novas integrações externas ou mudanças no schema SQLite. |
| **`lgpd-*`** | Mascaramento de credenciais (`••••XXXX`), isolamento de CPFs de contas parceiras e proteção do cofre local SQLite. | Tela de configurações, manipulação de CPFs, tokens OAuth e logs. |

---

## 📌 3. Protocolo para Instalação de Novas Skills

1. Posicionar sempre em `.agents/skills/<nome-da-skill>/SKILL.md` com frontmatter YAML (`name` e `description`).
2. Registrar no catálogo deste `.agents/README.md`.
3. Atualizar `AGENTS.md`, `PROJECT_CONTEXT.md` e `AI_COLLABORATION.md`.
4. Validar obrigatoriamente `npx tsc --noEmit` (0 erros) antes de encerrar a sessão.
