import json
import os
from typing import Any, Dict, List

import httpx

from app.database import get_all_settings, update_settings, utc_now_iso

OLLAMA_BASE_URL = os.environ.get("OLLAMA_BASE_URL", "http://127.0.0.1:11434").rstrip("/")

DEFAULT_USAGE_STATS: Dict[str, Any] = {
    "ollama_calls": 0,
    "gemini_text_calls": 0,
    "gemini_video_calls": 0,
    "local_fallback_calls": 0,
    "last_gemini_status": "ok",
    "last_gemini_error": "",
    "last_updated": "",
}


def _load_stats(cfg: Dict[str, str]) -> Dict[str, Any]:
    stats = dict(DEFAULT_USAGE_STATS)
    raw = cfg.get("ai_usage_stats", "")
    if raw:
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                stats.update(parsed)
        except Exception:
            pass
    return stats


def record_ai_usage(engine: str, success: bool = True, error_text: str = "") -> Dict[str, Any]:
    """Registra chamadas de IA por motor e classifica erros de cota (429) ou saldo (402)."""
    cfg = get_all_settings()
    stats = _load_stats(cfg)

    if engine == "ollama":
        stats["ollama_calls"] = int(stats.get("ollama_calls", 0)) + 1
    elif engine == "gemini_text":
        if success:
            stats["gemini_text_calls"] = int(stats.get("gemini_text_calls", 0)) + 1
            stats["last_gemini_status"] = "ok"
            stats["last_gemini_error"] = ""
    elif engine == "gemini_video":
        if success:
            stats["gemini_video_calls"] = int(stats.get("gemini_video_calls", 0)) + 1
            stats["last_gemini_status"] = "ok"
            stats["last_gemini_error"] = ""
    elif engine == "local_fallback":
        stats["local_fallback_calls"] = int(stats.get("local_fallback_calls", 0)) + 1

    if not success and error_text:
        low = error_text.lower()
        if "402" in low or "depleted" in low or "payment_required" in low:
            stats["last_gemini_status"] = "credits_depleted_402"
        elif "429" in low or "rate" in low or "quota" in low:
            stats["last_gemini_status"] = "quota_429"
        else:
            stats["last_gemini_status"] = "error"
        stats["last_gemini_error"] = error_text[:240]

    stats["last_updated"] = utc_now_iso()
    update_settings({"ai_usage_stats": json.dumps(stats, ensure_ascii=False)})
    return stats


def _probe_ollama() -> Dict[str, Any]:
    try:
        resp = httpx.get(f"{OLLAMA_BASE_URL}/api/tags", timeout=1.2)
        if resp.status_code != 200:
            return {"online": False, "models": [], "active_model": ""}
        models: List[str] = [
            m.get("name", "") for m in resp.json().get("models", []) if m.get("name")
        ]
        active = ""
        for preferred in ("gemma4", "gemma", "llama3", "qwen2.5:", "qwen", "mistral", "phi"):
            for name in models:
                if preferred in name.lower() and "coder" not in name.lower():
                    active = name
                    break
            if active:
                break
        if not active and models:
            active = models[0]
        return {"online": True, "models": models, "active_model": active}
    except Exception:
        return {"online": False, "models": [], "active_model": ""}


def get_ai_usage_summary(cfg: Dict[str, str] | None = None) -> Dict[str, Any]:
    """Retorna status consolidado de tokens/cotas (Ollama, Gemini gratuito/pago) + sugestão de agente."""
    settings = cfg if cfg is not None else get_all_settings()
    stats = _load_stats(settings)
    ollama = _probe_ollama()
    gemini_configured = bool(settings.get("gemini_api_key", "").strip())
    gemini_status = stats.get("last_gemini_status", "ok") if gemini_configured else "not_configured"
    current_mode = settings.get("video_engine_mode", "hybrid_smart")

    if gemini_status == "credits_depleted_402":
        if ollama["online"]:
            rec_agent = "ollama_economic"
            rec_title = f"Saldo pago do Gemini esgotado (402) — Use Ollama ({ollama['active_model']}) + Vídeo Real"
            rec_detail = (
                "Seus créditos pagos para gerar vídeo IA (Omni) acabaram. "
                "O Ollama local assume roteiros/Copiloto com custo ZERO, e para vídeo use 'Anexar vídeo real' ou Estúdio 3-Shots."
            )
        else:
            rec_agent = "local_economic"
            rec_title = "Saldo pago do Gemini esgotado (402) — Ative Ollama ou use Modo Econômico"
            rec_detail = "Sem créditos de vídeo no AI Studio. Use Estúdio 3-Shots ou Anexar vídeo real (custo zero)."
    elif gemini_status == "quota_429":
        rec_agent = "ollama_fallback" if ollama["online"] else "local_economic"
        rec_title = "Limite gratuito do Gemini atingido (429) — Alternando para Ollama local"
        rec_detail = (
            f"O limite por minuto/dia do plano gratuito foi atingido. "
            f"{'Ollama (' + ollama['active_model'] + ') assume sem custo.' if ollama['online'] else 'Motor local assume sem parar sua produção.'}"
        )
    elif ollama["online"]:
        rec_agent = "ollama_plus_gemini"
        rec_title = f"Operação Otimizada: Ollama ({ollama['active_model']}) + Gemini"
        rec_detail = "Roteiros e Copiloto rodam primeiro no Ollama local (custo zero), poupando sua cota do Google AI Studio."
    else:
        rec_agent = "gemini_only" if gemini_configured else "local_only"
        rec_title = "Gemini ativo" if gemini_configured else "Modo Local Offline"
        rec_detail = (
            "Gemini configurado. Abra o Ollama para economizar tokens de texto."
            if gemini_configured
            else "Sem chave Gemini: rodando no motor local gratuito."
        )

    return {
        "ollama": ollama,
        "gemini": {
            "configured": gemini_configured,
            "status": gemini_status,
            "last_error": stats.get("last_gemini_error", ""),
        },
        "counters": {
            "ollama_calls": int(stats.get("ollama_calls", 0)),
            "gemini_text_calls": int(stats.get("gemini_text_calls", 0)),
            "gemini_video_calls": int(stats.get("gemini_video_calls", 0)),
            "local_fallback_calls": int(stats.get("local_fallback_calls", 0)),
        },
        "video_engine_mode": current_mode,
        "recommendation": {
            "agent": rec_agent,
            "title": rec_title,
            "detail": rec_detail,
            "can_switch_to_economic": current_mode != "local_only" and gemini_status in ("credits_depleted_402", "quota_429"),
        },
    }
