from __future__ import annotations

import json
import os
from typing import Any, Dict, Optional

import httpx

from app.database import get_all_settings

GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions"
GROQ_MODELS = ("llama-3.3-70b-versatile", "llama-3.1-8b-instant")


def get_groq_api_key(explicit_key: str = "") -> str:
    if explicit_key and explicit_key.strip():
        return explicit_key.strip()
    cfg = get_all_settings()
    return str(cfg.get("groq_api_key") or os.environ.get("GROQ_API_KEY") or "").strip()


def call_groq_chat(
    prompt: str,
    api_key: str = "",
    system_prompt: str = "Você é um assistente especialista em e-commerce e marketing de afiliados no Brasil. Responda sempre em português do Brasil de forma objetiva e sem inventar dados.",
    json_mode: bool = False,
    temperature: float = 0.25,
    timeout_sec: float = 15.0,
) -> Optional[str]:
    """Chama a API gratuita da Groq (Llama 3.3 70B) compatível com OpenAI."""
    key = get_groq_api_key(api_key)
    if not key:
        return None

    headers = {
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
    }
    for model in GROQ_MODELS:
        payload: Dict[str, Any] = {
            "model": model,
            "temperature": temperature,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": prompt},
            ],
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}
        try:
            with httpx.Client(timeout=timeout_sec) as client:
                resp = client.post(GROQ_ENDPOINT, headers=headers, json=payload)
                if resp.status_code == 200:
                    data = resp.json()
                    content = (
                        ((data.get("choices") or [{}])[0].get("message") or {}).get("content")
                        or ""
                    ).strip()
                    if content:
                        return content
        except Exception:
            continue
    return None


def parse_json_safe(raw: Optional[str]) -> Optional[Dict[str, Any]]:
    if not raw:
        return None
    text = raw.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if len(lines) >= 3:
            text = "\n".join(lines[1:-1]).strip()
    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None
