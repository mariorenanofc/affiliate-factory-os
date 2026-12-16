import re
from typing import Any, Dict, List
from urllib.parse import urlparse


# Fonte Única Canônica das 12 Regras de Negócio do Ecossistema
CANONICAL_BUSINESS_RULES: List[Dict[str, Any]] = [
    {
        "code": "RN-01",
        "pillar": "Seleção & Lucro",
        "title": "Filtro Oceano Azul (Comissão vs. Concorrência)",
        "plain_summary": "Prioriza anúncios que pagam pelo menos 12% de comissão, já provaram que vendem (25 a 300 vendas), têm poucos afiliados disputando (< 150) e ainda não possuem vídeo dominando o topo.",
        "metric_badge": "Comissão >= 12% • Score >= 80",
        "automated_in_system": True,
    },
    {
        "code": "RN-02",
        "pillar": "Seleção & Lucro",
        "title": "Matemática do Cookie de 7 Dias (Shopee)",
        "plain_summary": "Quando alguém clica no seu produto na Shopee, tudo o que essa pessoa comprar nos próximos 7 dias (sem clicar em outro afiliado) gera comissão para você. Produtos baratos de curiosidade (R$ 19 a R$ 69) funcionam como iscas.",
        "metric_badge": "Janela de 7 dias no App",
        "automated_in_system": True,
    },
    {
        "code": "RN-03",
        "pillar": "Organização de Contas",
        "title": "Regra 80/20 da Vitrine Pública",
        "plain_summary": "80% dos vídeos são do tema principal do perfil e entram na Vitrine pública; 20% são oportunidades sazonais avulsas publicadas só no feed de vídeo (desmarcando 'Adicionar à vitrine') para não bagunçar a loja.",
        "metric_badge": "80% Vitrine • 20% Só Feed",
        "automated_in_system": True,
    },
    {
        "code": "RN-04",
        "pillar": "Organização de Contas",
        "title": "Isolamento Seguro Multi-CPF",
        "plain_summary": "Você pode gerenciar mais de uma conta (ex: seu CPF + CPF do cônjuge), desde que cada conta tenha CPF, telefone e e-mail próprios e nunca repita exatamente o mesmo arquivo de vídeo bruto.",
        "metric_badge": "1 CPF + 1 E-mail por Conta",
        "automated_in_system": True,
    },
    {
        "code": "RN-05",
        "pillar": "Blindagem de Vídeo",
        "title": "Produto 100% Idêntico (Zero 'Produto Irrelevante')",
        "plain_summary": "A Shopee bloqueia vídeos quando a IA altera botões, cores ou formato do item. Nosso sistema recorta a foto real do anúncio e gera apenas o cenário ao redor, mantendo o produto 100% fiel.",
        "metric_badge": "Pixels Originais Preservados",
        "automated_in_system": True,
    },
    {
        "code": "RN-06",
        "pillar": "Blindagem de Vídeo",
        "title": "Proteção Automática Moda Praia & Íntima",
        "plain_summary": "Em biquínis, maiôs, sungas ou lingeries, geradores de vídeo bloqueiam modelos humanos por suspeita de nudez. O sistema ativa sozinho o modo 'Apenas Produto na Mesa' sem pessoas.",
        "metric_badge": "Modo Sem Modelo Humano",
        "automated_in_system": True,
    },
    {
        "code": "RN-07",
        "pillar": "Blindagem de Vídeo",
        "title": "Um Único Vídeo para 3 Canais (Sem Preço Falado)",
        "plain_summary": "O Mercado Livre Clips reprova vídeos que falam preços em Reais, descontos ou 'só hoje'. O roteirista limpa esses termos automaticamente para que o mesmo vídeo rode na Shopee, ML Clips e Instagram.",
        "metric_badge": "Shopee + ML Clips + Reels",
        "automated_in_system": True,
    },
    {
        "code": "RN-08",
        "pillar": "Blindagem de Vídeo",
        "title": "Formato Vertical 9:16 (>= 11,5s) e Zona Livre de Botões",
        "plain_summary": "Todo vídeo sai em 1080x1920 com mais de 11 segundos, sem marca d'água e com legendas centralizadas longe dos botões laterais de curtir e do cartão inferior de compra.",
        "metric_badge": "1080x1920 • Safe-Zone Ativa",
        "automated_in_system": True,
    },
    {
        "code": "RN-09",
        "pillar": "Distribuição & Alcance",
        "title": "Hashtags Limpas Específicas do Produto",
        "plain_summary": "No Shopee Vídeo, tags genéricas (#achadinhos, #shopee, #fyp) atrapalham a busca. O sistema entrega apenas 3 a 4 hashtags exatas do nome e função do produto.",
        "metric_badge": "3 a 4 Tags Exatas",
        "automated_in_system": True,
    },
    {
        "code": "RN-10",
        "pillar": "Distribuição & Alcance",
        "title": "Música em Alta em Volume 0% e Direitos Autorais",
        "plain_summary": "Nunca reposte vídeos de outras pessoas (evita bloqueio por direitos autorais). Ao postar no Shopee Vídeo, adicione uma música em alta da plataforma e zere o volume dela (0%) para manter a locução clara.",
        "metric_badge": "Zero Copyright Alheio",
        "automated_in_system": False,
    },
    {
        "code": "RN-11",
        "pillar": "Distribuição & Alcance",
        "title": "Antecipação Sazonal de 35 Dias + Gatilho Direct",
        "plain_summary": "Publicamos produtos sazonais 35 dias antes do pico (Verão, Volta às Aulas, Mães, 11.11, Natal) e usamos 'Comente QUERO' no Instagram para enviar o link no Direct em segundos.",
        "metric_badge": "Janela Preditiva T+35d",
        "automated_in_system": True,
    },
    {
        "code": "RN-12",
        "pillar": "Financeiro & Leis",
        "title": "Cálculo Líquido Real (Entregas Concluídas + INSS PF)",
        "plain_summary": "A comissão só libera após o cliente receber o pedido (~85% concluem), tem retenção de 11% de INSS na Pessoa Física, saque mínimo de R$ 10,00 e pagamento próximo ao dia 10. Itens proibidos (encapsulados, vapes, réplicas) são barrados na origem.",
        "metric_badge": "Saque >= R$ 10 • Dia 10",
        "automated_in_system": True,
    },
]

INSS_PF_RATE = 0.11
DEFAULT_COMPLETION_RATE = 0.85
MIN_PAYOUT_BRL = 10.0


def sanitizar_texto_livre(texto: str, max_len: int = 400) -> str:
    if not texto:
        return ""
    limpo = re.sub(r"<[^>]*>", "", texto)
    limpo = re.sub(r"javascript:|data:|vbscript:", "", limpo, flags=re.IGNORECASE)
    # Remove expressões compactas / templates de código (ex.: 3 * {array}, ${...}, {{...}})
    limpo = re.sub(r"\$\{[^}]*\}|\{\{[^}]*\}\}|\b\d+\s*\*\s*\{[^}]*\}", "", limpo)
    limpo = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", limpo)
    limpo = re.sub(r"\s+", " ", limpo).strip()
    return limpo[:max_len]


def url_segura(raw_url: str) -> str:
    if not raw_url:
        return ""
    u = raw_url.strip()
    if u.startswith("/media/"):
        return u
    try:
        parsed = urlparse(u)
        if parsed.scheme in ("https", "http") and parsed.netloc:
            return u
    except Exception:
        pass
    return ""


def calculate_net_unit_earnings(price: float, commission_rate_pct: float, account_type: str = "pf") -> Dict[str, float]:
    gross = price * (commission_rate_pct / 100.0)
    inss_discount = gross * INSS_PF_RATE if account_type == "pf" else 0.0
    net_per_completed_sale = max(0.0, gross - inss_discount)
    return {
        "gross_commission": round(gross, 2),
        "inss_discount": round(inss_discount, 2),
        "net_commission": round(net_per_completed_sale, 2),
    }


def simulate_monthly_affiliate_income(
    videos_per_day: int = 5,
    avg_product_price: float = 54.90,
    avg_commission_pct: float = 16.0,
    orders_per_video_month: float = 3.2,
    account_type: str = "pf",
) -> Dict[str, Any]:
    """
    Simulador transparente calibrado com os números reais do estudo (Vídeo 1: 46 vídeos -> 466 pedidos -> R$ 1.803 brutos):
    Mostra pedidos gerados, pedidos efetivamente entregues/concluídos (85%), desconto INSS PF (11%) e valor líquido real na conta.
    """
    videos_month = max(1, videos_per_day) * 30
    estimated_orders_total = round(videos_month * max(0.2, orders_per_video_month))
    completed_orders = round(estimated_orders_total * DEFAULT_COMPLETION_RATE)

    gmv_total = completed_orders * avg_product_price
    gross_commission = gmv_total * (avg_commission_pct / 100.0)
    inss_withholding = gross_commission * INSS_PF_RATE if account_type == "pf" else 0.0
    net_payout = max(0.0, gross_commission - inss_withholding)

    return {
        "videos_per_day": videos_per_day,
        "videos_in_30_days": videos_month,
        "estimated_total_orders": estimated_orders_total,
        "completed_delivered_orders": completed_orders,
        "completion_rate_pct": int(DEFAULT_COMPLETION_RATE * 100),
        "total_gmv_sold_brl": round(gmv_total, 2),
        "gross_commission_brl": round(gross_commission, 2),
        "inss_discount_brl": round(inss_withholding, 2),
        "net_payout_brl": round(net_payout, 2),
        "eligible_for_payout": net_payout >= MIN_PAYOUT_BRL,
        "payout_schedule_note": "Pagamento liberado próximo ao dia 10 do mês seguinte sobre os pedidos já entregues e confirmados pelo cliente.",
    }
