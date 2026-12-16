import re
from typing import Any, Dict, List, Tuple

# Categorias estritamente proibidas por leis brasileiras (ANVISA/CONAR) ou Políticas Shopee/Mercado Livre
BLOCKED_KEYWORDS = [
    "encapsulado",
    "emagrecedor milagroso",
    "sibutramina",
    "minoxidil manipulado",
    "anabolizante",
    "cigarro eletrônico",
    "pod descartável",
    "vape",
    "essência narguilé",
    "réplica",
    "primeira linha aaa",
    "clone perfeito",
    "arma de fogo",
    "munição",
    "bloqueador de sinal",
    "tv box desbloqueado",
    "iptv vitalício",
    "remédio controlado",
]

# Produtos que sofrem falso-positivo de nudez/moderação se gerados com modelos humanos (Caso real do Vídeo 1!)
SENSITIVE_SKIN_KEYWORDS = [
    "biquíni",
    "biquini",
    "maiô",
    "maio",
    "sunga",
    "lingerie",
    "calcinha",
    "sutiã",
    "sutia",
    "cinta modeladora",
    "pijama renda",
    "moda praia",
]

# Termos proibidos no áudio/legenda do Mercado Livre Clips (preços, descontos temporários, marcas d'água externas)
MELI_FORBIDDEN_SCRIPT_PATTERNS = [
    (r"r\$\s*\d+", "Menção explícita de preço em Reais (proibido no Mercado Livre Clips)"),
    (r"\b\d+\s*reais\b", "Menção falada de preço em Reais (proibido no Mercado Livre Clips)"),
    (r"\b\d+%\s*(off|de desconto)\b", "Promessa de percentual de desconto (reprova no ML Clips)"),
    (r"\bsó hoje\b", "Gatilho de urgência temporal datada (reprova no ML Clips)"),
    (r"\búltimas unidades\b", "Alegação de estoque sem comprovação (risco de moderação)"),
    (r"\bcupom\b", "Menção a cupom volátil no vídeo (proibido no ML Clips)"),
    (r"\btiktok\b|\bkwai\b", "Menção a plataforma concorrente no criativo"),
]

# Termos que geram alertas nas Diretrizes da Comunidade do Shopee Vídeo (promessa irreal / manipulação de engajamento)
SHOPEE_COMMUNITY_FORBIDDEN_PATTERNS = [
    (
        r"\b(milagroso|milagrosa|100%\s*garantido|resultado\s+garantido|cura\s+definitiva)\b",
        "Promessa de resultado irreal ou milagroso (Diretriz Shopee Vídeo)",
        "praticidade real no dia a dia",
    ),
    (
        r"\b(curte\s+e\s+comenta\s+pra\s+ganhar|comenta\s+eu\s+quero\s+pra\s+ganhar|sorteio|pix\s+gr[aá]tis)\b",
        "Manipulação de engajamento por benefício falso (Diretriz Shopee Vídeo)",
        "confira os detalhes na sacolinha",
    ),
]

# Hashtags genéricas que poluem a indexação do Shopee Vídeo (Estratégia validada no Vídeo 1)
GENERIC_SPAM_HASHTAGS = {
    "#achadinhos",
    "#shopee",
    "#shopeebrasil",
    "#achadinhosdashopee",
    "#mercadolivre",
    "#fyp",
    "#foryou",
    "#viral",
    "#fy",
    "#rendaextra",
}


def compute_blue_ocean_score(
    price: float,
    commission_rate: float,
    sales_count: int,
    affiliate_competition: int,
    has_ranking_video: bool,
) -> Tuple[int, List[str]]:
    """
    Calcula o Score 'Oceano Azul' (0 a 100) unindo os critérios dos 2 vídeos:
    1. Comissão >= 12% (ideal 15% a 30%)
    2. Demanda validada mas não saturada (ideal 25 a 350 vendas)
    3. Concorrência de afiliados controlada (< 150 promovendo)
    4. Ausência de vídeo no ranking do anúncio (bônus decisivo)
    5. Potencial de Cookie de 7 dias (ticket acessível R$ 20 a R$ 130 gera impulso imediato)
    """
    score = 50
    notes: List[str] = []

    # 1. Comissão
    if commission_rate >= 18:
        score += 22
        notes.append(f"Comissão excelente ({commission_rate:.1f}%), muito acima da média.")
    elif commission_rate >= 12:
        score += 14
        notes.append(f"Comissão saudável ({commission_rate:.1f}%) dentro da meta (>= 12%).")
    elif commission_rate >= 7:
        score += 2
        notes.append(f"Comissão moderada ({commission_rate:.1f}%): depende de volume ou Cookie 7 dias.")
    else:
        score -= 22
        notes.append(f"Comissão baixa ({commission_rate:.1f}%): evite esforço manual salvo produto ultra-viral.")

    # 2. Vendas (Validação vs Saturação)
    if 25 <= sales_count <= 300:
        score += 16
        notes.append(f"Ponto doce de demanda ({sales_count} vendas): produto validado e ainda pouco explorado.")
    elif 5 <= sales_count < 25:
        score += 6
        notes.append(f" Início de tração ({sales_count} vendas): pouca prova social, mas zero saturação.")
    elif 300 < sales_count <= 1500:
        score += 8
        notes.append(f"Demanda forte ({sales_count} vendas): exige gancho criativo forte nos 3 primeiros segundos.")
    elif sales_count > 1500:
        score -= 8
        notes.append(f"Alta exposição ({sales_count} vendas): provável disputa com grandes perfis de achadinhos.")
    else:
        score -= 10
        notes.append("Zero ou pouquíssimas vendas no anúncio: valide avaliações do vendedor antes de divulgar.")

    # 3. Concorrência de afiliados
    if affiliate_competition <= 60:
        score += 10
        notes.append(f"Baixíssima concorrência ({affiliate_competition} afiliados).")
    elif affiliate_competition <= 160:
        score += 4
    else:
        score -= 12
        notes.append(f"Concorrência elevada ({affiliate_competition} afiliados promovendo).")

    # 4. Ranking de vídeo
    if not has_ranking_video:
        score += 12
        notes.append("Sem vídeo dominante no ranking: grande chance de assumir o topo do anúncio!")
    else:
        score -= 5

    # 5. Efeito Cookie 7 dias (Ticket de impulso)
    if 19.0 <= price <= 119.0:
        score += 5
        notes.append(f"Ticket de compra por impulso (R$ {price:.2f}): excelente isca para o Cookie de 7 dias.")

    return max(5, min(99, score)), notes


def evaluate_product_compliance(
    title: str,
    category: str = "",
    price: float = 49.90,
    commission_rate: float = 15.0,
    sales_count: int = 80,
    affiliate_competition: int = 40,
    has_ranking_video: bool = False,
) -> Dict[str, Any]:
    combined = f"{title} {category}".lower()

    # 1. Check hard-blocked legal/platform categories
    for kw in BLOCKED_KEYWORDS:
        if kw in combined:
            return {
                "status": "blocked",
                "visual_style": "blocked",
                "blue_ocean_score": 0,
                "notes": [
                    f"BLOQUEADO POR COMPLIANCE: Termo sensível detectado ('{kw}').",
                    "Viola diretrizes de moderação da Shopee/Mercado Livre ou normas sanitárias/direitos de marca (risco real de banimento de CPF).",
                ],
            }

    score, notes = compute_blue_ocean_score(
        price=price,
        commission_rate=commission_rate,
        sales_count=sales_count,
        affiliate_competition=affiliate_competition,
        has_ranking_video=has_ranking_video,
    )

    # 2. Check skin/swimwear false-positive moderation risk
    visual_style = "studio_lifestyle"
    status = "approved"
    for skw in SENSITIVE_SKIN_KEYWORDS:
        if skw in combined:
            visual_style = "product_only_flatlay"
            status = "warning"
            notes.insert(
                0,
                f"MODERAÇÃO INTELIGENTE ('{skw}'): Forçado modo 'Apenas Produto / Flat-Lay' sem modelo humano para evitar bloqueio por possível nudez (lição do Vídeo 1).",
            )
            break

    notes.append(
        "DIREITOS AUTORAIS: Proibido baixar vídeos de terceiros com rosto/marca d'água. O sistema gerará ativo 100% autoral preservando a foto oficial do produto."
    )

    return {
        "status": status,
        "visual_style": visual_style,
        "blue_ocean_score": score,
        "notes": notes,
    }


def sanitize_script_for_multichannel(script_text: str) -> Tuple[str, List[str]]:
    """
    Garante que o roteiro seja 100% aceito simultaneamente no Shopee Vídeo,
    Mercado Livre Clips e Instagram Reels (removendo menções de preço, cupom ou urgência datada).
    """
    warnings: List[str] = []
    cleaned = script_text.strip()

    for pattern, reason in MELI_FORBIDDEN_SCRIPT_PATTERNS:
        if re.search(pattern, cleaned, flags=re.IGNORECASE):
            warnings.append(f"Ajuste automático ML Clips: {reason}.")
            cleaned = re.sub(pattern, "um valor super acessível", cleaned, flags=re.IGNORECASE)

    for pattern, reason, replacement in SHOPEE_COMMUNITY_FORBIDDEN_PATTERNS:
        if re.search(pattern, cleaned, flags=re.IGNORECASE):
            warnings.append(f"Proteção Shopee Vídeo: {reason}.")
            cleaned = re.sub(pattern, replacement, cleaned, flags=re.IGNORECASE)

    return cleaned, warnings


def sanitize_shopee_hashtags(raw_hashtags: List[str], product_title: str) -> Tuple[str, str]:
    """
    Retorna (hashtags_shopee_limpas, hashtags_redes_sociais).
    Na Shopee Vídeo: mantém apenas tags específicas do produto (sem #achadinhos / #shopee).
    No Instagram/TikTok: combina as tags específicas com tags de descoberta social.
    """
    clean_specific: List[str] = []
    for tag in raw_hashtags:
        t = tag.strip().lower()
        if not t.startswith("#"):
            t = f"#{re.sub(r'[^a-z0-9à-ú]', '', t)}"
        if len(t) > 2 and t not in GENERIC_SPAM_HASHTAGS and t not in clean_specific:
            clean_specific.append(t)

    if len(clean_specific) < 3:
        words = [
            re.sub(r"[^a-z0-9à-ú]", "", w.lower())
            for w in product_title.split()
            if len(w) >= 4
        ]
        for w in words[:4]:
            candidate = f"#{w}"
            if candidate not in GENERIC_SPAM_HASHTAGS and candidate not in clean_specific:
                clean_specific.append(candidate)

    # Limita a até 3 hashtags específicas curtas para caber com folga no limite de 150 caracteres da Shopee Vídeo
    compact_tags: List[str] = []
    total_len = 0
    for tag in clean_specific[:3]:
        if len(tag) > 22:
            continue
        add_len = len(tag) + (1 if compact_tags else 0)
        if total_len + add_len > 55:
            break
        compact_tags.append(tag)
        total_len += add_len

    shopee_str = " ".join(compact_tags or clean_specific[:2])[:55].strip()
    social_str = " ".join(clean_specific[:4] + ["#achadinhosuteis", "#dicasdecasa"])
    return shopee_str, social_str
