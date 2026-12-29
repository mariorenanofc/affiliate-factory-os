from __future__ import annotations

import json
import random
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Set, Tuple
from urllib.parse import urlsplit

from app.database import row_to_dict
from app.services.scheduler_service import (
    SP_TZ,
    _append_audit_entry,
    build_dispatch_idempotency_key,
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
        "keywords_blocked": ["ebook", "digital", "curso", "clareador", "virilha", "axila", "intimo", "íntimo", "depilador", "sex"],
        "stores": ["shopee"],
        "daily_limit": 6,
        "window_start": "08:00",
        "window_end": "22:00",
        "min_interval_minutes": 45,
        "approval_mode": "manual",
        "queue_ttl_hours": 12,
        "dedupe_days": 14,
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
        "keywords_blocked": ["ebook", "digital", "curso", "clareador", "virilha", "axila", "intimo", "íntimo", "depilador", "sex"],
        "stores": ["shopee"],
        "daily_limit": 12,
        "window_start": "08:00",
        "window_end": "22:00",
        "min_interval_minutes": 35,
        "approval_mode": "manual",
        "queue_ttl_hours": 12,
        "dedupe_days": 14,
        "template": DEFAULT_DISPATCH_TEMPLATE,
    },
}

DEFAULT_DEDUPE_DAYS = 14
NICHE_EXPAND_KEYWORDS: Tuple[str, ...] = (
    "casa",
    "cozinha",
    "utilidades",
    "ferramentas",
    "limpeza",
    "organizador",
    "achadinhos",
)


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


def _parse_hhmm(hhmm: str, default_h: int, default_m: int) -> Tuple[int, int]:
    try:
        parts = (hhmm or "").strip().split(":")
        h = max(0, min(23, int(parts[0])))
        m = max(0, min(59, int(parts[1]))) if len(parts) > 1 else 0
        return h, m
    except Exception:
        return default_h, default_m


def extract_shopee_item_id(value: Any) -> str:
    """Extrai o item_id numérico da Shopee a partir de ID, external_id ou URL (sem usar título)."""
    raw = str(value or "").strip()
    if not raw:
        return ""
    m = re.search(r"i\.(\d+)\.(\d+)", raw)
    if m:
        return m.group(2)
    m2 = re.search(r"/(?:product|opaanlp)/\d+/(\d+)", raw)
    if m2:
        return m2.group(1)
    m3 = re.fullmatch(r"(?:shopee_)?(\d{6,})", raw)
    if m3:
        return m3.group(1)
    return ""


def normalize_product_url(url: Any) -> str:
    """Normaliza URL de produto removendo query/fragmento e pontuação final para dedupe confiável."""
    raw = str(url or "").strip().rstrip(".,);!")
    if not raw or not raw.lower().startswith(("http://", "https://")):
        return ""
    try:
        parts = urlsplit(raw)
        host = (parts.netloc or "").lower()
        path = (parts.path or "").rstrip("/")
        if not host:
            return ""
        return f"{host}{path}"
    except Exception:
        return raw.lower().rstrip("/")


def _normalize_dedupe_title(title: Any) -> str:
    cleaned = re.sub(r"[^\w\s]", " ", str(title or "").lower())
    return re.sub(r"\s+", " ", cleaned).strip()


def _extract_title_from_payload_text(payload_text: Any) -> str:
    txt = str(payload_text or "")
    for m in re.finditer(r"\*([^*]{10,160})\*", txt):
        cand = _normalize_dedupe_title(m.group(1))
        if len(cand) >= 12 and "oferta" not in cand[:15]:
            return cand
    return ""


def collect_recent_presented_or_published(
    conn: Any, target_group: str = "", dedupe_days: int = DEFAULT_DEDUPE_DAYS
) -> Dict[str, Set[Any]]:
    """Coleta product_ids, item_ids Shopee, URLs e títulos normalizados do histórico completo da fila e apresentações."""
    cutoff = now_utc() - timedelta(days=max(1, dedupe_days))
    tg_clean = str(target_group or "").strip().lower()
    rows = conn.execute(
        """
        SELECT product_id, payload_text, status, sent_at, last_attempt_at, created_at, target_group
        FROM scheduled_dispatches
        WHERE status IN ('sent', 'pending', 'pending_approval', 'sending', 'failed', 'expired')
        """
    ).fetchall()
    seen_pids: Set[int] = set()
    seen_item_ids: Set[str] = set()
    seen_urls: Set[str] = set()
    raw_urls: Set[str] = set()
    seen_titles: Set[str] = set()
    for r in rows:
        row_tg = str(r["target_group"] or "").strip().lower()
        if tg_clean:
            if row_tg:
                if row_tg != tg_clean and tg_clean not in row_tg and row_tg not in tg_clean:
                    continue
            else:
                continue
        st = str(r["status"] or "")
        if st in ("sent", "failed", "expired"):
            sa = str(r["sent_at"] or r["last_attempt_at"] or r["created_at"] or "")
            if not sa or parse_iso_utc(sa) < cutoff:
                continue
        elif st in ("pending", "pending_approval", "sending"):
            ca = str(r["created_at"] or "")
            if ca and parse_iso_utc(ca) < cutoff:
                # Itens ativos ainda na fila continuam bloqueando repetição
                pass
        if r["product_id"]:
            seen_pids.add(int(r["product_id"]))
        extracted_t = _extract_title_from_payload_text(r["payload_text"])
        if extracted_t:
            seen_titles.add(extracted_t)
        for u in re.findall(r"https?://[^\s]+", str(r["payload_text"] or "")):
            clean_u = u.rstrip(".,);!").lower()
            raw_urls.add(clean_u)
            norm = normalize_product_url(clean_u)
            if norm:
                seen_urls.add(norm)
            iid = extract_shopee_item_id(clean_u)
            if iid:
                seen_item_ids.add(iid)

    if seen_pids:
        placeholders = ",".join("?" for _ in seen_pids)
        prod_rows = conn.execute(
            f"SELECT id, title, affiliate_url, original_url FROM products WHERE id IN ({placeholders})",
            tuple(seen_pids),
        ).fetchall()
        for pr in prod_rows:
            nt = _normalize_dedupe_title(pr["title"])
            if len(nt) >= 12:
                seen_titles.add(nt)
            for col in ("affiliate_url", "original_url"):
                u_val = str(pr[col] or "").strip()
                if not u_val:
                    continue
                raw_urls.add(u_val.lower())
                norm = normalize_product_url(u_val)
                if norm:
                    seen_urls.add(norm)
                iid = extract_shopee_item_id(u_val)
                if iid:
                    seen_item_ids.add(iid)

    # Inclui histórico de apresentações (search_hot_offers) nos últimos N dias
    try:
        pres_rows = conn.execute(
            "SELECT item_id, normalized_url, title, presented_at FROM offer_presentation_history ORDER BY id DESC LIMIT 500"
        ).fetchall()
        for pr in pres_rows:
            pa = str(pr["presented_at"] or "")
            if not pa or parse_iso_utc(pa) < cutoff:
                continue
            iid_p = str(pr["item_id"] or "").strip()
            if iid_p:
                seen_item_ids.add(iid_p)
            nurl_p = str(pr["normalized_url"] or "").strip()
            if nurl_p:
                seen_urls.add(nurl_p)
            nt_p = _normalize_dedupe_title(pr["title"])
            if len(nt_p) >= 12:
                seen_titles.add(nt_p)
    except Exception:
        pass

    # Enriquecer shortlinks já resolvidos em cache (ex.: s.shopee.com.br -> item_id)
    if raw_urls:
        try:
            cache_rows = conn.execute(
                "SELECT short_url, item_id, canonical_url FROM shortlink_resolutions"
            ).fetchall()
            for cr in cache_rows:
                su = str(cr["short_url"] or "").strip().lower()
                if su in raw_urls or normalize_product_url(su) in seen_urls:
                    iid_c = str(cr["item_id"] or "").strip()
                    if iid_c:
                        seen_item_ids.add(iid_c)
                    canon_c = normalize_product_url(cr["canonical_url"])
                    if canon_c:
                        seen_urls.add(canon_c)
        except Exception:
            pass

    return {
        "product_ids": seen_pids,
        "shopee_item_ids": seen_item_ids,
        "normalized_urls": seen_urls,
        "raw_urls": raw_urls,
        "titles": seen_titles,
    }


async def resolve_and_cache_shortlinks(conn: Any, raw_urls: Set[str], max_resolve: int = 40) -> int:
    """Resolve shortlinks Shopee (s.shopee.com.br) sem item_id via HEAD Location e persiste em cache."""
    import asyncio
    import httpx

    candidates: List[str] = []
    for u in sorted(raw_urls):
        low = str(u or "").strip().lower()
        if "s.shopee.com.br/" not in low or extract_shopee_item_id(low):
            continue
        row = conn.execute(
            "SELECT short_url FROM shortlink_resolutions WHERE short_url = ? LIMIT 1",
            (low,),
        ).fetchone()
        if not row:
            candidates.append(low)
        if len(candidates) >= max_resolve:
            break
    if not candidates:
        return 0

    async def _resolve_one(client: httpx.AsyncClient, short_u: str) -> Tuple[str, str, str]:
        try:
            resp = await client.head(short_u, follow_redirects=False)
            loc = str(resp.headers.get("location") or "")
            return short_u, extract_shopee_item_id(loc), loc[:500]
        except Exception:
            return short_u, "", ""

    async with httpx.AsyncClient(timeout=2.5) as client:
        results = await asyncio.gather(*[_resolve_one(client, u) for u in candidates])

    now_iso = format_utc_iso(now_utc())
    saved = 0
    for short_u, iid, loc in results:
        if not iid and not loc:
            continue
        conn.execute(
            """
            INSERT INTO shortlink_resolutions (short_url, item_id, canonical_url, resolved_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(short_url) DO UPDATE SET
                item_id = excluded.item_id,
                canonical_url = excluded.canonical_url,
                resolved_at = excluded.resolved_at
            """,
            (short_u, iid, loc, now_iso),
        )
        saved += 1
    if saved:
        conn.commit()
    return saved


def record_offer_presentations(
    conn: Any, items: List[Dict[str, Any]], source: str = "search_hot_offers"
) -> None:
    """Registra ofertas apresentadas em grades/buscas para exclusão nos próximos 14 dias."""
    if not items:
        return
    now_iso = format_utc_iso(now_utc())
    for it in items:
        iid = extract_shopee_item_id(it.get("item_id") or it.get("external_id") or it.get("id") or it.get("original_url") or it.get("affiliate_url"))
        nurl = normalize_product_url(it.get("original_url") or it.get("affiliate_url") or it.get("link"))
        title = str(it.get("title") or "")[:200]
        if not iid and not nurl:
            continue
        conn.execute(
            """
            INSERT INTO offer_presentation_history (item_id, normalized_url, title, source, presented_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (iid, nurl, title, source, now_iso),
        )
    conn.commit()


def is_offer_repeated(item: Dict[str, Any], seen: Dict[str, Set[Any]]) -> bool:
    """Verifica repetição por product_id, item_id Shopee, URL normalizada ou título normalizado."""
    for key in ("_pid", "productId", "product_id"):
        val = item.get(key)
        if val is not None and str(val).isdigit() and int(val) in seen["product_ids"]:
            return True
    for key in ("item_id", "external_id", "id"):
        iid = extract_shopee_item_id(item.get(key))
        if iid and iid in seen["shopee_item_ids"]:
            return True
    for key in ("affiliate_url", "link", "product_url", "original_url"):
        u_val = str(item.get(key) or "").strip()
        if not u_val:
            continue
        if u_val.lower() in seen["raw_urls"]:
            return True
        norm = normalize_product_url(u_val)
        if norm and norm in seen["normalized_urls"]:
            return True
        iid = extract_shopee_item_id(u_val)
        if iid and iid in seen["shopee_item_ids"]:
            return True
    nt = _normalize_dedupe_title(item.get("title"))
    if len(nt) >= 12 and nt in seen.get("titles", set()):
        return True
    return False


def _collect_group_dedupe(conn: Any, target_group: str, dedupe_days: int) -> Tuple[Set[int], Set[str]]:
    seen = collect_recent_presented_or_published(conn, target_group, dedupe_days)
    return seen["product_ids"], seen["raw_urls"]


def _score_candidate(item: Dict[str, Any]) -> float:
    price = float(item.get("price") or 0)
    old_p = float(item.get("normal_price") or item.get("original_price") or 0)
    disc = float(item.get("discount_pct") or 0)
    if disc <= 0 and old_p > price > 0:
        disc = (1.0 - price / old_p) * 100.0
    comm = float(item.get("commission_rate") or 0)
    sales = min(int(item.get("sales_count") or item.get("sales") or 0), 5000) / 100.0
    return disc * 2.0 + comm * 1.5 + sales


def _interleave_by_store(candidates: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    buckets: Dict[str, List[Dict[str, Any]]] = {}
    for c in candidates:
        st = str(c.get("store_key") or c.get("platform") or "shopee").lower()
        buckets.setdefault(st, []).append(c)
    for st in buckets:
        buckets[st].sort(key=_score_candidate, reverse=True)
    ordered_stores = sorted(buckets.keys())
    mixed: List[Dict[str, Any]] = []
    while any(buckets[s] for s in ordered_stores):
        for s in ordered_stores:
            if buckets[s]:
                mixed.append(buckets[s].pop(0))
    return mixed


def _classify_rejection(reason: str, breakdown: Dict[str, int]) -> None:
    low = reason.lower()
    if "loja" in low:
        breakdown["store_mismatch"] += 1
    elif "preço" in low:
        breakdown["price_out_of_range"] += 1
    elif "desconto" in low:
        breakdown["discount_too_low"] += 1
    elif "vendas" in low:
        breakdown["sales_too_low"] += 1
    elif "bloqueada" in low:
        breakdown["blocked_keyword"] += 1
    elif "obrigatória" in low:
        breakdown["missing_required_keyword"] += 1


def format_breakdown_summary(breakdown: Dict[str, int], group: Dict[str, Any]) -> str:
    total = int(breakdown.get("total_candidates") or 0)
    if total == 0:
        return "0 candidatas encontradas no catálogo e nos produtos importados."
    parts: List[str] = []
    if breakdown.get("discount_too_low"):
        parts.append(f"{breakdown['discount_too_low']} abaixo do desconto mín. ({int(group.get('min_discount_pct') or 0)}%)")
    if breakdown.get("price_out_of_range"):
        parts.append(f"{breakdown['price_out_of_range']} fora do preço (R$ {group.get('price_min', 0)}–{group.get('price_max', 0)})")
    if breakdown.get("sales_too_low"):
        parts.append(f"{breakdown['sales_too_low']} abaixo de {int(group.get('min_sales') or 0)} vendas")
    if breakdown.get("dedupe"):
        parts.append(f"{breakdown['dedupe']} já publicadas/apresentadas nos últimos 14 dias (repetição)")
    if breakdown.get("missing_media_or_link"):
        parts.append(f"{breakdown['missing_media_or_link']} sem foto ou link")
    if breakdown.get("blocked_keyword"):
        parts.append(f"{breakdown['blocked_keyword']} com palavra bloqueada")
    if breakdown.get("missing_required_keyword"):
        parts.append(f"{breakdown['missing_required_keyword']} sem palavra obrigatória")
    if breakdown.get("store_mismatch"):
        parts.append(f"{breakdown['store_mismatch']} de outra loja")
    detail = ", ".join(parts) if parts else "nenhuma reprovação específica"
    return (
        f"Análise de {total} candidatas ({breakdown.get('catalog_offers_count', 0)} catálogo + "
        f"{breakdown.get('products_count', 0)} produtos): {detail}."
    )


def collect_group_candidates(
    conn: Any,
    group: Dict[str, Any],
    *,
    allow_repeated_fallback: bool = False,
) -> Tuple[List[Dict[str, Any]], Dict[str, int]]:
    """Coleta candidatas elegíveis (products + catalog_offers) e contabiliza motivos de descarte."""
    eff_days = max(DEFAULT_DEDUPE_DAYS, int(group.get("dedupe_days") or DEFAULT_DEDUPE_DAYS))
    seen = collect_recent_presented_or_published(conn, group["target_group"], eff_days)

    raw_candidates: List[Dict[str, Any]] = []
    prod_cnt = 0
    cat_cnt = 0

    for r in conn.execute(
        "SELECT *, platform as store_key FROM products ORDER BY id DESC LIMIT 120"
    ).fetchall():
        d = row_to_dict(r)
        if d:
            d["_pid"] = int(d["id"])
            raw_candidates.append(d)
            prod_cnt += 1

    for r in conn.execute(
        """
        SELECT id, external_id, seller as store_key, title, price, price_from as original_price, discount_pct,
               commission_rate, sales_count, product_url as affiliate_url, image_url
        FROM catalog_offers
        ORDER BY discount_pct DESC, updated_at DESC, id DESC LIMIT 200
        """
    ).fetchall():
        d = row_to_dict(r)
        if d:
            d["_pid"] = None
            d["platform"] = d.get("store_key") or "shopee"
            raw_candidates.append(d)
            cat_cnt += 1

    breakdown: Dict[str, int] = {
        "total_candidates": len(raw_candidates),
        "products_count": prod_cnt,
        "catalog_offers_count": cat_cnt,
        "missing_media_or_link": 0,
        "dedupe": 0,
        "repeated_14d": 0,
        "repeated_fallback_used": 0,
        "store_mismatch": 0,
        "price_out_of_range": 0,
        "discount_too_low": 0,
        "sales_too_low": 0,
        "blocked_keyword": 0,
        "missing_required_keyword": 0,
        "passed": 0,
    }

    eligible: List[Dict[str, Any]] = []
    repeated_eligible: List[Dict[str, Any]] = []
    seen_batch_keys: Set[str] = set()
    for c in raw_candidates:
        link = str(c.get("affiliate_url") or "").strip()
        img = str(c.get("image_url") or "").strip()
        if not link or not img:
            breakdown["missing_media_or_link"] += 1
            continue
        batch_key = extract_shopee_item_id(c.get("external_id") or link) or normalize_product_url(link) or link.lower()
        title_key = _normalize_dedupe_title(c.get("title"))
        if batch_key in seen_batch_keys or (len(title_key) >= 12 and f"title:{title_key}" in seen_batch_keys):
            breakdown["dedupe"] += 1
            breakdown["repeated_14d"] += 1
            continue
        ok, reason = offer_matches_group(c, group)
        if not ok:
            _classify_rejection(reason, breakdown)
            continue
        if is_offer_repeated(c, seen):
            breakdown["dedupe"] += 1
            breakdown["repeated_14d"] += 1
            c_copy = dict(c)
            c_copy["is_repeated_14d"] = True
            repeated_eligible.append(c_copy)
            seen_batch_keys.add(batch_key)
            if len(title_key) >= 12:
                seen_batch_keys.add(f"title:{title_key}")
            continue
        seen_batch_keys.add(batch_key)
        if len(title_key) >= 12:
            seen_batch_keys.add(f"title:{title_key}")
        c["is_repeated_14d"] = False
        eligible.append(c)
        breakdown["passed"] += 1

    if not eligible and allow_repeated_fallback and repeated_eligible:
        eligible = repeated_eligible
        breakdown["repeated_fallback_used"] = len(eligible)
        breakdown["passed"] = len(eligible)

    return _interleave_by_store(eligible), breakdown


def auto_fill_dispatch_group(
    conn: Any,
    group: Dict[str, Any],
    *,
    jitter_fn: Optional[Any] = None,
    sync_error: str = "",
) -> Dict[str, Any]:
    """Monta a grade do dia (ou próximo horário livre) para um grupo de disparo ativo."""
    gid = int(group["id"])
    if not group.get("enabled", True):
        return {"group_id": gid, "enqueued": 0, "skipped_reason": "Grupo pausado", "warning": "", "filter_breakdown": {}}

    stats = get_group_daily_stats(conn, group)
    slots_needed = max(0, stats["remaining_today"] - stats["pending_count"])
    if slots_needed <= 0:
        return {"group_id": gid, "enqueued": 0, "skipped_reason": "Grade do dia já completa", "warning": "", "filter_breakdown": {}}

    ordered, breakdown = collect_group_candidates(conn, group)
    chosen_list = ordered[:slots_needed]

    warning = ""
    if len(chosen_list) < slots_needed:
        summary_txt = format_breakdown_summary(breakdown, group)
        sync_part = f" Motivo do catálogo: {sync_error}" if sync_error else ""
        warning = (
            f"Grupo '{group['name']}': apenas {len(chosen_list)} oferta(s) passaram nos filtros "
            f"(faltavam {slots_needed} para completar a meta diária de {group['daily_limit']}). "
            f"{summary_txt}{sync_part}"
        )

    utc_now = now_utc()
    sp_now = utc_now.astimezone(SP_TZ)
    sh, sm = _parse_hhmm(str(group.get("window_start") or "08:00"), 8, 0)
    eh, em = _parse_hhmm(str(group.get("window_end") or "22:00"), 22, 0)
    win_start_sp = sp_now.replace(hour=sh, minute=sm, second=0, microsecond=0)
    win_end_sp = sp_now.replace(hour=eh, minute=em, second=0, microsecond=0)
    min_gap = max(30, int(group.get("min_interval_minutes") or 45))

    # Descobre último horário já ocupado no grupo (enviado ou pendente)
    last_anchor_utc = utc_now
    for ts in (stats.get("last_sent_at"), stats.get("next_scheduled_at")):
        if ts:
            dt = parse_iso_utc(ts)
            if dt > last_anchor_utc:
                last_anchor_utc = dt
    for r in conn.execute(
        "SELECT scheduled_for FROM scheduled_dispatches WHERE dispatch_group_id = ? AND status IN ('pending','pending_approval','sending') ORDER BY scheduled_for DESC LIMIT 1",
        (gid,),
    ).fetchall():
        dt = parse_iso_utc(str(r["scheduled_for"] or ""))
        if dt > last_anchor_utc:
            last_anchor_utc = dt

    cursor_sp = max(win_start_sp, last_anchor_utc.astimezone(SP_TZ))
    if stats.get("last_sent_at") or stats.get("pending_count", 0) > 0:
        cursor_sp = cursor_sp + timedelta(minutes=min_gap)

    enqueued = 0
    ttl_h = max(1, int(group.get("queue_ttl_hours") or 12))
    status = "pending_approval" if group.get("approval_mode") == "manual" else "pending"

    for cand in chosen_list:
        jitter_min = jitter_fn() if jitter_fn else random.randint(-5, 5)
        slot_sp = cursor_sp + timedelta(minutes=jitter_min)
        if slot_sp < win_start_sp:
            slot_sp = win_start_sp
        if slot_sp >= win_end_sp:
            # Move para a abertura da janela do dia seguinte
            win_start_sp = win_start_sp + timedelta(days=1)
            win_end_sp = win_end_sp + timedelta(days=1)
            slot_sp = win_start_sp

        sched_utc_iso = format_utc_iso(slot_sp.astimezone(timezone.utc))
        exp_utc_iso = format_utc_iso((slot_sp + timedelta(hours=ttl_h)).astimezone(timezone.utc))
        text = render_dispatch_template(str(group["template"]), cand)
        idem_key = build_dispatch_idempotency_key("whatsapp_queue", sched_utc_iso, text)

        dup = conn.execute(
            "SELECT id FROM scheduled_dispatches WHERE idempotency_key = ? AND status != 'failed' LIMIT 1",
            (idem_key,),
        ).fetchone()
        if dup:
            cursor_sp = slot_sp + timedelta(minutes=min_gap)
            continue

        audit = _append_audit_entry(
            "[]",
            "new",
            status,
            origin="auto_fill",
            reason=f"Grade automática do grupo '{group['name']}' (loja: {cand.get('store_key') or cand.get('platform')})",
        )
        conn.execute(
            """
            INSERT INTO scheduled_dispatches (
                profile_id, product_id, dispatch_group_id, channel, target_group, target_group_jid, origin, store_key,
                payload_text, media_url, scheduled_for, expires_at, status, idempotency_key, audit_log_json, created_at
            ) VALUES (?, ?, ?, 'whatsapp_queue', ?, ?, 'auto_fill', ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                int(group.get("profile_id") or 1),
                cand.get("_pid"),
                gid,
                group["target_group"],
                str(group.get("target_group_jid") or ""),
                str(cand.get("store_key") or cand.get("platform") or "shopee"),
                text,
                str(cand.get("image_url") or ""),
                sched_utc_iso,
                exp_utc_iso,
                status,
                idem_key,
                audit,
                format_utc_iso(utc_now),
            ),
        )
        enqueued += 1
        cursor_sp = slot_sp + timedelta(minutes=min_gap)

    if enqueued:
        conn.commit()
    return {"group_id": gid, "enqueued": enqueued, "warning": warning, "filter_breakdown": breakdown}


def auto_fill_all_dispatch_groups(
    conn: Any,
    profile_id: int = 1,
    group_id: Optional[int] = None,
    jitter_fn: Optional[Any] = None,
    sync_error: str = "",
) -> Dict[str, Any]:
    expire_stale_dispatches(conn)
    if group_id:
        rows = conn.execute(
            "SELECT * FROM dispatch_groups WHERE id = ? AND enabled = 1", (group_id,)
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT * FROM dispatch_groups WHERE profile_id = ? AND enabled = 1 ORDER BY id ASC",
            (profile_id,),
        ).fetchall()

    results: List[Dict[str, Any]] = []
    warnings: List[str] = []
    total_enqueued = 0
    for r in rows:
        grp = serialize_dispatch_group(r, conn)
        res = auto_fill_dispatch_group(conn, grp, jitter_fn=jitter_fn, sync_error=sync_error)
        results.append(res)
        total_enqueued += int(res.get("enqueued") or 0)
        if res.get("warning"):
            warnings.append(str(res["warning"]))

    return {
        "ok": True,
        "total_enqueued": total_enqueued,
        "results": results,
        "warnings": warnings,
    }


def build_daily_automation_summary(
    conn: Any,
    filter_warnings: Optional[List[str]] = None,
) -> Dict[str, Any]:
    sp_now = now_utc().astimezone(SP_TZ)
    day_start_utc = sp_now.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
    rows = conn.execute(
        "SELECT id, status, sent_at, created_at, error_message, target_group FROM scheduled_dispatches ORDER BY id DESC LIMIT 200"
    ).fetchall()
    sent_count = 0
    failed_count = 0
    expired_count = 0
    pending_count = 0
    pending_approval_count = 0
    sending_count = 0
    failures: List[Dict[str, Any]] = []

    for r in rows:
        st = str(r["status"] or "")
        ref_dt = parse_iso_utc(str(r["sent_at"] or r["created_at"] or ""))
        if st == "pending":
            pending_count += 1
        elif st == "pending_approval":
            pending_approval_count += 1
        elif st == "sending":
            sending_count += 1
        elif ref_dt >= day_start_utc:
            if st == "sent":
                sent_count += 1
            elif st == "failed":
                failed_count += 1
                failures.append({"id": r["id"], "group": r["target_group"], "reason": r["error_message"]})
            elif st == "expired":
                expired_count += 1

    pending_total = pending_count + pending_approval_count + sending_count
    return {
        "date_sp": sp_now.strftime("%Y-%m-%d"),
        "generated_at_sp": sp_now.replace(microsecond=0).isoformat(),
        "sent_count": sent_count,
        "failed_count": failed_count,
        "expired_count": expired_count,
        "pending_count": pending_count,
        "pending_approval_count": pending_approval_count,
        "sending_count": sending_count,
        "pending_total": pending_total,
        "failures": failures[:10],
        "filter_warnings": filter_warnings or [],
    }
