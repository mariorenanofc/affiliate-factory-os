import hashlib
import json
import re
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse, urlencode, parse_qs, urlunparse

import httpx
from bs4 import BeautifulSoup

from app.services.compliance_engine import evaluate_product_compliance


# Sinais curados de Arbitragem Internacional ("Amazon Finds / Shopee Finds" - Estratégia do Vídeo 2)
CURATED_GLOBAL_VIRAL_SIGNALS: List[Dict[str, Any]] = [
    {
        "product_concept": "Escova a Vapor 3 em 1 Tira-Pelos para Gatos e Cães USB",
        "origin_tag": "Amazon Finds / TikTok US",
        "category": "Pet Shop",
        "avg_price_brl": 34.90,
        "typical_commission_pct": 18.5,
        "why_viral": "Efeito visual imediato nos 2 primeiros segundos (vapor soltando e removendo uma camada inteira de pelos sem machucar o pet).",
        "suggested_search": "escova vapor pet tira pelos usb",
    },
    {
        "product_concept": "Mini Seladora Térmica Magnética 2 em 1 (Corta e Fecha Pacotes)",
        "origin_tag": "Shopee Finds Ásia",
        "category": "Casa & Cozinha",
        "avg_price_brl": 24.90,
        "typical_commission_pct": 19.0,
        "why_viral": "Ticket ultra-baixo (compra por impulso em 10 segundos) -> Campeã para plantar o Cookie de 7 dias na Shopee.",
        "suggested_search": "mini seladora portatil usb imã geladeira",
    },
    {
        "product_concept": "Limpador Elétrico Giratório 7 Ponteiras À Prova D'Água Banheiro e Box",
        "origin_tag": "Amazon Must Haves",
        "category": "Casa & Limpeza",
        "avg_price_brl": 79.90,
        "typical_commission_pct": 15.0,
        "why_viral": "Vídeos estilo antes/depois limpando rejunte e vidro de box sem esforço físico geram altíssima taxa de salvamento.",
        "suggested_search": "escova eletrica limpeza giratoria recarregavel",
    },
    {
        "product_concept": "Mini Impressora Térmica Portátil Bluetooth Sem Tinta p/ Etiquetas e Estudos",
        "origin_tag": "TikTok Made Me Buy It",
        "category": "Gadgets & Papelaria",
        "avg_price_brl": 69.90,
        "typical_commission_pct": 16.0,
        "why_viral": "Funciona sem cartucho de tinta; apelo duplo para organização de potes na cozinha e resumos de estudantes.",
        "suggested_search": "mini impressora termica portatil bluetooth",
    },
    {
        "product_concept": "Cortador Fatiador Multifuncional de Legumes Mandoline Seguro com Coletor",
        "origin_tag": "Amazon Gadgets",
        "category": "Casa & Cozinha",
        "avg_price_brl": 58.90,
        "typical_commission_pct": 16.5,
        "why_viral": "Exatamente o tipo de cortador citado no Vídeo 2 (24M views na gringa): ritmo visual rápido fatiando batata e cebola sem cortar o dedo.",
        "suggested_search": "cortador fatiador legumes multifuncional mandoline",
    },
    {
        "product_concept": "Umidificador Difusor Efeito Chama Lareira LED Silencioso USB",
        "origin_tag": "Setup & Decoração Viral",
        "category": "Casa & Setup",
        "avg_price_brl": 54.90,
        "typical_commission_pct": 17.0,
        "why_viral": "Névoa iluminada que imita fogo real segura a atenção no feed escuro do Reels, Shopee Vídeo e ML Clips.",
        "suggested_search": "umidificador ar efeito chama vulcao led",
    },
]


async def fetch_google_trends_brazil(limit: int = 8) -> List[Dict[str, str]]:
    """
    Consulta pública, aberta e legal do RSS oficial do Google Trends Brasil.
    Zero chave necessária; retorna buscas reais em ascensão hoje no país.
    """
    rss_url = "https://trends.google.com.br/trending/rss?geo=BR"
    trends: List[Dict[str, str]] = []
    try:
        async with httpx.AsyncClient(timeout=6.0, follow_redirects=True) as client:
            resp = await client.get(
                rss_url,
                headers={"User-Agent": "Mozilla/5.0 (compatible; AffiliateFactoryAdvisor/1.0)"},
            )
            if resp.status_code == 200 and resp.text.strip().startswith("<"):
                root = ET.fromstring(resp.text)
                ns = {"ht": "https://trends.google.com/trending/rss"}
                for item in root.findall("./channel/item")[:limit]:
                    title = (item.findtext("title") or "").strip()
                    traffic = (item.findtext("ht:approx_traffic", namespaces=ns) or "Em alta").strip()
                    if title:
                        trends.append(
                            {
                                "keyword": title,
                                "traffic": traffic,
                                "source": "Google Trends Brasil (Tempo Real)",
                            }
                        )
    except Exception:
        pass
    return trends


async def fetch_meli_official_trends(access_token: str = "", category_id: str = "") -> List[Dict[str, str]]:
    """
    Consulta o endpoint oficial de Tendências do Mercado Livre (/sites/MLB/trends/search).
    """
    url = "https://api.mercadolibre.com/sites/MLB/trends/search"
    params = {"category": category_id} if category_id else {}
    headers = {"Accept": "application/json"}
    if access_token:
        headers["Authorization"] = f"Bearer {access_token}"

    results: List[Dict[str, str]] = []
    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            resp = await client.get(url, params=params, headers=headers)
            if resp.status_code == 200 and isinstance(resp.json(), list):
                for item in resp.json()[:10]:
                    kw = item.get("keyword")
                    if kw:
                        results.append(
                            {
                                "keyword": kw,
                                "url": item.get("url", ""),
                                "source": "Mercado Livre Trends API Oficial",
                            }
                        )
    except Exception:
        pass
    return results


_YT_API_QUOTA_COOLDOWN_UNTIL: float = 0.0
_YT_VIRAL_CACHE: Dict[str, Dict[str, Any]] = {}


async def _fetch_youtube_public_results(query: str, max_items: int = 4) -> List[Dict[str, Any]]:
    """Fallback público leve no YouTube quando a API v3 atinge cota diária (429) ou não está configurada."""
    items: List[Dict[str, Any]] = []
    seen: set[str] = set()
    try:
        async with httpx.AsyncClient(
            timeout=6.0,
            follow_redirects=True,
            headers={
                "User-Agent": (
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
                ),
                "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8",
            },
        ) as client:
            resp = await client.get(
                "https://www.youtube.com/results",
                params={"search_query": f"{query} shorts"},
            )
            if resp.status_code != 200:
                return []
            html = resp.text
            # Extrai pares videoId + título próximos no JSON inicial do YouTube
            for m in re.finditer(
                r'"videoRenderer":\{"videoId":"([a-zA-Z0-9_-]{11})".{0,1200}?"title":\{"runs":\[\{"text":"([^"\\]{4,140})',
                html,
                re.DOTALL,
            ):
                vid_id = m.group(1)
                if vid_id in seen:
                    continue
                seen.add(vid_id)
                title = m.group(2).encode("utf-8", "ignore").decode("utf-8", "ignore")
                items.append(
                    {
                        "title": title,
                        "views": 0,
                        "views_per_hour": 0.0,
                        "video_url": f"https://www.youtube.com/watch?v={vid_id}",
                        "image_url": f"https://i.ytimg.com/vi/{vid_id}/hqdefault.jpg",
                        "source": "YouTube Shorts Público",
                    }
                )
                if len(items) >= max_items:
                    break

            if not items:
                for m in re.finditer(r'"videoId":"([a-zA-Z0-9_-]{11})"', html):
                    vid_id = m.group(1)
                    if vid_id in seen:
                        continue
                    seen.add(vid_id)
                    items.append(
                        {
                            "title": query,
                            "views": 0,
                            "views_per_hour": 0.0,
                            "video_url": f"https://www.youtube.com/watch?v={vid_id}",
                            "image_url": f"https://i.ytimg.com/vi/{vid_id}/hqdefault.jpg",
                            "source": "YouTube Shorts Público",
                        }
                    )
                    if len(items) >= max_items:
                        break
    except Exception:
        pass
    return items


async def fetch_youtube_viral_velocity(api_key: str, query: str = "achadinhos shopee utilidades") -> List[Dict[str, Any]]:
    """
    Usa a YouTube Data API v3 oficial (com cache de 30min e fallback público em caso de cota 429)
    para medir Velocidade Viral e trazer thumbnails/vídeos modelo de produtos.
    """
    global _YT_API_QUOTA_COOLDOWN_UNTIL
    now_ts = time.time()
    cached = _YT_VIRAL_CACHE.get(query)
    if cached and cached.get("expires_at", 0) > now_ts and cached.get("items"):
        return cached["items"]

    results: List[Dict[str, Any]] = []
    if api_key and now_ts >= _YT_API_QUOTA_COOLDOWN_UNTIL:
        try:
            async with httpx.AsyncClient(timeout=8.0) as client:
                search_resp = await client.get(
                    "https://www.googleapis.com/youtube/v3/search",
                    params={
                        "part": "snippet",
                        "q": query,
                        "type": "video",
                        "videoDuration": "short",
                        "order": "viewCount",
                        "maxResults": 6,
                        "key": api_key,
                    },
                )
                if search_resp.status_code in (403, 429):
                    _YT_API_QUOTA_COOLDOWN_UNTIL = now_ts + 1800
                elif search_resp.status_code == 200:
                    items = search_resp.json().get("items", [])
                    vid_ids = [it["id"]["videoId"] for it in items if "videoId" in it.get("id", {})]
                    if vid_ids:
                        stats_resp = await client.get(
                            "https://www.googleapis.com/youtube/v3/videos",
                            params={
                                "part": "statistics,snippet",
                                "id": ",".join(vid_ids),
                                "key": api_key,
                            },
                        )
                        if stats_resp.status_code == 200:
                            now = datetime.now(timezone.utc)
                            for v in stats_resp.json().get("items", []):
                                views = int(v.get("statistics", {}).get("viewCount", 0))
                                pub_str = v.get("snippet", {}).get("publishedAt", "")
                                hours = 72.0
                                if pub_str:
                                    try:
                                        pub_dt = datetime.fromisoformat(pub_str.replace("Z", "+00:00"))
                                        hours = max(1.0, (now - pub_dt).total_seconds() / 3600.0)
                                    except Exception:
                                        pass
                                thumbs = v.get("snippet", {}).get("thumbnails", {})
                                thumb_url = (
                                    (thumbs.get("high") or {}).get("url")
                                    or (thumbs.get("medium") or {}).get("url")
                                    or (thumbs.get("default") or {}).get("url")
                                    or ""
                                )
                                results.append(
                                    {
                                        "title": v.get("snippet", {}).get("title", ""),
                                        "views": views,
                                        "views_per_hour": round(views / hours, 1),
                                        "video_url": f"https://www.youtube.com/watch?v={v['id']}",
                                        "image_url": thumb_url,
                                        "source": "YouTube Data API v3",
                                    }
                                )
        except Exception:
            pass

    if not results:
        results = await _fetch_youtube_public_results(query, max_items=4)

    ordered = sorted(results, key=lambda x: x["views_per_hour"], reverse=True)
    if ordered:
        _YT_VIRAL_CACHE[query] = {"expires_at": now_ts + 1800, "items": ordered}
    return ordered


async def fetch_shopee_affiliate_offers(
    app_id: str,
    app_secret: str,
    keyword: str = "",
    limit: int = 10,
) -> List[Dict[str, Any]]:
    """
    Cliente oficial da Shopee Affiliate Open Platform GraphQL Brasil:
    Assinatura criptográfica SHA256(AppId + Timestamp + Payload + Secret).
    """
    if not app_id or not app_secret:
        return []

    endpoint = "https://open-api.affiliate.shopee.com.br/graphql"
    kw_arg = f'keyword: "{keyword}", ' if keyword else ""

    def _build_signed_request(include_discount: bool) -> Tuple[str, Dict[str, str]]:
        discount_field = "priceDiscountRate\n          " if include_discount else ""
        query = f"""
    query {{
      productOfferV2({kw_arg}limit: {limit}) {{
        nodes {{
          itemId
          productName
          priceMin
          priceMax
          {discount_field}commissionRate
          sales
          imageUrl
          productLink
          offerLink
        }}
      }}
    }}
    """
        payload_str = json.dumps({"query": query}, separators=(",", ":"))
        timestamp = int(time.time())
        raw_sig = f"{app_id}{timestamp}{payload_str}{app_secret}"
        signature = hashlib.sha256(raw_sig.encode("utf-8")).hexdigest()
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"SHA256 Credential={app_id}, Timestamp={timestamp}, Signature={signature}",
        }
        return payload_str, headers

    offers: List[Dict[str, Any]] = []
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            payload_str, headers = _build_signed_request(include_discount=True)
            resp = await client.post(endpoint, content=payload_str.encode("utf-8"), headers=headers)
            data = resp.json() if resp.status_code == 200 else {}
            if resp.status_code == 200 and data.get("errors"):
                # Fallback se algum campo opcional for rejeitado pelo schema GraphQL
                payload_str, headers = _build_signed_request(include_discount=False)
                resp = await client.post(endpoint, content=payload_str.encode("utf-8"), headers=headers)
                data = resp.json() if resp.status_code == 200 else {}

            if resp.status_code == 200:
                nodes = (
                    (data.get("data") or {})
                    .get("productOfferV2", {})
                    .get("nodes", [])
                )
                for n in nodes:
                    price = float(n.get("priceMin") or n.get("priceMax") or 0.0)
                    raw_disc = n.get("priceDiscountRate")
                    try:
                        disc_pct = int(round(float(raw_disc))) if raw_disc is not None else 0
                    except Exception:
                        disc_pct = 0
                    if 0 < disc_pct < 95 and price > 0:
                        price_from: Optional[float] = round(price / (1.0 - (disc_pct / 100.0)), 2)
                    else:
                        disc_pct = 0
                        price_from = None
                    rate_raw = float(n.get("commissionRate") or 0.14)
                    comm_pct = rate_raw * 100.0 if rate_raw <= 1.0 else rate_raw
                    sales = int(n.get("sales") or 50)
                    comp = evaluate_product_compliance(
                        title=n.get("productName", "Produto Shopee"),
                        price=price,
                        commission_rate=comm_pct,
                        sales_count=sales,
                        affiliate_competition=45,
                        has_ranking_video=False,
                    )
                    offers.append(
                        {
                            "item_id": str(n.get("itemId") or ""),
                            "title": n.get("productName", ""),
                            "platform": "shopee",
                            "price": price,
                            "price_from": price_from,
                            "discount_pct": disc_pct,
                            "commission_rate": round(comm_pct, 1),
                            "estimated_commission": round(price * (comm_pct / 100.0), 2),
                            "sales_count": sales,
                            "image_url": n.get("imageUrl", ""),
                            "original_url": n.get("productLink", ""),
                            "affiliate_url": n.get("offerLink", ""),
                            "blue_ocean_score": comp["blue_ocean_score"],
                            "compliance_status": comp["status"],
                            "compliance_notes": comp["notes"],
                            "source": "Shopee Affiliate GraphQL API",
                        }
                    )
    except Exception:
        pass
    return offers


def build_tracked_affiliate_link(
    original_url: str,
    platform: str,
    sub_id: str,
    meli_tag: str = "",
) -> str:
    """
    Gera link com parâmetros de rastreio (sub_id) para identificar qual vídeo gerou venda,
    caso o usuário ainda não tenha colado o link encurtado oficial.
    """
    if not original_url:
        return ""
    parsed = urlparse(original_url)
    qs = parse_qs(parsed.query)
    qs["sub_id1"] = [sub_id]
    if platform == "mercadolivre" and meli_tag:
        qs["matt_tool"] = [meli_tag]
    new_query = urlencode(qs, doseq=True)
    return urlunparse(parsed._replace(query=new_query))


async def generate_shopee_short_link(
    app_id: str,
    app_secret: str,
    origin_url: str,
    sub_id: str = "affiliatefactory",
) -> str:
    """Converte uma URL da Shopee em link curto oficial de afiliado via GraphQL generateShortLink."""
    if not app_id or not app_secret or not origin_url:
        return ""
    endpoint = "https://open-api.affiliate.shopee.com.br/graphql"
    clean_origin = origin_url.split("?")[0] if "shopee.com.br/" in origin_url else origin_url
    safe_sub_id = re.sub(r"[^a-zA-Z0-9]", "", sub_id or "") or "affiliatefactory"
    mutation = f"""
    mutation {{
      generateShortLink(input: {{
        originUrl: {json.dumps(clean_origin)},
        subIds: [{json.dumps(safe_sub_id)}]
      }}) {{
        shortLink
      }}
    }}
    """
    payload_str = json.dumps({"query": mutation}, separators=(",", ":"))
    ts = int(time.time())
    sig = hashlib.sha256(f"{app_id}{ts}{payload_str}{app_secret}".encode("utf-8")).hexdigest()
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"SHA256 Credential={app_id}, Timestamp={ts}, Signature={sig}",
    }
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(endpoint, content=payload_str.encode("utf-8"), headers=headers)
            if resp.status_code == 200:
                data = resp.json()
                short_link = str(
                    ((data.get("data") or {}).get("generateShortLink") or {}).get("shortLink") or ""
                ).strip()
                if short_link.startswith("http"):
                    return short_link
    except Exception:
        pass
    return ""


async def inspect_product_url(
    url: str,
    commission_rate: float = 15.0,
    app_id: str = "",
    app_secret: str = "",
    amazon_tag: str = "",
    meli_tag: str = "",
    meli_access_token: str = "",
) -> Dict[str, Any]:
    """
    Modo Híbrido Dia 1: Aceita um único Link de Afiliado (curto ou longo) da Shopee ou Mercado Livre,
    segue o redirecionamento até o anúncio real, consulta a Shopee Affiliate Open API (quando configurada)
    para puxar preço e comissão reais, além de título e foto.
    """
    clean_url = url.strip()
    resolved_url = clean_url
    title = ""
    image_url = ""
    price = 49.90
    price_found = False

    # 1. Segue redirecionamentos (ex: s.shopee.com.br/... ou mercadolivre.com/sec/...)
    for ua in (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "WhatsApp/2.23.20.0",
    ):
        try:
            async with httpx.AsyncClient(
                timeout=10.0,
                follow_redirects=True,
                headers={"User-Agent": ua, "Accept-Language": "pt-BR,pt;q=0.9"},
            ) as client:
                resp = await client.get(clean_url)
                resolved_url = str(resp.url) or clean_url
                if resp.status_code == 200 and "<html" in resp.text[:1500].lower():
                    soup = BeautifulSoup(resp.text, "html.parser")
                    og_title = soup.find("meta", property="og:title")
                    og_img = soup.find("meta", property="og:image")
                    og_price = soup.find("meta", property="product:price:amount")
                    if og_title and og_title.get("content"):
                        raw_t = og_title["content"].split("|")[0].replace("- Shopee Brasil", "").strip()
                        if raw_t and "shopee" not in raw_t.lower()[:12] and "login" not in raw_t.lower():
                            title = raw_t
                    if og_img and og_img.get("content"):
                        cand_img = og_img["content"].strip()
                        if cand_img.startswith("http"):
                            image_url = cand_img
                    if og_price and og_price.get("content"):
                        try:
                            price = float(str(og_price["content"]).replace(",", "."))
                            price_found = True
                        except Exception:
                            pass

                    # Tenta JSON-LD de produto caso OpenGraph não tenha preço/imagem
                    if not price_found or not image_url:
                        for script_tag in soup.find_all("script", type="application/ld+json"):
                            try:
                                ld = json.loads(script_tag.string or "{}")
                                if isinstance(ld, list) and ld:
                                    ld = ld[0]
                                if isinstance(ld, dict):
                                    if not title and ld.get("name"):
                                        title = str(ld["name"]).strip()
                                    if not image_url and ld.get("image"):
                                        img_val = ld["image"][0] if isinstance(ld["image"], list) else ld["image"]
                                        if isinstance(img_val, str) and img_val.startswith("http"):
                                            image_url = img_val
                                    offers = ld.get("offers")
                                    if isinstance(offers, dict) and offers.get("price") and not price_found:
                                        price = float(str(offers["price"]).replace(",", "."))
                                        price_found = True
                            except Exception:
                                pass
                if "s.shopee.com.br" not in resolved_url and "shp.ee" not in resolved_url:
                    break
        except Exception:
            continue

    combined_urls = f"{clean_url} {resolved_url}".lower()
    if any(k in combined_urls for k in ("mercadolivre", "mercadolibre", "meli.la")):
        platform = "mercadolivre"
    elif any(k in combined_urls for k in ("amazon.", "amzn.to", "amzlink.to")):
        platform = "amazon"
    elif any(k in combined_urls for k in ("aliexpress.", "s.click.aliexpress.")):
        platform = "aliexpress"
    elif "tiktok.com" in combined_urls:
        platform = "tiktok"
    elif any(k in combined_urls for k in ("shopee.", "shp.ee")):
        platform = "shopee"
    else:
        platform = "outros"

    sales_count = 85
    shopee_ids = re.search(r"/(?:opaanlp|product)/(\d+)/(\d+)", resolved_url) or re.search(
        r"-i\.(\d+)\.(\d+)", resolved_url
    )

    # 1a. Se for Shopee e tiver AppId/AppSecret configurados, consulta a Shopee Affiliate Open API por itemId
    if platform == "shopee" and shopee_ids and app_id and app_secret:
        item_id = shopee_ids.group(2)
        gql_query = f"""
        query {{
          productOfferV2(itemId: {item_id}, limit: 1) {{
            nodes {{
              itemId
              productName
              priceMin
              priceMax
              commissionRate
              sales
              imageUrl
              offerLink
            }}
          }}
        }}
        """
        payload_str = json.dumps({"query": gql_query}, separators=(",", ":"))
        ts = int(time.time())
        sig = hashlib.sha256(f"{app_id}{ts}{payload_str}{app_secret}".encode("utf-8")).hexdigest()
        try:
            async with httpx.AsyncClient(timeout=8.0) as client:
                r_gql = await client.post(
                    "https://open-api.affiliate.shopee.com.br/graphql",
                    content=payload_str.encode("utf-8"),
                    headers={
                        "Content-Type": "application/json",
                        "Authorization": f"SHA256 Credential={app_id}, Timestamp={ts}, Signature={sig}",
                    },
                )
                if r_gql.status_code == 200:
                    nodes = (
                        (r_gql.json().get("data") or {})
                        .get("productOfferV2", {})
                        .get("nodes", [])
                    )
                    if nodes:
                        node = nodes[0]
                        if node.get("productName"):
                            title = str(node["productName"]).strip()
                        p_min = float(node.get("priceMin") or 0.0)
                        p_max = float(node.get("priceMax") or 0.0)
                        api_price = p_min if p_min > 0 else p_max
                        if api_price > 0:
                            price = api_price
                            price_found = True
                        rate_raw = float(node.get("commissionRate") or 0.0)
                        if rate_raw > 0:
                            commission_rate = round(
                                rate_raw * 100.0 if rate_raw <= 1.0 else rate_raw, 1
                            )
                        if node.get("imageUrl"):
                            image_url = str(node["imageUrl"]).strip()
                        if node.get("sales"):
                            sales_count = int(node["sales"])
        except Exception:
            pass

    # 1b. Se for link Shopee (/opaanlp/shop/item, /product/shop/item ou -i.shop.item), busca metadados ricos via rota canônica
    if platform == "shopee" and not title:
        if shopee_ids:
            shop_id, item_id = shopee_ids.group(1), shopee_ids.group(2)
            canon_url = f"https://shopee.com.br/product/{shop_id}/{item_id}"
            try:
                async with httpx.AsyncClient(
                    timeout=8.0,
                    follow_redirects=True,
                    headers={"User-Agent": "WhatsApp/2.23.20.0"},
                ) as client:
                    r_sp = await client.get(canon_url)
                    if r_sp.status_code == 200:
                        sp_soup = BeautifulSoup(r_sp.text, "html.parser")
                        og_t = sp_soup.find("meta", property="og:title")
                        og_i = sp_soup.find("meta", property="og:image")
                        if og_t and og_t.get("content"):
                            title = og_t["content"].split("|")[0].replace("- Shopee Brasil", "").strip()
                        if og_i and og_i.get("content") and og_i["content"].strip().startswith("http"):
                            image_url = og_i["content"].strip()
                        resolved_url = canon_url
            except Exception:
                pass

    # 2. Se for Mercado Livre com MLB ID (no link original ou no destino), consulta a API oficial
    mlb_match = re.search(r"(MLB-?\d{7,14})", f"{clean_url} {resolved_url}", flags=re.IGNORECASE)
    if mlb_match:
        item_id = mlb_match.group(1).upper().replace("-", "")
        ml_headers = {"Authorization": f"Bearer {meli_access_token.strip()}"} if meli_access_token.strip() else {}
        try:
            async with httpx.AsyncClient(timeout=6.0) as client:
                r = await client.get(f"https://api.mercadolibre.com/items/{item_id}", headers=ml_headers)
                if r.status_code == 200:
                    item_data = r.json()
                    title = item_data.get("title", "") or title
                    if item_data.get("price"):
                        price = float(item_data["price"])
                        price_found = True
                    pics = item_data.get("pictures") or []
                    if pics:
                        image_url = pics[0].get("secure_url") or pics[0].get("url") or image_url
                    elif item_data.get("thumbnail"):
                        image_url = item_data["thumbnail"].replace("-I.jpg", "-O.jpg")
        except Exception:
            pass

    # 3. Fallback inteligente pelo slug da URL de destino (ignorando rotas internas e códigos curtos de encurtador)
    if not title:
        resolved_host = urlparse(resolved_url).netloc.lower()
        is_shortener = any(
            d in resolved_host
            for d in ("s.shopee.", "shp.ee", "mercadolivre.com/sec", "meli.la", "amzn.to", "amzlink.to", "s.click.aliexpress.", "vt.tiktok.")
        )
        path_part = urlparse(resolved_url).path.strip("/")
        slug = path_part.split("/")[0] if path_part else ""
        if slug.lower() in {"opaanlp", "product", "universal-link", "m", "sec"} or is_shortener:
            slug = ""
        slug = re.sub(r"-i\.\d+\.\d+.*$", "", slug)
        slug = re.sub(r"MLB-\d+-", "", slug, flags=re.IGNORECASE)
        slug_words = [w for w in re.split(r"[-_+]+", slug) if w and not w.isdigit()]
        if len(slug_words) >= 2 and len(" ".join(slug_words)) > 4:
            title = " ".join(slug_words).title()
        else:
            title = ""

    comp = evaluate_product_compliance(
        title=title or "Produto via Link",
        price=price,
        commission_rate=commission_rate,
        sales_count=sales_count,
        affiliate_competition=42,
        has_ranking_video=False,
    )

    affiliate_url = clean_url
    affiliate_conversion_error = ""
    if platform == "shopee" and app_id and app_secret:
        is_already_short = any(d in clean_url.lower() for d in ("s.shopee.", "shp.ee"))
        if not is_already_short:
            generated_short = await generate_shopee_short_link(
                app_id=app_id,
                app_secret=app_secret,
                origin_url=resolved_url or clean_url,
            )
            if generated_short:
                affiliate_url = generated_short
    elif platform == "amazon" and amazon_tag:
        is_amz_short = any(d in clean_url.lower() for d in ("amzn.to", "amzlink.to"))
        if not is_amz_short:
            base_amz = (resolved_url or clean_url).split("?")[0]
            affiliate_url = f"{base_amz}?tag={amazon_tag.strip()}"
    elif platform == "mercadolivre":
        clean_tag = meli_tag.strip()
        if "/social/" in clean_tag:
            clean_tag = clean_tag.rstrip("/").split("/social/")[-1]
        already_aff = any(
            k in clean_url.lower()
            for k in ("meli.la", "/sec/", "sid=affiliates", "polycard_client=affiliates", "matt_word=")
        )
        if not already_aff:
            if clean_tag:
                p_ml = urlparse(resolved_url or clean_url)
                q_ml = parse_qs(p_ml.query)
                q_ml["matt_word"] = [clean_tag]
                q_ml["sid"] = ["affiliates"]
                affiliate_url = urlunparse(p_ml._replace(query=urlencode(q_ml, doseq=True)))
            else:
                affiliate_url = ""
                affiliate_conversion_error = (
                    "Não foi possível converter o link do Mercado Livre: configure a Mercado Livre Tag (matt_word) em Regras & Cofre."
                )

    return {
        "title": title,
        "platform": platform,
        "original_url": resolved_url,
        "affiliate_url": affiliate_url,
        "affiliate_conversion_error": affiliate_conversion_error,
        "price": round(price, 2) if price_found else 0.0,
        "price_found": price_found,
        "commission_rate": commission_rate,
        "estimated_commission": round(price * (commission_rate / 100.0), 2),
        "image_url": image_url,
        "blue_ocean_score": comp["blue_ocean_score"],
        "visual_style": comp["visual_style"],
        "compliance_status": comp["status"],
        "compliance_notes": comp["notes"],
    }


TIKTOK_SHOP_HYPE_CATALOG: List[Dict[str, Any]] = [
    {
        "title": "Lavadora de Alta Pressão Portátil Recarregável Sem Fio 2 Baterias",
        "hype_source": "TikTok Shop BR",
        "category": "Casa & Limpeza",
        "avg_price_brl": 129.90,
        "typical_commission_pct": 12.5,
        "hype_velocity": "Explodindo (+310% buscas 7d)",
        "why_it_works": "Limpeza de carro, calçada e quintal sem fio; demonstração visual forte nos 3 primeiros segundos para público 35–55+.",
        "shopee_search_query": "lavadora alta pressao portatil bateria",
    },
    {
        "title": "Garrafa Térmica Inox com Termômetro LED Digital 500ml",
        "hype_source": "TikTok Shop BR",
        "category": "Casa & Utilidades",
        "avg_price_brl": 28.90,
        "typical_commission_pct": 15.0,
        "hype_velocity": "Alta contínua",
        "why_it_works": "Ticket isca abaixo de R$ 35 ideal para Cookie de 7 dias; toque na tampa mostrando temperatura gera curiosidade.",
        "shopee_search_query": "garrafa termica led digital inox 500ml",
    },
    {
        "title": "Mop Giratório Balde Inox 360° com Esfregão Microfibra Extra",
        "hype_source": "TikTok Shop & Reels",
        "category": "Limpeza Prática",
        "avg_price_brl": 69.90,
        "typical_commission_pct": 13.0,
        "hype_velocity": "Em alta (+180% salvamentos)",
        "why_it_works": "Produto de dor imediata para casa/piso; zero esforço nas costas, excelente aderência ao público 45+.",
        "shopee_search_query": "mop giratorio balde inox 360 microfibra",
    },
    {
        "title": "Suporte Articulado Magnético Veicular 360° Painel e Vidro",
        "hype_source": "TikTok Shop BR",
        "category": "Ferramentas & Auto",
        "avg_price_brl": 31.90,
        "typical_commission_pct": 14.0,
        "hype_velocity": "Compra por impulso",
        "why_it_works": "Ímã forte segurando o celular mesmo em rua esburacada; demonstração de 5 segundos super convincente.",
        "shopee_search_query": "suporte veicular magnetico articulado 360",
    },
    {
        "title": "Kit 4 Organizadores de Geladeira Transparente Acrílico com Dreno",
        "hype_source": "TikTok Finds / Casa",
        "category": "Casa & Cozinha",
        "avg_price_brl": 48.90,
        "typical_commission_pct": 14.5,
        "hype_velocity": "Em alta (Organização)",
        "why_it_works": "Antes/depois de geladeira bagunçada vs organizada retém atenção e gera alta taxa de clique na sacolinha.",
        "shopee_search_query": "kit organizador geladeira acrilico com dreno",
    },
    {
        "title": "Lanterna Tática LED Recarregável USB Zoom Longo Alcance",
        "hype_source": "TikTok Shop & Shorts",
        "category": "Ferramentas & Utilidades",
        "avg_price_brl": 36.90,
        "typical_commission_pct": 13.5,
        "hype_velocity": "Alta conversão 45+",
        "why_it_works": "Mesmo perfil prático de ferramentas que já pagou R$ 10,87 na sua conta; feixe de luz no escuro chama atenção na hora.",
        "shopee_search_query": "lanterna tatica led recarregavel usb forte",
    },
]


_HYPE_MEDIA_CACHE: Dict[str, Dict[str, str]] = {}


async def _lookup_hype_media(query: str, youtube_api_key: str) -> Dict[str, str]:
    """Busca thumbnail e vídeo modelo real no YouTube Data API v3, com fallback público se cota 429 ou sem chave."""
    global _YT_API_QUOTA_COOLDOWN_UNTIL
    if not query:
        return {"image_url": "", "video_url": ""}
    now_ts = time.time()
    cached = _HYPE_MEDIA_CACHE.get(query)
    if cached and cached.get("image_url") and float(cached.get("expires_at", 0)) > now_ts:
        return {"image_url": cached["image_url"], "video_url": cached.get("video_url", "")}

    media = {"image_url": "", "video_url": ""}
    if youtube_api_key and now_ts >= _YT_API_QUOTA_COOLDOWN_UNTIL:
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.get(
                    "https://www.googleapis.com/youtube/v3/search",
                    params={
                        "part": "snippet",
                        "q": f"{query} review",
                        "type": "video",
                        "videoDuration": "short",
                        "order": "relevance",
                        "maxResults": 1,
                        "key": youtube_api_key,
                    },
                )
                if resp.status_code in (403, 429):
                    _YT_API_QUOTA_COOLDOWN_UNTIL = now_ts + 1800
                elif resp.status_code == 200:
                    items = resp.json().get("items", [])
                    if items:
                        it = items[0]
                        vid_id = (it.get("id") or {}).get("videoId", "")
                        thumbs = (it.get("snippet") or {}).get("thumbnails", {})
                        thumb_url = (
                            (thumbs.get("high") or {}).get("url")
                            or (thumbs.get("medium") or {}).get("url")
                            or (thumbs.get("default") or {}).get("url")
                            or ""
                        )
                        if vid_id:
                            media["video_url"] = f"https://www.youtube.com/watch?v={vid_id}"
                        if thumb_url:
                            media["image_url"] = thumb_url
        except Exception:
            pass

    if not media["image_url"] or not media["video_url"]:
        public_hits = await _fetch_youtube_public_results(query, max_items=1)
        if public_hits:
            media["image_url"] = media["image_url"] or public_hits[0].get("image_url", "")
            media["video_url"] = media["video_url"] or public_hits[0].get("video_url", "")

    if media.get("image_url"):
        _HYPE_MEDIA_CACHE[query] = {
            "image_url": media["image_url"],
            "video_url": media.get("video_url", ""),
            "expires_at": str(now_ts + 21600),
        }
    return media


async def fetch_cross_marketplace_hypes(
    youtube_api_key: str = "",
    limit: int = 8,
) -> List[Dict[str, Any]]:
    """
    Combina hypes do TikTok Shop BR + YouTube Shorts Virais com foto/thumbnail e link do vídeo modelo,
    gerando links prontos de busca na Shopee para encontrar anúncios com Comissão Extra.
    """
    import asyncio
    from urllib.parse import quote_plus

    media_list = await asyncio.gather(
        *[_lookup_hype_media(item["shopee_search_query"], youtube_api_key) for item in TIKTOK_SHOP_HYPE_CATALOG]
    )

    results: List[Dict[str, Any]] = []
    for item, media in zip(TIKTOK_SHOP_HYPE_CATALOG, media_list):
        q = quote_plus(item["shopee_search_query"])
        results.append(
            {
                "title": item["title"],
                "hype_source": item["hype_source"],
                "category": item["category"],
                "avg_price_brl": item["avg_price_brl"],
                "typical_commission_pct": item["typical_commission_pct"],
                "hype_velocity": item["hype_velocity"],
                "why_it_works": item["why_it_works"],
                "shopee_search_url": f"https://shopee.com.br/search?keyword={q}",
                "tiktok_search_url": f"https://www.tiktok.com/search/video?q={q}",
                "image_url": media.get("image_url", ""),
                "video_url": media.get("video_url", ""),
                "search_query": item["shopee_search_query"],
            }
        )

    try:
        yt_virals = await fetch_youtube_viral_velocity(
            api_key=youtube_api_key,
            query="achadinhos tiktok shop casa cozinha",
        )
        for v in yt_virals[:2]:
            title = str(v.get("title") or "").strip()
            if not title:
                continue
            q = quote_plus(" ".join(title.split()[:5]))
            results.append(
                {
                    "title": title[:85],
                    "hype_source": "YouTube Shorts Viral",
                    "category": "Tendência Ao Vivo",
                    "avg_price_brl": 45.0,
                    "typical_commission_pct": 13.0,
                    "hype_velocity": f"{v.get('views', 0)} views ({v.get('source', 'YouTube')})",
                    "why_it_works": "Vídeo com alta velocidade de visualizações detectado agora para arbitragem na Shopee.",
                    "shopee_search_url": f"https://shopee.com.br/search?keyword={q}",
                    "tiktok_search_url": f"https://www.tiktok.com/search/video?q={q}",
                    "image_url": str(v.get("image_url") or ""),
                    "video_url": str(v.get("video_url") or ""),
                    "search_query": " ".join(title.split()[:5]),
                }
            )
    except Exception:
        pass

    return results[:limit]
