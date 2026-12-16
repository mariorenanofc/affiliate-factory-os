import hashlib
import json
import time
from typing import Any, Dict

import httpx


def _result(ok: bool, message: str, **extra: Any) -> Dict[str, Any]:
    return {"ok": ok, "message": message, **extra}


def verify_gemini(api_key: str) -> Dict[str, Any]:
    key = (api_key or "").strip()
    if not key:
        return _result(False, "Cole a chave do Gemini antes de testar.")
    try:
        from google import genai
        from google.genai import types

        client = genai.Client(
            api_key=key,
            http_options=types.HttpOptions(
                timeout=10000,
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )
        count = 0
        for _ in client.models.list():
            count += 1
            if count >= 1:
                break
        return _result(
            True,
            "Chave do Gemini válida! Conselheiro e roteiros inteligentes ativos (no plano gratuito do Google, cenários de imagem usam nosso estúdio local automático se a cota de imagem for zero).",
        )
    except Exception as exc:  # noqa: BLE001
        text = str(exc).lower()
        if "api key" in text or "permission" in text or "401" in text or "403" in text or "invalid" in text:
            return _result(False, "O Google recusou essa chave. Confira se copiou inteira, sem espaços, e se ela está ativa no AI Studio.")
        return _result(False, "Não consegui falar com o Google agora. Verifique sua internet e tente novamente.")


async def verify_shopee(app_id: str, app_secret: str) -> Dict[str, Any]:
    app_id = (app_id or "").strip()
    app_secret = (app_secret or "").strip()
    if not app_id or not app_secret:
        return _result(False, "Preencha o AppId e o AppSecret da Shopee antes de testar.")

    endpoint = "https://open-api.affiliate.shopee.com.br/graphql"
    query = "query { productOfferV2(limit: 1) { nodes { productName } } }"
    payload = json.dumps({"query": query}, separators=(",", ":"))
    ts = int(time.time())
    signature = hashlib.sha256(f"{app_id}{ts}{payload}{app_secret}".encode("utf-8")).hexdigest()
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"SHA256 Credential={app_id},Timestamp={ts},Signature={signature}",
    }
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.post(endpoint, content=payload.encode("utf-8"), headers=headers)
        if resp.status_code != 200:
            return _result(False, "A Shopee não aceitou a conexão. Confira o AppId e o AppSecret.")
        body = resp.json()
        if body.get("errors"):
            msg = str(body["errors"][0].get("message", "")).lower()
            if "signature" in msg or "credential" in msg or "auth" in msg:
                return _result(False, "A Shopee recusou as credenciais. Confira se AppId e AppSecret estão corretos e sem espaços.")
            return _result(False, "A Shopee respondeu com erro. Confirme que a API foi liberada para sua conta de afiliado.")
        return _result(True, "Conexão com a Shopee confirmada. Busca automática de produtos liberada.")
    except Exception:  # noqa: BLE001
        return _result(False, "Não consegui falar com a Shopee agora. Verifique sua internet e tente novamente.")


async def verify_youtube(api_key: str) -> Dict[str, Any]:
    key = (api_key or "").strip()
    if not key:
        return _result(False, "Cole a chave do YouTube antes de testar.")
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                "https://www.googleapis.com/youtube/v3/videos",
                params={"part": "id", "chart": "mostPopular", "maxResults": 1, "regionCode": "BR", "key": key},
            )
        if resp.status_code == 200:
            return _result(True, "Chave do YouTube válida. Radar de vídeos virais liberado.")
        return _result(False, "O YouTube recusou essa chave. Confirme que a YouTube Data API v3 está ativada no seu projeto.")
    except Exception:  # noqa: BLE001
        return _result(False, "Não consegui falar com o YouTube agora. Tente novamente.")
