from __future__ import annotations

import asyncio
import os
from typing import Any, Dict, List, Optional

import httpx

from app.database import get_all_settings, get_conn, row_to_dict, utc_now_iso
from app.services.trends_radar import fetch_shopee_affiliate_offers

CATEGORIES_META: List[Dict[str, str]] = [
    {"slug": "kitchen", "label": "Cozinha", "query": "utensilios cozinha"},
    {"slug": "baby", "label": "Bebês", "query": "bebe enxoval"},
    {"slug": "food", "label": "Alimentos", "query": "alimentos suplementos"},
    {"slug": "electronics", "label": "Eletrônicos", "query": "eletronicos fone bluetooth"},
    {"slug": "automotive", "label": "Automotivo", "query": "acessorios automotivos"},
    {"slug": "toys", "label": "Brinquedos", "query": "brinquedos infantil"},
    {"slug": "tools", "label": "Ferramentas", "query": "ferramentas parafusadeira"},
    {"slug": "computers", "label": "Computadores", "query": "teclado mouse gamer"},
    {"slug": "pets", "label": "Animais", "query": "pet cachorro gato"},
    {"slug": "phones", "label": "Celulares", "query": "celular smartphone"},
    {"slug": "home", "label": "Casa", "query": "organizador casa"},
    {"slug": "beauty", "label": "Beleza", "query": "perfume maquiagem"},
    {"slug": "fashion", "label": "Moda", "query": "tenis jaqueta moda"},
    {"slug": "sports", "label": "Esportes", "query": "academia garrafa esportes"},
    {"slug": "games", "label": "Games", "query": "controle gamer console"},
    {"slug": "books", "label": "Livros", "query": "livros mais vendidos"},
]

STORES_META: List[Dict[str, str]] = [
    {"slug": "mercadolivre", "name": "Mercado Livre", "short": "ML", "color": "#eab308"},
    {"slug": "shopee", "name": "Shopee", "short": "S", "color": "#ea580c"},
    {"slug": "amazon", "name": "Amazon", "short": "a", "color": "#2563eb"},
    {"slug": "tiktok", "name": "TikTok Shop", "short": "TT", "color": "#ec4899"},
    {"slug": "aliexpress", "name": "AliExpress", "short": "AE", "color": "#ef4444"},
    {"slug": "magalu", "name": "Magalu", "short": "M", "color": "#0284c7"},
    {"slug": "shein", "name": "Shein", "short": "SH", "color": "#1e293b"},
    {"slug": "netshoes", "name": "Netshoes", "short": "N", "color": "#7c3aed"},
    {"slug": "kabum", "name": "KaBuM!", "short": "K", "color": "#f97316"},
    {"slug": "boticario", "name": "O Boticário", "short": "B", "color": "#10b981"},
    {"slug": "natura", "name": "Natura", "short": "Na", "color": "#f59e0b"},
    {"slug": "nike", "name": "Nike", "short": "Nk", "color": "#334155"},
]


def _fmt_brl(value: float) -> str:
    return f"R$ {value:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _infer_category_slug(title: str, fallback: str = "home") -> str:
    low = (title or "").lower()
    mapping = [
        ("kitchen", ("cozinha", "balança", "air fryer", "panela", "seladora", "garrafa", "cafeteira")),
        ("electronics", ("fone", "bluetooth", "smartwatch", "caixa de som", "tv", "eletr")),
        ("phones", ("celular", "iphone", "smartphone", "carregador", "capinha")),
        ("computers", ("notebook", "teclado", "mouse", "monitor", "ssd")),
        ("beauty", ("perfume", "maquiagem", "creme", "escova", "secador", "beleza")),
        ("fashion", ("mochila", "tênis", "tenis", "bolsa", "camiseta", "jaqueta", "roupa")),
        ("sports", ("academia", "treino", "halter", "bicicleta", "esporte")),
        ("tools", ("furadeira", "parafusadeira", "ferramenta", "broca", "chave")),
        ("automotive", ("carro", "automotivo", "moto", "aspirador portátil")),
        ("pets", ("pet", "cachorro", "gato", "ração")),
        ("baby", ("bebê", "bebe", "fralda", "infantil")),
        ("home", ("estante", "prateleira", "organizador", "casa", "cama", "tapete", "mop")),
    ]
    for slug, kws in mapping:
        if any(k in low for k in kws):
            return slug
    return fallback


async def _fetch_mercadolivre_public(
    query: str, limit: int = 16, meli_tag: str = "", meli_token: str = ""
) -> List[Dict[str, Any]]:
    q = (query or "achadinhos casa").strip()
    headers: Dict[str, str] = {"User-Agent": "AffiliateFactoryOS/1.0"}
    if meli_token:
        headers["Authorization"] = f"Bearer {meli_token}"
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            res = await client.get(
                "https://api.mercadolibre.com/sites/MLB/search",
                params={"q": q, "limit": limit},
                headers=headers,
            )
            if res.status_code != 200:
                return []
            results = res.json().get("results") or []
    except Exception:
        return []

    out: List[Dict[str, Any]] = []
    for idx, item in enumerate(results):
        title = str(item.get("title") or "").strip()
        price = float(item.get("price") or 0)
        if not title or price <= 0:
            continue
        orig_price = item.get("original_price")
        price_from = (
            _fmt_brl(float(orig_price))
            if orig_price and float(orig_price) > price
            else None
        )
        discount_pct = (
            int(round((1 - price / float(orig_price)) * 100))
            if orig_price and float(orig_price) > price
            else 0
        )
        thumb = str(item.get("thumbnail") or "").replace("http://", "https://").replace("-I.jpg", "-O.jpg")
        link = str(item.get("permalink") or "")
        if link and meli_tag and "matt_word=" not in link:
            sep = "&" if "?" in link else "?"
            link = f"{link}{sep}matt_word={meli_tag}"
        cat_slug = _infer_category_slug(title, "home")
        out.append(
            {
                "id": f"ml_{item.get('id', idx)}",
                "title": title,
                "image": thumb,
                "price": _fmt_brl(price),
                "priceValue": price,
                "priceFrom": price_from,
                "discountPct": discount_pct,
                "category": cat_slug,
                "seller": "mercadolivre",
                "link": link,
                "isTrending": idx < 4 or discount_pct >= 20,
                "commissionRate": 10.0,
            }
        )
    return out


def _upsert_catalog_offers(items: List[Dict[str, Any]]) -> int:
    """Salva ou atualiza preço/desconto real de ofertas ao vivo no catálogo próprio (Neon Postgres)."""
    if not items:
        return 0
    conn = get_conn()
    now = utc_now_iso()
    saved = 0
    for it in items:
        ext_id = str(it.get("id") or "").strip()
        if not ext_id or ext_id.startswith("crm_") or not it.get("link"):
            continue
        price_val = float(it.get("priceValue") or 0)
        if price_val <= 0:
            continue
        # Extrai priceFrom numérico se existir
        pf_raw = it.get("priceFrom")
        pf_num = None
        if isinstance(pf_raw, (int, float)) and float(pf_raw) > price_val:
            pf_num = float(pf_raw)
        elif isinstance(pf_raw, str) and pf_raw.startswith("R$"):
            try:
                pf_num = float(pf_raw.replace("R$", "").replace(".", "").replace(",", ".").strip())
            except Exception:
                pf_num = None
        sales_val = int(it.get("salesCount") or it.get("sales_count") or 0)
        existing = conn.execute("SELECT id FROM catalog_offers WHERE external_id = ?", (ext_id,)).fetchone()
        if existing:
            conn.execute(
                """
                UPDATE catalog_offers
                SET title = ?, image_url = ?, price = ?, price_from = ?, discount_pct = ?,
                    product_url = ?, is_trending = ?, commission_rate = ?, sales_count = ?, updated_at = ?
                WHERE external_id = ?
                """,
                (
                    str(it.get("title") or "")[:240],
                    str(it.get("image") or ""),
                    price_val,
                    pf_num,
                    int(it.get("discountPct") or 0),
                    str(it.get("link") or ""),
                    1 if it.get("isTrending") else 0,
                    float(it.get("commissionRate") or 12.0),
                    sales_val,
                    now,
                    ext_id,
                ),
            )
        else:
            conn.execute(
                """
                INSERT INTO catalog_offers (
                    external_id, seller, category, title, image_url, price, price_from,
                    discount_pct, product_url, is_trending, commission_rate, sales_count, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ext_id,
                    str(it.get("seller") or "shopee"),
                    str(it.get("category") or "home"),
                    str(it.get("title") or "")[:240],
                    str(it.get("image") or ""),
                    price_val,
                    pf_num,
                    int(it.get("discountPct") or 0),
                    str(it.get("link") or ""),
                    1 if it.get("isTrending") else 0,
                    float(it.get("commissionRate") or 12.0),
                    sales_val,
                    now,
                ),
            )
        saved += 1
    conn.commit()
    conn.close()
    return saved


async def sync_catalog_from_apis(custom_queries: Optional[List[Tuple[str, int]]] = None) -> Dict[str, Any]:
    """Indexa múltiplas categorias da Shopee e Mercado Livre atualizando preços reais no catálogo."""
    res = await build_offers_catalog(
        page=1,
        limit=60,
        search="",
        seller="",
        category="",
        sort_by="default",
        custom_queries=custom_queries,
    )
    return {"ok": True, "indexed_now": len(res.get("data") or []), "total_catalog": res.get("total", 0)}


async def ensure_fresh_catalog_offers(
    conn: Any,
    max_age_hours: int = 3,
    min_discounted: int = 12,
    niche_keywords: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Garante ofertas frescas com desconto em catalog_offers antes do auto_fill/disparo."""
    from datetime import datetime, timedelta, timezone

    cutoff_iso = (datetime.now(timezone.utc) - timedelta(hours=max(1, max_age_hours))).replace(microsecond=0).isoformat()
    row = conn.execute(
        """
        SELECT COUNT(*) as cnt
        FROM catalog_offers
        WHERE product_url != '' AND image_url != '' AND discount_pct > 0 AND updated_at >= ?
        """,
        (cutoff_iso,),
    ).fetchone()
    fresh_cnt = int(row["cnt"] if row else 0)
    if fresh_cnt >= min_discounted and not niche_keywords:
        return {"synced": False, "fresh_discounted_count": fresh_cnt, "error": ""}

    cfg = get_all_settings()
    app_id = cfg.get("shopee_app_id") or os.environ.get("SHOPEE_APP_ID", "")
    app_secret = cfg.get("shopee_app_secret") or os.environ.get("SHOPEE_APP_SECRET", "")
    if not app_id or not app_secret:
        return {
            "synced": False,
            "fresh_discounted_count": fresh_cnt,
            "error": "Credenciais da Shopee (App ID / App Secret) não configuradas em Regras & Cofre para buscar ofertas com desconto.",
        }

    # Monta buscas direcionadas ao nicho dos grupos ativos (evita itens fora de nicho)
    niche_queries: List[Tuple[str, int]] = []
    if niche_keywords:
        cleaned = [k.strip() for k in niche_keywords if k and k.strip()]
        # Agrupa de 2 em 2 ou individuais para ampliar cobertura sem perder foco
        for kw in cleaned[:6]:
            niche_queries.append((kw, 25))
    if not niche_queries:
        niche_queries = [
            ("casa cozinha organizador", 25),
            ("utilidades domesticas", 25),
            ("ferramentas furadeira", 25),
            ("eletrodomesticos cozinha", 25),
            ("eletronicos fone", 25),
            ("achadinhos casa", 25),
        ]

    try:
        sync_res = await sync_catalog_from_apis(custom_queries=niche_queries)
        row2 = conn.execute(
            """
            SELECT COUNT(*) as cnt
            FROM catalog_offers
            WHERE product_url != '' AND image_url != '' AND discount_pct > 0 AND updated_at >= ?
            """,
            (cutoff_iso,),
        ).fetchone()
        fresh_after = int(row2["cnt"] if row2 else 0)
        err = ""
        if fresh_after == 0 and int(sync_res.get("indexed_now") or 0) == 0:
            err = "Sincronização com a API da Shopee retornou 0 ofertas (verifique App ID/Secret em Regras & Cofre)."
        return {
            "synced": True,
            "indexed_now": int(sync_res.get("indexed_now") or 0),
            "fresh_discounted_count": fresh_after,
            "error": err,
        }
    except Exception as exc:
        return {
            "synced": True,
            "fresh_discounted_count": fresh_cnt,
            "error": f"Falha ao sincronizar ofertas da Shopee: {str(exc)[:140]}",
        }


async def build_offers_catalog(
    page: int = 1,
    limit: int = 30,
    search: str = "",
    seller: str = "",
    category: str = "",
    sort_by: str = "default",
    custom_queries: Optional[List[Tuple[str, int]]] = None,
) -> Dict[str, Any]:
    cfg = get_all_settings()
    app_id = cfg.get("shopee_app_id") or os.environ.get("SHOPEE_APP_ID", "")
    app_secret = cfg.get("shopee_app_secret") or os.environ.get("SHOPEE_APP_SECRET", "")
    meli_tag = cfg.get("meli_affiliate_tag") or cfg.get("meli_tag", "")
    meli_token = cfg.get("meli_access_token") or os.environ.get("MELI_ACCESS_TOKEN", "")

    cat_query_map = {c["slug"]: c["query"] for c in CATEGORIES_META}
    effective_query = search.strip() or cat_query_map.get(category, "")

    if not seller or seller == "shopee":
        if custom_queries:
            shopee_queries = custom_queries
        elif not effective_query:
            shopee_queries = [
                ("casa cozinha organizador", 20),
                ("utilidades domesticas", 20),
                ("ferramentas furadeira", 18),
                ("eletrodomesticos cozinha", 18),
                ("eletronicos fone", 18),
                ("achadinhos casa", 18),
            ]
        else:
            shopee_queries = [(effective_query, 30)]
        shopee_batches = await asyncio.gather(
            *[
                fetch_shopee_affiliate_offers(
                    app_id=app_id,
                    app_secret=app_secret,
                    keyword=kw,
                    limit=lim,
                )
                for kw, lim in shopee_queries
            ],
            return_exceptions=True,
        )
        shopee_raw: List[Dict[str, Any]] = []
        for batch in shopee_batches:
            if isinstance(batch, list):
                shopee_raw.extend(batch)
    else:
        shopee_raw = []

    ml_items = (
        await _fetch_mercadolivre_public(
            effective_query or "achadinhos", limit=20, meli_tag=meli_tag, meli_token=meli_token
        )
        if (not seller or seller == "mercadolivre")
        else []
    )

    items: List[Dict[str, Any]] = []
    seen_keys: set[str] = set()

    for idx, s in enumerate(shopee_raw or []):
        price = float(s.get("price") or 0)
        title_s = str(s.get("title") or "").strip()
        if price <= 0 or not title_s:
            continue
        dedup_k = title_s.lower()[:55]
        if dedup_k in seen_keys:
            continue
        seen_keys.add(dedup_k)
        cat_slug = _infer_category_slug(title_s, category or "home")
        pf_val = s.get("price_from")
        disc_val = int(s.get("discount_pct") or 0)
        items.append(
            {
                "id": f"sp_{idx}_{abs(hash(s.get('original_url') or title_s)) % 100000}",
                "title": title_s,
                "image": str(s.get("image_url") or ""),
                "price": _fmt_brl(price),
                "priceValue": price,
                "priceFrom": _fmt_brl(float(pf_val)) if pf_val and float(pf_val) > price else None,
                "discountPct": disc_val if disc_val > 0 else 0,
                "category": cat_slug,
                "seller": "shopee",
                "link": str(s.get("affiliate_url") or s.get("original_url") or ""),
                "isTrending": idx < 8 or float(s.get("sales_count") or 0) >= 100,
                "commissionRate": float(s.get("commission_rate") or 12.0),
                "salesCount": int(s.get("sales_count") or 0),
            }
        )

    for ml in ml_items:
        dedup_k = ml["title"].lower()[:55]
        if dedup_k not in seen_keys:
            seen_keys.add(dedup_k)
            items.append(ml)

    # Persiste e atualiza preços reais dos itens ao vivo no catálogo próprio
    try:
        _upsert_catalog_offers(items)
    except Exception:
        pass

    # Mescla itens já indexados no catálogo próprio (Neon Postgres)
    conn = get_conn()
    cat_rows = conn.execute(
        "SELECT * FROM catalog_offers ORDER BY updated_at DESC, id DESC LIMIT 200"
    ).fetchall()
    for r in cat_rows:
        d = row_to_dict(r)
        if not d:
            continue
        title_c = str(d.get("title") or "").strip()
        dedup_k = title_c.lower()[:55]
        if dedup_k in seen_keys:
            continue
        seen_keys.add(dedup_k)
        p_val = float(d.get("price") or 0)
        pf_val = float(d.get("price_from") or 0) if d.get("price_from") else 0.0
        items.append(
            {
                "id": str(d.get("external_id") or f"cat_{d['id']}"),
                "title": title_c,
                "image": str(d.get("image_url") or ""),
                "price": _fmt_brl(p_val),
                "priceValue": p_val,
                "priceFrom": _fmt_brl(pf_val) if pf_val > p_val else None,
                "discountPct": int(d.get("discount_pct") or 0),
                "category": str(d.get("category") or "home"),
                "seller": str(d.get("seller") or "shopee"),
                "link": str(d.get("product_url") or ""),
                "isTrending": bool(d.get("is_trending")),
                "commissionRate": float(d.get("commission_rate") or 12.0),
            }
        )

    # Coleta histórico de 14 dias antes de fechar a conexão (anti-repetição por ID/URL normalizada)
    from app.services.dispatch_groups_service import (
        DEFAULT_DEDUPE_DAYS,
        NICHE_EXPAND_KEYWORDS,
        collect_recent_presented_or_published,
        is_offer_repeated,
        resolve_and_cache_shortlinks,
    )

    seen_14d = collect_recent_presented_or_published(conn, target_group="", dedupe_days=DEFAULT_DEDUPE_DAYS)
    if await resolve_and_cache_shortlinks(conn, seen_14d["raw_urls"]) > 0:
        seen_14d = collect_recent_presented_or_published(conn, target_group="", dedupe_days=DEFAULT_DEDUPE_DAYS)

    # Inclui produtos salvos no CRM de outras lojas sem duplicar os da busca ao vivo
    db_rows = conn.execute(
        "SELECT * FROM products WHERE compliance_status != 'blocked' ORDER BY id DESC LIMIT 40"
    ).fetchall()
    conn.close()
    for r in db_rows:
        d = row_to_dict(r)
        if not d:
            continue
        title_d = str(d.get("title") or "").strip()
        dedup_k = title_d.lower()[:55]
        if dedup_k in seen_keys:
            continue
        seen_keys.add(dedup_k)
        price = float(d.get("price") or 0)
        norm = float(d.get("normal_price") or 0)
        disc = int(round((1 - price / norm) * 100)) if norm > price > 0 else 0
        items.append(
            {
                "id": f"crm_{d['id']}",
                "productId": d["id"],
                "title": title_d,
                "image": str(d.get("image_url") or ""),
                "price": _fmt_brl(price),
                "priceValue": price,
                "priceFrom": _fmt_brl(norm) if norm > price else None,
                "discountPct": disc,
                "category": _infer_category_slug(title_d, "home"),
                "seller": str(d.get("platform") or "shopee").lower(),
                "link": str(d.get("affiliate_url") or d.get("original_url") or ""),
                "isTrending": bool(d.get("is_flash_sale")) or int(d.get("blue_ocean_score") or 0) >= 75,
                "commissionRate": float(d.get("commission_rate") or 12.0),
            }
        )

    # Filtros exatos
    q_low = search.strip().lower()
    filtered = []
    for it in items:
        if seller and it["seller"] != seller:
            continue
        if category and it["category"] != category and not search.strip():
            continue
        if q_low and q_low not in it["title"].lower() and q_low not in it["seller"]:
            # Mantém itens retornados da busca ao vivo da Shopee/ML mesmo se palavra parcial
            if str(it["id"]).startswith("crm_"):
                continue
        filtered.append(it)

    if sort_by == "price_asc":
        filtered.sort(key=lambda x: x["priceValue"])
    elif sort_by == "discount_desc":
        filtered.sort(key=lambda x: (x["discountPct"], x["isTrending"]), reverse=True)
    else:
        filtered.sort(key=lambda x: (x["isTrending"], x["discountPct"]), reverse=True)

    fresh_items: List[Dict[str, Any]] = []
    repeated_items: List[Dict[str, Any]] = []
    for it in filtered:
        if is_offer_repeated(it, seen_14d):
            it_rep = dict(it)
            it_rep["isRepeated14d"] = True
            repeated_items.append(it_rep)
        else:
            it_fresh = dict(it)
            it_fresh["isRepeated14d"] = False
            fresh_items.append(it_fresh)

    # Se restarem poucas ofertas inéditas e não houver busca travada, amplia palavras do nicho na Shopee
    if (
        len(fresh_items) < min(8, limit)
        and not search.strip()
        and not custom_queries
        and app_id
        and app_secret
        and (not seller or seller == "shopee")
    ):
        extra_batches = await asyncio.gather(
            *[
                fetch_shopee_affiliate_offers(
                    app_id=app_id,
                    app_secret=app_secret,
                    keyword=kw,
                    limit=15,
                )
                for kw in NICHE_EXPAND_KEYWORDS
            ],
            return_exceptions=True,
        )
        for batch in extra_batches:
            if not isinstance(batch, list):
                continue
            for raw in batch:
                title_r = str(raw.get("title") or "").strip()
                if not title_r:
                    continue
                dedup_k = title_r.lower()[:55]
                if dedup_k in seen_keys:
                    continue
                p_val = float(raw.get("price") or 0)
                if p_val <= 0:
                    continue
                pf_val = float(raw.get("normal_price") or raw.get("price_from") or 0)
                disc_pct = int(raw.get("discount_pct") or 0)
                if disc_pct <= 0 and pf_val > p_val:
                    disc_pct = int(round((1.0 - p_val / pf_val) * 100))
                cand = {
                    "id": str(raw.get("item_id") or raw.get("external_id") or f"exp_{len(seen_keys)}"),
                    "title": title_r,
                    "image": str(raw.get("image_url") or ""),
                    "price": _fmt_brl(p_val),
                    "priceValue": p_val,
                    "priceFrom": _fmt_brl(pf_val) if pf_val > p_val else None,
                    "discountPct": disc_pct,
                    "category": _infer_category_slug(title_r, "home"),
                    "seller": "shopee",
                    "link": str(raw.get("affiliate_url") or raw.get("product_url") or ""),
                    "isTrending": disc_pct >= 20,
                    "commissionRate": float(raw.get("commission_rate") or 12.0),
                    "isRepeated14d": False,
                }
                if not cand["link"] or not cand["image"]:
                    continue
                seen_keys.add(dedup_k)
                if is_offer_repeated(cand, seen_14d):
                    cand["isRepeated14d"] = True
                    repeated_items.append(cand)
                else:
                    fresh_items.append(cand)

    used_repeated_fallback = False
    if fresh_items:
        effective_filtered = fresh_items
    elif repeated_items:
        effective_filtered = repeated_items
        used_repeated_fallback = True
    else:
        effective_filtered = []

    total = len(effective_filtered)
    safe_limit = max(1, min(60, limit))
    total_pages = max(1, (total + safe_limit - 1) // safe_limit)
    safe_page = max(1, min(page, total_pages))
    start = (safe_page - 1) * safe_limit
    paged = effective_filtered[start : start + safe_limit]

    # Spotlights (Casa, Beleza, Moda, Esportes) com até 4 thumbnails cada
    def _pick_spotlight(slug: str, label: str) -> Dict[str, Any]:
        pool = [x for x in items if x["category"] == slug and x["image"]]
        if len(pool) < 4:
            pool = pool + [x for x in items if x["image"] and x not in pool]
        return {
            "slug": slug,
            "label": label,
            "items": [
                {
                    "id": x["id"],
                    "title": x["title"],
                    "image": x["image"],
                    "price": x["price"],
                }
                for x in pool[:4]
            ],
        }

    spotlights = [
        _pick_spotlight("home", "Casa"),
        _pick_spotlight("beauty", "Beleza"),
        _pick_spotlight("fashion", "Moda"),
        _pick_spotlight("sports", "Esportes"),
    ]

    return {
        "data": paged,
        "total": total,
        "page": safe_page,
        "limit": safe_limit,
        "total_pages": total_pages,
        "spotlights": spotlights,
        "categories": CATEGORIES_META,
        "stores": STORES_META,
        "excludedRepeatedCount": len(repeated_items),
        "usedRepeatedFallback": used_repeated_fallback,
    }
