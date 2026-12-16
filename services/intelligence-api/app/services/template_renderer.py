from __future__ import annotations

import re
from typing import Any, Dict, Optional


def format_brl(value: float) -> str:
    formatted = f"{value:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"R$ {formatted}"


def build_template_variables(
    product: Dict[str, Any],
    coupon_code: str = "",
    public_site_url: str = "http://localhost:3000/ofertas",
) -> Dict[str, str]:
    """Monta as 13 variáveis canônicas de disparo a partir de um produto."""
    price = float(product.get("price") or 0.0)
    old_price = float(product.get("old_price") or 0.0)
    platform = str(product.get("platform") or "shopee").lower()
    store_name = "Shopee" if platform == "shopee" else "Mercado Livre"
    aff_url = str(product.get("affiliate_url") or product.get("original_url") or "").strip()
    orig_url = str(product.get("original_url") or aff_url).strip()

    preco_de_str = f"de {format_brl(old_price)}" if old_price > price and old_price > 0 else ""
    preco_por_str = f"por {format_brl(price)}" if price > 0 else ""

    parcelamento = ""
    if price >= 30.0:
        parcela = price / 12.0 if price >= 100.0 else price / 6.0
        n_parc = 12 if price >= 100.0 else 6
        parcelamento = f"💳 em até {n_parc}x de {format_brl(parcela)}"

    return {
        "gatilho_de_venda": str(product.get("sales_trigger") or "").strip(),
        "titulo": str(product.get("title") or "Produto em Oferta").strip(),
        "preco_de": preco_de_str,
        "preco_por": preco_por_str,
        "parcelamento": parcelamento,
        "recorrencia": "",
        "frete": "🚚 Frete Grátis disponível" if price >= 19.0 else "",
        "cupom": (coupon_code or str(product.get("coupon_code") or "")).strip(),
        "informacao_extra": str(product.get("extra_info") or "").strip(),
        "link_comissionado": aff_url or "[SEU_LINK_AFILIADO]",
        "loja": store_name,
        "link_site_promos_pagina_inicial": public_site_url,
        "link_comissionado_2": orig_url or aff_url,
    }


def _apply_conditional_blocks(template: str, variables: Dict[str, str]) -> str:
    pattern = re.compile(r"\{\{#([a-zA-Z0-9_]+)\}\}(.*?)\{\{/\1\}\}", re.DOTALL)

    def _repl(match: re.Match[str]) -> str:
        key = match.group(1)
        inner = match.group(2)
        val = variables.get(key, "").strip()
        return inner if val else ""

    prev = ""
    current = template
    for _ in range(4):
        if current == prev:
            break
        prev = current
        current = pattern.sub(_repl, current)
    return current


def render_dispatch_message(
    product: Dict[str, Any],
    template_cfg: Optional[Dict[str, Any]] = None,
    coupon_code: str = "",
    public_site_url: str = "http://localhost:3000/ofertas",
    target: str = "whatsapp",
) -> str:
    """
    Motor único de renderização de texto de disparo (Modo Simples e Modo Avançado).
    Suporta WhatsApp (*negrito*, _itálico_, ~rasurado~) e Telegram HTML (<b>, <i>, <s>).
    """
    vars_map = build_template_variables(
        product=product,
        coupon_code=coupon_code,
        public_site_url=public_site_url,
    )
    cfg = template_cfg or {}
    mode = str(cfg.get("mode") or "simple")

    if mode == "advanced" and str(cfg.get("raw_template") or "").strip():
        rendered = _apply_conditional_blocks(str(cfg["raw_template"]), vars_map)
        for k, v in vars_map.items():
            rendered = rendered.replace(f"{{{{{k}}}}}", v)
        rendered = re.sub(r"\n{3,}", "\n\n", rendered).strip()
    else:
        t_emoji = str(cfg.get("title_emoji") or "🛍️").strip()
        p_before = str(cfg.get("price_before_emoji") or "💸").strip()
        p_after = str(cfg.get("price_after_emoji") or "🚨").strip()
        cta = str(cfg.get("cta_text") or "👉Link p/ comprar:").strip()
        footer = str(cfg.get("footer_text") or "").strip()

        lines = []
        if vars_map["gatilho_de_venda"]:
            lines.append(f"🔥 {vars_map['gatilho_de_venda']}")
            lines.append("")
        lines.append(f"{t_emoji} *{vars_map['titulo']}*".strip())
        if vars_map["preco_de"]:
            lines.append(f"~{vars_map['preco_de']}~")
        if vars_map["preco_por"]:
            lines.append(f"{p_before} *{vars_map['preco_por']}* {p_after}".strip())
        if vars_map["parcelamento"]:
            lines.append(vars_map["parcelamento"])
        if vars_map["cupom"]:
            lines.append(f"🎟️ Use o cupom: *{vars_map['cupom']}*")
        if vars_map["informacao_extra"]:
            lines.append(f"ℹ️ {vars_map['informacao_extra']}")
        lines.append("")
        lines.append(f"{cta} {vars_map['link_comissionado']}".strip())
        if footer:
            lines.append("")
            lines.append(f"_{footer}_")
        rendered = "\n".join(lines).strip()

    if target == "telegram_html":
        # Converte formatação simples estilo WhatsApp para HTML seguro do Telegram
        rendered = re.sub(r"\*([^*\n]+)\*", r"<b>\1</b>", rendered)
        rendered = re.sub(r"_([^_\n]+)_", r"<i>\1</i>", rendered)
        rendered = re.sub(r"~([^~\n]+)~", r"<s>\1</s>", rendered)

    return rendered
