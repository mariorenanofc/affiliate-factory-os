# Affiliate Factory OS — Dossiê de Continuidade & Regras do Negócio

Este documento consolida a missão, arquitetura técnica, design system cognitivo e as **12 Regras Oficiais de Negócio** do ecossistema para que qualquer desenvolvedor ou agente de IA evolua o sistema com fidelidade absoluta.

---

## 1. Visão Geral e Posicionamento

- **Objetivo central:** Construir uma máquina semiautônoma (`95% automática + 5% revisão humana de segurança`) que atua simultaneamente como **Conselheiro Estratégico de Mercado** e **Fábrica de Vídeos Verticais 9:16** para monetização recorrente em **Shopee Afiliados**, **Mercado Livre Afiliados (Clips)** e **Instagram Dark / TikTok**.
- **Público/Operador:** Criador/desenvolvedor que busca constância diária e escala real sem depender de mensalidades caras de "wrappers de gurus" e sem arriscar banimento de CPF por automações piratas.
- **Tom de voz da interface:** Direto, transparente, encorajador e orientado à ação prática. Proibido prometer "dinheiro mágico sem esforço" ou esconder descontos reais (como retenção de INSS ou taxa de conclusão de entrega).

---

## 2. Stack Tecnológica e Restrições Rígidas

- **Frontend (`apps/web-cockpit`):** Next.js 15 (App Router) + React 19 + TypeScript Estrito (`strict: true`, **Zero Any Policy**) + Tailwind CSS + **Remotion 4** (`@remotion/player` e `@remotion/cli`).
- **Tipografia Oficial:** `Plus Jakarta Sans` (leitura limpa e acolhedora) + `JetBrains Mono` (`tabular-nums` para valores em Reais, percentuais, cronômetros e scores).
- **Backend (`services/intelligence-api`):** Python 3.13 + FastAPI + SQLite (`WAL mode`) + `httpx` + `Pillow` + `edge-tts` + `FFmpeg` + SDK oficial `google-genai` (`gemini-4-hydrogen`, `gemini-nano-banana-2.1`, `gemini-omni-1.2-flash`).
- **Arquitetura Offline-First / Híbrida:** O sistema DEVE funcionar 100% no Dia 1 mesmo sem nenhuma chave de API configurada, destravando camadas extras em nuvem conforme o usuário preenche o Cofre Local.

---

## 3. As 12 Regras Canônicas de Negócio (`RN-01` a `RN-12`)

Toda tela, cálculo e endpoint do sistema obedece à fonte única documentada em `.agents/skills/affiliate-business-rules/SKILL.md` e implementada em `app/services/business_rules.py`:

1. **RN-01 (Filtro Oceano Azul):** Priorizar produtos com comissão $\ge 12\%$ (ideal $14\%$–$30\%$), demanda validada sem saturação ($25$ a $300$ vendas), baixa concorrência ($< 150$ afiliados) e **zero vídeos no ranking do anúncio**.
2. **RN-02 (Matemática do Cookie de 7 Dias):** Na Shopee, o clique planta um cookie de 7 dias no app. Produtos "iscas" de ticket acessível (R\$ 19 a R\$ 69) geram cliques rápidos que rendem comissão sobre todo o carrinho da semana.
3. **RN-03 (Regra 80/20 de Vitrine):** 80% produtos alinhados ao nicho do perfil (adicionados à vitrine pública) + 20% produtos sazonais/virais avulsos (publicados só no feed de vídeo com *"Adicionar à vitrine"* desmarcado).
4. **RN-04 (Isolamento Multi-CPF):** Múltiplas contas exigem CPF, e-mail e telefone distintos (ex.: Conta 1 Titular vs. Conta 2 Cônjuge/Parceiro), gerenciadas em perfis separados no banco.
5. **RN-05 (Fidelidade Visual 100% — Anti-"Produto Irrelevante"):** Proibido gerar o produto do zero com IA (que inventa botões/cores e gera punição). O pipeline recorta os pixels reais da foto oficial do anúncio e gera apenas o cenário/movimento ao redor.
6. **RN-06 (Modo Flat-Lay Anti-Nudez):** Para moda praia, íntima ou fitness (`biquíni`, `maiô`, `lingerie`, `sunga`), o sistema bloqueia modelos humanos e força exibição apenas do produto apoiado em superfície (`product_only_flatlay`).
7. **RN-07 (Roteiro Único Multicanal sem Preço Falado):** O Mercado Livre Clips proíbe falar preços, descontos (`50% OFF`), cupons ou urgência datada (`só hoje`). O roteirista remove/substitui automaticamente esses termos para que **1 único MP4 rode na Shopee, ML Clips e Reels**.
8. **RN-08 (Especificação 9:16 & Safe-Zone):** Vídeo vertical `1080×1920`, mínimo de `11,5s` (acima do piso de 10s das plataformas), sem marcas d'água, com legendas travadas fora dos `155px` direitos (botões) e `280px` inferiores (card do anúncio).
9. **RN-09 (Hashtags Limpas por Canal):** No Shopee Vídeo, remover tags genéricas (`#achadinhos`, `#shopee`, `#fyp`) e manter apenas 3–4 tags específicas do produto.
10. **RN-10 (Hack de Entrega Áudio 0% & Direitos Autorais):** Proibido repostar vídeos de terceiros. No upload da Shopee Vídeo, adicionar música em alta nativa em **volume 0%** para somar distribuição algorítmica mantendo a locução limpa, e desativar download por terceiros.
11. **RN-11 (Funil Direct 5s & Previsão Sazonal $T+35$ Dias):** Usar gatilho *"Comente QUERO"* no Reels para envio imediato do link na DM, e planejar nichos sempre com **35 dias de antecedência** ao pico sazonal.
12. **RN-12 (Transparência Financeira Real):** Exibir sempre estimativa realista considerando taxa de pedidos entregues/concluídos (`~85%`), desconto de **INSS Pessoa Física (`11%`)**, saque mínimo de **R\$ 10,00** e pagamento em torno do **dia 10 do mês seguinte**. Bloquear na origem categorias ilegais/banidas (encapsulados sem registro, remédios, vapes, réplicas, armas, TV Box).

---

## 4. Jornada Guiada do Usuário na Interface (4 Estações Cognitivas)

Para ser 100% compreensível em qualquer nível de familiaridade, o Cockpit Web organiza o trabalho diário em **4 estações sequenciais claras** (Leis de Hick, Miller, Tesler e Zeigarnik):

1. **Estação 1 — Ideias do Dia (Conselheiro Sazonal):** O que vender hoje e daqui a 35 dias, validação instantânea de ideias e radar de tendências abertas.
2. **Estação 2 — Avaliar Produto (Calculadora de Lucro & Risco):** Colar link ou ideia, ver comissão líquida real em Reais, nota Oceano Azul e criar o vídeo com 1 clique.
3. **Estação 3 — Vídeo Pronto & Passo a Passo:** Assistir no player MP4 ou Remotion Live (com auditoria de Safe-Zone), baixar sem marca d'água e seguir os 4 passos mastigados de postagem.
4. **Estação 4 — Regras do Negócio, Simulador de Renda & Contas:** Consultar as 12 regras oficiais, simular quanto precisa vender para atingir sua meta mensal líquida e gerenciar perfis CPF/chaves de API.

---

## 5. Governança de Skills Multi-Agente (`.agents/`)

Todas as skills residem em `.agents/skills/` e estão catalogadas em [`.agents/README.md`](./.agents/README.md), incluindo `affiliate-business-rules`, `frontend-design`, `theme-factory`, `hyperframes`, `webapp-testing`, `agent-browser`, `grill-me` e a suíte `lgpd-*`.
