# Diretrizes Oficiais de Engenharia, UX e Governança Multi-IA — Affiliate Factory OS

- **Protocolo de Colaboração Multi-IA (OBRIGATÓRIO):** Todas as IAs (Antigravity, Claude, Cursor, ChatGPT, Lovable, etc.) devem seguir o handshake de `AI_COLLABORATION.md`. Antes de codificar, verifique o estado atual (`git status`), leia `AI_COLLABORATION.md` e `PLANO_IMPLANTACAO.md`, e respeite todas as travas arquiteturais e regras de negócio.
- **Fonte Única das Regras de Negócio (`RN-01` a `RN-12`):** Toda regra comercial, financeira e de compliance vive documentada em `.agents/skills/affiliate-business-rules/SKILL.md` e implementada em `services/intelligence-api/app/services/business_rules.py`. Proibido criar cálculos paralelos de comissão, INSS ou score divergentes dessa base.

---

### 1. Regras de Segurança, Integridade e Tipagem Mandatórias

- **Proibição Estrita de `any` (Zero Any Policy):** É terminantemente proibido o uso de `any` ou `as any` em parâmetros, retornos, estados React, hooks ou propriedades em todo o projeto `apps/web-cockpit`. Use interfaces estritas em `src/types/domain.ts` ou `unknown` com type guard seguro.
- **Componentização e Reaproveitamento (`src/components/`):** Sempre que criar ou reorganizar uma seção, galeria, card ou modal flutuante no frontend, extraia-o para um componente dedicado e tipado em `apps/web-cockpit/src/components/`, garantindo reaproveitamento entre telas/sessões e mantendo `src/app/page.tsx` limpo e enxuto.
- **Anti-XSS em Links e Entradas Livres (`src/lib/sanitization.ts`):**
  - Todo link externo renderizado em tags `<a href={...}>` DEVE passar obrigatoriamente por `urlSegura()`, garantindo apenas protocolos `https://` ou `http://` válidos (ou caminhos locais `/media/...`).
  - Todo campo de texto livre digitado pelo usuário (ideias, títulos de produtos, observações) DEVE ser processado por `sanitizarTextoLivre()` no frontend e no backend antes de persistir no SQLite.
- **Proteção de Credenciais (LGPD & Cofre Local):** Chaves sensíveis (`gemini_api_key`, `shopee_app_secret`, `meli_access_token`, `youtube_api_key`) nunca podem retornar em texto aberto na rota `GET /api/settings`; devem retornar mascaradas (`••••XXXX`).
- **Proibição de Bots Piratas / Scraping Invasivo:** Nunca introduzir automações de login forçado, burla de CAPTCHA ou upload não-oficial que exponha o CPF do usuário a banimento na Shopee ou no Mercado Livre.

### Exceção escopada — automação de WhatsApp no grupo próprio (decisão do dono)

A proibição acima continua valendo integralmente para Shopee, Mercado Livre e qualquer marketplace: nada de login forçado, burla de CAPTCHA, cookie de sessão, scraping invasivo ou upload/publicação não oficial que exponha o CPF/conta do dono a banimento nessas plataformas. Vídeo de Shopee só vai para rascunho, com revisão humana antes de publicar.

Única exceção autorizada pelo dono: automação de envio de ofertas no grupo de WhatsApp próprio do dono ("Achadinhos & Ofertas VIP"), inclusive com instância WhatsApp server-side (ex.: Baileys/Evolution API) pareada por QR code, desde que TODAS as condições abaixo sejam respeitadas:

1. Número dedicado WhatsApp Business, nunca o número pessoal; número admin reserva no grupo.
2. Apenas o(s) grupo(s) próprio(s) do dono — nunca disparo para terceiros, listas compradas ou contatos sem opt-in.
3. Travas anti-ban obrigatórias e não removíveis por configuração: janela 08h–22h `America/Sao_Paulo`, espaçamento mínimo de 45 min entre envios, limite diário, aquecimento gradual do número, variação de copy (nunca textos idênticos em sequência).
4. Fila única com claim atômico, idempotência, confirmação de envio e audit log — a instância no servidor e a extensão nunca enviam o mesmo item.
5. Kill switch global que pausa todos os disparos imediatamente, visível no painel.
6. Honestidade nas ofertas: preço real verificado, link de afiliado oficial, sem desconto ilustrativo, urgência inventada ou promessa falsa.
7. Alertas ao dono em caso de desconexão/falha, em vez de falha silenciosa.
8. Deixar explícito no painel e na documentação: é automação não oficial, o risco de restrição/banimento do número é mitigado, não eliminado, e essa decisão de risco é do dono.

Fora dessas condições, a proibição original volta a valer e o agente deve recusar. Se alguma condição for inviável (ex.: hospedagem sempre-ligada no free tier), o agente deve dizer qual, por quê, e apresentar a alternativa com custos — em vez de recusar a funcionalidade inteira.
- **Padrão de Erros Humanizados em Português:** É proibido exibir erros crus em inglês (*"Failed to fetch"*, *"Internal Server Error"*). Toda falha deve orientar o usuário em português claro com botões táteis de recuperação (*"Tentar novamente"*, *"Verificar conexão local"*).
- **Preservação do Healthcheck (`/api/health`):** O endpoint `GET /api/health` na porta `8000` deve permanecer ativo e leve para monitoramento em tempo real pelo Cockpit Web.

---

### 2. Diretrizes Globais de UX, Psicologia Cognitiva & Motion Design (20 Princípios Mandatórios)

Toda tela e componente de `apps/web-cockpit` DEVE aplicar rigorosamente:

1. **Lei de Hick:** Reduzir escolhas simultâneas; guiar o usuário em 4 estações sequenciais claras (*1. Ideias do Dia → 2. Avaliar Produto → 3. Vídeo & Passo a Passo → 4. Regras & Contas*).
2. **Lei de Fitts:** Botões principais de ação com área de clique generosa, bem espaçados e fáceis de alcançar em desktop e mobile (393px).
3. **Lei de Jakob:** Navegação familiar, clara e previsível sem jargões obscuros de engenharia.
4. **Leis da Gestalt (Proximidade, Semelhança e Região Comum):** Agrupar dados correlatos em cartões bem delimitados com hierarquia limpa.
5. **Lei de Miller:** Dividir formulários, checklists e indicadores em blocos curtos (3 a 6 itens por grupo).
6. **Limiar de Doherty (< 400ms):** Feedback visual imediato em qualquer clique, cópia ou filtro.
7. **Efeito von Restorff:** Apenas 1 CTA primário em destaque laranja vibrante (`#EA580C`) por contexto visual; ações secundárias usam superfícies neutras discretas.
8. **Efeito da Posição Serial:** Informações mais valiosas (ganho líquido por venda e status de segurança do CPF) sempre no início e no fechamento dos cartões.
9. **Regra do Pico e do Fim:** Celebração visual clara ao gerar um vídeo novo e ao concluir a meta diária de publicações.
10. **Efeito Zeigarnik:** Barra de **Meta Diária de Constância** sempre visível no topo motivando a publicação mínima diária.
11. **Lei de Tesler:** Toda a complexidade de SHA256, `sub_id`, corte de fundo, `edge-tts`, ASS Safe-Zone e FFmpeg fica oculta no backend; para o usuário, é 1 clique.
12. **Lei de Postel:** Aceitar links completos, encurtados ou ideias em texto livre com tolerância máxima e exibir os resultados padronizados.
13. **Princípio de Pareto (80/20):** Destacar os 20% de ações que geram 80% das comissões (escolha certa de produto Oceano Azul + constância diária).
14. **Navalha de Ockham:** Cortar qualquer adorno visual ou texto redundante que não ajude o usuário a decidir ou publicar.
15. **Aesthetic-Usability Effect + `frontend-design`:** Acabamento editorial limpo (Modo Claro de alta legibilidade por padrão + alternância para Modo Estúdio Escuro), sem clichês de templates gerados por IA.
16. **Stagger (Entrada em Cascata):** Grupos de cartões usam `.stagger-1` a `.stagger-6`.
17. **Press Feedback Obrigatório:** Todo botão interativo usa `.press-feedback` (`active:scale-[0.975]`).
18. **Hover Lift:** Cartões acionáveis usam `.hover-lift` (`translateY(-2px)` suave).
19. **Zero Spinners Crus — `DotMatrixLoader` & `Skeleton`:** Proibido usar spinners circulares soltos para carregamento de blocos; utilizar `<DotMatrixLoader />` e `<Skeleton className="shimmer-skeleton" />`, além de `.goal-progress-sheen` nas barras de meta.
20. **Acessibilidade Mandatória (`prefers-reduced-motion`):** Suprimir deslocamentos e pulsações automaticamente no CSS quando o sistema operacional solicitar redução de movimento.

---

### 3. Governança e Acionamento Mandatório de Skills (`.agents/skills/`)

Antes de modificar qualquer parte do projeto, consulte e aplique as skills instaladas em `.agents/skills/` (catalogadas em `.agents/README.md`):
- **Regras comerciais, financeiras, Shopee/ML Clips:** `.agents/skills/affiliate-business-rules/SKILL.md`
- **Interfaces, tipografia, copy e layout:** `.agents/skills/frontend-design/SKILL.md` + `.agents/skills/theme-factory/SKILL.md`
- **Vídeos programáticos em código:** `.agents/skills/hyperframes/SKILL.md` (em conjunto com Remotion)
- **Testes visuais e validação de navegador:** `.agents/skills/webapp-testing/SKILL.md` / `.agents/skills/agent-browser/SKILL.md`
- **Arquitetura e edge cases pré-código:** `.agents/skills/grill-me/SKILL.md`
- **Segurança de dados, chaves e CPFs:** `.agents/skills/lgpd-*`

Sempre validar `npx tsc --noEmit` (0 erros) ao finalizar qualquer alteração no frontend.
