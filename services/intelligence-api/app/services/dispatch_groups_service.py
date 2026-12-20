from __future__ import annotations

import json
import re
from datetime import timedelta
from typing import Any, Dict, List, Optional, Tuple

from app.database import row_to_dict
from app.services.scheduler_service import (
    SP_TZ,
    _append_audit_entry,
    format_utc_iso,
    now_utc,
    parse_iso_utc,
)

ALLOWED_TEMPLATE_VARS = (
    "titulo",
    "preco",
    "preco_antigo",
    "desconto",
    "cupom",
    "parcelamento",
    "marketplace",
    "link",
)

DEFAULT_DISPATCH_TEMPLATE = (
    "🔥 *{titulo}*\n"
    "💸 Por *{preco}* ({desconto} OFF)\n"
    "🏷️ De ~{preco_antigo}~\n"
    "🎟️ Cupom: {cupom}\n"
    "💳 {parcelamento}\n"
    "🛒 Loja: {marketplace}\n"
    "👉 {link}\n\n"
    "_Grupo independente de ofertas. Promoção sujeita a alteração de preço e estoque._"
)

DISPATCH_PRESETS: Dict[str, Dict[str, Any]] = {
    "vip_safe": {
        "preset_key": "vip_safe",
        "name": "Grupo VIP — Seguro",
        "target_group": "Achadinhos & Ofertas VIP",
        "channel": "whatsapp_queue",
        "min_discount_pct": 15.0,
        "price_min": 15.0,
        "price_max": 120.0,
        "min_sales": 50,
        "keywords_required": [],
        "keywords_blocked": ["ebook", "digital", "curso"],
        "stores": ["shopee"],
        "daily_limit": 6,
        "window_start": "08:00",
        "window_end": "22:00",
        "min_interval_minutes": 45,
        "approval_mode": "manual",
        "queue_ttl_hours": 12,
        "dedupe_days": 7,
        "template": DEFAULT_DISPATCH_TEMPLATE,
    },
    "vip_growth": {
        "preset_key": "vip_growth",
        "name": "Grupo VIP — Crescimento",
        "target_group": "Achadinhos & Ofertas VIP",
        "channel": "whatsapp_queue",
        "min_discount_pct": 10.0,
        "price_min": 10.0,
        "price_max": 200.0,
        "min_sales": 20,
        "keywords_required": [],
        "keywords_blocked": ["ebook", "digital", "curso"],
        "stores": ["shopee"],
        "daily_limit": 12,
        "window_start": "08:00",
        "window_end": "22:00",
        "min_interval_minutes": 35,
        "approval_mode": "manual",
        "queue_ttl_hours": 12,
        "dedupe_days": 7,
        "template": DEFAULT_DISPATCH_TEMPLATE,
    },
}


def validate_template(template: str) -> str:
    txt = (template or "").strip()
    if not txt:
        raise ValueError("Informe um template de mensagem.")
    found = re.findall(r"\{([a-zA-Z0-9_]+)\}", txt)
    unknown = sorted({v for v in found if v not in ALLOWED_TEMPLATE_VARS})
    if unknown:
        raise ValueError(
            f"Variável(is) desconhecida(s) no template: {', '.join(unknown)}. "
            f"Permitidas: {', '.join('{' + v + '}' for v in ALLOWED_TEMPLATE_VARS)}."
        )
    if "{link}" not in txt:
        raise ValueError("O template precisa conter {link} para incluir o link de afiliado oficial.")
    return txt


def _format_brl(val: Any) -> str:
    try:
        num = float(val or 0)
    except Exception:
        return ""
    if num <= 0:
        return ""
    return f"R$ {num:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def render_dispatch_template(template: str, product: Dict[str, Any]) -> str:
    txt = validate_template(template)
    price = float(product.get("price") or 0)
    old_price = float(product.get("normal_price") or product.get("original_price") or 0)
    disc_pct = float(product.get("discount_pct") or 0)
    if disc_pct <= 0 and old_price > price > 0:
        disc_pct = round((1.0 - price / old_price) * 100.0)

    platform_map = {
        "shopee": "Shopee",
        "mercadolivre": "Mercado Livre",
        "amazon": "Amazon",
        "aliexpress": "AliExpress",
        "tiktok": "TikTok Shop",
    }
    raw_plat = str(product.get("platform") or product.get("store_key") or "shopee").lower()
    values: Dict[str, str] = {
        "titulo": str(product.get("title") or "Oferta selecionada").strip()[:140],
        "preco": _format_brl(price) or "R$ 0,00",
        "preco_antigo": _format_brl(old_price) if old_price > price else "",
        "desconto": f"{int(round(disc_pct))}%" if disc_pct >= 1 else "",
        "cupom": str(product.get("coupon_code") or "").strip(),
        "parcelamento": str(product.get("installment_text") or "").strip(),
        "marketplace": platform_map.get(raw_plat, raw_plat.title()),
        "link": str(product.get("affiliate_url") or product.get("product_url") or "").strip(),
    }

    out_lines: List[str] = []
    for line in txt.splitlines():
        vars_in_line = re.findall(r"\{([a-zA-Z0-9_]+)\}", line)
        # Se a linha depende de variável opcional vazia (ex: {cupom}, {parcelamento}, {preco_antigo}, {desconto}), omite a linha
        optional_vars = {"cupom", "parcelamento", "preco_antigo", "desconto"}
        if any(v in optional_vars and not values.get(v) for v in vars_in_line):
            continue
        rendered = line
        for k, val in values.items():
            rendered = rendered.replace("{" + k + "}", val)
        out_lines.append(rendered)
    return "\n".join(out_lines).strip()


def _parse_json_list(raw: Any) -> List[str]:
    if isinstance(raw, list):
        return [str(x).strip() for x in raw if str(x).strip()]
    try:
        parsed = json.loads(str(raw or "[]"))
        if isinstance(parsed, list):
            return [str(x).strip() for x in parsed if str(x).strip()]
    except Exception:
        pass
    return []


def offer_matches_group(offer: Dict[str, Any], group: Dict[str, Any]) -> Tuple[bool, str]:
    stores = [s.lower() for s in _parse_json_list(group.get("stores_json") or group.get("stores"))]
    offer_store = str(offer.get("store_key") or offer.get("platform") or "shopee").lower()
    if stores and offer_store not in stores:
        return False, f"Loja '{offer_store}' fora do filtro"

    price = float(offer.get("price") or 0)
    p_min = float(group.get("price_min") or 0)
    p_max = float(group.get("price_max") or 0)
    if p_min > 0 and price < p_min:
        return False, f"Preço R$ {price:.2f} abaixo do mínimo"
    if p_max > 0 and price > p_max:
        return False, f"Preço R$ {price:.2f} acima do máximo"

    old_p = float(offer.get("normal_price") or offer.get("original_price") or 0)
    disc = float(offer.get("discount_pct") or 0)
    if disc <= 0 and old_p > price > 0:
        disc = (1.0 - price / old_p) * 100.0
    min_disc = float(group.get("min_discount_pct") or 0)
    if min_disc > 0 and disc < min_disc:
        return False, f"Desconto {disc:.0f}% abaixo de {min_disc:.0f}%"

    sales = int(offer.get("sales_count") or offer.get("sales") or 0)
    min_sales = int(group.get("min_sales") or 0)
    if min_sales > 0 and sales < min_sales:
        return False, f"Vendas ({sales}) abaixo do mínimo ({min_sales})"

    title_low = str(offer.get("title") or "").lower()
    req_kws = [k.lower() for k in _parse_json_list(group.get("keywords_required_json") or group.get("keywords_required"))]
    if req_kws and not any(k in title_low for k in req_kws):
        return False, "Sem palavra-chave obrigatória"

    blk_kws = [k.lower() for k in _parse_json_list(group.get("keywords_blocked_json") or group.get("keywords_blocked"))]
    for bk in blk_kws:
        if bk and bk in title_low:
            return False, f"Palavra bloqueada: {bk}"

    return True, "ok"


def expire_stale_dispatches(conn: Any) -> int:
    """Marca como 'expired' itens pendentes que passaram do TTL (queue_ttl_hours)."""
    utc_now = now_utc()
    rows = conn.execute(
        """
        SELECT d.id, d.status, d.created_at, d.expires_at, d.audit_log_json, g.queue_ttl_hours
        FROM scheduled_dispatches d
        LEFT JOIN dispatch_groups g ON d.dispatch_group_id = g.id
        WHERE d.status IN ('pending', 'pending_approval')
          AND (d.expires_at != '' OR d.dispatch_group_id IS NOT NULL)
        """
    ).fetchall()
    expired_count = 0
    for r in rows:
        exp_raw = str(r["expires_at"] or "").strip()
        if exp_raw:
            exp_dt = parse_iso_utc(exp_raw)
        else:
            ttl_h = int(r["queue_ttl_hours"] or 12)
            exp_dt = parse_iso_utc(str(r["created_at"] or "")) + timedelta(hours=ttl_h)
        if exp_dt <= utc_now:
            reason = "Expirado por TTL (queue_ttl_hours) antes do disparo."
            new_audit = _append_audit_entry(
                r["audit_log_json"],
                str(r["status"] or "pending"),
                "expired",
                origin="ttl_reaper",
                reason=reason,
            )
            conn.execute(
                """
                UPDATE scheduled_dispatches
                SET status = 'expired', error_message = ?, audit_log_json = ?
                WHERE id = ?
                """,
                (reason, new_audit, r["id"]),
            )
            expired_count += 1
    if expired_count:
        conn.commit()
    return expired_count


def get_group_daily_stats(conn: Any, group: Dict[str, Any]) -> Dict[str, Any]:
    gid = int(group["id"])
    sp_now = now_utc().astimezone(SP_TZ)
    day_start_utc = sp_now.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(
        parse_iso_utc("2026-01-01T00:00:00Z").tzinfo
    )
    rows = conn.execute(
        """
        SELECT status, sent_at, scheduled_for
        FROM scheduled_dispatches
        WHERE dispatch_group_id = ?
        """,
        (gid,),
    ).fetchall()
    sent_today = 0
    pending_count = 0
    last_sent_at = ""
    next_sched_at = ""
    for r in rows:
        st = str(r["status"] or "")
        if st == "sent":
            sa = str(r["sent_at"] or "")
            if sa:
                if not last_sent_at or sa > last_sent_at:
                    last_sent_at = sa
                if parse_iso_utc(sa) >= day_start_utc:
                    sent_today += 1
        elif st in ("pending", "pending_approval", "sending"):
            pending_count += 1
            sf = str(r["scheduled_for"] or "")
            if sf and (not next_sched_at or sf < next_sched_at):
                next_sched_at = sf

    daily_limit = max(1, int(group.get("daily_limit") or 6))
    return {
        "sent_today": sent_today,
        "daily_limit": daily_limit,
        "remaining_today": max(0, daily_limit - sent_today),
        "pending_count": pending_count,
        "last_sent_at": last_sent_at,
        "next_scheduled_at": next_sched_at,
    }


def serialize_dispatch_group(row: Any, conn: Optional[Any] = None) -> Dict[str, Any]:
    d = row_to_dict(row) or {}
    d["enabled"] = bool(d.get("enabled", 1))
    d["keywords_required"] = _parse_json_list(d.get("keywords_required_json"))
    d["keywords_blocked"] = _parse_json_list(d.get("keywords_blocked_json"))
    d["stores"] = _parse_json_list(d.get("stores_json"))
    if conn is not None and d.get("id"):
        d["stats"] = get_group_daily_stats(conn, d)
    return d
