import base64
import json
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.services.ai_usage import record_ai_usage
from app.services.compliance_engine import (
    evaluate_product_compliance,
    sanitize_script_for_multichannel,
    sanitize_shopee_hashtags,
)
from app.services.seasonal_calendar import get_seasonal_intelligence


def _get_gemini_client(api_key: str, timeout_ms: int = 15000, api_version: Optional[str] = None):
    if not api_key:
        return None
    try:
        from google import genai
        from google.genai import types

        opts_kwargs: Dict[str, Any] = {
            "timeout": timeout_ms,
            "retry_options": types.HttpRetryOptions(attempts=1),
        }
        if api_version:
            opts_kwargs["api_version"] = api_version
        return genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(**opts_kwargs),
        )
    except Exception:
        return None


TEXT_MODEL_CHAIN = ("gemini-4-hydrogen", "gemini-3.5-flash-lite")


def consult_strategic_advisor(
    user_idea: str,
    seasonal_data: Dict[str, Any],
    google_trends: List[Dict[str, str]],
    meli_trends: List[Dict[str, str]],
    viral_signals: List[Dict[str, Any]],
    gemini_api_key: str = "",
) -> Dict[str, Any]:
    """
    Agente Conselheiro Estratégico:
    Usa Gemini 4 Hydrogen (via Interactions API + Structured JSON Output) quando a chave está ativa,
    ou o Motor Heurístico Sazonal & Viral Offline quando o usuário opera sem chave no Dia 1.
    """
    idea_clean = user_idea.strip()
    cur_win = seasonal_data["current_window"]
    pred_win = seasonal_data["predictive_t35_window"]

    client = _get_gemini_client(gemini_api_key)
    if client:
        schema = {
            "type": "object",
            "properties": {
                "executive_summary": {"type": "string"},
                "verdict_score": {"type": "integer"},
                "recommended_niches": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "niche": {"type": "string"},
                            "why_now": {"type": "string"},
                            "search_keywords": {"type": "array", "items": {"type": "string"}},
                            "vitrine_allocation": {"type": "string"},
                            "expected_commission_range": {"type": "string"},
                        },
                        "required": ["niche", "why_now", "search_keywords", "vitrine_allocation"],
                    },
                },
                "compliance_alerts": {"type": "array", "items": {"type": "string"}},
                "daily_action_plan": {"type": "array", "items": {"type": "string"}},
            },
            "required": [
                "executive_summary",
                "verdict_score",
                "recommended_niches",
                "compliance_alerts",
                "daily_action_plan",
            ],
        }
        prompt = (
            f"Data de referência: {seasonal_data['reference_date']}.\n"
            f"Janela sazonal atual ({cur_win['month_name']}): {cur_win['wave_title']} | Nichos: {cur_win['hot_niches']}.\n"
            f"Janela preditiva T+35 dias ({pred_win['month_name']}): {pred_win['wave_title']} | Nichos: {pred_win['hot_niches']}.\n"
            f"Buscas em alta Google Trends BR: {[t['keyword'] for t in google_trends[:6]]}.\n"
            f"Tendências Mercado Livre: {[t['keyword'] for t in meli_trends[:6]]}.\n"
            f"Sinais virais internacionais: {[v['product_concept'] for v in viral_signals[:4]]}.\n"
            f"Ideia/Pergunta do usuário: '{idea_clean or 'Quero o melhor plano de ataque para começar hoje'}'.\n\n"
            "Atue como Conselheiro Estratégico Sênior de Afiliados Shopee Vídeo e Mercado Livre Clips no Brasil. "
            "Avalie criticamente a ideia do usuário (incluindo compliance legal, direitos autorais, comissão mínima >=12%, "
            "efeito Cookie de 7 dias da Shopee e regra 80/20 de vitrine) e devolva recomendações práticas em português."
        )
        for model_name in TEXT_MODEL_CHAIN:
            try:
                interaction = client.interactions.create(
                    model=model_name,
                    system_instruction=(
                        "Você é um estrategista de e-commerce e afiliados focado em resultados reais, compliance rigoroso "
                        "(zero pirataria, zero promessa enganosa, zero menção a preços falados para caber no ML Clips) e alta conversão."
                    ),
                    input=prompt,
                    response_format={
                        "type": "text",
                        "mime_type": "application/json",
                        "schema": schema,
                    },
                )
                if interaction.output_text:
                    parsed = json.loads(interaction.output_text)
                    parsed["engine_used"] = model_name
                    return parsed
            except Exception:
                continue

    # Fallback Inteligente Local (Funciona 100% no Dia 1 sem chaves!)
    compliance_alerts = [
        "Nunca baixe e reposte vídeos do TikTok/Reels de terceiros: use apenas o nosso gerador autoral sob a foto oficial do anúncio.",
        "Não cite valores em Reais ou 'promoção só hoje' na locução — assim o mesmo vídeo roda na Shopee Vídeo, Mercado Livre Clips e Instagram Dark.",
    ]
    verdict_score = 88

    if idea_clean:
        comp_check = evaluate_product_compliance(idea_clean)
        if comp_check["status"] == "blocked":
            verdict_score = 10
            compliance_alerts = comp_check["notes"]
            summary = (
                f"⚠️ ALERTA CRÍTICO sobre '{idea_clean}': Essa categoria apresenta altíssimo risco de bloqueio de conta/CPF "
                f"nas políticas da Shopee e do Mercado Livre. Recomendo pivotar imediatamente para as janelas seguras de "
                f"{cur_win['month_name']} ({cur_win['wave_title']}) ou antecipar {pred_win['month_name']} ({pred_win['wave_title']})."
            )
        else:
            if comp_check["status"] == "warning":
                compliance_alerts = comp_check["notes"] + compliance_alerts
            summary = (
                f"Análise Estratégica para '{idea_clean}': Boa aderência operacional! Para maximizar seu retorno agora em "
                f"{cur_win['month_name']} e já plantar vídeos indexados para {pred_win['month_name']} (janela T+35 dias: {pred_win['wave_title']}), "
                f"foque em anúncios desse segmento com comissão >= 14%, entre 30 e 250 vendas e zero vídeos no ranking. "
                f"Combine com produtos 'isca' de ticket entre R$ 25 e R$ 69 para ativar o Cookie de 7 dias da Shopee."
            )
    else:
        summary = (
            f"Briefing Estratégico ({seasonal_data['reference_date']}): Estamos na onda '{cur_win['wave_title']}' ({cur_win['double_date']}), "
            f"mas o dinheiro inteligente já está plantando vídeos para a janela T+35 dias de {pred_win['month_name']} "
            f"('{pred_win['wave_title']}'). Abaixo estão as apostas de maior retorno e menor concorrência cruzando sazonalidade + febres da gringa."
        )

    rec_niches = []
    if idea_clean and verdict_score > 20:
        rec_niches.append(
            {
                "niche": f"Foco Direcionado: {idea_clean.title()}",
                "why_now": "Ideia validada pelo filtro de Compliance; priorize itens com dor/solução demonstrável nos primeiros 3 segundos.",
                "search_keywords": [idea_clean.lower(), f"{idea_clean.lower()} portatil", f"kit {idea_clean.lower()}"],
                "vitrine_allocation": "80% Vitrine Principal (se alinhado ao nicho do perfil)",
                "expected_commission_range": "13% a 20%",
            }
        )

    rec_niches.extend(
        [
            {
                "niche": f"Antecipação Sazonal T+35d ({pred_win['month_name']}): {pred_win['hot_niches'][0]}",
                "why_now": pred_win["rationale"],
                "search_keywords": [pred_win["hot_niches"][0].lower()[:35], pred_win["hot_niches"][1].lower()[:35]],
                "vitrine_allocation": "20% Oportunidade Sazonal (Feed sem poluir vitrine)",
                "expected_commission_range": "15% a 22%",
            },
            {
                "niche": f"Demanda Imediata ({cur_win['month_name']}): {cur_win['hot_niches'][0]}",
                "why_now": cur_win["hook_angle"],
                "search_keywords": [cur_win["hot_niches"][0].lower()[:35], cur_win["hot_niches"][2].lower()[:35]],
                "vitrine_allocation": "80% Vitrine Nichada",
                "expected_commission_range": "14% a 19%",
            },
            {
                "niche": f"Arbitragem Gringa Viral: {viral_signals[0]['product_concept']}",
                "why_now": viral_signals[0]["why_viral"],
                "search_keywords": [viral_signals[0]["suggested_search"]],
                "vitrine_allocation": "Isca de Cookie 7 Dias (Alto CTR)",
                "expected_commission_range": f"~{viral_signals[0]['typical_commission_pct']}%",
            },
        ]
    )

    return {
        "executive_summary": summary,
        "verdict_score": verdict_score,
        "recommended_niches": rec_niches[:4],
        "compliance_alerts": compliance_alerts,
        "daily_action_plan": [
            "1. Selecione 2 produtos do seu nicho principal (80% Vitrine) e 1 produto sazonal T+35d (20% fora da vitrine).",
            "2. Gere os pacotes de vídeo 9:16 no Estúdio Criativo (áudio neural sem preço falado + recorte fiel da foto real).",
            "3. No Shopee Vídeo: suba o MP4, adicione uma música em alta em volume 0% (hack de entrega) e use apenas as hashtags limpas.",
            "4. Reaproveite o exato mesmo MP4 no Mercado Livre Clips e no Reels (com gatilho 'Comente QUERO' para Direct).",
        ],
        "engine_used": "local-strategic-heuristics",
    }


NICHE_MARKETING_PLAYBOOKS: Dict[str, Dict[str, Any]] = {
    "joias_bijuteria": {
        "label": "Joias & Acessórios",
        "keywords": ("brinco", "prata", "ouro", "colar", "pulseira", "anel", "zirconia", "zircônia", "joia", "semijoia", "semi-joia", "gargantilha", "pingente", "tornozeleira"),
        "marketing_focus": "Destaque brilho, acabamento fino, leveza/conforto na pele, versatilidade para combinar no dia a dia ou festas, e apelo para presente.",
        "visual_scene": "soft warm natural daylight on travertine marble or velvet jewelry tray, shallow depth of field, subtle sparkle",
    },
    "beleza_skincare": {
        "label": "Beleza & Cuidados",
        "keywords": ("maquiagem", "batom", "base", "sérum", "serum", "hidratante", "shampoo", "condicionador", "chapinha", "secador", "perfume", "depilador", "skincare", "protetor solar"),
        "marketing_focus": "Destaque praticidade na rotina de autocuidado, acabamento natural, conforto na aplicação e sensação de cuidado diário.",
        "visual_scene": "clean sunlit vanity mirror table, soft morning glow, aesthetic skincare bathroom setting",
    },
    "automotivo": {
        "label": "Automotivo",
        "keywords": ("carro", "veicular", "automotivo", "moto", "capacete", "painel", "retrovisor", "farol", "pneu", "cera", "volante", "banco carro", "parabrisa", "para-brisa"),
        "marketing_focus": "Destaque segurança ao dirigir, organização e firmeza no painel, praticidade no trânsito e conservação do veículo.",
        "visual_scene": "modern clean car interior dashboard and console in natural daylight, crisp automotive showcase",
    },
    "moda_vestuario": {
        "label": "Moda & Vestuário",
        "keywords": ("camisa", "camiseta", "vestido", "calça", "calca", "jaqueta", "bolsa", "mochila", "tênis", "tenis", "sapato", "sandália", "sandalia", "cinto", "óculos", "oculos", "relógio", "relogio"),
        "marketing_focus": "Destaque caimento, conforto ao vestir, versatilidade para várias ocasiões e material agradável ao toque.",
        "visual_scene": "minimalist warm studio lifestyle wardrobe surface with soft natural window shadows",
    },
    "eletronicos_tech": {
        "label": "Eletrônicos & Tech",
        "keywords": ("fone", "bluetooth", "smartwatch", "carregador", "cabo", "usb", "powerbank", "projetor", "câmera", "camera", "teclado", "mouse", "caixa de som", "ring light", "suporte celular"),
        "marketing_focus": "Destaque conectividade rápida, autonomia de bateria, praticidade no trabalho/lazer e desempenho sem travamentos.",
        "visual_scene": "sleek modern desk setup with warm ambient LED rim light and clean minimalist tech surface",
    },
    "confeitaria_festas": {
        "label": "Confeitaria & Festas",
        "keywords": ("biscoito", "biscoitos", "bolacha", "confeitaria", "modelador", "pasta americana", "brigadeiro", "docinho", "cupcake", "chantilly", "forma de silicone", "cortador de biscoito", "cortadores de biscoito"),
        "marketing_focus": "Destaque corte preciso e formato definido na massa, praticidade para preparar receitas especiais em casa, lanches das crianças, doces personalizados e festinhas sem habilidade profissional.",
        "visual_scene": "warm sunlit wooden kitchen baking table dusted with flour and rolled cookie dough, cozy homemade pastry look",
    },
    "casa_cozinha": {
        "label": "Casa & Cozinha",
        "keywords": ("cozinha", "tempero", "cortador", "faca", "cumbuca", "pote", "seladora", "alho", "utensil", "utensílio", "inox", "ralador", "amassador", "concha", "espremedor", "escumadeira", "panela", "garrafa", "airfryer"),
        "marketing_focus": "Destaque agilidade no preparo das refeições, organização da bancada/pia, higiene e facilidade de limpeza.",
        "visual_scene": "modern sunlit kitchen countertop, clean marble or wood prep surface, warm home lighting",
    },
    "limpeza_organizacao": {
        "label": "Limpeza & Organização",
        "keywords": ("limpeza", "escova", "rodo", "mop", "aspirador", "desincrustante", "banheiro", "lavadora", "organizador", "geladeira", "cabide", "cesto", "lavanderia"),
        "marketing_focus": "Destaque economia de tempo e esforço na faxina, alcance em cantos difíceis e sensação de casa organizada.",
        "visual_scene": "bright spotless home interior floor or tidy shelf in natural daylight",
    },
    "ferramentas_diy": {
        "label": "Ferramentas & Utilidades",
        "keywords": ("ferramenta", "nivel", "nível", "trena", "parafusadeira", "furadeira", "chave", "lanterna", "eletric", "alicate", "solda", "multimetro"),
        "marketing_focus": "Destaque precisão, firmeza na pegada, resistência e autonomia para resolver reparos em casa sem depender de técnico.",
        "visual_scene": "clean sturdy wooden workbench with crisp directional workshop lighting",
    },
    "pet": {
        "label": "Pet Shop",
        "keywords": ("pet", "gato", "cachorro", "pelo", "pêlo", "pelos", "pêlos", "estimação", "estimacao", "coleira", "comedouro", "arranhador", "ração", "racao", "brinquedo pet"),
        "marketing_focus": "Destaque conforto e bem-estar do pet, redução de pelos/bagunça pela casa e praticidade para o tutor.",
        "visual_scene": "cozy sunlit living room rug and clean wooden floor, warm home atmosphere",
    },
    "fitness_saude": {
        "label": "Esporte & Saúde",
        "keywords": ("academia", "treino", "elástico", "elastico", "tapete yoga", "halter", "postura", "massageador", "joelheira", "corrida", "ciclismo", "bicicleta"),
        "marketing_focus": "Destaque constância nos treinos, conforto corporal, recuperação muscular e praticidade para treinar em qualquer lugar.",
        "visual_scene": "bright clean home workout mat or gym floor with energetic natural daylight",
    },
    "bebe_infantil": {
        "label": "Bebê & Infantil",
        "keywords": ("bebê", "bebe", "infantil", "criança", "crianca", "mamadeira", "carrinho", "educativo", "fralda", "escolar"),
        "marketing_focus": "Destaque segurança, material atóxico/macio, conforto para a criança e tranquilidade na rotina dos pais.",
        "visual_scene": "soft warm pastel nursery or clean family room table with gentle daylight",
    },
    "geral": {
        "label": "Utilidades Gerais",
        "keywords": (),
        "marketing_focus": "Destaque utilidade prática imediata, qualidade de acabamento, praticidade no dia a dia e excelente custo-benefício.",
        "visual_scene": "clean modern sunlit lifestyle table with soft depth of field bokeh background",
    },
}


def detect_product_niche_marketing(product_title: str, category: str = "") -> Dict[str, Any]:
    """Identifica o nicho real pelo título do produto primeiro (pontuando mais acertos para evitar colisões)."""
    title_low = (product_title or "").lower()
    cat_low = (category or "").lower()

    best_key = ""
    best_score = 0
    for key, cfg in NICHE_MARKETING_PLAYBOOKS.items():
        if key == "geral":
            continue
        score = sum(len(kw) for kw in cfg["keywords"] if kw in title_low)
        if score > best_score:
            best_score = score
            best_key = key

    if best_key:
        return {"key": best_key, **NICHE_MARKETING_PLAYBOOKS[best_key]}

    for key, cfg in NICHE_MARKETING_PLAYBOOKS.items():
        if key == "geral":
            continue
        if any(kw in cat_low for kw in cfg["keywords"]):
            return {"key": key, **cfg}

    return {"key": "geral", **NICHE_MARKETING_PLAYBOOKS["geral"]}


def generate_viral_creative_copy(
    product_title: str,
    category: str,
    visual_style: str,
    dm_keyword: str = "QUERO",
    affiliate_url: str = "",
    gemini_api_key: str = "",
    angle: str = "pain_solution",
    avoid_hook: str = "",
    recent_hooks: Optional[List[str]] = None,
    feedback_context: str = "",
) -> Dict[str, Any]:
    """
    Gera Gancho de 3s, Roteiro de Locução PT-BR (12-15s, ~32-42 palavras, 100% compatível com Shopee e ML Clips),
    Hashtags específicas limpas, Prompt Visual de Cenário e Template de Auto-DM.
    """
    kw_upper = (dm_keyword or "QUERO").strip().upper()
    client = _get_gemini_client(gemini_api_key)

    hook = ""
    narration = ""
    raw_tags: List[str] = []
    visual_prompt = ""
    engine = "local-copywriter"

    if client:
        schema = {
            "type": "object",
            "properties": {
                "hook": {"type": "string"},
                "narration_script": {"type": "string"},
                "specific_hashtags": {"type": "array", "items": {"type": "string"}},
                "scene_background_prompt": {"type": "string"},
            },
            "required": ["hook", "narration_script", "specific_hashtags", "scene_background_prompt"],
        }
        style_rule = (
            "IMPORTANTE: Produto de moda praia/íntima — PROIBIDO incluir pessoas, corpos ou modelos humanos no prompt visual; descreva apenas um movimento suave de câmera sobre a peça apoiada em superfície elegante (Flat-Lay)."
            if visual_style == "product_only_flatlay"
            else "Escreva um prompt cinematográfico curto em inglês para gerador de vídeo (Google Flow / Veo) onde o PRODUTO FÍSICO EXATO da foto de referência esteja claramente visível, em destaque e sem alterações do início ao fim em movimento natural 9:16 (PROIBIDO gerar apenas mãos vazias ou cenário sem o produto real, para evitar penalidade de Produto Irrelevante na Shopee)."
        )
        angle_map = {
            "pain_solution": "Ângulo DOR & SOLUÇÃO: comece mostrando o incômodo do dia a dia nos 3 primeiros segundos e apresente o produto como a solução prática.",
            "curiosity": "Ângulo ACHADINHO CURIOSO: comece com um gancho de descoberta ('Você já viu como funciona isso?' / 'Olha o que eu achei na Shopee') que prende a atenção.",
            "direct_review": "Ângulo REVIEW SINCERO: comece indo direto ao ponto sobre o maior benefício real do produto na rotina, sem enrolação.",
        }
        angle_instruction = angle_map.get(angle, angle_map["pain_solution"])
        avoid_instruction = (
            f"\nATENÇÃO: NÃO repita nem pareça com este gancho anterior: '{avoid_hook}'. Crie uma abertura totalmente diferente."
            if avoid_hook
            else ""
        )
        feedback_instruction = (
            f"\nREGRAS APRENDIDAS COM FEEDBACK DO USUÁRIO (SIGA RIGOROSAMENTE E EVITE ESSES ERROS):\n{feedback_context.strip()}"
            if feedback_context and feedback_context.strip()
            else ""
        )
        niche_info = detect_product_niche_marketing(product_title, category)
        prompt = (
            f"Produto: {product_title}\nNicho identificado: {niche_info['label']}\n"
            f"Diretriz de Marketing do Nicho: {niche_info['marketing_focus']}\n"
            f"{style_rule}\n{angle_instruction}{avoid_instruction}{feedback_instruction}\n\n"
            "Público-alvo: compradores brasileiros práticos (adapte a linguagem estritamente ao nicho do produto — NUNCA misture termos de outro nicho).\n"
            "Crie um roteiro curto de vídeo vertical (entre 11 e 14 segundos de fala natural em português brasileiro, cerca de 32 a 42 palavras). "
            "REGRAS OBRIGATÓRIAS:\n"
            "1. Comece com um gancho forte nos primeiros 3 segundos mostrando a utilidade prática ou o problema real resolvido (evite gírias juvenis ou exageros artificiais).\n"
            "2. PROIBIDO citar preços em Reais, porcentagens de desconto, 'cupom' ou 'só hoje' (para ser aprovado no Mercado Livre Clips e Shopee Vídeo ao mesmo tempo).\n"
            "3. Termine SEMPRE com chamada direta e clara para clicar na sacolinha: 'Toca na sacolinha laranja aqui embaixo para conferir as opções enquanto ainda tem estoque!'\n"
            "4. PROIBIDO prometer resultados irreais/milagrosos, inventar funções que o produto não possui ou prometer prêmios/sorteios em troca de curtida/comentário (Diretrizes da Comunidade Shopee).\n"
            "5. Gere 4 hashtags específicas do produto (NÃO use #achadinhos nem #shopee)."
        )
        for model_name in TEXT_MODEL_CHAIN:
            try:
                interaction = client.interactions.create(
                    model=model_name,
                    input=prompt,
                    response_format={
                        "type": "text",
                        "mime_type": "application/json",
                        "schema": schema,
                    },
                )
                if interaction.output_text:
                    data = json.loads(interaction.output_text)
                    hook = data.get("hook", "")
                    narration = data.get("narration_script", "")
                    raw_tags = data.get("specific_hashtags", [])
                    visual_prompt = data.get("scene_background_prompt", "")
                    engine = model_name
                    record_ai_usage("gemini_text", success=True)
                    break
            except Exception as exc:
                record_ai_usage("gemini_text", success=False, error_text=f"{type(exc).__name__}: {exc}")
                continue

    if not narration:
        # Tenta primeiro o Ollama local (custo zero!) antes do gerador variado por categoria/ângulo
        try:
            from app.services.open_remix_engine import rewrite_viral_script_with_ollama

            ollama_copy = rewrite_viral_script_with_ollama(
                transcript="",
                product_title=product_title,
                category=category,
                affiliate_url=affiliate_url,
                angle=angle,
                avoid_hook=avoid_hook,
            )
            if ollama_copy and ollama_copy.get("narration_script"):
                return ollama_copy
        except Exception:
            pass

    if not narration:
        short_words = [w for w in product_title.split()[:5] if w not in {"&", "-", "/", "|"}]
        while short_words and short_words[-1].lower() in {"de", "da", "do", "e", "em", "com", "para"}:
            short_words.pop()
        short_name = " ".join(short_words) or product_title[:35]
        niche_info = detect_product_niche_marketing(product_title, category)
        niche_key = niche_info["key"]
        seed_idx = sum(ord(ch) for ch in product_title) + int(time.time() // 30)

        niche_scripts: Dict[str, List[tuple[str, str]]] = {
            "confeitaria_festas": [
                (
                    "Olha como é fácil deixar seus biscoitos e doces com formato perfeito!",
                    f"Com o {short_name}, você pressiona na massa ou pasta americana e já sai o desenho certinho, sem esforço e sem deformar. Ideal para receitas especiais em casa, lanches das crianças ou festinhas. Toca na sacolinha laranja aqui embaixo para conferir as opções!",
                ),
                (
                    "Quer preparar uma receita especial em casa que chama atenção de todo mundo?",
                    f"O {short_name} corta e marca os detalhes com precisão em segundos, deixando seus biscoitos e docinhos prontos para assar ou decorar. Prático até para quem não tem experiência. Toca na sacolinha laranja aqui embaixo para ver os detalhes!",
                ),
                (
                    "Esse detalhe transforma qualquer receita simples em uma mesa caprichada!",
                    f"Veja como o {short_name} define o contorno e os traços na massa de um jeito rápido e limpo, ótimo para fazer com a família ou vender doces personalizados. Toca na sacolinha laranja aqui embaixo para escolher o seu!",
                ),
            ],
            "joias_bijuteria": [
                (
                    "Esse detalhe discreto eleva qualquer visual na hora!",
                    f"Olha o brilho e o acabamento do {short_name}. Leve na pele, confortável para usar o dia todo e combina tanto com o dia a dia quanto com uma ocasião especial. Toca na sacolinha laranja aqui embaixo para conferir as opções!",
                ),
                (
                    "Quem gosta de acessório elegante e confortável precisa ver isso!",
                    f"O {short_name} tem acabamento delicado, brilho limpo e não pesa no uso diário. É aquela peça versátil que valoriza o look sem esforço. Toca na sacolinha laranja aqui embaixo para ver todos os detalhes!",
                ),
                (
                    "Acabamento fino que faz diferença de perto!",
                    f"Com o {short_name}, você garante um visual sofisticado e resistente para usar sempre. Ótimo até para presentear sem medo de errar. Toca na sacolinha laranja aqui embaixo para conferir enquanto ainda tem estoque!",
                ),
            ],
            "beleza_skincare": [
                (
                    "Praticidade real para sua rotina de cuidados diários!",
                    f"O {short_name} entrega aplicação fácil, toque leve e acabamento natural sem complicação na frente do espelho. Ideal para usar todo dia. Toca na sacolinha laranja aqui embaixo para conferir as opções!",
                ),
                (
                    "Olha como esse item facilita o cuidado no dia a dia!",
                    f"Com o {short_name}, você ganha tempo na rotina de beleza mantendo um visual bem cuidado e confortável. Toca na sacolinha laranja aqui embaixo para ver os detalhes enquanto ainda tem estoque!",
                ),
            ],
            "automotivo": [
                (
                    "Todo motorista deveria ter esse item prático no carro!",
                    f"O {short_name} traz mais organização, firmeza e segurança para o seu trajeto diário, encaixando fácil sem atrapalhar a visão no painel. Toca na sacolinha laranja aqui embaixo para conferir as opções!",
                ),
                (
                    "Mais conforto e praticidade dentro do seu carro em segundos!",
                    f"Com o {short_name}, o interior do veículo fica mais organizado, protegido e funcional para qualquer viagem ou trânsito. Toca na sacolinha laranja aqui embaixo para ver todos os detalhes!",
                ),
            ],
            "moda_vestuario": [
                (
                    "Peça versátil que combina com praticamente tudo!",
                    f"O {short_name} une conforto, bom caimento e acabamento caprichado para você usar no trabalho, passeio ou dia a dia sem erro. Toca na sacolinha laranja aqui embaixo para escolher sua opção!",
                ),
                (
                    "Conforto e estilo sem precisar complicar o look!",
                    f"Veja os detalhes do {short_name}: leve, prático e pensado para aguentar a rotina com ótima aparência. Toca na sacolinha laranja aqui embaixo para conferir enquanto ainda tem estoque!",
                ),
            ],
            "eletronicos_tech": [
                (
                    "Tecnologia prática que realmente facilita sua rotina!",
                    f"O {short_name} entrega conexão estável, boa autonomia e uso simples para o trabalho, estudos ou lazer sem dor de cabeça. Toca na sacolinha laranja aqui embaixo para conferir todas as especificações!",
                ),
                (
                    "Compacto, funcional e pronto para acompanhar o seu dia!",
                    f"Com o {short_name}, você ganha agilidade e desempenho confiável sem ocupar espaço na mesa ou na mochila. Toca na sacolinha laranja aqui embaixo para ver os detalhes!",
                ),
            ],
            "casa_cozinha": [
                (
                    "Cozinha organizada muda tudo na hora de preparar suas refeições!",
                    f"Quem cozinha todo dia sabe como o {short_name} agiliza a bancada. Ele mantém tudo no lugar, fácil de alcançar e com acabamento firme que dura anos. Toca na sacolinha laranja aqui embaixo para conferir as opções enquanto ainda tem estoque!",
                ),
                (
                    "Olha como esse detalhe economiza tempo na sua cozinha!",
                    f"Com o {short_name}, você resolve em segundos o que antes dava trabalho e bagunça na pia. É prático de limpar, resistente e cabe em qualquer cantinho. Toca na sacolinha laranja aqui embaixo para conferir enquanto ainda tem estoque!",
                ),
                (
                    "Pare de sofrer na cozinha com utensílio mole que entorta!",
                    f"O {short_name} tem pegada firme, material resistente para o uso diário e facilita desde o preparo rápido até a limpeza depois. Toca na sacolinha laranja aqui embaixo para escolher o seu antes de acabar!",
                ),
            ],
            "limpeza_organizacao": [
                (
                    "Chega de fazer esforço à toa na limpeza da casa!",
                    f"Com o {short_name}, você alcança os cantos difíceis e deixa tudo organizado muito mais rápido, sem cansar o braço. Toca na sacolinha laranja aqui embaixo para conferir enquanto ainda tem estoque!",
                ),
                (
                    "Casa organizada e limpa em poucos minutos!",
                    f"O {short_name} foi pensado para facilitar a faxina e a organização de verdade, entregando resultado limpo com metade do esforço. Toca na sacolinha laranja aqui embaixo para ver as opções!",
                ),
            ],
            "ferramentas_diy": [
                (
                    "Pequenos reparos em casa ficam muito mais rápidos com a ferramenta certa!",
                    f"O {short_name} traz precisão e firmeza para você mesmo resolver ajustes sem depender de ninguém. Compacto, forte e fácil de usar. Toca na sacolinha laranja aqui embaixo para conferir as opções!",
                ),
                (
                    "Ferramenta prática que não pode faltar na sua caixa!",
                    f"Veja como o {short_name} facilita medições e reparos com muito mais segurança e acabamento limpo. Toca na sacolinha laranja aqui embaixo para ver os detalhes!",
                ),
            ],
            "pet": [
                (
                    "Sofá e roupa cheios de pelo nunca mais!",
                    f"O {short_name} cuida do seu pet com suavidade e praticidade, deixando a rotina muito mais tranquila e a casa limpa. Toca na sacolinha laranja aqui embaixo para conferir as opções!",
                ),
                (
                    "Seu pet adora e a sua rotina agradece!",
                    f"Com o {short_name}, o cuidado diário fica rápido, confortável e sem bagunça pela casa. Toca na sacolinha laranja aqui embaixo para ver os detalhes!",
                ),
            ],
            "fitness_saude": [
                (
                    "Mais conforto e constância para os seus treinos diários!",
                    f"O {short_name} ajuda você a treinar e cuidar do corpo em casa ou na academia com praticidade e firmeza. Toca na sacolinha laranja aqui embaixo para conferir as opções!",
                ),
            ],
            "bebe_infantil": [
                (
                    "Mais praticidade, conforto e tranquilidade na rotina com as crianças!",
                    f"O {short_name} foi pensado para facilitar o dia a dia dos pais com acabamento seguro e uso simples. Toca na sacolinha laranja aqui embaixo para conferir todos os detalhes!",
                ),
            ],
            "geral": [
                (
                    "Um item prático que faz diferença real no seu dia a dia!",
                    f"O {short_name} entrega ótimo acabamento, uso simples e praticidade imediata para a sua rotina. Toca na sacolinha laranja aqui embaixo para conferir as opções enquanto ainda tem estoque!",
                ),
                (
                    "Vale a pena conferir de perto a qualidade desse produto!",
                    f"Compacto e bem construído, o {short_name} resolve sua necessidade com facilidade logo no primeiro uso. Toca na sacolinha laranja aqui embaixo para ver os detalhes!",
                ),
            ],
        }
        domain_variants = niche_scripts.get(niche_key, niche_scripts["geral"])

        title_low = (product_title or "").lower()
        if "balança" in title_low or "balanca" in title_low:
            domain_variants = [
                (
                    "Você ainda mede ingredientes no olho e erra a receita?",
                    f"Com a {short_name}, você pesa de 1 grama até 10 quilos com precisão na hora, usa a função Tara para zerar o peso do pote e acerta dieta, marmitas e receitas sem desperdício. Toca na sacolinha laranja aqui embaixo para garantir a sua!",
                ),
                (
                    "Pare de errar a medida nas receitas e marmitas!",
                    f"A {short_name} mostra o peso exato no visor digital, tem função Tara para descontar a vasilha e cabe em qualquer gaveta. Toca na sacolinha laranja aqui embaixo para conferir enquanto ainda tem estoque!",
                ),
            ]
        elif "seladora" in title_low:
            domain_variants = [
                (
                    "Chega de alimento murcho porque o pacote ficou aberto!",
                    f"Com a {short_name}, você sela qualquer embalagem em segundos, conserva crocância e evita desperdício na cozinha. Toca na sacolinha laranja aqui embaixo para garantir a sua!",
                )
            ]

        if angle == "curiosity":
            seed_idx += 1
        elif angle == "direct_review":
            seed_idx += 2

        blocked_hooks = {h.strip().lower() for h in (recent_hooks or []) if h and h.strip()}
        if avoid_hook and avoid_hook.strip():
            blocked_hooks.add(avoid_hook.strip().lower())

        chosen_hook, chosen_body = domain_variants[seed_idx % len(domain_variants)]
        for offset in range(len(domain_variants)):
            cand_hook, cand_body = domain_variants[(seed_idx + offset) % len(domain_variants)]
            if cand_hook.strip().lower() not in blocked_hooks:
                chosen_hook, chosen_body = cand_hook, cand_body
                break
        hook = chosen_hook
        narration = f"{chosen_hook} {chosen_body}"
        scene_desc = niche_info["visual_scene"]
        visual_prompt = (
            f"STRICT REFERENCE FIDELITY: Keep the exact physical product ({short_name}) from the attached photo unchanged (exact shape, color, material, no invented logos). 9:16 vertical commercial UGC, flat-lay on {scene_desc}, smooth push-in, no people, no text or watermarks."
            if visual_style == "product_only_flatlay"
            else f"STRICT REFERENCE FIDELITY: Keep the exact physical product ({short_name}) from the attached photo unchanged (exact shape, color, material, no invented logos). 9:16 vertical commercial UGC video in {scene_desc}, natural handheld camera push-in revealing the product as the opening hook, crisp focus, no text or watermarks."
        )

    cleaned_script, compliance_warnings = sanitize_script_for_multichannel(narration)
    shopee_tags, social_tags = sanitize_shopee_hashtags(raw_tags, product_title)

    dm_reply = (
        f"Oi! Aqui está o link direto com segurança para você conferir todos os detalhes de *{product_title[:55]}*: "
        f"{affiliate_url or '[SEU_LINK_AFILIADO]'} ✨ (Dica: abrindo no app você garante frete e benefícios ativos!)"
    )

    return {
        "hook": hook,
        "narration_script": cleaned_script,
        "hashtags_shopee": shopee_tags,
        "hashtags_social": social_tags,
        "dm_keyword": kw_upper,
        "dm_reply_text": dm_reply,
        "visual_prompt": visual_prompt,
        "compliance_warnings": compliance_warnings,
        "engine_used": engine,
    }


def generate_ai_scene_backdrop(
    visual_prompt: str,
    output_path: Path,
    gemini_api_key: str = "",
) -> Optional[Path]:
    """
    Usa Nano Banana 2.1 (gemini-nano-banana-2.1) para gerar o cenário 9:16 de fundo
    onde o recorte PNG 100% fiel do produto será composto (evitando alucinação do produto!).
    """
    client = _get_gemini_client(gemini_api_key)
    if not client:
        return None

    try:
        interaction = client.interactions.create(
            model="gemini-nano-banana-2.1",
            input=(
                f"{visual_prompt}. Empty podium/surface in the center foreground ready for product placement, "
                "vertical 9:16 aspect ratio, photorealistic commercial lighting, no text, no watermarks."
            ),
            response_format={"type": "image", "aspect_ratio": "9:16", "image_size": "1K"},
        )
        if getattr(interaction, "output_image", None) and interaction.output_image.data:
            output_path.parent.mkdir(parents=True, exist_ok=True)
            output_path.write_bytes(base64.b64decode(interaction.output_image.data))
            return output_path
    except Exception as exc:
        print(f"[gemini_brain] Omni video falhou: {type(exc).__name__}: {exc}")
    return None


def _upload_and_wait_active(client: Any, file_path: Path, default_mime: str):
    import time

    uploaded = client.files.upload(file=str(file_path))
    file_name = uploaded.name
    for _ in range(30):
        info = client.files.get(name=file_name)
        state_name = getattr(getattr(info, "state", None), "name", str(getattr(info, "state", "")))
        if "ACTIVE" in str(state_name).upper():
            mime = getattr(info, "mime_type", None) or default_mime
            return info.uri, mime
        time.sleep(1.5)
    return None, None


def analyze_viral_reference_video(
    ref_video_path: Path,
    product_title: str,
    category: str,
    visual_style: str,
    dm_keyword: str = "QUERO",
    affiliate_url: str = "",
    gemini_api_key: str = "",
) -> Dict[str, Any]:
    """
    Assiste ao vídeo viral de referência via Gemini Multimodal (v1beta), extrai o ritmo e gancho vencedor,
    e cria um roteiro 100% inédito + novo prompt visual (trocando cenário/apresentador, mantendo produto fiel).
    """
    client = _get_gemini_client(gemini_api_key, timeout_ms=45000, api_version="v1beta")
    if client and ref_video_path.exists():
        try:
            vid_uri, vid_mime = _upload_and_wait_active(client, ref_video_path, "video/mp4")
            if vid_uri:
                schema = {
                    "type": "object",
                    "properties": {
                        "hook": {"type": "string"},
                        "narration_script": {"type": "string"},
                        "specific_hashtags": {"type": "array", "items": {"type": "string"}},
                        "scene_background_prompt": {"type": "string"},
                    },
                    "required": ["hook", "narration_script", "specific_hashtags", "scene_background_prompt"],
                }
                style_guard = (
                    "MODO SEM PESSOAS: Proibido incluir modelos humanos; apenas movimento de câmera sobre o produto apoiado."
                    if visual_style == "product_only_flatlay"
                    else "Descreva em inglês um NOVO cenário doméstico/estúdio e novas mãos/ângulo (diferente do vídeo original, sem rosto do criador anterior) seguindo o mesmo ritmo e enquadramento dinâmico."
                )
                prompt = (
                    f"Analise o ritmo, enquadramento e estrutura de gancho deste vídeo viral de referência. "
                    f"Agora crie uma versão 100% INÉDITA e autoral para divulgar o produto: '{product_title}' (Categoria: {category}).\n"
                    f"{style_guard}\n"
                    "REGRAS OBRIGATÓRIAS:\n"
                    "1. Gancho forte nos 3 primeiros segundos em português brasileiro natural (sem copiar frases exatas do vídeo original).\n"
                    "2. Roteiro de fala entre 32 e 45 palavras (~12 a 15 segundos), PROIBIDO citar preços em Reais, descontos, cupom ou 'só hoje'.\n"
                    "3. Termine SEMPRE com chamada direta para clicar na sacolinha: 'Toca na sacolinha laranja aqui embaixo para conferir enquanto ainda tem estoque!'\n"
                    "4. Gere 4 hashtags específicas do produto (NÃO use #achadinhos nem #shopee)."
                )
                for model_name in TEXT_MODEL_CHAIN:
                    try:
                        interaction = client.interactions.create(
                            model=model_name,
                            input=[
                                {"type": "video", "uri": vid_uri, "mime_type": vid_mime},
                                {"type": "text", "text": prompt},
                            ],
                            response_format={
                                "type": "text",
                                "mime_type": "application/json",
                                "schema": schema,
                            },
                        )
                        if interaction.output_text:
                            data = json.loads(interaction.output_text)
                            cleaned_script, warnings = sanitize_script_for_multichannel(
                                data.get("narration_script", "")
                            )
                            shopee_tags, social_tags = sanitize_shopee_hashtags(
                                data.get("specific_hashtags", []), product_title
                            )
                            kw_upper = (dm_keyword or "QUERO").strip().upper()
                            return {
                                "hook": data.get("hook", ""),
                                "narration_script": cleaned_script,
                                "hashtags_shopee": shopee_tags,
                                "hashtags_social": social_tags,
                                "dm_keyword": kw_upper,
                                "dm_reply_text": (
                                    f"Oi! Aqui está o link direto com segurança para conferir *{product_title[:55]}*: "
                                    f"{affiliate_url or '[SEU_LINK_AFILIADO]'} ✨"
                                ),
                                "visual_prompt": data.get("scene_background_prompt", ""),
                                "compliance_warnings": warnings,
                                "engine_used": f"{model_name}_viral_analysis",
                            }
                    except Exception:
                        continue
        except Exception:
            pass

    # Fallback seguro usando o copywriter padrão
    return generate_viral_creative_copy(
        product_title=product_title,
        category=category,
        visual_style=visual_style,
        dm_keyword=dm_keyword,
        affiliate_url=affiliate_url,
        gemini_api_key=gemini_api_key,
    )


def generate_omni_remix_video(
    reference_image_path: Path,
    reference_video_path: Path,
    visual_prompt: str,
    output_mp4_path: Path,
    gemini_api_key: str = "",
    duration_str: str = "10s",
) -> Optional[Path]:
    """
    Recria um vídeo 100% novo no `gemini-omni-1.2-flash` combinando:
    - Foto oficial do produto (preserva cor, rótulo e formato fiéis)
    - Vídeo viral de referência (herda ritmo, movimento de câmera e energia, mas em novo cenário/apresentador).
    """
    client = _get_gemini_client(gemini_api_key, timeout_ms=165000, api_version="v1beta")
    if not client or not reference_image_path.exists() or not reference_video_path.exists():
        return None
    try:
        img_uri, img_mime = _upload_and_wait_active(client, reference_image_path, "image/png")
        vid_uri, vid_mime = _upload_and_wait_active(client, reference_video_path, "video/mp4")
        if not img_uri or not vid_uri:
            return None

        prompt_text = (
            f"{visual_prompt}. Full-bleed 9:16 vertical real-world lifestyle video filling 100% of the frame edge-to-edge. "
            "Place the exact product from the reference image naturally into the real scene (table, kitchen, bedroom, or hand in use), "
            "NEVER show a square picture frame, studio border, catalog box, or pasted photo collage. "
            "Follow the camera movement, pacing, and visual energy of the reference video with a brand-new environment and NO copied faces. "
            "Strictly preserve realistic human hand anatomy (5 natural fingers, ergonomic grip matching real-world physics) and keep the product's exact shape, buttons, and label 100% faithful without inventing extra parts, floating blades, or warping geometry. No text overlays, no watermarks."
        )
        interaction = client.interactions.create(
            model="gemini-omni-1.2-flash",
            input=[
                {"type": "image", "uri": img_uri, "mime_type": img_mime},
                {"type": "video", "uri": vid_uri, "mime_type": vid_mime},
                {"type": "text", "text": prompt_text},
            ],
            response_format={
                "type": "video",
                "delivery": "uri",
                "aspect_ratio": "9:16",
                "duration": duration_str,
                "resolution": "720p",
            },
        )
        out_vid = getattr(interaction, "output_video", None)
        if not out_vid:
            return None
        output_mp4_path.parent.mkdir(parents=True, exist_ok=True)
        if getattr(out_vid, "uri", None):
            vid_bytes = client.files.download(file=out_vid.uri)
            output_mp4_path.write_bytes(vid_bytes)
            record_ai_usage("gemini_video", success=True)
            return output_mp4_path
        if getattr(out_vid, "data", None):
            output_mp4_path.write_bytes(base64.b64decode(out_vid.data))
            record_ai_usage("gemini_video", success=True)
            return output_mp4_path
    except Exception as exc:
        print(f"[gemini_brain] Omni video falhou: {type(exc).__name__}: {exc}")
        record_ai_usage("gemini_video", success=False, error_text=f"{type(exc).__name__}: {exc}")
    return None


def plan_jarvis_action(
    command: str,
    db_snapshot: Dict[str, Any],
    gemini_api_key: str,
) -> Dict[str, Any]:
    """
    Planeja ações determinísticas do Jarvis com base EXCLUSIVA nos dados reais do banco.
    Nunca inventa produtos, IDs, preços ou links.
    """
    valid_product_ids = {
        int(p["id"]) for p in (db_snapshot.get("products") or []) if p and p.get("id")
    }
    low = command.lower()

    # Fallback determinístico (caso Gemini esteja sem chave/cota)
    fallback_actions: List[str] = ["list_products"]
    if any(k in low for k in ("vídeo", "video", "gere", "gerar", "crie", "criar", "narração", "narracao")):
        fallback_actions.append("queue_videos")
    if any(k in low for k in ("telegram", "publicar", "disparar", "agendar", "grupo")):
        fallback_actions.append("schedule_telegram")
    fallback_ids = sorted(valid_product_ids, reverse=True)[:3]

    client = _get_gemini_client(gemini_api_key, timeout_ms=12000)
    if not client:
        return {
            "actions": fallback_actions,
            "product_ids": fallback_ids,
            "reply": "",
        }

    try:
        from google.genai import types

        prompt = (
            "Você é o Jarvis, assistente operacional do Affiliate Factory OS.\n"
            "REGRAS RÍGIDAS:\n"
            "1. Use EXCLUSIVAMENTE os dados reais deste snapshot do banco de dados.\n"
            "2. NUNCA invente produtos, títulos, preços, links, vendas ou agendamentos.\n"
            "3. Só inclua em product_ids IDs que existam exatamente em snapshot.products.\n"
            "4. Escolha apenas ações suportadas em actions:\n"
            "   - 'list_products': listar produtos reais disponíveis\n"
            "   - 'queue_videos': colocar os product_ids na fila sequencial de vídeo + narração\n"
            "   - 'schedule_telegram': agendar disparo desses product_ids no Telegram (respeitando 08:00-22:00 BRT)\n"
            "   - 'status_only': apenas responder status da fila/agendamentos/capacidade\n"
            "5. Se não houver produtos no snapshot, retorne actions=['status_only'], product_ids=[], e diga claramente para o usuário buscar produtos em Ofertas em Alta ou capturar um link.\n\n"
            f"COMANDO DO USUÁRIO: {command}\n\n"
            f"SNAPSHOT REAL DO BANCO:\n{json.dumps(db_snapshot, ensure_ascii=False)}"
        )

        for model_name in TEXT_MODEL_CHAIN:
            try:
                resp = client.models.generate_content(
                    model=model_name,
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        temperature=0.1,
                        response_mime_type="application/json",
                        response_schema={
                            "type": "OBJECT",
                            "properties": {
                                "actions": {
                                    "type": "ARRAY",
                                    "items": {"type": "STRING"},
                                },
                                "product_ids": {
                                    "type": "ARRAY",
                                    "items": {"type": "INTEGER"},
                                },
                                "reply": {"type": "STRING"},
                            },
                            "required": ["actions", "product_ids", "reply"],
                        },
                    ),
                )
                record_ai_usage("gemini_text", success=True)
                parsed = json.loads(resp.text or "{}")
                allowed_actions = {"list_products", "queue_videos", "schedule_telegram", "status_only"}
                actions = [a for a in (parsed.get("actions") or []) if a in allowed_actions]
                pids = [int(pid) for pid in (parsed.get("product_ids") or []) if int(pid) in valid_product_ids]
                return {
                    "actions": actions or fallback_actions,
                    "product_ids": pids[:3],
                    "reply": str(parsed.get("reply") or "").strip(),
                }
            except Exception:
                continue
    except Exception:
        pass

    # Fallback gratuito com raciocínio real via Groq (Llama 3.3 70B)
    from app.services.llm_router import call_groq_chat, parse_json_safe

    groq_prompt = (
        "Você é o Jarvis, assistente operacional do Affiliate Factory OS.\n"
        "REGRAS RÍGIDAS:\n"
        "1. Use EXCLUSIVAMENTE os dados reais deste snapshot do banco.\n"
        "2. NUNCA invente produtos, IDs, preços ou links.\n"
        "3. Retorne JSON válido com chaves: actions (array de strings entre: list_products, queue_videos, schedule_telegram, status_only), product_ids (array de inteiros existentes em snapshot.products), reply (string curta e natural em português).\n\n"
        f"COMANDO DO USUÁRIO: {command}\n\n"
        f"SNAPSHOT REAL DO BANCO:\n{json.dumps(db_snapshot, ensure_ascii=False)}"
    )
    groq_raw = call_groq_chat(groq_prompt, json_mode=True, temperature=0.1)
    groq_parsed = parse_json_safe(groq_raw)
    if groq_parsed:
        allowed_actions = {"list_products", "queue_videos", "schedule_telegram", "status_only"}
        actions = [a for a in (groq_parsed.get("actions") or []) if a in allowed_actions]
        pids = [int(pid) for pid in (groq_parsed.get("product_ids") or []) if int(pid) in valid_product_ids]
        return {
            "actions": actions or fallback_actions,
            "product_ids": pids[:3],
            "reply": str(groq_parsed.get("reply") or "").strip(),
        }

    return {
        "actions": fallback_actions,
        "product_ids": fallback_ids,
        "reply": "",
    }


def generate_omni_ai_video(
    reference_image_path: Path,
    visual_prompt: str,
    output_mp4_path: Path,
    gemini_api_key: str = "",
    duration_str: str = "10s",
) -> Optional[Path]:
    """
    Gera vídeo comercial real em movimento 9:16 (estilo Google Flow) usando `gemini-omni-1.2-flash`
    a partir da foto oficial do produto (mantendo rótulo, cores e formato fiéis).
    """
    client = _get_gemini_client(gemini_api_key, timeout_ms=150000, api_version="v1beta")
    if not client or not reference_image_path.exists():
        return None
    try:
        file_uri, mime = _upload_and_wait_active(client, reference_image_path, "image/png")
        if not file_uri:
            return None

        prompt_text = (
            f"{visual_prompt}. Full-bleed 9:16 vertical real-world lifestyle video filling 100% of the frame edge-to-edge. "
            "Place the exact product from the reference image naturally in a realistic home/lifestyle scene with natural lighting and smooth camera motion. "
            "NEVER show a square photo border or pasted catalog background. Keep shape, label, and colors 100% faithful. No text, no watermark."
        )
        interaction = client.interactions.create(
            model="gemini-omni-1.2-flash",
            input=[
                {"type": "image", "uri": file_uri, "mime_type": mime},
                {"type": "text", "text": prompt_text},
            ],
            response_format={
                "type": "video",
                "delivery": "uri",
                "aspect_ratio": "9:16",
                "duration": duration_str,
                "resolution": "720p",
            },
        )
        out_vid = getattr(interaction, "output_video", None)
        if not out_vid:
            return None
        output_mp4_path.parent.mkdir(parents=True, exist_ok=True)
        if getattr(out_vid, "uri", None):
            vid_bytes = client.files.download(file=out_vid.uri)
            output_mp4_path.write_bytes(vid_bytes)
            record_ai_usage("gemini_video", success=True)
            return output_mp4_path
        if getattr(out_vid, "data", None):
            output_mp4_path.write_bytes(base64.b64decode(out_vid.data))
            record_ai_usage("gemini_video", success=True)
            return output_mp4_path
    except Exception as exc:
        print(f"[gemini_brain] Omni video falhou: {type(exc).__name__}: {exc}")
        record_ai_usage("gemini_video", success=False, error_text=f"{type(exc).__name__}: {exc}")
    return None


def plan_jarvis_action(
    command: str,
    db_snapshot: Dict[str, Any],
    gemini_api_key: str,
) -> Dict[str, Any]:
    """
    Planeja ações determinísticas do Jarvis com base EXCLUSIVA nos dados reais do banco.
    Nunca inventa produtos, IDs, preços ou links.
    """
    valid_product_ids = {
        int(p["id"]) for p in (db_snapshot.get("products") or []) if p and p.get("id")
    }
    low = command.lower()

    # Fallback determinístico (caso Gemini esteja sem chave/cota)
    fallback_actions: List[str] = ["list_products"]
    if any(k in low for k in ("vídeo", "video", "gere", "gerar", "crie", "criar", "narração", "narracao")):
        fallback_actions.append("queue_videos")
    if any(k in low for k in ("telegram", "publicar", "disparar", "agendar", "grupo")):
        fallback_actions.append("schedule_telegram")
    fallback_ids = sorted(valid_product_ids, reverse=True)[:3]

    client = _get_gemini_client(gemini_api_key, timeout_ms=12000)
    if not client:
        return {
            "actions": fallback_actions,
            "product_ids": fallback_ids,
            "reply": "",
        }

    try:
        from google.genai import types

        prompt = (
            "Você é o Jarvis, assistente operacional do Affiliate Factory OS.\n"
            "REGRAS RÍGIDAS:\n"
            "1. Use EXCLUSIVAMENTE os dados reais deste snapshot do banco de dados.\n"
            "2. NUNCA invente produtos, títulos, preços, links, vendas ou agendamentos.\n"
            "3. Só inclua em product_ids IDs que existam exatamente em snapshot.products.\n"
            "4. Escolha apenas ações suportadas em actions:\n"
            "   - 'list_products': listar produtos reais disponíveis\n"
            "   - 'queue_videos': colocar os product_ids na fila sequencial de vídeo + narração\n"
            "   - 'schedule_telegram': agendar disparo desses product_ids no Telegram (respeitando 08:00-22:00 BRT)\n"
            "   - 'status_only': apenas responder status da fila/agendamentos/capacidade\n"
            "5. Se não houver produtos no snapshot, retorne actions=['status_only'], product_ids=[], e diga claramente para o usuário buscar produtos em Ofertas em Alta ou capturar um link.\n\n"
            f"COMANDO DO USUÁRIO: {command}\n\n"
            f"SNAPSHOT REAL DO BANCO:\n{json.dumps(db_snapshot, ensure_ascii=False)}"
        )

        for model_name in TEXT_MODEL_CHAIN:
            try:
                resp = client.models.generate_content(
                    model=model_name,
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        temperature=0.1,
                        response_mime_type="application/json",
                        response_schema={
                            "type": "OBJECT",
                            "properties": {
                                "actions": {
                                    "type": "ARRAY",
                                    "items": {"type": "STRING"},
                                },
                                "product_ids": {
                                    "type": "ARRAY",
                                    "items": {"type": "INTEGER"},
                                },
                                "reply": {"type": "STRING"},
                            },
                            "required": ["actions", "product_ids", "reply"],
                        },
                    ),
                )
                record_ai_usage("gemini_text", success=True)
                parsed = json.loads(resp.text or "{}")
                allowed_actions = {"list_products", "queue_videos", "schedule_telegram", "status_only"}
                actions = [a for a in (parsed.get("actions") or []) if a in allowed_actions]
                pids = [int(pid) for pid in (parsed.get("product_ids") or []) if int(pid) in valid_product_ids]
                return {
                    "actions": actions or fallback_actions,
                    "product_ids": pids[:3],
                    "reply": str(parsed.get("reply") or "").strip(),
                }
            except Exception:
                continue
    except Exception:
        pass

    # Fallback gratuito com raciocínio real via Groq (Llama 3.3 70B)
    from app.services.llm_router import call_groq_chat, parse_json_safe

    groq_prompt = (
        "Você é o Jarvis, assistente operacional do Affiliate Factory OS.\n"
        "REGRAS RÍGIDAS:\n"
        "1. Use EXCLUSIVAMENTE os dados reais deste snapshot do banco.\n"
        "2. NUNCA invente produtos, IDs, preços ou links.\n"
        "3. Retorne JSON válido com chaves: actions (array de strings entre: list_products, queue_videos, schedule_telegram, status_only), product_ids (array de inteiros existentes em snapshot.products), reply (string curta e natural em português).\n\n"
        f"COMANDO DO USUÁRIO: {command}\n\n"
        f"SNAPSHOT REAL DO BANCO:\n{json.dumps(db_snapshot, ensure_ascii=False)}"
    )
    groq_raw = call_groq_chat(groq_prompt, json_mode=True, temperature=0.1)
    groq_parsed = parse_json_safe(groq_raw)
    if groq_parsed:
        allowed_actions = {"list_products", "queue_videos", "schedule_telegram", "status_only"}
        actions = [a for a in (groq_parsed.get("actions") or []) if a in allowed_actions]
        pids = [int(pid) for pid in (groq_parsed.get("product_ids") or []) if int(pid) in valid_product_ids]
        return {
            "actions": actions or fallback_actions,
            "product_ids": pids[:3],
            "reply": str(groq_parsed.get("reply") or "").strip(),
        }

    return {
        "actions": fallback_actions,
        "product_ids": fallback_ids,
        "reply": "",
    }


