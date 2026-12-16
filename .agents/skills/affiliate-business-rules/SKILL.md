---
name: affiliate-business-rules
description: Regras canônicas de negócio, matemática financeira (Cookie 7 dias, INSS PF, ciclo de pagamento dia 10), conformidade de conteúdo (Shopee Vídeo, Mercado Livre Clips, Instagram Dark) e operação multi-CPF 80/20 do Affiliate Factory OS. Acionar sempre ao criar ou alterar fluxos de descoberta, score, roteiro, vídeo ou simulação financeira.
---

# Regras Canônicas de Negócio — Affiliate Factory OS

Esta skill governa todas as regras comerciais, financeiras e de conformidade de plataforma do ecossistema **Affiliate Factory OS** (Shopee Afiliados, Mercado Livre Afiliados/Clips e Páginas Dark no Instagram/TikTok). Qualquer alteração no backend (`services/intelligence-api`) ou no frontend (`apps/web-cockpit`) DEVE respeitar integralmente estas 12 regras.

---

## 1. Descoberta e Seleção de Produtos ("Filtro Oceano Azul")

### RN-01 — Critério de Aprovação Oceano Azul (Score 0 a 99)
Um produto só recebe recomendação prioritária (`Score >= 80`) quando equilibra margem e baixa saturação:
1. **Comissão Saudável:** Taxa $\ge 12\%$ (ideal entre $14\%$ e $30\%$). Produtos com $1,5\%$ a $5\%$ são desencorajados para esforço unitário salvo altíssimo ticket ou isca extrema de clique.
2. **Demanda Validada sem Saturação:** Entre **25 e 300 unidades vendidas** (prova que o anúncio converte, mas ainda não foi dominado por milhares de afiliados).
3. **Concorrência Controlada:** Menos de **150 afiliados** promovendo ativamente.
4. **Janela de Vídeo Aberta:** Anúncio **sem vídeos dominantes no ranking** recebe bônus decisivo de indexação.

### RN-02 — Estratégia de Isca e Cookie de 7 Dias (Shopee)
- Na Shopee, o clique do comprador em qualquer link/vídeo do afiliado planta um **cookie de atribuição de 7 dias** no aplicativo (modelo *last-click* entre afiliados).
- **Regra de Portfólio:** Manter pelo menos 30% da produção em itens "iscas de curiosidade" de baixo ticket (R\$ 19 a R\$ 69), pois mesmo que o cliente desista daquele item e compre produtos caros dias depois, a comissão recai sobre o afiliado.

### RN-03 — Regra 80/20 de Coerência de Vitrine
- **80% Produtos de Nicho (`in_vitrine = true`):** Pertencem ao tema central do perfil (ex.: *Casa & Cozinha* ou *Gadgets & Setup*) e são adicionados à vitrine pública para que visitantes vindos do Instagram/TikTok encontrem uma loja organizada.
- **20% Oportunidades Sazonais/Virais Avulsas (`in_vitrine = false`):** Produtos fora do nicho principal são publicados **apenas no feed de vídeos** com a opção *"Adicionar à vitrine"* desmarcada.

### RN-04 — Isolamento Estrito Multi-Conta / Multi-CPF
- É permitido operar múltiplas contas (ex.: conta própria + conta do cônjuge/sócio), porém **cada conta exige CPF, telefone e e-mail exclusivos**, sem jamais cruzar os mesmos vídeos brutos idênticos ou dados cadastrais entre elas.

---

## 2. Blindagem de Moderação, Direitos Autorais e Vídeos Multicanal

### RN-05 — Fidelidade Visual 100% (Anti-"Produto Irrelevante")
- A IA de moderação da Shopee compara os frames do vídeo com o anúncio vinculado (cor, botões, formato, textura).
- **Proibido:** Pedir para IA generativa redesenhar o produto do zero ou vincular anúncio parecido mas de outro modelo.
- **Obrigatório:** Isolar os pixels reais da foto oficial do anúncio (`rembg` / recorte fiel) e usar IA/código apenas para cenário, iluminação e movimento de câmera.

### RN-06 — Prevenção de Falso-Positivo de Nudez (Moda Praia / Íntima)
- Produtos com termos como `biquíni`, `maiô`, `sunga`, `lingerie`, `calcinha`, `sutiã` ou `pijama renda` sofrem bloqueio automático quando gerados com modelos humanos em IAs de vídeo.
- **Regra Automática:** O sistema força `visual_style = "product_only_flatlay"` (exibição apenas da peça apoiada em superfície elegante, zero corpo humano).

### RN-07 — Roteiro Único Multicanal (Compatibilidade Shopee + Mercado Livre Clips)
- O **Mercado Livre Clips** reprova vídeos que citam preços em Reais, percentuais de desconto (`50% OFF`), cupons ou urgência datada (`só hoje`, `últimas unidades`).
- **Regra Automática:** Todo roteiro gerado pelo sistema é sanitizado para focar em **dor + demonstração visual + benefício prático**, sem falar preço. Assim, **1 único arquivo `.mp4` serve para Shopee Vídeo, ML Clips e Instagram Reels**.

### RN-08 — Especificação Técnica e Zonas Seguras (Safe-Zone 9:16)
- Formato estritamente vertical **9:16 (`1080×1920`)**, duração entre **11,5s e 55s** (respeitando o mínimo de 10s da Shopee e do ML Clips), sem marcas d'água externas.
- **Safe-Zone Obrigatória:** Nenhum texto ou legenda pode invadir os `155px` da lateral direita (botões de curtir/compartilhar) nem os `280px` inferiores (card de vínculo do produto e descrição).

### RN-09 — Sanitização de Hashtags por Canal
- **Shopee Vídeo:** Usar apenas 3 a 4 hashtags específicas do produto (`#seladoraportatil #cozinhapratica`), removendo tags genéricas saturadas (`#achadinhos`, `#shopee`, `#fyp`).
- **Instagram / TikTok:** Combinar tags específicas com tags de descoberta de nicho + chamada para palavra-chave nos comentários.

### RN-10 — Hack Algorítmico de Áudio no Shopee Vídeo e Direitos Autorais
- **Proibido** baixar e repostar vídeos de terceiros/influenciadores (risco de strike de copyright e denúncia de imagem).
- Na postagem do Shopee Vídeo: selecionar uma música em alta da biblioteca nativa da Shopee e **reduzir o volume da música para 0%** (ou 5%), preservando a narração neural clara enquanto aproveita o impulso algorítmico do áudio em alta. Desativar download/dueto por terceiros.

---

## 3. Funil Externo, Previsibilidade Sazonal e Matemática Financeira

### RN-11 — Gatilho de Direct ("Comente [PALAVRA]") e Sazonalidade $T-35$ Dias
- Nas páginas *Dark* do Instagram, cada vídeo instrui o seguidor a comentar uma palavra curta (ex.: `QUERO`) para receber o link direto na DM em segundos, levando o usuário direto para o app e ativando o Cookie de 7 dias.
- O Agente Conselheiro trabalha sempre com **Janela Preditiva de 35 dias ($T+35\text{d}$)** antes das grandes datas do varejo (Volta às Aulas, Mês do Consumidor 3.3, Dia das Mães, 7.7, Dia dos Pais, 9.9, 10.10, 11.11/Black Friday, Natal/Verão) para os vídeos indexarem antes da concorrência.

### RN-12 — Realidade Financeira, INSS PF e Ciclo de Recebimento
- O sistema nunca exibe promessas ilusórias; toda projeção financeira aplica as regras reais:
  1. **Apenas Pedidos Concluídos:** A comissão só se torna pagável após o cliente receber o produto em casa e concluir o pedido sem devolução (taxa média realista de conclusão: `~85%` dos pedidos gerados).
  2. **Desconto de INSS (Pessoa Física):** Contas cadastradas no CPF sofrem retenção legal de INSS (referência de `11%` sobre a comissão aprovada na Shopee PF).
  3. **Saque Mínimo e Data de Pagamento:** Valor mínimo acumulado de **R\$ 10,00** (antes era R\$ 30,00), pago regularmente pela Shopee por volta do **dia 10 do mês subsequente** à conclusão dos pedidos.
  4. **Categorias Estritamente Banidas:** Encapsulados sem registro, medicamentos, vapes/cigarros eletrônicos, armas, IPTV/TV Box pirata e réplicas/falsificações de marcas (`Score = 0 / BLOQUEADO`).
