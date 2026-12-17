import json
import os
import random
import re
import shutil
import subprocess
from typing import Any, Dict, List, Optional, Set

import httpx

from app.database import get_all_settings, update_settings
from app.services.ai_usage import record_ai_usage
from app.services.gemini_brain import TEXT_MODEL_CHAIN, _get_gemini_client
from app.services.seasonal_calendar import get_seasonal_intelligence
from app.services.trends_radar import (
    CURATED_GLOBAL_VIRAL_SIGNALS,
    TIKTOK_SHOP_HYPE_CATALOG,
    fetch_shopee_affiliate_offers,
)

OLLAMA_BASE_URL = os.environ.get("OLLAMA_BASE_URL", "http://127.0.0.1:11434").rstrip("/")
_SPAWNED_OLLAMA_PROC: Optional[subprocess.Popen[Any]] = None

DEFAULT_COPILOT_MEMORY: Dict[str, Any] = {
    "preferred_niches": [
        "Casa & Cozinha",
        "Ferramentas & Utilidades",
        "Limpeza Prática",
    ],
    "avoid_niches": ["Brinquedos sem Comissão Extra"],
    "avoid_products": [],
    "min_commission_pct": 10.0,
    "target_audience": "35-55+ prático",
    "preferred_voice_rate": "+6%",
    "require_extra_commission": True,
    "notes": "Priorizar produtos com Comissão Extra (>=10%) e utilidade direta para casa, cozinha e ferramentas.",
}

_STOPWORDS: Set[str] = {
    "para", "com", "sem", "em", "de", "da", "do", "dos", "das", "no", "na",
    "por", "kit", "mini", "inox", "portatil", "portátil", "eletrico", "elétrico",
    "eletrica", "elétrica", "manual", "profissional", "multifuncional", "digital",
    "automatico", "automático", "magnetico", "magnético", "pecas", "peças",
}

# Catálogo estratégico ampliado para o perfil 35-55+ (Casa, Cozinha, Ferramentas, Limpeza)
CURATED_PROFIT_IDEAS: List[Dict[str, Any]] = [
    {
        "title": "Afiador de Facas 3 Estágios com Base Antiderrapante",
        "category": "Casa & Cozinha",
        "price": 24.9,
        "commission_rate": 14.0,
        "in_vitrine": True,
        "why": "Ticket isca ideal (R$ 10–49), demonstração visual imediata de antes/depois e alta demanda no público 45+.",
        "keywords": ["cozinha", "casa", "faca", "afiador"],
    },
    {
        "title": "Chave Catraca Reversível 46 Peças com Maleta",
        "category": "Ferramentas & Utilidades",
        "price": 79.9,
        "commission_rate": 12.0,
        "in_vitrine": True,
        "why": "Segue a mesma linha de ferramentas que já converteu R$ 10,87 de comissão em 1 pedido.",
        "keywords": ["ferramenta", "ferramentas", "chave", "catraca", "reparo"],
    },
    {
        "title": "Escova Giratória 5 em 1 para Limpeza de Azulejo e Banheiro",
        "category": "Limpeza Prática",
        "price": 69.9,
        "commission_rate": 13.0,
        "in_vitrine": True,
        "why": "Limpeza sem esforço é um dos maiores gatilhos de conversão para público 35–55+.",
        "keywords": ["limpeza", "banheiro", "casa", "escova", "azulejo"],
    },
    {
        "title": "Dispenser Dosador de Detergente e Esponja 2 em 1 para Pia",
        "category": "Casa & Cozinha",
        "price": 27.9,
        "commission_rate": 15.0,
        "in_vitrine": True,
        "why": "Produto barato, visual limpo na pia e excelente para plantar o cookie de 7 dias da Shopee.",
        "keywords": ["cozinha", "pia", "limpeza", "casa", "dispenser"],
    },
    {
        "title": "Trena a Laser 40m Recarregável USB",
        "category": "Ferramentas & Utilidades",
        "price": 89.9,
        "commission_rate": 12.0,
        "in_vitrine": True,
        "why": "Ticket médio forte (~R$ 10,70 de comissão por venda) com apelo visual de medição instantânea.",
        "keywords": ["ferramenta", "ferramentas", "laser", "trena", "medição"],
    },
    {
        "title": "Kit 6 Potes Herméticos Empilháveis para Despensa",
        "category": "Casa & Cozinha",
        "price": 44.9,
        "commission_rate": 14.0,
        "in_vitrine": True,
        "why": "Organização de cozinha vende o ano inteiro e tem baixíssima taxa de devolução.",
        "keywords": ["cozinha", "casa", "pote", "organização", "despensa"],
    },
    {
        "title": "Rodo Mágico Dobrável com Espuma PVA e Torção Integrada",
        "category": "Limpeza Prática",
        "price": 46.9,
        "commission_rate": 13.0,
        "in_vitrine": True,
        "why": "Evita torcer pano com a mão; demonstração visual de 3 segundos seca o chão na hora.",
        "keywords": ["limpeza", "casa", "rodo", "chão"],
    },
    {
        "title": "Espelho Auxiliar com Luz LED e Ventosa para Banheiro",
        "category": "Casa & Utilidades",
        "price": 38.9,
        "commission_rate": 14.0,
        "in_vitrine": True,
        "why": "Ticket abaixo de R$ 49, instalação sem furar parede e ótimo apelo para rotina diária.",
        "keywords": ["casa", "banheiro", "espelho", "led"],
    },
    {
        "title": "Parafusadeira Sem Fio Bivolt com Jogo de Pontas",
        "category": "Ferramentas & Utilidades",
        "price": 94.9,
        "commission_rate": 11.5,
        "in_vitrine": True,
        "why": "Comissão unitária alta (~R$ 10,90) para o mesmo público que comprou ferramenta na sua conta.",
        "keywords": ["ferramenta", "ferramentas", "parafusadeira", "casa"],
    },
    {
        "title": "Suporte Giratório 360° de Temperos para Armário e Bancada",
        "category": "Casa & Cozinha",
        "price": 34.9,
        "commission_rate": 15.0,
        "in_vitrine": True,
        "why": "Resolve bagunça no armário em segundos e gera compra por impulso imediata.",
        "keywords": ["cozinha", "tempero", "giratorio", "organização"],
    },
    {
        "title": "Bomba Elétrica Recarregável para Galão de Água 10L/20L",
        "category": "Casa & Cozinha",
        "price": 26.9,
        "commission_rate": 14.0,
        "in_vitrine": True,
        "why": "Utilidade universal em casa, preço isca e demonstração muito fácil de entender.",
        "keywords": ["casa", "cozinha", "bomba", "agua", "galao"],
    },
    {
        "title": "Detector de Tensão Elétrica Sem Contato Tipo Caneta",
        "category": "Ferramentas & Utilidades",
        "price": 32.9,
        "commission_rate": 13.0,
        "in_vitrine": True,
        "why": "Segurança doméstica simples para quem faz pequenos reparos em casa.",
        "keywords": ["ferramenta", "ferramentas", "eletrica", "tensao"],
    },
    {
        "title": "Aspirador Portátil Sem Fio 2 em 1 para Sofá e Carro",
        "category": "Limpeza Prática",
        "price": 64.9,
        "commission_rate": 12.5,
        "in_vitrine": True,
        "why": "Resolve poeira, migalhas e pelos no sofá/carro sem fio atrapalhando.",
        "keywords": ["limpeza", "aspirador", "sofa", "carro"],
    },
    {
        "title": "Cortador Fatiador de Legumes 12 em 1 com Cesto Drenador",
        "category": "Casa & Cozinha",
        "price": 42.9,
        "commission_rate": 14.5,
        "in_vitrine": True,
        "why": "Clássico de alta conversão na Shopee para economia de tempo no preparo de refeições.",
        "keywords": ["cozinha", "legumes", "fatiador", "cortador"],
    },
    {
        "title": "Luminária de Emergência com Sensor de Presença Magnética USB",
        "category": "Casa & Utilidades",
        "price": 29.9,
        "commission_rate": 15.0,
        "in_vitrine": True,
        "why": "Instala em segundos em guarda-roupa, escada ou corredor sem precisar de eletricista.",
        "keywords": ["casa", "luminaria", "sensor", "led"],
    },
    {
        "title": "Luva Removedora de Pelos Pet Dupla Face Reutilizável",
        "category": "Casa & Pet (Feed 20%)",
        "price": 19.9,
        "commission_rate": 14.0,
        "in_vitrine": False,
        "why": "Boa opção de Feed (20%) quando quiser alternar sem repetir vídeo de rolo/escova.",
        "keywords": ["pet", "pelo", "luva", "feed"],
    },
]


def _core_tokens(text: str) -> Set[str]:
    clean = re.sub(r"[^a-z0-9áàâãéêíóôõúç\s]", " ", text.lower())
    return {
        tok
        for tok in clean.split()
        if len(tok) >= 4 and tok not in _STOPWORDS
    }


def _is_same_product(title: str, reference_titles: List[str]) -> bool:
    cand_tokens = _core_tokens(title)
    if not cand_tokens:
        return False
    low_title = title.strip().lower()
    for ref in reference_titles:
        ref_low = str(ref or "").strip().lower()
        if not ref_low:
            continue
        if low_title[:24] == ref_low[:24]:
            return True
        ref_tokens = _core_tokens(ref_low)
        overlap = cand_tokens & ref_tokens
        if len(overlap) >= 2:
            return True
        if any(len(tok) >= 8 and tok in ref_tokens for tok in overlap):
            return True
    return False


def get_copilot_memory(cfg: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
    """Lê as preferências persistentes do Copiloto a partir de settings['copilot_memory']."""
    settings = cfg if cfg is not None else get_all_settings()
    raw = settings.get("copilot_memory", "")
    memory = dict(DEFAULT_COPILOT_MEMORY)
    if raw:
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                memory.update(parsed)
        except Exception:
            pass
    return memory


def save_copilot_memory(updates: Dict[str, Any]) -> Dict[str, Any]:
    """Mescla e persiste preferências do Copiloto no banco SQLite."""
    current = get_copilot_memory()
    for key in (
        "preferred_niches",
        "avoid_niches",
        "avoid_products",
        "min_commission_pct",
        "target_audience",
        "preferred_voice_rate",
        "require_extra_commission",
        "notes",
    ):
        if key in updates and updates[key] is not None:
            current[key] = updates[key]
    update_settings({"copilot_memory": json.dumps(current, ensure_ascii=False)})
    return current


def _is_avoided(text: str, avoid_list: List[str]) -> bool:
    low = text.lower()
    for term in avoid_list:
        t = str(term).strip().lower()
        if not t:
            continue
        head = t.split()[0]
        if head and len(head) >= 4 and head in low:
            return True
    return False


def _pick_ollama_model() -> Optional[str]:
    """Verifica se o Ollama local está ativo e escolhe o melhor modelo disponível."""
    try:
        resp = httpx.get(f"{OLLAMA_BASE_URL}/api/tags", timeout=1.5)
        if resp.status_code != 200:
            return None
        models = [m.get("name", "") for m in resp.json().get("models", []) if m.get("name")]
        if not models:
            return None
        for preferred in ("gemma4", "gemma", "llama3", "qwen2.5:", "qwen", "mistral", "phi"):
            for name in models:
                if preferred in name.lower() and "coder" not in name.lower():
                    return name
        return models[0]
    except Exception:
        return None


def ensure_ollama_running() -> bool:
    """Inicia `ollama serve` em segundo plano caso o Ollama esteja instalado e ainda não esteja respondendo."""
    global _SPAWNED_OLLAMA_PROC
    try:
        resp = httpx.get(f"{OLLAMA_BASE_URL}/api/tags", timeout=1.0)
        if resp.status_code == 200:
            return True
    except Exception:
        pass

    ollama_bin = shutil.which("ollama")
    if not ollama_bin:
        return False

    try:
        creationflags = 0
        if os.name == "nt":
            creationflags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NO_WINDOW
        _SPAWNED_OLLAMA_PROC = subprocess.Popen(
            [ollama_bin, "serve"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            stdin=subprocess.DEVNULL,
            creationflags=creationflags,
        )
        return True
    except Exception:
        return False


def shutdown_ollama_if_spawned() -> None:
    """Encerra o processo `ollama serve` caso tenha sido iniciado por este backend."""
    global _SPAWNED_OLLAMA_PROC
    if _SPAWNED_OLLAMA_PROC is None:
        return
    try:
        if _SPAWNED_OLLAMA_PROC.poll() is None:
            _SPAWNED_OLLAMA_PROC.terminate()
            try:
                _SPAWNED_OLLAMA_PROC.wait(timeout=3)
            except Exception:
                _SPAWNED_OLLAMA_PROC.kill()
    except Exception:
        pass
    finally:
        _SPAWNED_OLLAMA_PROC = None


def _call_ollama_json(prompt: str, system_instruction: str, timeout_s: float = 28.0) -> Optional[Dict[str, Any]]:
    try:
        resp_tags = httpx.get(f"{OLLAMA_BASE_URL}/api/tags", timeout=1.5)
        if resp_tags.status_code != 200:
            return None
        all_models = [m.get("name", "") for m in resp_tags.json().get("models", []) if m.get("name")]
    except Exception:
        return None
    if not all_models:
        return None

    # Ordena: apenas modelos de linguagem geral (exclui modelos -coder para não gerar texto robótico)
    ordered_models: List[str] = []
    primary = _pick_ollama_model()
    if primary and "coder" not in primary.lower():
        ordered_models.append(primary)
    for m in all_models:
        if m not in ordered_models and "coder" not in m.lower():
            ordered_models.append(m)

    for model in ordered_models[:2]:
        try:
            resp = httpx.post(
                f"{OLLAMA_BASE_URL}/api/chat",
                json={
                    "model": model,
                    "stream": False,
                    "format": "json",
                    "keep_alive": "15m",
                    "messages": [
                        {"role": "system", "content": system_instruction},
                        {"role": "user", "content": prompt},
                    ],
                    "options": {"temperature": 0.65, "num_predict": 220},
                },
                timeout=timeout_s,
            )
            if resp.status_code != 200:
                continue
            content = resp.json().get("message", {}).get("content", "")
            if not content:
                continue
            parsed = json.loads(content)
            if isinstance(parsed, dict):
                parsed["_engine"] = f"ollama:{model}"
                record_ai_usage("ollama", success=True)
                return parsed
        except Exception:
            continue
    return None


def _generate_llm_product_ideas(
    memory: Dict[str, Any],
    excluded_titles: List[str],
    focus_query: str,
    gemini_api_key: str,
) -> List[Dict[str, Any]]:
    """Usa Ollama local (prioritário se ativo) ou Gemini para gerar ideias inéditas fora dos itens já postados."""
    prompt = (
        f"Público-alvo: {memory.get('target_audience', '35-55+ prático')}.\n"
        f"Nichos preferidos: {memory.get('preferred_niches', [])}.\n"
        f"Nichos evitados: {memory.get('avoid_niches', [])}.\n"
        f"Foco pedido agora: '{focus_query or 'Geral casa, cozinha, ferramentas e limpeza'}'.\n"
        f"PRODUTOS PROIBIDOS (já postados/sugeridos, NÃO repita nenhum parecido): {excluded_titles[:25]}.\n\n"
        "Gere exatamente 4 ideias INÉDITAS de produtos físicos reais muito vendidos na Shopee Brasil com comissão entre 11% e 16%.\n"
        "Responda APENAS JSON no formato: "
        '{"ideas":[{"title":"...","category":"...","price":39.9,"commission_rate":14.0,"in_vitrine":true,"why":"..."}]}'
    )
    sys_msg = "Você é um estrategista de Shopee Vídeo Brasil. Responda sempre em JSON válido e em português."

    ollama_data = _call_ollama_json(prompt, sys_msg, timeout_s=10.0)
    if ollama_data and isinstance(ollama_data.get("ideas"), list):
        return ollama_data["ideas"]

    client = _get_gemini_client(gemini_api_key, timeout_ms=10000)
    if client:
        schema = {
            "type": "object",
            "properties": {
                "ideas": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "title": {"type": "string"},
                            "category": {"type": "string"},
                            "price": {"type": "number"},
                            "commission_rate": {"type": "number"},
                            "in_vitrine": {"type": "boolean"},
                            "why": {"type": "string"},
                        },
                        "required": ["title", "category", "price", "commission_rate", "in_vitrine", "why"],
                    },
                }
            },
            "required": ["ideas"],
        }
        for model_name in TEXT_MODEL_CHAIN:
            try:
                interaction = client.interactions.create(
                    model=model_name,
                    system_instruction=sys_msg,
                    input=prompt,
                    response_format={"type": "text", "mime_type": "application/json", "schema": schema},
                )
                if interaction.output_text:
                    parsed = json.loads(interaction.output_text)
                    if isinstance(parsed.get("ideas"), list):
                        return parsed["ideas"]
            except Exception:
                continue

    # Fallback gratuito via Groq (Llama 3.3 70B) quando Gemini retornar 402/indisponível
    from app.services.llm_router import call_groq_chat, parse_json_safe

    groq_ideas_prompt = (
        f"Você é um pesquisador de produtos Shopee Brasil.\n"
        f"Gere JSON {{\"ideas\": [...]}} com 4 ideias reais de produtos de alta conversão para o nicho {memory.get('preferred_niches')}.\n"
        f"Foco: {focus_query or 'variados de casa, cozinha, limpeza ou ferramentas'}.\n"
        f"Evite repetir: {excluded_titles[:10]}.\n"
        "Cada item deve ter: title (string), category (string), price (number), commission_rate (number), in_vitrine (boolean), why (string)."
    )
    groq_parsed = parse_json_safe(call_groq_chat(groq_ideas_prompt, json_mode=True, temperature=0.4))
    if groq_parsed and isinstance(groq_parsed.get("ideas"), list):
        return groq_parsed["ideas"]
    return []


async def discover_copilot_candidates(
    cfg: Dict[str, str],
    memory: Dict[str, Any],
    existing_products: List[Dict[str, Any]],
    focus_query: str = "",
    limit: int = 5,
    recently_suggested: Optional[List[str]] = None,
) -> List[Dict[str, Any]]:
    """
    Busca e ranqueia até 5 produtos inéditos para postar hoje:
    - Bloqueia produtos já cadastrados, já postados (avoid_products) ou sugeridos na última leva
    - Usa Shopee API + Ollama/Gemini + Catálogo ampliado 35-55+
    """
    existing_titles = [str(p.get("title", "")).strip() for p in existing_products if p.get("title")]
    avoid_products = [str(t).strip() for t in memory.get("avoid_products", []) if str(t).strip()]
    recent_titles = [str(t).strip() for t in (recently_suggested or []) if str(t).strip()]
    blocked_titles = existing_titles + avoid_products + recent_titles

    preferred = [str(n).lower() for n in memory.get("preferred_niches", [])]
    avoid = [str(n) for n in memory.get("avoid_niches", [])]
    min_comm = float(memory.get("min_commission_pct", 10.0) or 10.0)
    seasonal = get_seasonal_intelligence()
    seasonal_niches = " ".join(seasonal["current_window"].get("hot_niches", [])).lower()

    pool: List[Dict[str, Any]] = []

    app_id = cfg.get("shopee_app_id", "")
    app_secret = cfg.get("shopee_app_secret", "")
    if app_id and app_secret:
        rotating_pool = [
            str(n).split()[0] for n in (memory.get("preferred_niches") or []) if str(n).strip()
        ] + [
            str(h).split()[0] for h in (seasonal["current_window"].get("hot_niches") or []) if str(h).strip()
        ] + ["organizador", "limpeza", "parafusadeira", "fone", "perfume"]
        search_kw = focus_query or random.choice(rotating_pool)
        try:
            shopee_res = await fetch_shopee_affiliate_offers(
                app_id=app_id,
                app_secret=app_secret,
                keyword=search_kw,
                limit=16,
            )
            shopee_items = shopee_res.get("items", []) if isinstance(shopee_res, dict) else (shopee_res or [])
            for item in shopee_items:
                comm_pct = float(item.get("commission_rate") or 0)
                price_val = float(item.get("price") or 0)
                title = str(item.get("title", "")).strip()
                if not title or comm_pct < min_comm or _is_avoided(title, avoid):
                    continue
                pool.append(
                    {
                        "title": title,
                        "category": focus_query.title() if focus_query else "Casa & Utilidades",
                        "price": price_val,
                        "commission_rate": comm_pct,
                        "estimated_commission": round(price_val * (comm_pct / 100.0), 2),
                        "in_vitrine": True,
                        "why": f"Oferta real da Shopee com {comm_pct:.1f}% de comissão e alta aderência ao filtro atual.",
                        "affiliate_url": str(item.get("affiliate_url") or ""),
                        "original_url": str(item.get("original_url") or ""),
                        "image_url": str(item.get("image_url") or ""),
                        "source_tag": "shopee_api_copilot",
                    }
                )
        except Exception:
            pass

    llm_ideas = _generate_llm_product_ideas(
        memory=memory,
        excluded_titles=blocked_titles,
        focus_query=focus_query,
        gemini_api_key=cfg.get("gemini_api_key", ""),
    )
    for idea in llm_ideas:
        title = str(idea.get("title") or "").strip()
        if not title or _is_avoided(title, avoid):
            continue
        comm_pct = float(idea.get("commission_rate") or 13.0)
        price_val = float(idea.get("price") or 39.9)
        if comm_pct < min_comm:
            continue
        pool.append(
            {
                "title": title,
                "category": str(idea.get("category") or "Casa & Cozinha"),
                "price": price_val,
                "commission_rate": comm_pct,
                "estimated_commission": round(price_val * (comm_pct / 100.0), 2),
                "in_vitrine": bool(idea.get("in_vitrine", True)),
                "why": str(idea.get("why") or "Sugestão inédita gerada pelo motor inteligente para seu público."),
                "affiliate_url": "",
                "original_url": "",
                "image_url": "",
                "source_tag": "copilot_llm_fresh",
            }
        )

    for item in CURATED_PROFIT_IDEAS:
        if item["commission_rate"] < min_comm:
            continue
        blob = f"{item['title']} {item['category']} {' '.join(item['keywords'])}".lower()
        if _is_avoided(blob, avoid):
            continue
        pool.append(
            {
                "title": item["title"],
                "category": item["category"],
                "price": item["price"],
                "commission_rate": item["commission_rate"],
                "estimated_commission": round(item["price"] * (item["commission_rate"] / 100.0), 2),
                "in_vitrine": item["in_vitrine"],
                "why": item["why"],
                "affiliate_url": "",
                "original_url": "",
                "image_url": "",
                "source_tag": "copilot_curated",
                "_keywords": item["keywords"],
            }
        )

    for sig in CURATED_GLOBAL_VIRAL_SIGNALS:
        comm_pct = float(sig.get("typical_commission_pct", 12.0))
        if comm_pct < min_comm:
            continue
        title = str(sig.get("product_concept", "")).strip()
        cat = str(sig.get("niche", "Casa & Cozinha"))
        if _is_avoided(f"{title} {cat}", avoid):
            continue
        price_val = float(sig.get("avg_price_brl", 49.9))
        pool.append(
            {
                "title": title,
                "category": cat,
                "price": price_val,
                "commission_rate": comm_pct,
                "estimated_commission": round(price_val * (comm_pct / 100.0), 2),
                "in_vitrine": True,
                "why": str(sig.get("why_it_converts", "Tendência viral internacional com boa margem.")),
                "affiliate_url": "",
                "original_url": "",
                "image_url": "",
                "source_tag": "copilot_viral_signal",
            }
        )

    for hype in TIKTOK_SHOP_HYPE_CATALOG:
        comm_pct = float(hype.get("typical_commission_pct", 13.0))
        if comm_pct < min_comm:
            continue
        title = str(hype.get("title", "")).strip()
        cat = str(hype.get("category", "Casa & Cozinha"))
        if _is_avoided(f"{title} {cat}", avoid):
            continue
        price_val = float(hype.get("avg_price_brl", 39.9))
        pool.append(
            {
                "title": title,
                "category": cat,
                "price": price_val,
                "commission_rate": comm_pct,
                "estimated_commission": round(price_val * (comm_pct / 100.0), 2),
                "in_vitrine": True,
                "why": f"[{hype.get('hype_source', 'TikTok Shop')}] {hype.get('why_it_works', '')}",
                "affiliate_url": "",
                "original_url": "",
                "image_url": "",
                "source_tag": "tiktok_shop_hype",
            }
        )

    focus_low = focus_query.strip().lower()
    accepted_titles: List[str] = []
    scored: List[tuple[float, Dict[str, Any]]] = []
    for cand in pool:
        if _is_same_product(cand["title"], blocked_titles + accepted_titles):
            continue
        accepted_titles.append(cand["title"])

        score = cand["commission_rate"] * 1.5
        text_blob = f"{cand['title']} {cand['category']} {' '.join(cand.get('_keywords', []))}".lower()
        if focus_low and any(tok in text_blob for tok in focus_low.split() if len(tok) >= 3):
            score += 40.0
        if any(p.split()[0] in text_blob for p in preferred if p):
            score += 20.0
        if any(tok in seasonal_niches for tok in text_blob.split() if len(tok) >= 4):
            score += 8.0
        if 10.0 <= cand["price"] <= 49.0:
            score += 10.0
        if cand.get("source_tag") == "copilot_llm_fresh":
            score += 12.0
        if cand.get("affiliate_url"):
            score += 15.0
        score += random.uniform(0.0, 5.0)

        cand.pop("_keywords", None)
        scored.append((score, cand))

    scored.sort(key=lambda pair: pair[0], reverse=True)

    results: List[Dict[str, Any]] = []
    for idx, (_, cand) in enumerate(scored[:limit], start=1):
        cand["index"] = idx
        cand["needs_affiliate_url"] = not bool(cand.get("affiliate_url"))
        cand["needs_image"] = not bool(cand.get("image_url"))
        results.append(cand)
    return results


def _fallback_interpret_intent(
    user_message: str,
    last_candidates: List[Dict[str, Any]],
    cfg_snapshot: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    msg = user_message.strip()
    low = msg.lower()

    selected_indices: List[int] = []
    if last_candidates and any(
        kw in low
        for kw in ("quero", "escolho", "monta", "prepara", "gera", "faz o", "opção", "numero", "número", "#")
    ):
        nums = [int(n) for n in re.findall(r"(?:#|\b)(\d)\b", low)]
        valid_ids = {int(c.get("index", 0)) for c in last_candidates}
        selected_indices = [n for n in nums if n in valid_ids]

    pref_updates: Dict[str, Any] = {}
    if any(kw in low for kw in ("já postei", "ja postei", "já publiquei", "ja publiquei", "ignora")):
        current_avoid = get_copilot_memory().get("avoid_products", [])
        pref_updates["avoid_products"] = list(dict.fromkeys([*current_avoid, msg]))

    if any(kw in low for kw in ("foca em", "prioriza", "só ", "so ", "evita", "não sugira", "nao sugira", "comissão", "comissao", "voz")):
        if "evita" in low or "não sugira" in low or "nao sugira" in low:
            if "brinqued" in low:
                pref_updates["avoid_niches"] = ["Brinquedos infantis"]
        if "cozinha" in low or "casa" in low or "ferramenta" in low:
            niches = []
            if "casa" in low:
                niches.append("Casa & Utilidades")
            if "cozinha" in low:
                niches.append("Casa & Cozinha")
            if "ferramenta" in low:
                niches.append("Ferramentas & Utilidades")
            if "limpeza" in low:
                niches.append("Limpeza Prática")
            if niches:
                pref_updates["preferred_niches"] = niches
        m_comm = re.search(r"(\d{1,2})\s*%", low)
        if m_comm:
            pref_updates["min_commission_pct"] = float(m_comm.group(1))
        if "+0%" in low or "normal" in low:
            pref_updates["preferred_voice_rate"] = "+0%"
        elif "+6%" in low:
            pref_updates["preferred_voice_rate"] = "+6%"
        elif "+10%" in low:
            pref_updates["preferred_voice_rate"] = "+10%"

    if selected_indices:
        return {
            "intent": "select_and_build",
            "focus_query": "",
            "selected_indices": selected_indices,
            "preference_updates": pref_updates,
            "assistant_reply": "",
        }

    if pref_updates and not any(kw in low for kw in ("traz", "sugere", "produtos", "ideias", "hoje", "busca", "novos", "outros")):
        return {
            "intent": "update_preferences",
            "focus_query": "",
            "selected_indices": [],
            "preference_updates": pref_updates,
            "assistant_reply": "Pronto! Registrei isso na memória para não repetir nem sugerir fora do seu foco.",
        }

    if any(kw in low for kw in ("quais produtos", "produtos cadastrados", "qual devo transformar", "configuração", "configuracao")):
        return {
            "intent": "general_advice",
            "focus_query": "",
            "selected_indices": [],
            "preference_updates": pref_updates,
            "assistant_reply": "",
        }

    if "montar o produto hype:" in low or "montar produto hype:" in low:
        hype_title = user_message.split(":", 1)[-1].strip()
        return {
            "intent": "build_named_product",
            "focus_query": hype_title,
            "selected_indices": [],
            "preference_updates": pref_updates,
            "assistant_reply": "",
        }

    # Só dispara busca de novos produtos quando o usuário explicitamente pedir sugestões/novos produtos
    is_analysis_request = any(
        kw in low
        for kw in ("analise", "analisa", "avalie", "gancho", "roteiro", "melhorar", "desempenho", "por que", "porque", "estratégia", "estrategia", "como ", "qual ", "o que priorizar", "oque priorizar")
    )
    is_product_search = any(
        kw in low
        for kw in ("5 produtos", "traz ", "trazer ", "buscar produtos", "sugere produtos", "novos produtos", "outros 5", "ideias de produtos", "produtos ideais")
    )
    if is_product_search and not is_analysis_request:
        focus = ""
        for kw in ("cozinha", "ferramentas", "limpeza", "casa", "pet", "banheiro"):
            if kw in low:
                focus = kw
                break
        return {
            "intent": "recommend_products",
            "focus_query": focus,
            "selected_indices": [],
            "preference_updates": pref_updates,
            "assistant_reply": "",
        }

    return {
        "intent": "general_advice",
        "focus_query": "",
        "selected_indices": [],
        "preference_updates": pref_updates,
        "assistant_reply": "",
    }


def _build_local_contextual_reply(
    user_message: str,
    memory: Dict[str, Any],
    existing_products: List[Dict[str, Any]],
    existing_creatives: List[Dict[str, Any]],
    cfg: Optional[Dict[str, str]] = None,
) -> str:
    """Resposta analítica local baseada nos dados reais (quando Ollama/Gemini não respondem)."""
    low = user_message.lower()
    settings = cfg or {}

    if "configura" in low or "api" in low or "motor" in low:
        shopee_ok = bool(settings.get("shopee_app_id") and settings.get("shopee_app_secret"))
        gemini_ok = bool(settings.get("gemini_api_key"))
        yt_ok = bool(settings.get("youtube_api_key"))
        goal = settings.get("daily_goal_target", "3")
        mode = settings.get("video_engine_mode", "hybrid_smart")
        return (
            f"### Diagnóstico da Configuração Atual\n"
            f"- **API Shopee Afiliados:** {'Conectada ✅' if shopee_ok else 'Pendente ⚠️'}\n"
            f"- **YouTube Data API v3:** {'Ativa ✅' if yt_ok else 'Inativa'}\n"
            f"- **Gemini API:** {'Configurada' if gemini_ok else 'Não configurada'} (modo atual: `{mode}`)\n"
            f"- **Meta diária:** `{goal}` vídeos/dia • **Voz padrão:** `{memory.get('preferred_voice_rate', '+6%')}`\n"
            f"- **Sugestão prática:** mantenha o foco em **{', '.join(memory.get('preferred_niches', [])[:2])}** com **Comissão ≥ {memory.get('min_commission_pct', 10)}%** e foto oficial em todos os produtos."
        )

    if "produtos cadastrados" in low or "transformar em vídeo" in low or "transformar em video" in low:
        creative_prod_ids = {int(c.get("product_id", 0)) for c in existing_creatives}
        pending_prods = [p for p in existing_products if int(p.get("id", 0)) not in creative_prod_ids]
        missing_photo = [p for p in existing_products if not str(p.get("image_url") or "").strip()]
        if pending_prods:
            top_p = sorted(
                pending_prods,
                key=lambda x: (float(x.get("commission_rate") or 0), int(x.get("blue_ocean_score") or 0)),
                reverse=True,
            )[:3]
            lines = "\n".join(
                f"{idx}. **#{p['id']} {str(p['title'])[:48]}** — {p.get('commission_rate', 0)}% comissão ({'✓ Foto OK' if p.get('image_url') else '⚠ Colar foto real antes'})"
                for idx, p in enumerate(top_p, 1)
            )
            return f"### Produtos aguardando seu próximo vídeo\n{lines}"
        return (
            f"Todos os seus **{len(existing_products)}** produtos cadastrados já possuem pelo menos 1 vídeo! "
            f"{f'Atenção: **{len(missing_photo)}** estão sem foto oficial (`image_url`) — complete a foto antes de republicar.' if missing_photo else 'Todos estão com foto oficial vinculada ✅.'}"
        )

    if "gancho" in low or "roteiro" in low or "retenção" in low or "retencao" in low:
        if ":" in user_message:
            prod_name = user_message.split(":", 1)[-1].strip()
            from app.services.gemini_brain import detect_product_niche_marketing

            niche = detect_product_niche_marketing(prod_name, "")
            return (
                f"### Sugestões de ganchos ({niche['label']}) para **{prod_name[:65]}**\n"
                f"- **Foco ideal do nicho:** {niche['marketing_focus']}\n"
                f"1. **Ação em 0:00:** comece já com a mão usando o produto (sem tela parada).\n"
                f"2. **Praticidade:** \"O detalhe simples que facilita sua rotina com mais segurança e menos esforço.\"\n"
                f"3. **Review Direto:** \"Vale a pena mesmo? Mostrando o acabamento e uso real antes de você clicar na sacolinha.\""
            )
        latest = existing_creatives[:5]
        seen_hooks: Dict[str, int] = {}
        for c in existing_creatives[:12]:
            hk = str(c.get("hook") or "").strip().lower()
            if hk:
                seen_hooks[hk] = seen_hooks.get(hk, 0) + 1
        repeated = [h for h, cnt in seen_hooks.items() if cnt > 1]
        lines = "\n".join(
            f"- **{str(c.get('product_title', ''))[:38]}**: {c.get('views_count', 0)} views (`{c.get('render_engine', 'studio')}`)"
            for c in latest[:3]
        )
        repeat_alert = (
            f"\n- **Alerta anti-repetição ⚠️:** detectei gancho repetido em {len(repeated)} abertura(s) recente(s) — a Shopee reduz o alcance quando vídeos próximos usam a mesma frase inicial."
            if repeated
            else ""
        )
        return (
            f"### Análise rápida dos últimos vídeos\n{lines}{repeat_alert}\n"
            f"- **Regra do segundo `0:00`:** seus vídeos acima de **1.300 views** começaram com movimento real na mão logo no início. Use o **Fluxo Híbrido** (2–3 clipes curtos em movimento) e evite assistir em loop no mesmo Wi-Fi após postar."
        )

    if any(k in low for k in ("localiza", "exu", "alcance", "pouca", "único visualizador", "unico visualizador")):
        total_views = sum(int(c.get("views_count") or 0) for c in existing_creatives)
        winners = [c for c in existing_creatives if int(c.get("views_count") or 0) >= 1000]
        return (
            f"### Diagnóstico de Alcance & Localização no Shopee Vídeo\n"
            f"- **Por que aparece 100% em uma cidade:** vídeos novos entram primeiro em um lote regional pequeno (~300–500 views). Se a retenção nos **primeiros 1,5s** ficar baixa (~1s), o algoritmo trava a entrega antes de distribuir para o Brasil inteiro.\n"
            f"- **Seus dados reais:** você soma **{total_views} views** e já tem **{len(winners)} vídeo(s) acima de 1.000 views** — todos com cena em movimento real desde `0:00`.\n"
            f"- **Ação prática:** abra o vídeo direto com o produto em uso, nunca repita o gancho anterior e foque nos nichos que já converteram no seu perfil (**Casa/Cozinha, Ferramentas e Pet** para público **35–55+**)."
        )

    total_videos = len(existing_creatives)
    published = [c for c in existing_creatives if c.get("status") == "published"]
    total_views = sum(int(c.get("views_count") or 0) for c in existing_creatives)
    total_sales = sum(int(c.get("sales_count") or 0) for c in existing_creatives)
    avg_views = (total_views / total_videos) if total_videos else 0.0
    top_videos = sorted(existing_creatives, key=lambda c: int(c.get("views_count") or 0), reverse=True)[:2]
    top_txt = ", ".join(
        f"{str(v.get('product_title', ''))[:32]} ({v.get('views_count', 0)} views)"
        for v in top_videos
    ) or "nenhum vídeo com views ainda"

    return (
        f"Resumo do seu desempenho real: **{len(published)}/{total_videos} vídeos publicados**, "
        f"**{total_views} views** (média **{avg_views:.1f}/vídeo**) e **{total_sales} vendas** registradas. "
        f"Destaques atuais: {top_txt}. "
        f"Mantenha coerência com o perfil (**Casa/Cozinha, Ferramentas e Pet** para audiência **35–55+**), "
        f"crie variações A/B dos itens que já venderam com **ação em 0:00** e anúncios com **Comissão >= {memory.get('min_commission_pct', 10)}%**."
    )


def interpret_copilot_intent(
    user_message: str,
    memory: Dict[str, Any],
    last_candidates: List[Dict[str, Any]],
    existing_products: List[Dict[str, Any]],
    gemini_api_key: str = "",
    existing_creatives: Optional[List[Dict[str, Any]]] = None,
    chat_history: Optional[List[Dict[str, Any]]] = None,
    cfg_snapshot: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    """Interpreta a mensagem do usuário com contexto real completo (produtos, vídeos, views, histórico)."""
    creatives_list = existing_creatives or []
    cands_summary = [
        {"index": c.get("index"), "title": c.get("title"), "price": c.get("price"), "commission_rate": c.get("commission_rate")}
        for c in last_candidates
    ]
    products_summary = [
        {
            "id": p.get("id"),
            "title": str(p.get("title", ""))[:55],
            "price": p.get("price"),
            "commission_rate": p.get("commission_rate"),
            "in_vitrine": bool(p.get("in_vitrine")),
        }
        for p in existing_products[:12]
    ]
    creatives_summary = [
        {
            "product": str(c.get("product_title", ""))[:45],
            "status": c.get("status"),
            "views": c.get("views_count", 0),
            "sales": c.get("sales_count", 0),
            "engine": c.get("render_engine"),
        }
        for c in creatives_list[:12]
    ]
    recent_msgs = [
        {"role": m.get("role"), "content": str(m.get("content", ""))[:140]}
        for m in (chat_history or [])[-4:]
    ]

    # Pré-classificação segura para nunca sequestrar pedidos de análise como busca de 5 produtos
    fallback_res = _fallback_interpret_intent(user_message, last_candidates)
    if fallback_res.get("intent") == "build_named_product":
        return fallback_res

    prompt = (
        f"Memória atual do canal: {json.dumps(memory, ensure_ascii=False)}\n"
        f"Produtos cadastrados ({len(existing_products)}): {json.dumps(products_summary, ensure_ascii=False)}\n"
        f"Vídeos e métricas ({len(creatives_list)}): {json.dumps(creatives_summary, ensure_ascii=False)}\n"
        f"Últimos candidatos sugeridos: {json.dumps(cands_summary, ensure_ascii=False)}\n"
        f"Histórico recente: {json.dumps(recent_msgs, ensure_ascii=False)}\n"
        f"Mensagem atual do usuário: '{user_message}'\n\n"
        "REGRAS DE INTENÇÃO:\n"
        "- Use 'recommend_products' SOMENTE se o usuário pediu explicitamente sugestões de novos produtos para postar.\n"
        "- Use 'select_and_build' se o usuário escolheu números (#1, #2...) dos últimos candidatos.\n"
        "- Use 'update_preferences' se o usuário pediu para mudar regras/nichos/comissão/voz.\n"
        "- Use 'general_advice' para QUALQUER pedido de análise de desempenho, sugestão de gancho/roteiro, diagnóstico ou dúvida estratégica — e escreva uma resposta completa, específica e prática em 'assistant_reply' usando os dados reais acima.\n"
        "Responda APENAS JSON válido com as chaves: intent, focus_query, selected_indices, preference_updates, assistant_reply."
    )
    sys_msg = "Você é o Copiloto Inteligente do Affiliate Factory OS. Seja específico, use os números reais do usuário e responda em português em JSON válido."

    ollama_parsed = _call_ollama_json(prompt, sys_msg, timeout_s=22.0)
    if ollama_parsed and ollama_parsed.get("intent") in (
        "recommend_products",
        "select_and_build",
        "update_preferences",
        "general_advice",
    ):
        ollama_parsed.setdefault("focus_query", "")
        ollama_parsed.setdefault("selected_indices", [])
        ollama_parsed.setdefault("preference_updates", {})
        ollama_parsed.setdefault("assistant_reply", "")
        if ollama_parsed["intent"] == "general_advice" and not str(ollama_parsed["assistant_reply"]).strip():
            ollama_parsed["assistant_reply"] = _build_local_contextual_reply(
                user_message, memory, existing_products, creatives_list, cfg_snapshot
            )
        return ollama_parsed

    client = _get_gemini_client(gemini_api_key, timeout_ms=12000)
    if client:
        schema = {
            "type": "object",
            "properties": {
                "intent": {
                    "type": "string",
                    "enum": ["recommend_products", "select_and_build", "update_preferences", "general_advice"],
                },
                "focus_query": {"type": "string"},
                "selected_indices": {"type": "array", "items": {"type": "integer"}},
                "preference_updates": {
                    "type": "object",
                    "properties": {
                        "preferred_niches": {"type": "array", "items": {"type": "string"}},
                        "avoid_niches": {"type": "array", "items": {"type": "string"}},
                        "min_commission_pct": {"type": "number"},
                        "preferred_voice_rate": {"type": "string"},
                        "notes": {"type": "string"},
                    },
                },
                "assistant_reply": {"type": "string"},
            },
            "required": ["intent", "focus_query", "selected_indices", "assistant_reply"],
        }
        for model_name in TEXT_MODEL_CHAIN:
            try:
                interaction = client.interactions.create(
                    model=model_name,
                    system_instruction=sys_msg,
                    input=prompt,
                    response_format={
                        "type": "text",
                        "mime_type": "application/json",
                        "schema": schema,
                    },
                )
                if interaction.output_text:
                    parsed = json.loads(interaction.output_text)
                    parsed.setdefault("preference_updates", {})
                    if parsed.get("intent") == "general_advice" and not str(parsed.get("assistant_reply", "")).strip():
                        parsed["assistant_reply"] = _build_local_contextual_reply(
                            user_message, memory, existing_products, creatives_list, cfg_snapshot
                        )
                    return parsed
            except Exception:
                continue

    # Fallback gratuito via Groq (Llama 3.3 70B) antes de cair no regex estático
    from app.services.llm_router import call_groq_chat, parse_json_safe

    groq_intent_prompt = (
        f"{sys_msg}\n\n{prompt}\n\n"
        "Retorne JSON válido com as chaves: intent (discover_products | select_products | update_preferences | general_advice), "
        "focus_query (string), selected_indices (array de inteiros), preference_updates (objeto), assistant_reply (string)."
    )
    groq_parsed = parse_json_safe(call_groq_chat(groq_intent_prompt, json_mode=True, temperature=0.2))
    if groq_parsed and groq_parsed.get("intent"):
        groq_parsed.setdefault("focus_query", "")
        groq_parsed.setdefault("selected_indices", [])
        groq_parsed.setdefault("preference_updates", {})
        groq_parsed.setdefault("assistant_reply", "")
        if groq_parsed.get("intent") == "general_advice" and not str(groq_parsed.get("assistant_reply", "")).strip():
            groq_parsed["assistant_reply"] = _build_local_contextual_reply(
                user_message, memory, existing_products, creatives_list, cfg_snapshot
            )
        return groq_parsed

    if fallback_res.get("intent") == "general_advice" and not fallback_res.get("assistant_reply"):
        fallback_res["assistant_reply"] = _build_local_contextual_reply(
            user_message, memory, existing_products, creatives_list, cfg_snapshot
        )
    return fallback_res
