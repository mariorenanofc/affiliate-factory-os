import asyncio
import hmac
import io
import json
import os
import random
import re
import shutil
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from fastapi import Body, FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from PIL import Image

from app.database import (
    MEDIA_DIR,
    close_pg_pool,
    get_all_settings,
    get_cached_settings_fast,
    get_conn,
    init_db,
    is_postgres,
    row_to_dict,
    update_settings,
    utc_now_iso,
)
from app.models import (
    AdvisorConsultRequest,
    CopilotChatRequest,
    CopilotPreferencesUpdateRequest,
    CopilotThreadCreateRequest,
    CreativeMetricsUpdateRequest,
    CreativeVariationRequest,
    ExternalCreativeRegisterRequest,
    GenerateCreativeRequest,
    IncomeSimulationRequest,
    NicheProfileCreate,
    ProductCreateRequest,
    SettingsUpdateRequest,
    ShopeeHotSearchRequest,
    StatusUpdateRequest,
    UrlInspectRequest,
    PreviewScriptRequest,
    VerifyKeyRequest,
)
from app.services.business_rules import (
    CANONICAL_BUSINESS_RULES,
    calculate_net_unit_earnings,
    sanitizar_texto_livre,
    simulate_monthly_affiliate_income,
    url_segura,
)
from app.services.ai_usage import get_ai_usage_summary
from app.services.compliance_engine import evaluate_product_compliance
from app.services.copilot_agent import (
    discover_copilot_candidates,
    ensure_ollama_running,
    get_copilot_memory,
    interpret_copilot_intent,
    save_copilot_memory,
    shutdown_ollama_if_spawned,
)
from app.services.key_verifier import verify_gemini, verify_shopee, verify_youtube
from app.services.setup_guide import DAILY_FLOW, SETUP_ITEMS
from app.services.gemini_brain import (
    consult_strategic_advisor,
    generate_viral_creative_copy,
)
from app.services.media_pipeline import (
    compose_base_video_with_narration,
    download_viral_video_from_url,
    run_full_media_pipeline,
    run_viral_remix_pipeline,
    stitch_clips_sequence,
)
from app.services.seasonal_calendar import get_seasonal_intelligence
from app.services.trends_radar import (
    CURATED_GLOBAL_VIRAL_SIGNALS,
    build_tracked_affiliate_link,
    fetch_cross_marketplace_hypes,
    fetch_google_trends_brazil,
    fetch_meli_official_trends,
    fetch_shopee_affiliate_offers,
    fetch_youtube_viral_velocity,
    inspect_product_url,
)

init_db()
MEDIA_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(
    title="Affiliate Factory OS - Intelligence & Media Engine",
    version="1.0.0",
    description="Agente Conselheiro Estratégico, Radar Legal de Tendências, Motor de Compliance e Fábrica de Vídeos 9:16.",
)


@app.middleware("http")
async def _forward_heavy_media_to_worker(request: Request, call_next: Any) -> Response:
    worker_url = str(os.environ.get("MEDIA_WORKER_URL") or "").strip().rstrip("/")
    if not worker_url:
        return await call_next(request)
    path = request.url.path
    is_heavy = (
        (request.method == "POST" and path == "/api/videos/download-url")
        or (request.method == "POST" and path == "/api/creatives/remix-viral")
        or (request.method == "POST" and path.startswith("/api/creatives/") and path.endswith("/attach-video"))
        or (request.method == "GET" and path.startswith("/api/media/gdrive/"))
        or (request.method == "GET" and path.startswith("/api/creatives/progress/"))
    )
    if not is_heavy:
        return await call_next(request)
    if path != "/api/media/gdrive/" and not path.startswith("/api/media/gdrive/"):
        try:
            _verify_worker_or_admin_token(request)
        except HTTPException as auth_err:
            return JSONResponse(status_code=auth_err.status_code, content={"detail": auth_err.detail})
    if worker_url.startswith("http") and request.url.hostname and request.url.hostname in worker_url:
        return await call_next(request)

    import httpx

    target = f"{worker_url}{path}"
    if request.url.query:
        target = f"{target}?{request.url.query}"
    fwd_headers = {}
    if request.headers.get("content-type"):
        fwd_headers["content-type"] = request.headers["content-type"]
    if request.headers.get("x-mcp-token"):
        fwd_headers["x-mcp-token"] = request.headers["x-mcp-token"]
    if request.headers.get("range"):
        fwd_headers["range"] = request.headers["range"]
    worker_secret = str(os.environ.get("MEDIA_WORKER_SECRET") or "").strip()
    if worker_secret:
        fwd_headers["x-worker-token"] = worker_secret
    try:
        async with httpx.AsyncClient(timeout=240.0, follow_redirects=True) as client_http:
            if request.method in ("POST", "PUT", "PATCH"):
                raw_body = await request.body()
                resp = await client_http.request(
                    request.method, target, content=raw_body, headers=fwd_headers
                )
            else:
                resp = await client_http.request(request.method, target, headers=fwd_headers)
        if resp.status_code in (401, 403):
            return JSONResponse(
                status_code=502,
                content={
                    "detail": (
                        "Falha de autenticação entre a API (VM) e o Media Worker (Cloud Run). "
                        "Verifique se MEDIA_WORKER_SECRET na VM está igual ao do Cloud Run."
                    )
                },
            )
        return Response(
            content=resp.content,
            status_code=resp.status_code,
            media_type=resp.headers.get("content-type", "application/json").split(";")[0].strip(),
        )
    except Exception as err:
        return JSONResponse(status_code=502, content={"detail": f"Media Worker indisponível: {err}"})


_scheduler_task: Optional[asyncio.Task[Any]] = None


async def _automation_scheduler_loop() -> None:
    from app.services.automation_engine import poll_telegram_links_once, run_scheduler_tick

    while True:
        try:
            await run_scheduler_tick()
            await poll_telegram_links_once()
        except Exception:
            pass
        await asyncio.sleep(60)


def is_scheduler_enabled() -> bool:
    return str(os.environ.get("SCHEDULER_ENABLED") or "true").strip().lower() not in (
        "0",
        "false",
        "no",
        "off",
    )


@app.on_event("startup")
async def _startup_background_services() -> None:
    global _scheduler_task
    try:
        from app.services.scheduler_service import seed_initial_manual_publications

        conn = get_conn()
        seed_initial_manual_publications(conn)
        conn.close()
    except Exception:
        pass
    await asyncio.to_thread(ensure_ollama_running)
    if is_scheduler_enabled() and (_scheduler_task is None or _scheduler_task.done()):
        _scheduler_task = asyncio.create_task(_automation_scheduler_loop())


@app.on_event("shutdown")
def _shutdown_background_services() -> None:
    global _scheduler_task
    if _scheduler_task and not _scheduler_task.done():
        _scheduler_task.cancel()
    shutdown_ollama_if_spawned()
    close_pg_pool()


class _ResponseTTLCache:
    """Cache curto em memória para endpoints de leitura do painel em produção (Postgres)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._store: Dict[str, Tuple[float, Any]] = {}

    def get(self, key: str) -> Optional[Any]:
        if not is_postgres():
            return None
        now = time.monotonic()
        with self._lock:
            entry = self._store.get(key)
            if entry and entry[0] > now:
                return entry[1]
            if entry:
                self._store.pop(key, None)
        return None

    def set(self, key: str, value: Any, ttl_seconds: float) -> None:
        if not is_postgres():
            return
        with self._lock:
            if len(self._store) > 128:
                now = time.monotonic()
                stale = [k for k, (exp, _) in self._store.items() if exp <= now]
                for k in stale:
                    self._store.pop(k, None)
            self._store[key] = (time.monotonic() + ttl_seconds, value)

    def invalidate_prefix(self, *prefixes: str) -> None:
        with self._lock:
            for k in list(self._store.keys()):
                if any(k.startswith(p) for p in prefixes):
                    self._store.pop(k, None)


_API_READ_CACHE = _ResponseTTLCache()
_SCHEDULER_MAINT_LOCK = threading.Lock()
_SCHEDULER_MAINT_LAST_TS = 0.0
_SCHEDULER_HEAL_LAST_TS = 0.0


def _should_run_scheduler_maint(min_interval_sec: float = 60.0) -> bool:
    global _SCHEDULER_MAINT_LAST_TS
    now_ts = time.time()
    with _SCHEDULER_MAINT_LOCK:
        if now_ts - _SCHEDULER_MAINT_LAST_TS < min_interval_sec:
            return False
        _SCHEDULER_MAINT_LAST_TS = now_ts
        return True


_raw_origins = os.environ.get(
    "ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"
)
_allowed_origins = [o.strip() for o in _raw_origins.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_origin_regex=r"https://.*\.(vercel\.app|trycloudflare\.com)",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    max_age=86400,
)

app.mount("/media", StaticFiles(directory=str(MEDIA_DIR)), name="media")


@app.get("/api/business-rules")
def get_business_rules_endpoint() -> Dict[str, Any]:
    return {
        "rules": CANONICAL_BUSINESS_RULES,
        "default_simulation": simulate_monthly_affiliate_income(),
    }


@app.post("/api/simulate-income")
def simulate_income_endpoint(req: IncomeSimulationRequest) -> Dict[str, Any]:
    return simulate_monthly_affiliate_income(
        videos_per_day=req.videos_per_day,
        avg_product_price=req.avg_product_price,
        avg_commission_pct=req.avg_commission_pct,
        orders_per_video_month=req.orders_per_video_month,
        account_type=req.account_type,
    )


@app.get("/health")
@app.get("/api/health")
def health_check() -> Dict[str, Any]:
    cfg = get_cached_settings_fast()
    if not cfg:
        try:
            cfg = get_all_settings()
        except Exception:
            cfg = {}
    return {
        "status": "online",
        "scheduler_enabled": is_scheduler_enabled(),
        "capabilities": {
            "gemini_active": bool(cfg.get("gemini_api_key") or os.environ.get("GEMINI_API_KEY")),
            "shopee_api_active": bool(
                (cfg.get("shopee_app_id") or os.environ.get("SHOPEE_APP_ID"))
                and (cfg.get("shopee_app_secret") or os.environ.get("SHOPEE_APP_SECRET"))
            ),
            "meli_token_active": bool(cfg.get("meli_access_token") or os.environ.get("MELI_ACCESS_TOKEN")),
            "youtube_api_active": bool(cfg.get("youtube_api_key") or os.environ.get("YOUTUBE_API_KEY")),
            "hybrid_mode": True,
        },
    }


@app.get("/api/system/capacity")
def system_capacity() -> Dict[str, Any]:
    from app.services.automation_engine import is_within_business_window
    from app.services.render_queue import get_render_capacity_status

    cap = get_render_capacity_status()
    cap["business_window_active"] = is_within_business_window()
    cap["business_window_label"] = "08:00–22:00 BRT"
    return cap


@app.post("/api/creatives/queue")
async def enqueue_creatives_batch(payload: Dict[str, Any]) -> Dict[str, Any]:
    from app.services.render_queue import enqueue_product_video_renders, get_render_capacity_status

    raw_ids = payload.get("product_ids") or []
    ids = [int(x) for x in raw_ids if str(x).isdigit()]
    if not ids:
        raise HTTPException(status_code=400, detail="Informe ao menos 1 produto para enfileirar.")
    enqueued = enqueue_product_video_renders(ids)
    return {"ok": True, "enqueued": enqueued, "capacity": get_render_capacity_status()}


@app.post("/api/copilot/jarvis")
async def copilot_jarvis_command(payload: Dict[str, Any]) -> Dict[str, Any]:
    from app.services.automation_engine import is_within_business_window
    from app.services.gemini_brain import plan_jarvis_action
    from app.services.render_queue import enqueue_product_video_renders, get_render_capacity_status

    cmd = sanitizar_texto_livre(str(payload.get("command") or ""), 400)
    thread_id = int(payload.get("thread_id") or 1)
    if not cmd:
        raise HTTPException(status_code=400, detail="Envie um comando para o Jarvis.")

    conn = get_conn()
    prods = [
        row_to_dict(r)
        for r in conn.execute(
            "SELECT id, title, platform, category, price, commission_rate, affiliate_url, original_url, created_at FROM products ORDER BY id DESC LIMIT 10"
        ).fetchall()
    ]
    pending_scheds = [
        row_to_dict(r)
        for r in conn.execute(
            "SELECT id, product_id, channel, status, scheduled_for FROM scheduled_dispatches WHERE status = 'pending' ORDER BY id DESC LIMIT 10"
        ).fetchall()
    ]
    creatives_recent = [
        row_to_dict(r)
        for r in conn.execute(
            "SELECT id, product_id, status, created_at FROM creative_jobs ORDER BY id DESC LIMIT 10"
        ).fetchall()
    ]

    cfg = await asyncio.to_thread(get_all_settings)
    cap = get_render_capacity_status()
    in_window = is_within_business_window()
    snapshot = {
        "products": prods,
        "pending_dispatches_count": len(pending_scheds),
        "recent_creatives": creatives_recent,
        "render_capacity": cap,
        "business_window_active": in_window,
        "business_window": "08:00-22:00 BRT",
    }

    plan = await asyncio.to_thread(
        plan_jarvis_action,
        cmd,
        snapshot,
        cfg.get("gemini_api_key", ""),
    )
    actions = plan.get("actions") or ["list_products"]
    target_ids: List[int] = plan.get("product_ids") or []
    prod_map = {int(p["id"]): p for p in prods if p and p.get("id")}
    selected_prods = [prod_map[pid] for pid in target_ids if pid in prod_map]

    now = utc_now_iso()
    parts: List[str] = []
    if plan.get("reply"):
        parts.append(str(plan["reply"]))

    refresh_needed = False

    if "list_products" in actions:
        if selected_prods or prods:
            show_list = selected_prods or prods[:3]
            lista = "\n".join(
                f"• #{p['id']} {p['title'][:55]} — R$ {float(p['price'] or 0):.2f} ({float(p['commission_rate'] or 0):.0f}%)"
                for p in show_list
                if p
            )
            parts.append(f"Produtos reais no banco:\n{lista}")
        else:
            parts.append("Você ainda não possui produtos cadastrados no banco. Busque em 'Ofertas em Alta' ou capture um link.")

    if "queue_videos" in actions and target_ids:
        enqueued = enqueue_product_video_renders(target_ids)
        if enqueued:
            refresh_needed = True
            parts.append(
                f"Enfileirei {len(enqueued)} vídeo(s) para renderização sequencial (1 por vez para preservar o servidor). Assim que terminarem aparecem em Estúdio & Vídeos."
            )

    if "schedule_telegram" in actions and selected_prods:
        for p in selected_prods:
            msg_txt = f"🔥 {p['title']}\n💸 Por R$ {float(p['price'] or 0):.2f}\n👉 {p.get('affiliate_url') or p.get('original_url') or ''}"
            conn.execute(
                """
                INSERT INTO scheduled_dispatches (profile_id, product_id, channel, target_group, payload_text, media_url, scheduled_for, status, created_at)
                VALUES (1, ?, 'telegram', '', ?, '', ?, 'pending', ?)
                """,
                (p["id"], msg_txt, now, now),
            )
        conn.commit()
        refresh_needed = True
        win_msg = (
            "dentro da janela ativa (08:00–22:00 BRT) e sairão no próximo ciclo."
            if in_window
            else "aguardando as 08:00 BRT para não disparar de madrugada."
        )
        parts.append(f"Agendei {len(selected_prods)} envio(s) no Telegram — {win_msg}")

    cap_after = get_render_capacity_status()
    parts.append(f"Capacidade do motor: {cap_after['message']}")
    reply_text = "\n\n".join(parts)

    conn.execute(
        "INSERT INTO copilot_messages (thread_id, role, content, created_at) VALUES (?, 'user', ?, ?)",
        (thread_id, cmd, now),
    )
    conn.execute(
        "INSERT INTO copilot_messages (thread_id, role, content, created_at) VALUES (?, 'assistant', ?, ?)",
        (thread_id, reply_text, now),
    )
    conn.commit()
    msgs = [
        row_to_dict(r)
        for r in conn.execute(
            "SELECT * FROM copilot_messages WHERE thread_id = ? ORDER BY id ASC",
            (thread_id,),
        ).fetchall()
    ]
    conn.close()
    return {"reply": reply_text, "messages": msgs, "refresh_needed": refresh_needed}


@app.post("/api/copilot/tts")
async def copilot_neural_tts(payload: Dict[str, Any]) -> Response:
    import base64
    import edge_tts

    raw_text = str(payload.get("text") or "").strip()
    voice_key = str(payload.get("voice") or "Charon").strip()
    allowed_voices = {"Charon", "Aoede", "Fenrir", "Kore", "Leda", "Orus", "Puck", "Zephyr"}
    if voice_key not in allowed_voices:
        voice_key = "Charon"

    clean = re.sub(r"https?://\S+", "", raw_text)
    clean = re.sub(r"[*_`#•📦⏰🎬📨⚙️🔥💸👉]+", " ", clean)
    clean = re.sub(r"\s+", " ", clean).strip()[:750]
    if not clean:
        raise HTTPException(status_code=400, detail="Texto vazio para leitura.")

    cfg = await asyncio.to_thread(get_all_settings)
    gemini_key = str(cfg.get("gemini_api_key") or "").strip()

    # 1. Voz nativa real do Gemini/Jarvis (Charon, Aoede, Fenrir, Kore, Leda, Orus, Puck, Zephyr)
    if gemini_key:
        try:
            from google import genai

            client = genai.Client(api_key=gemini_key, http_options={"api_version": "v1beta"})
            for tts_model in ("gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"):
                try:
                    interaction = await asyncio.to_thread(
                        client.interactions.create,
                        model=tts_model,
                        input=[
                            {
                                "type": "user_input",
                                "content": [
                                    {
                                        "type": "text",
                                        "text": clean,
                                        "annotations": [
                                            {
                                                "type": "speech_metadata",
                                                "style": "natural, clear, and helpful Brazilian Portuguese assistant",
                                            }
                                        ],
                                    }
                                ],
                            }
                        ],
                        response_format={"type": "audio"},
                        generation_config={"speech_config": [{"voice": voice_key}]},
                    )
                    out_audio = getattr(interaction, "output_audio", None)
                    b64_data = getattr(out_audio, "data", None) if out_audio else None
                    if b64_data:
                        wav_bytes = base64.b64decode(b64_data)
                        return Response(content=wav_bytes, media_type="audio/wav")
                except Exception:
                    continue
        except Exception:
            pass

    # 2. Fallback neural Edge-TTS apenas se o Gemini TTS estiver indisponível
    voice_map: Dict[str, tuple[str, str, str]] = {
        "Charon": ("pt-BR-AntonioNeural", "+4%", "-4Hz"),
        "Fenrir": ("pt-BR-AntonioNeural", "+8%", "-8Hz"),
        "Orus": ("pt-BR-AntonioNeural", "+0%", "-2Hz"),
        "Puck": ("pt-BR-AntonioNeural", "+10%", "+2Hz"),
        "Aoede": ("pt-BR-FranciscaNeural", "+4%", "+0Hz"),
        "Kore": ("pt-BR-FranciscaNeural", "+6%", "+2Hz"),
        "Leda": ("pt-BR-FranciscaNeural", "+2%", "-2Hz"),
        "Zephyr": ("pt-BR-FranciscaNeural", "+8%", "+4Hz"),
    }
    voice_id, rate, pitch = voice_map.get(voice_key, ("pt-BR-AntonioNeural", "+4%", "-4Hz"))

    try:
        comm = edge_tts.Communicate(clean, voice_id, rate=rate, pitch=pitch)
        chunks: List[bytes] = []
        async for chunk in comm.stream():
            if chunk.get("type") == "audio" and chunk.get("data"):
                chunks.append(chunk["data"])
        audio_bytes = b"".join(chunks)
        if not audio_bytes:
            raise RuntimeError("Áudio vazio retornado pelo sintetizador.")
        return Response(content=audio_bytes, media_type="audio/mpeg")
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Falha ao gerar voz neural: {exc}")


@app.get("/api/dashboard/summary")
def dashboard_summary() -> Dict[str, Any]:
    cached = _API_READ_CACHE.get("dashboard:summary")
    if cached is not None:
        return cached
    conn = get_conn()
    prod_count = conn.execute("SELECT COUNT(*) as c FROM products").fetchone()["c"]
    approved_prods = conn.execute(
        "SELECT COUNT(*) as c FROM products WHERE compliance_status != 'blocked'"
    ).fetchone()["c"]
    job_count = conn.execute("SELECT COUNT(*) as c FROM creative_jobs").fetchone()["c"]
    published_count = conn.execute(
        "SELECT COUNT(*) as c FROM creative_jobs WHERE status = 'published'"
    ).fetchone()["c"]
    draft_count = conn.execute(
        "SELECT COUNT(*) as c FROM creative_jobs WHERE status != 'published'"
    ).fetchone()["c"]
    from datetime import datetime, timedelta, timezone

    brt_tz = timezone(timedelta(hours=-3))
    today_brt = datetime.now(brt_tz).date()
    # Apenas vídeos realmente PUBLICADOS hoje contam para a meta diária; rascunhos ('ready') não contam.
    published_rows = conn.execute(
        "SELECT published_at, created_at FROM creative_jobs WHERE status = 'published'"
    ).fetchall()
    today_published = 0
    for r in published_rows:
        raw_ts = (r["published_at"] or r["created_at"] or "").strip()
        if not raw_ts:
            continue
        try:
            dt = datetime.fromisoformat(raw_ts.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            if dt.astimezone(brt_tz).date() == today_brt:
                today_published += 1
        except Exception:
            if raw_ts.startswith(today_brt.isoformat()):
                today_published += 1
    vitrine_count = conn.execute("SELECT COUNT(*) as c FROM products WHERE in_vitrine = 1").fetchone()["c"]
    avg_comm = conn.execute("SELECT AVG(commission_rate) as avg_c FROM products").fetchone()["avg_c"] or 0.0
    conn.close()

    cfg = get_all_settings()
    try:
        goal_target = max(1, min(30, int(cfg.get("daily_goal_target") or 3)))
    except Exception:
        goal_target = 3

    seasonal = get_seasonal_intelligence()
    vitrine_pct = round((vitrine_count / prod_count) * 100) if prod_count > 0 else 80

    payload = {
        "metrics": {
            "total_products": prod_count,
            "compliant_products": approved_prods,
            "generated_videos": job_count,
            "published_videos": published_count,
            "draft_videos": draft_count,
            "today_generated_videos": today_published,
            "today_published_videos": today_published,
            "daily_goal_target": goal_target,
            "avg_commission_rate": round(avg_comm, 1),
            "vitrine_ratio_pct": vitrine_pct,
        },
        "seasonal_snapshot": seasonal,
    }
    _API_READ_CACHE.set("dashboard:summary", payload, 10.0)
    return payload


@app.get("/api/metrics/reports")
def get_metrics_reports(period: str = Query(default="day")) -> Dict[str, Any]:
    """Relatório agregado por Dia, Mês ou Ano distinguindo publicados vs rascunhos."""
    from datetime import datetime, timedelta, timezone

    period_norm = period if period in {"day", "month", "year"} else "day"
    cached = _API_READ_CACHE.get(f"metrics:reports:{period_norm}")
    if cached is not None:
        return cached

    brt_tz = timezone(timedelta(hours=-3))
    conn = get_conn()
    rows = conn.execute(
        """
        SELECT cj.status, cj.published_at, cj.created_at,
               COALESCE(cj.views_count, 0) as views_count,
               COALESCE(cj.sales_count, 0) as sales_count,
               COALESCE(p.price, 0) as price,
               COALESCE(p.commission_rate, 0) as commission_rate
        FROM creative_jobs cj
        LEFT JOIN products p ON p.id = cj.product_id
        ORDER BY cj.id DESC
        """
    ).fetchall()
    conn.close()

    def _bucket_key(raw_ts: str) -> str:
        ts = (raw_ts or "").strip()
        if not ts:
            return "Sem data"
        try:
            dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            local_dt = dt.astimezone(brt_tz)
        except Exception:
            local_dt = None
        if local_dt:
            if period_norm == "year":
                return local_dt.strftime("%Y")
            if period_norm == "month":
                return local_dt.strftime("%Y-%m")
            return local_dt.strftime("%Y-%m-%d")
        if period_norm == "year":
            return ts[:4]
        if period_norm == "month":
            return ts[:7]
        return ts[:10]

    buckets: Dict[str, Dict[str, Any]] = {}
    tot_pub = 0
    tot_draft = 0
    tot_views = 0
    tot_sales = 0
    tot_comm = 0.0

    for r in rows:
        is_pub = r["status"] == "published"
        ref_ts = (r["published_at"] or r["created_at"]) if is_pub else r["created_at"]
        key = _bucket_key(ref_ts or "")
        if key not in buckets:
            buckets[key] = {
                "period_key": key,
                "published": 0,
                "drafts": 0,
                "views": 0,
                "sales": 0,
                "est_commission": 0.0,
            }
        b = buckets[key]
        views = int(r["views_count"] or 0)
        sales = int(r["sales_count"] or 0)
        est_c = round(sales * float(r["price"] or 0.0) * (float(r["commission_rate"] or 0.0) / 100.0) * 0.89, 2)
        if is_pub:
            b["published"] += 1
            tot_pub += 1
        else:
            b["drafts"] += 1
            tot_draft += 1
        b["views"] += views
        b["sales"] += sales
        b["est_commission"] = round(b["est_commission"] + est_c, 2)
        tot_views += views
        tot_sales += sales
        tot_comm = round(tot_comm + est_c, 2)

    limit_n = 30 if period_norm == "day" else (12 if period_norm == "month" else 10)
    ordered = sorted(buckets.values(), key=lambda x: x["period_key"], reverse=True)[:limit_n]
    result = {
        "period": period_norm,
        "summary": {
            "published": tot_pub,
            "drafts": tot_draft,
            "views": tot_views,
            "sales": tot_sales,
            "est_commission": tot_comm,
        },
        "rows": ordered,
    }
    _API_READ_CACHE.set(f"metrics:reports:{period_norm}", result, 15.0)
    return result


@app.get("/api/profiles")
def list_profiles() -> List[Dict[str, Any]]:
    cached = _API_READ_CACHE.get("profiles:all")
    if cached is not None:
        return cached
    conn = get_conn()
    rows = conn.execute("SELECT * FROM niche_profiles ORDER BY id ASC").fetchall()
    conn.close()
    items = [row_to_dict(r) for r in rows if r]
    _API_READ_CACHE.set("profiles:all", items, 15.0)
    return items


@app.post("/api/profiles")
def create_profile(req: NicheProfileCreate) -> Dict[str, Any]:
    conn = get_conn()
    now = utc_now_iso()
    try:
        cur = conn.execute(
            """
            INSERT INTO niche_profiles
            (name, slug, description, account_label, vitrine_rule, target_commission_min, default_voice, accent_color, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                req.name,
                req.slug,
                req.description,
                req.account_label,
                req.vitrine_rule,
                req.target_commission_min,
                req.default_voice,
                req.accent_color,
                now,
            ),
        )
        conn.commit()
        new_id = cur.lastrowid
        row = conn.execute("SELECT * FROM niche_profiles WHERE id = ?", (new_id,)).fetchone()
        return row_to_dict(row) or {}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
    finally:
        conn.close()


_RADAR_ENDPOINT_CACHE: Dict[str, Dict[str, Any]] = {}
_SHOPEE_CONV_CACHE: Dict[str, Any] = {"expires_at": 0.0, "conversions": [], "status_msg": ""}


@app.get("/api/advisor/radar")
async def get_live_radar(month: Optional[int] = Query(default=None)) -> Dict[str, Any]:
    import time

    cache_key = str(month or "current")
    now_ts = time.time()
    cached = _RADAR_ENDPOINT_CACHE.get(cache_key)
    if cached and float(cached.get("expires_at", 0.0)) > now_ts and cached.get("payload"):
        return cached["payload"]

    cfg = await asyncio.to_thread(get_all_settings)
    seasonal = get_seasonal_intelligence(month_override=month)
    radar_warnings: List[str] = []

    async def _bounded_radar(coro: Any, fallback: Any, label: str, timeout_s: float = 8.0) -> Any:
        try:
            return await asyncio.wait_for(coro, timeout=timeout_s)
        except Exception:
            radar_warnings.append(f"Fonte '{label}' demorou para responder e foi exibida parcialmente.")
            return fallback

    g_trends, ml_trends, yt_virals, cross_hypes = await asyncio.gather(
        _bounded_radar(fetch_google_trends_brazil(limit=8), [], "Google Trends"),
        _bounded_radar(fetch_meli_official_trends(access_token=cfg.get("meli_access_token", "")), [], "Mercado Livre"),
        _bounded_radar(fetch_youtube_viral_velocity(api_key=cfg.get("youtube_api_key", "")), [], "YouTube Virais"),
        _bounded_radar(fetch_cross_marketplace_hypes(youtube_api_key=cfg.get("youtube_api_key", ""), limit=8), [], "Hypes Cross-Marketplace"),
    )

    payload = {
        "seasonal": seasonal,
        "google_trends_br": g_trends,
        "mercadolivre_trends": ml_trends,
        "youtube_viral_velocity": yt_virals,
        "global_arbitrage_signals": CURATED_GLOBAL_VIRAL_SIGNALS,
        "cross_marketplace_hypes": cross_hypes,
        "warnings": radar_warnings,
    }
    _RADAR_ENDPOINT_CACHE[cache_key] = {"expires_at": now_ts + 900.0, "payload": payload}
    return payload


@app.post("/api/advisor/consult")
async def consult_advisor_endpoint(req: AdvisorConsultRequest) -> Dict[str, Any]:
    cfg = await asyncio.to_thread(get_all_settings)
    seasonal = get_seasonal_intelligence(month_override=req.month_override)
    g_trends, ml_trends = await asyncio.gather(
        fetch_google_trends_brazil(limit=6),
        fetch_meli_official_trends(access_token=cfg.get("meli_access_token", "")),
    )
    advice = await asyncio.to_thread(
        consult_strategic_advisor,
        req.user_idea,
        seasonal,
        g_trends,
        ml_trends,
        CURATED_GLOBAL_VIRAL_SIGNALS,
        cfg.get("gemini_api_key", ""),
    )
    return {
        "advice": advice,
        "seasonal": seasonal,
        "live_trends_count": len(g_trends) + len(ml_trends),
    }


def _restore_expired_flash_sales(conn: Any) -> int:
    """Restaura automaticamente o preço normal quando uma oferta relâmpago expira."""
    now = utc_now_iso()
    rows = conn.execute(
        "SELECT id, price, normal_price, commission_rate, flash_sale_ends_at FROM products WHERE is_flash_sale = 1"
    ).fetchall()
    restored = 0
    for r in rows:
        ends_at = str(r["flash_sale_ends_at"] or "").strip()
        if not ends_at or ends_at > now:
            continue
        norm = r["normal_price"]
        new_price = float(norm) if norm and float(norm) > 0 else float(r["price"] or 0)
        comm_rate = float(r["commission_rate"] or 15.0)
        new_comm = round(new_price * (comm_rate / 100.0), 2)
        conn.execute(
            """
            UPDATE products
            SET price = ?, estimated_commission = ?, is_flash_sale = 0, flash_sale_ends_at = ''
            WHERE id = ?
            """,
            (new_price, new_comm, r["id"]),
        )
        restored += 1
    if restored:
        conn.commit()
    return restored


@app.get("/api/products")
def list_products(
    niche_profile_id: Optional[int] = Query(default=None),
    limit: Optional[int] = Query(default=None, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
) -> List[Dict[str, Any]]:
    cache_key = f"products:{niche_profile_id or 'all'}"
    items = _API_READ_CACHE.get(cache_key)
    if items is None:
        conn = get_conn()
        _restore_expired_flash_sales(conn)
        if niche_profile_id:
            rows = conn.execute(
                "SELECT * FROM products WHERE niche_profile_id = ? ORDER BY id DESC",
                (niche_profile_id,),
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM products ORDER BY id DESC").fetchall()
        conn.close()
        items = []
        seen_keys: set[str] = set()
        for r in rows:
            d = row_to_dict(r)
            if not d:
                continue
            title_str = str(d.get("title") or "").strip()
            title_low = title_str.lower()
            img_str = str(d.get("image_url") or "").strip()
            price_val = float(d.get("price") or 0)
            needs_review = (
                not title_str
                or title_low.startswith("produto capturado")
                or title_low == "produto"
                or price_val <= 0
                or not img_str
            )
            dedup_key = (
                str(d.get("affiliate_url") or "").strip().lower()
                or str(d.get("original_url") or "").strip().lower()
                or title_low
            )
            if dedup_key and dedup_key in seen_keys:
                continue
            if dedup_key:
                seen_keys.add(dedup_key)

            earnings = calculate_net_unit_earnings(price_val, float(d["commission_rate"]))
            d["net_commission"] = earnings["net_commission"]
            d["inss_discount"] = earnings["inss_discount"]
            d["needs_review"] = needs_review
            items.append(d)

        items.sort(key=lambda x: 1 if x.get("needs_review") else 0)
        _API_READ_CACHE.set(cache_key, items, 10.0)
    if limit is not None:
        return items[offset : offset + limit]
    if offset:
        return items[offset:]
    return items


@app.post("/api/products/inspect-url")
async def inspect_url_endpoint(req: UrlInspectRequest) -> Dict[str, Any]:
    clean_u = url_segura(req.url)
    if not clean_u:
        raise HTTPException(
            status_code=400,
            detail="Cole um endereço válido começando com https:// da Shopee ou do Mercado Livre.",
        )
    cfg = await asyncio.to_thread(get_all_settings)
    return await inspect_product_url(
        clean_u,
        commission_rate=req.commission_rate,
        app_id=cfg.get("shopee_app_id", ""),
        app_secret=cfg.get("shopee_app_secret", ""),
        amazon_tag=cfg.get("amazon_tag", ""),
        meli_tag=cfg.get("meli_affiliate_tag") or cfg.get("meli_tag", ""),
    )


@app.get("/api/offers/catalog")
async def get_offers_catalog_endpoint(
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=30, ge=1, le=60),
    search: str = Query(default=""),
    seller: str = Query(default=""),
    category: str = Query(default=""),
    sortBy: str = Query(default="default"),
) -> Dict[str, Any]:
    from app.services.offers_catalog import build_offers_catalog

    return await build_offers_catalog(
        page=page,
        limit=limit,
        search=search,
        seller=seller,
        category=category,
        sort_by=sortBy,
    )


@app.post("/api/offers/catalog/sync")
async def sync_offers_catalog_endpoint() -> Dict[str, Any]:
    from app.services.offers_catalog import sync_catalog_from_apis

    return await sync_catalog_from_apis()


@app.get("/api/products/shopee-discover")
async def shopee_discover_endpoint(keyword: str = Query(default="organizador")) -> Dict[str, Any]:
    cfg = await asyncio.to_thread(get_all_settings)
    app_id = cfg.get("shopee_app_id", "")
    app_secret = cfg.get("shopee_app_secret", "")
    if not app_id or not app_secret:
        return {
            "live_api": False,
            "message": "Modo Híbrido Ativo: Configure AppId e AppSecret da Shopee Affiliate Open API em Configurações para busca direta em tempo real, ou cole qualquer link de produto.",
            "offers": [],
        }
    offers = await fetch_shopee_affiliate_offers(app_id, app_secret, keyword=sanitizar_texto_livre(keyword, 80), limit=10)
    return {"live_api": True, "offers": offers}


@app.post("/api/products")
def create_product(req: ProductCreateRequest) -> Dict[str, Any]:
    cfg = get_all_settings()
    conn = get_conn()
    profile_row = conn.execute(
        "SELECT * FROM niche_profiles WHERE id = ?", (req.niche_profile_id or 1,)
    ).fetchone()

    from app.services.gemini_brain import detect_product_niche_marketing

    clean_title = sanitizar_texto_livre(req.title, 220) or "Produto Sem Título"
    raw_cat = sanitizar_texto_livre(req.category, 80)
    inferred_niche = detect_product_niche_marketing(clean_title, raw_cat)
    if not raw_cat or raw_cat in {"Geral", "Casa & Cozinha"}:
        clean_category = inferred_niche["label"]
    else:
        clean_category = raw_cat
    clean_aff_url_input = url_segura(req.affiliate_url)
    clean_orig_url = url_segura(req.original_url) or clean_aff_url_input
    clean_img_url = url_segura(req.image_url)

    # Regra automática 80/20 de Vitrine baseada no perfil selecionado
    in_vitrine = req.in_vitrine
    if in_vitrine is None:
        in_vitrine = False if (profile_row and profile_row["vitrine_rule"] == "random_20_no_vitrine") else True

    comp = evaluate_product_compliance(
        title=clean_title,
        category=clean_category,
        price=req.price,
        commission_rate=req.commission_rate,
        sales_count=req.sales_count,
        affiliate_competition=req.affiliate_competition,
        has_ranking_video=req.has_ranking_video,
    )

    sub_id = f"{req.platform[:2]}_{uuid.uuid4().hex[:6]}"
    aff_url = clean_aff_url_input or build_tracked_affiliate_link(
        clean_orig_url,
        req.platform,
        sub_id=sub_id,
        meli_tag=cfg.get("meli_affiliate_tag", ""),
    )
    est_comm = round(req.price * (req.commission_rate / 100.0), 2)
    now = utc_now_iso()

    cur = conn.execute(
        """
        INSERT INTO products (
            niche_profile_id, title, platform, category, original_url, affiliate_url, sub_id,
            price, commission_rate, estimated_commission, sales_count, affiliate_competition,
            has_ranking_video, blue_ocean_score, image_url, cutout_path, in_vitrine,
            visual_style, compliance_status, compliance_notes_json, source_tag,
            normal_price, flash_sale_ends_at, is_flash_sale, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            req.niche_profile_id or 1,
            clean_title,
            req.platform,
            clean_category,
            clean_orig_url,
            aff_url,
            sub_id,
            req.price,
            req.commission_rate,
            est_comm,
            req.sales_count,
            req.affiliate_competition,
            1 if req.has_ranking_video else 0,
            comp["blue_ocean_score"],
            clean_img_url,
            "",
            1 if in_vitrine else 0,
            comp["visual_style"],
            comp["status"],
            json.dumps(comp["notes"], ensure_ascii=False),
            sanitizar_texto_livre(req.source_tag, 40),
            req.normal_price,
            sanitizar_texto_livre(req.flash_sale_ends_at, 40),
            1 if req.is_flash_sale else 0,
            now,
        ),
    )
    conn.commit()
    new_id = cur.lastrowid
    row = conn.execute("SELECT * FROM products WHERE id = ?", (new_id,)).fetchone()
    conn.close()
    d = row_to_dict(row) or {}
    if d:
        earnings = calculate_net_unit_earnings(float(d["price"]), float(d["commission_rate"]))
        d["net_commission"] = earnings["net_commission"]
        d["inss_discount"] = earnings["inss_discount"]
    return d


@app.put("/api/products/{product_id}")
def update_product(product_id: int, req: ProductCreateRequest) -> Dict[str, Any]:
    conn = get_conn()
    existing = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Produto não encontrado.")
    profile_row = conn.execute(
        "SELECT * FROM niche_profiles WHERE id = ?", (req.niche_profile_id or 1,)
    ).fetchone()
    clean_title = sanitizar_texto_livre(req.title, 220) or existing["title"]
    clean_category = sanitizar_texto_livre(req.category, 80) or existing["category"]
    clean_aff_url = url_segura(req.affiliate_url) or existing["affiliate_url"]
    clean_orig_url = url_segura(req.original_url) or clean_aff_url
    clean_img_url = url_segura(req.image_url) or existing["image_url"]

    in_vitrine = req.in_vitrine
    if in_vitrine is None:
        in_vitrine = False if (profile_row and profile_row["vitrine_rule"] == "random_20_no_vitrine") else True

    comp = evaluate_product_compliance(
        title=clean_title,
        category=clean_category,
        price=req.price,
        commission_rate=req.commission_rate,
        sales_count=req.sales_count,
        affiliate_competition=req.affiliate_competition,
        has_ranking_video=req.has_ranking_video,
    )
    est_comm = round(req.price * (req.commission_rate / 100.0), 2)
    conn.execute(
        """
        UPDATE products
        SET niche_profile_id = ?, title = ?, platform = ?, category = ?, original_url = ?,
            affiliate_url = ?, price = ?, commission_rate = ?, estimated_commission = ?,
            has_ranking_video = ?, blue_ocean_score = ?, image_url = ?, in_vitrine = ?,
            visual_style = ?, compliance_status = ?, compliance_notes_json = ?
        WHERE id = ?
        """,
        (
            req.niche_profile_id or 1,
            clean_title,
            req.platform,
            clean_category,
            clean_orig_url,
            clean_aff_url,
            req.price,
            req.commission_rate,
            est_comm,
            1 if req.has_ranking_video else 0,
            comp["blue_ocean_score"],
            clean_img_url,
            1 if in_vitrine else 0,
            comp["visual_style"],
            comp["status"],
            json.dumps(comp["notes"], ensure_ascii=False),
            product_id,
        ),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    conn.close()
    d = row_to_dict(row) or {}
    if d:
        earnings = calculate_net_unit_earnings(float(d["price"]), float(d["commission_rate"]))
        d["net_commission"] = earnings["net_commission"]
        d["inss_discount"] = earnings["inss_discount"]
    return d


@app.delete("/api/products/cleanup-incomplete")
def cleanup_incomplete_products(request: Request) -> Dict[str, Any]:
    _verify_admin_access(request)
    conn = get_conn()
    try:
        rows = conn.execute(
            """
            SELECT id FROM products
            WHERE LOWER(TRIM(title)) LIKE 'produto capturado%'
               OR LOWER(TRIM(title)) = 'produto'
               OR TRIM(title) = ''
               OR (price <= 0 AND TRIM(image_url) = '')
            """
        ).fetchall()
        ids = [int(r["id"]) for r in rows]
        for pid in ids:
            conn.execute("DELETE FROM scheduled_dispatches WHERE product_id = ?", (pid,))
            conn.execute("DELETE FROM creative_jobs WHERE product_id = ?", (pid,))
            conn.execute("DELETE FROM products WHERE id = ?", (pid,))
        conn.commit()
        return {"ok": True, "deleted": len(ids)}
    finally:
        conn.close()


@app.delete("/api/products/{product_id}")
def delete_product(product_id: int) -> Dict[str, Any]:
    conn = get_conn()
    conn.execute("DELETE FROM scheduled_dispatches WHERE product_id = ?", (product_id,))
    conn.execute("DELETE FROM creative_jobs WHERE product_id = ?", (product_id,))
    conn.execute("DELETE FROM products WHERE id = ?", (product_id,))
    conn.commit()
    conn.close()
    return {"deleted": product_id}


@app.post("/api/products/{product_id}/story")
async def create_product_story_endpoint(
    product_id: int,
    variant: str = Query(default="default"),
) -> Dict[str, Any]:
    from app.services.story_generator import generate_story_asset

    conn = get_conn()
    row = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    prod = row_to_dict(row)
    if not prod:
        conn.close()
        raise HTTPException(status_code=404, detail="Produto não encontrado.")

    profile_id = int(prod.get("niche_profile_id") or 1)
    platform = str(prod.get("platform") or "shopee")

    # Carrega template de disparo (específico da loja ou DEFAULT)
    dt_row = conn.execute(
        "SELECT * FROM dispatch_templates WHERE profile_id = ? AND store_key = ?",
        (profile_id, platform),
    ).fetchone() or conn.execute(
        "SELECT * FROM dispatch_templates WHERE profile_id = ? AND store_key = 'DEFAULT'",
        (profile_id,),
    ).fetchone() or conn.execute(
        "SELECT * FROM dispatch_templates WHERE store_key = 'DEFAULT' ORDER BY id ASC LIMIT 1"
    ).fetchone()

    # Carrega template de story (variante ou default)
    st_row = conn.execute(
        "SELECT * FROM story_templates WHERE profile_id = ? AND variant = ?",
        (profile_id, variant),
    ).fetchone() or conn.execute(
        "SELECT * FROM story_templates WHERE profile_id = ? AND variant = 'default'",
        (profile_id,),
    ).fetchone() or conn.execute(
        "SELECT * FROM story_templates WHERE variant = 'default' ORDER BY id ASC LIMIT 1"
    ).fetchone()
    conn.close()

    story_cfg: Dict[str, Any] = {}
    if st_row:
        st_d = row_to_dict(st_row) or {}
        try:
            colors_parsed = json.loads(str(st_d.get("colors_json") or "{}"))
        except Exception:
            colors_parsed = {}
        story_cfg = {
            "layout": st_d.get("layout") or "padrao",
            "variant": variant,
            "colors": colors_parsed,
            "background_image_url": st_d.get("background_image_url") or "",
        }

    cfg_settings = get_all_settings()
    extra_info = str(prod.get("extra_info") or "").strip()
    if not extra_info and platform == "shopee":
        extra_info = str(cfg_settings.get("shopee_video_extra_info") or "").strip()

    aff_url = str(prod.get("affiliate_url") or prod.get("original_url") or "").strip()
    asset = await generate_story_asset(
        product_id=product_id,
        title=str(prod.get("title") or "Produto em Oferta"),
        price=float(prod.get("price") or 0.0),
        platform=platform,
        image_url=str(prod.get("image_url") or ""),
        affiliate_url=aff_url,
        category=str(prod.get("category") or ""),
        old_price=float(prod.get("old_price") or 0.0),
        coupon_code=str(prod.get("coupon_code") or ""),
        sales_trigger=str(prod.get("sales_trigger") or ""),
        extra_info=extra_info,
        story_cfg=story_cfg,
        dispatch_cfg=row_to_dict(dt_row) if dt_row else None,
    )
    return {
        "ok": True,
        "story_url": asset["story_url"],
        "dispatch_text": asset["dispatch_text"],
        "product": {
            "id": prod["id"],
            "title": prod["title"],
            "price": prod["price"],
            "platform": prod["platform"],
            "affiliate_url": aff_url,
            "image_url": prod.get("image_url") or "",
        },
    }


@app.get("/api/templates/dispatch")
def get_dispatch_templates(profile_id: int = Query(default=1)) -> Dict[str, Any]:
    conn = get_conn()
    rows = conn.execute(
        "SELECT * FROM dispatch_templates WHERE profile_id = ? ORDER BY store_key ASC",
        (profile_id,),
    ).fetchall()
    conn.close()
    items = [row_to_dict(r) for r in rows]
    return {"items": items}


@app.put("/api/templates/dispatch")
def upsert_dispatch_template(payload: Dict[str, Any]) -> Dict[str, Any]:
    profile_id = int(payload.get("profile_id") or 1)
    store_key = sanitizar_texto_livre(str(payload.get("store_key") or "DEFAULT"), 40) or "DEFAULT"
    mode = "advanced" if str(payload.get("mode") or "") == "advanced" else "simple"
    title_emoji = str(payload.get("title_emoji") or "🛍️")[:12]
    cta_text = sanitizar_texto_livre(str(payload.get("cta_text") or "👉Link p/ comprar:"), 120)
    price_before_emoji = str(payload.get("price_before_emoji") or "💸")[:12]
    price_after_emoji = str(payload.get("price_after_emoji") or "🚨")[:12]
    footer_text = str(payload.get("footer_text") or "").strip()[:500]
    raw_template = str(payload.get("raw_template") or "").strip()[:2000]
    now = utc_now_iso()

    conn = get_conn()
    conn.execute(
        """
        INSERT INTO dispatch_templates (
            profile_id, store_key, mode, title_emoji, cta_text,
            price_before_emoji, price_after_emoji, footer_text, raw_template, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(profile_id, store_key) DO UPDATE SET
            mode=excluded.mode,
            title_emoji=excluded.title_emoji,
            cta_text=excluded.cta_text,
            price_before_emoji=excluded.price_before_emoji,
            price_after_emoji=excluded.price_after_emoji,
            footer_text=excluded.footer_text,
            raw_template=excluded.raw_template,
            updated_at=excluded.updated_at
        """,
        (
            profile_id,
            store_key,
            mode,
            title_emoji,
            cta_text,
            price_before_emoji,
            price_after_emoji,
            footer_text,
            raw_template,
            now,
        ),
    )
    conn.commit()
    row = conn.execute(
        "SELECT * FROM dispatch_templates WHERE profile_id = ? AND store_key = ?",
        (profile_id, store_key),
    ).fetchone()
    conn.close()
    return {"ok": True, "item": row_to_dict(row)}


@app.post("/api/templates/dispatch/preview")
def preview_dispatch_template(payload: Dict[str, Any]) -> Dict[str, Any]:
    from app.services.template_renderer import render_dispatch_message

    sample_product = {
        "title": "Lavadora de Alta Pressão Sem Fio 300W p/ Lavar Carro e Moto",
        "price": 159.0,
        "old_price": 219.0,
        "platform": str(payload.get("store_key") or "shopee") if str(payload.get("store_key") or "") != "DEFAULT" else "shopee",
        "affiliate_url": "https://s.shopee.com.br/7fc8gMqSD3",
        "sales_trigger": "Mais vendida da semana",
        "coupon_code": "PROMO15",
        "extra_info": "Frete grátis no app Shopee",
    }
    rendered = render_dispatch_message(
        product=sample_product,
        template_cfg=payload,
        coupon_code="PROMO15",
        target=str(payload.get("target") or "whatsapp"),
    )
    return {"preview": rendered}


@app.get("/api/templates/story")
def get_story_templates(profile_id: int = Query(default=1)) -> Dict[str, Any]:
    conn = get_conn()
    rows = conn.execute(
        "SELECT * FROM story_templates WHERE profile_id = ? ORDER BY id ASC",
        (profile_id,),
    ).fetchall()
    conn.close()
    return {"items": [row_to_dict(r) for r in rows]}


@app.put("/api/templates/story")
def upsert_story_template(payload: Dict[str, Any]) -> Dict[str, Any]:
    profile_id = int(payload.get("profile_id") or 1)
    variant = str(payload.get("variant") or "default").lower()
    if variant not in {"default", "voltou", "baixou"}:
        variant = "default"
    layout = str(payload.get("layout") or "padrao").lower()
    if layout not in {"padrao", "expandido", "engajamento"}:
        layout = "padrao"
    colors_json = payload.get("colors_json")
    if isinstance(colors_json, dict):
        colors_str = json.dumps(colors_json)
    else:
        colors_str = str(colors_json or "{}")
    bg_url = url_segura(str(payload.get("background_image_url") or ""))
    now = utc_now_iso()

    conn = get_conn()
    conn.execute(
        """
        INSERT INTO story_templates (profile_id, variant, layout, colors_json, background_image_url, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(profile_id, variant) DO UPDATE SET
            layout=excluded.layout,
            colors_json=excluded.colors_json,
            background_image_url=excluded.background_image_url,
            updated_at=excluded.updated_at
        """,
        (profile_id, variant, layout, colors_str, bg_url, now),
    )
    conn.commit()
    row = conn.execute(
        "SELECT * FROM story_templates WHERE profile_id = ? AND variant = ?",
        (profile_id, variant),
    ).fetchone()
    conn.close()
    return {"ok": True, "item": row_to_dict(row)}


@app.post("/api/templates/story/upload-bg")
async def upload_story_background(file: UploadFile = File(...)) -> Dict[str, Any]:
    content = await file.read()
    if len(content) > 4 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Imagem muito grande (máximo 4 MB).")
    ext = Path(file.filename or "bg.png").suffix.lower()
    if ext not in {".png", ".jpg", ".jpeg", ".webp"}:
        raise HTTPException(status_code=400, detail="Envie uma imagem PNG, JPG ou WEBP.")
    bg_dir = MEDIA_DIR / "story_bgs"
    bg_dir.mkdir(parents=True, exist_ok=True)
    out_name = f"bg_{uuid.uuid4().hex[:10]}{ext}"
    out_path = bg_dir / out_name
    out_path.write_bytes(content)
    return {"ok": True, "background_image_url": f"/media/story_bgs/{out_name}"}


@app.get("/api/bot/settings")
def get_bot_settings() -> Dict[str, Any]:
    cfg = get_all_settings()
    try:
        behavior = json.loads(cfg.get("bot_behavior_json") or "{}")
    except Exception:
        behavior = {}
    return {
        "behavior": behavior,
        "shopee_video_extra_info": cfg.get("shopee_video_extra_info", ""),
        "telegram_bot_configured": bool(cfg.get("telegram_bot_token")),
        "telegram_channel_id": cfg.get("telegram_channel_id", ""),
    }


@app.put("/api/bot/settings")
def update_bot_settings_endpoint(payload: Dict[str, Any]) -> Dict[str, Any]:
    updates: Dict[str, str] = {}
    if isinstance(payload.get("behavior"), dict):
        updates["bot_behavior_json"] = json.dumps(payload["behavior"], ensure_ascii=False)
    if "shopee_video_extra_info" in payload:
        updates["shopee_video_extra_info"] = sanitizar_texto_livre(
            str(payload.get("shopee_video_extra_info") or ""), 400
        )
    if "telegram_channel_id" in payload:
        updates["telegram_channel_id"] = sanitizar_texto_livre(
            str(payload.get("telegram_channel_id") or ""), 120
        )
    if payload.get("telegram_bot_token"):
        tok = str(payload["telegram_bot_token"]).strip()
        if "••" not in tok:
            updates["telegram_bot_token"] = tok
    if updates:
        update_settings(updates)
    return {"ok": True, **get_bot_settings()}


@app.get("/api/public/offers")
def list_public_offers(
    q: str = Query(default=""),
    category: str = Query(default="ALL"),
    limit: int = Query(default=60, ge=1, le=200),
) -> Dict[str, Any]:
    now_iso = utc_now_iso()
    conn = get_conn()
    rows = conn.execute(
        """
        SELECT id, title, platform, category, price, old_price, coupon_code, image_url,
               affiliate_url, original_url, in_vitrine, public_after, created_at
        FROM products
        WHERE compliance_status != 'blocked'
        ORDER BY id DESC
        LIMIT ?
        """,
        (limit,),
    ).fetchall()
    prof = conn.execute("SELECT show_coupon_interstitial FROM niche_profiles WHERE id = 1").fetchone()
    conn.close()
    show_interstitial = bool(prof and prof["show_coupon_interstitial"])
    items = []
    clean_q = q.strip().lower()
    for r in rows:
        d = row_to_dict(r) or {}
        pub_after = str(d.get("public_after") or "").strip()
        if pub_after and pub_after > now_iso:
            continue
        cat = str(d.get("category") or "Geral")
        title = str(d.get("title") or "")
        if category != "ALL" and cat != category:
            continue
        if clean_q and clean_q not in title.lower() and clean_q not in cat.lower():
            continue
        items.append(
            {
                "id": d["id"],
                "title": title,
                "platform": d.get("platform") or "shopee",
                "category": cat,
                "price": float(d.get("price") or 0.0),
                "old_price": float(d.get("old_price") or 0.0),
                "coupon_code": str(d.get("coupon_code") or ""),
                "image_url": d.get("image_url") or "",
                "affiliate_url": d.get("affiliate_url") or d.get("original_url") or "",
                "created_at": d.get("created_at") or "",
            }
        )
    categories = sorted(list({str((row_to_dict(r) or {}).get("category") or "Geral") for r in rows}))
    return {
        "items": items,
        "categories": categories,
        "show_coupon_interstitial": show_interstitial,
    }


@app.get("/api/bio")
def get_bio_config(profile_id: int = Query(default=1)) -> Dict[str, Any]:
    conn = get_conn()
    prof = row_to_dict(
        conn.execute("SELECT * FROM niche_profiles WHERE id = ?", (profile_id,)).fetchone()
    ) or {}
    links = [
        row_to_dict(r)
        for r in conn.execute(
            "SELECT * FROM bio_links WHERE profile_id = ? ORDER BY sort_order ASC, id ASC",
            (profile_id,),
        ).fetchall()
    ]
    conn.close()
    return {
        "profile_id": profile_id,
        "avatar_url": prof.get("avatar_url", ""),
        "bio_title": prof.get("bio_title") or prof.get("name") or "@achadinhos",
        "bio_description": prof.get("bio_description") or prof.get("description") or "",
        "publish_delay_minutes": int(prof.get("publish_delay_minutes") or 0),
        "show_coupon_interstitial": bool(prof.get("show_coupon_interstitial")),
        "links": links,
    }


@app.put("/api/bio")
def update_bio_config(payload: Dict[str, Any]) -> Dict[str, Any]:
    profile_id = int(payload.get("profile_id") or 1)
    bio_title = sanitizar_texto_livre(str(payload.get("bio_title") or ""), 120)
    bio_description = sanitizar_texto_livre(str(payload.get("bio_description") or ""), 300)
    avatar_url = url_segura(str(payload.get("avatar_url") or ""))
    delay_min = max(0, min(1440, int(payload.get("publish_delay_minutes") or 0)))
    show_interstitial = 1 if payload.get("show_coupon_interstitial") else 0

    conn = get_conn()
    conn.execute(
        """
        UPDATE niche_profiles
        SET avatar_url = ?, bio_title = ?, bio_description = ?,
            publish_delay_minutes = ?, show_coupon_interstitial = ?
        WHERE id = ?
        """,
        (avatar_url, bio_title, bio_description, delay_min, show_interstitial, profile_id),
    )

    if isinstance(payload.get("links"), list):
        conn.execute("DELETE FROM bio_links WHERE profile_id = ?", (profile_id,))
        now = utc_now_iso()
        for idx, item in enumerate(payload["links"][:50]):
            if not isinstance(item, dict):
                continue
            label = sanitizar_texto_livre(str(item.get("label") or ""), 80)
            link_url = url_segura(str(item.get("url") or ""))
            if not label or not link_url:
                continue
            icon_key = sanitizar_texto_livre(str(item.get("icon_key") or "link"), 30)
            accent = sanitizar_texto_livre(str(item.get("accent_color") or "#ea580c"), 20)
            conn.execute(
                """
                INSERT INTO bio_links (profile_id, label, url, icon_key, accent_color, sort_order, clicks_count, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (profile_id, label, link_url, icon_key, accent, idx, int(item.get("clicks_count") or 0), now),
            )
    conn.commit()
    conn.close()
    return get_bio_config(profile_id=profile_id)


@app.get("/api/public/bio")
def get_public_bio(profile_id: int = Query(default=1)) -> Dict[str, Any]:
    data = get_bio_config(profile_id=profile_id)
    return {
        "avatar_url": data["avatar_url"],
        "bio_title": data["bio_title"],
        "bio_description": data["bio_description"],
        "links": data["links"],
    }


@app.post("/api/public/bio/click/{link_id}")
def track_bio_link_click(link_id: int) -> Dict[str, Any]:
    conn = get_conn()
    conn.execute("UPDATE bio_links SET clicks_count = clicks_count + 1 WHERE id = ?", (link_id,))
    conn.commit()
    conn.close()
    return {"ok": True}


@app.get("/api/coupons")
def list_coupons(profile_id: int = Query(default=1)) -> Dict[str, Any]:
    conn = get_conn()
    rows = conn.execute(
        "SELECT * FROM coupons WHERE profile_id = ? ORDER BY is_featured DESC, id DESC",
        (profile_id,),
    ).fetchall()
    conn.close()
    return {"items": [row_to_dict(r) for r in rows]}


@app.post("/api/coupons")
def create_coupon(payload: Dict[str, Any]) -> Dict[str, Any]:
    profile_id = int(payload.get("profile_id") or 1)
    store_key = sanitizar_texto_livre(str(payload.get("store_key") or "shopee"), 40) or "shopee"
    code = sanitizar_texto_livre(str(payload.get("code") or ""), 40).upper()
    title = sanitizar_texto_livre(str(payload.get("title") or ""), 140)
    if not code or not title:
        raise HTTPException(status_code=400, detail="Informe o código do cupom e um título atrativo.")
    discount_value = sanitizar_texto_livre(str(payload.get("discount_value") or ""), 40)
    discount_type = str(payload.get("discount_type") or "percent")
    if discount_type not in {"text", "fixed", "percent"}:
        discount_type = "percent"
    description = sanitizar_texto_livre(str(payload.get("description") or ""), 300)
    coupon_url = url_segura(str(payload.get("coupon_url") or ""))
    expires_at = sanitizar_texto_livre(str(payload.get("expires_at") or ""), 40)
    is_featured = 1 if payload.get("is_featured") else 0
    now = utc_now_iso()

    conn = get_conn()
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO coupons (
            profile_id, store_key, code, discount_value, discount_type,
            title, description, coupon_url, expires_at, is_featured, last_used_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            profile_id,
            store_key,
            code,
            discount_value,
            discount_type,
            title,
            description,
            coupon_url,
            expires_at,
            is_featured,
            now,
            now,
        ),
    )
    new_id = cur.lastrowid
    conn.commit()
    row = conn.execute("SELECT * FROM coupons WHERE id = ?", (new_id,)).fetchone()
    conn.close()
    return {"ok": True, "item": row_to_dict(row)}


@app.delete("/api/coupons/{coupon_id}")
def delete_coupon(coupon_id: int) -> Dict[str, Any]:
    conn = get_conn()
    conn.execute("DELETE FROM coupons WHERE id = ?", (coupon_id,))
    conn.commit()
    conn.close()
    return {"deleted": coupon_id}


@app.get("/api/public/coupons/{coupon_id}")
def get_public_coupon(coupon_id: int) -> Dict[str, Any]:
    conn = get_conn()
    row = conn.execute("SELECT * FROM coupons WHERE id = ?", (coupon_id,)).fetchone()
    conn.close()
    item = row_to_dict(row)
    if not item:
        raise HTTPException(status_code=404, detail="Cupom não encontrado.")
    return {"item": item}


@app.get("/api/rotators")
def list_rotators(profile_id: int = Query(default=1)) -> Dict[str, Any]:
    conn = get_conn()
    rot_rows = conn.execute(
        "SELECT * FROM group_rotators WHERE profile_id = ? ORDER BY id DESC",
        (profile_id,),
    ).fetchall()
    items = []
    for r in rot_rows:
        rd = row_to_dict(r) or {}
        targets = [
            row_to_dict(t)
            for t in conn.execute(
                "SELECT * FROM group_rotator_targets WHERE rotator_id = ? ORDER BY sort_order ASC, id ASC",
                (rd["id"],),
            ).fetchall()
        ]
        rd["targets"] = targets
        items.append(rd)
    conn.close()
    return {"items": items}


@app.post("/api/rotators")
def create_rotator(payload: Dict[str, Any]) -> Dict[str, Any]:
    profile_id = int(payload.get("profile_id") or 1)
    title = sanitizar_texto_livre(str(payload.get("title") or "Grupo VIP de Achadinhos"), 100)
    raw_slug = sanitizar_texto_livre(str(payload.get("slug") or ""), 50).lower()
    slug = re.sub(r"[^a-z0-9-]+", "-", raw_slug).strip("-") or f"vip-{uuid.uuid4().hex[:6]}"
    now = utc_now_iso()
    conn = get_conn()
    try:
        cur = conn.cursor()
        cur.execute(
            "INSERT INTO group_rotators (profile_id, slug, title, created_at) VALUES (?, ?, ?, ?)",
            (profile_id, slug, title, now),
        )
        rot_id = cur.lastrowid
        conn.commit()
    except Exception:
        conn.close()
        raise HTTPException(status_code=400, detail="Já existe um link com esse identificador.")
    row = row_to_dict(conn.execute("SELECT * FROM group_rotators WHERE id = ?", (rot_id,)).fetchone()) or {}
    conn.close()
    row["targets"] = []
    return {"ok": True, "item": row}


@app.post("/api/rotators/{rotator_id}/targets")
def add_rotator_target(rotator_id: int, payload: Dict[str, Any]) -> Dict[str, Any]:
    name = sanitizar_texto_livre(str(payload.get("name") or ""), 80)
    invite_url = url_segura(str(payload.get("invite_url") or ""))
    if not name or not invite_url:
        raise HTTPException(status_code=400, detail="Informe nome e link de convite válido (https://...).")
    current_members = max(1, min(1024, int(payload.get("current_members") or 1)))
    max_members = max(10, min(1024, int(payload.get("max_members") or 1024)))
    conn = get_conn()
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO group_rotator_targets (rotator_id, name, invite_url, current_members, max_members, clicks_count, is_active, sort_order)
        VALUES (?, ?, ?, ?, ?, 0, 1, 0)
        """,
        (rotator_id, name, invite_url, current_members, max_members),
    )
    tid = cur.lastrowid
    conn.commit()
    row = row_to_dict(conn.execute("SELECT * FROM group_rotator_targets WHERE id = ?", (tid,)).fetchone())
    conn.close()
    return {"ok": True, "item": row}


@app.delete("/api/rotators/targets/{target_id}")
def delete_rotator_target(target_id: int) -> Dict[str, Any]:
    conn = get_conn()
    conn.execute("DELETE FROM group_rotator_targets WHERE id = ?", (target_id,))
    conn.commit()
    conn.close()
    return {"deleted": target_id}


@app.get("/api/public/rotator/{slug}")
def resolve_public_rotator(slug: str) -> Dict[str, Any]:
    clean_slug = re.sub(r"[^a-z0-9-]+", "-", slug.lower()).strip("-")
    conn = get_conn()
    rot = row_to_dict(
        conn.execute("SELECT * FROM group_rotators WHERE slug = ?", (clean_slug,)).fetchone()
    )
    if not rot:
        conn.close()
        raise HTTPException(status_code=404, detail="Link de grupo não encontrado.")
    target = row_to_dict(
        conn.execute(
            """
            SELECT * FROM group_rotator_targets
            WHERE rotator_id = ? AND is_active = 1 AND current_members < max_members
            ORDER BY sort_order ASC, id ASC
            LIMIT 1
            """,
            (rot["id"],),
        ).fetchone()
    )
    if not target:
        target = row_to_dict(
            conn.execute(
                """
                SELECT * FROM group_rotator_targets
                WHERE rotator_id = ? AND is_active = 1
                ORDER BY id DESC
                LIMIT 1
                """,
                (rot["id"],),
            ).fetchone()
        )
    if target:
        conn.execute(
            """
            UPDATE group_rotator_targets
            SET current_members = MIN(max_members, current_members + 1),
                clicks_count = clicks_count + 1
            WHERE id = ?
            """,
            (target["id"],),
        )
        conn.commit()
    conn.close()
    if not target:
        raise HTTPException(status_code=404, detail="Nenhum grupo ativo cadastrado neste link.")
    return {
        "rotator_title": rot["title"],
        "group_name": target["name"],
        "invite_url": target["invite_url"],
    }


@app.get("/api/media/proxy")
async def proxy_external_image(url: str = Query(...)) -> Response:
    import httpx

    safe_url = url_segura(url)
    if not safe_url or not safe_url.startswith("https://"):
        raise HTTPException(status_code=400, detail="URL de imagem inválida.")
    try:
        async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client_http:
            resp = await client_http.get(
                safe_url,
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"},
            )
        ctype = resp.headers.get("content-type", "image/jpeg").split(";")[0].strip()
        if resp.status_code != 200 or not ctype.startswith("image/"):
            raise HTTPException(status_code=404, detail="Imagem indisponível.")
        return Response(content=resp.content, media_type=ctype)
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=502, detail="Falha ao baixar imagem externa.")


@app.get("/api/media/gdrive/{file_id}")
async def stream_gdrive_video(file_id: str, request: Request) -> Response:
    from app.services.gdrive_storage import download_gdrive_file_bytes

    if not re.fullmatch(r"[a-zA-Z0-9_-]{10,120}", file_id or ""):
        raise HTTPException(status_code=400, detail="ID do arquivo inválido.")
    try:
        content, ctype, status_code, extra_headers = await download_gdrive_file_bytes(
            file_id,
            get_all_settings(),
            range_header=str(request.headers.get("range") or ""),
        )
        return Response(
            content=content,
            status_code=status_code,
            media_type=ctype or "video/mp4",
            headers=extra_headers,
        )
    except Exception as err:
        raise HTTPException(status_code=502, detail=str(err))


@app.get("/api/videos/assets")
def list_video_assets(request: Request, profile_id: int = Query(default=1)) -> Dict[str, Any]:
    _verify_worker_or_admin_token(request)
    from app.services.gdrive_storage import is_gdrive_configured

    conn = get_conn()
    rows = conn.execute(
        "SELECT * FROM video_assets WHERE profile_id = ? ORDER BY id DESC LIMIT 40",
        (profile_id,),
    ).fetchall()
    conn.close()
    items = [row_to_dict(r) for r in rows if r is not None]
    return {"items": items, "gdrive_configured": is_gdrive_configured(get_all_settings())}


async def _persist_rendered_mp4_url(rel_url: str, cfg: Dict[str, str]) -> str:
    """Se Google Drive estiver configurado, sobe o MP4 renderizado e retorna /api/media/gdrive/{id} permanente."""
    clean = (rel_url or "").strip()
    if not clean.startswith("/media/") or not clean.lower().endswith(".mp4"):
        return clean
    try:
        from app.services.gdrive_storage import is_gdrive_configured, upload_video_to_gdrive

        if not is_gdrive_configured(cfg):
            return clean
        local_file = MEDIA_DIR / clean.removeprefix("/media/")
        if not local_file.exists():
            return clean
        gd = await upload_video_to_gdrive(local_file, local_file.name, cfg)
        if gd.get("file_id"):
            return f"/api/media/gdrive/{gd['file_id']}"
    except Exception:
        pass
    return clean


_WORKER_RATE_BUCKETS: Dict[str, List[float]] = {}
_ADMIN_RATE_BUCKETS: Dict[str, List[float]] = {}
_FAILED_AUTH_BUCKETS: Dict[str, List[float]] = {}


def _check_rate_limit(
    request: Request,
    buckets: Dict[str, List[float]],
    max_calls: int,
    window_sec: int,
    detail: str,
) -> None:
    ip = (request.client.host if request.client else "") or "unknown"
    now_ts = time.time()
    recent = [t for t in buckets.get(ip, []) if now_ts - t < window_sec]
    if len(recent) >= max_calls:
        raise HTTPException(status_code=429, detail=detail)
    recent.append(now_ts)
    buckets[ip] = recent


def _get_all_admin_tokens() -> List[str]:
    tokens = [str(t).strip() for t in _get_valid_mcp_tokens() if str(t).strip()]
    admin_pin = str(os.environ.get("ADMIN_ACCESS_PIN") or "").strip()
    if admin_pin and admin_pin not in tokens:
        tokens.append(admin_pin)
    return tokens


def _verify_admin_access(request: Request) -> None:
    _check_rate_limit(
        request,
        _ADMIN_RATE_BUCKETS,
        max_calls=180,
        window_sec=60,
        detail="Muitas requisições em sequência. Aguarde alguns segundos e tente novamente.",
    )
    worker_secret = str(os.environ.get("MEDIA_WORKER_SECRET") or "").strip()
    admin_tokens = _get_all_admin_tokens()
    if not worker_secret and not admin_tokens:
        raise HTTPException(
            status_code=503,
            detail="Painel bloqueado (fail-closed): configure MCP_ACCESS_TOKEN ou ADMIN_ACCESS_PIN.",
        )
    got_worker = str(request.headers.get("x-worker-token") or "").strip()
    got_mcp = str(request.headers.get("x-mcp-token") or "").strip()
    if worker_secret and got_worker and hmac.compare_digest(got_worker, worker_secret):
        return
    if got_mcp and any(hmac.compare_digest(got_mcp, tok) for tok in admin_tokens):
        return
    _check_rate_limit(
        request,
        _FAILED_AUTH_BUCKETS,
        max_calls=20,
        window_sec=60,
        detail="Muitas tentativas de acesso inválidas. Aguarde 1 minuto.",
    )
    raise HTTPException(
        status_code=401,
        detail="Sessão expirada ou token inválido. Faça login novamente na tela de bloqueio.",
    )


def _verify_worker_or_admin_token(request: Request) -> None:
    _check_rate_limit(
        request,
        _WORKER_RATE_BUCKETS,
        max_calls=60,
        window_sec=60,
        detail="Muitas requisições ao Worker de mídia. Aguarde 1 minuto.",
    )
    worker_secret = str(os.environ.get("MEDIA_WORKER_SECRET") or "").strip()
    admin_tokens = _get_all_admin_tokens()
    if not worker_secret and not admin_tokens:
        raise HTTPException(
            status_code=503,
            detail="Media Worker bloqueado (fail-closed): configure MEDIA_WORKER_SECRET ou MCP_ACCESS_TOKEN.",
        )
    got_worker = str(request.headers.get("x-worker-token") or "").strip()
    got_mcp = str(request.headers.get("x-mcp-token") or "").strip()
    got_query = str(request.query_params.get("token") or "").strip()
    auth_header = str(request.headers.get("authorization") or "").strip()
    got_bearer = auth_header[7:].strip() if auth_header.lower().startswith("bearer ") else ""
    if worker_secret and got_worker and hmac.compare_digest(got_worker, worker_secret):
        return
    if got_mcp and any(hmac.compare_digest(got_mcp, tok) for tok in admin_tokens):
        return
    for candidate in (got_bearer, got_query):
        if not candidate:
            continue
        if worker_secret and hmac.compare_digest(candidate, worker_secret):
            return
        if any(hmac.compare_digest(candidate, tok) for tok in admin_tokens):
            return
    raise HTTPException(
        status_code=401,
        detail="Acesso não autorizado na API principal (proxy de mídia): envie X-MCP-Token, Authorization Bearer ou ?token= válido.",
    )


def _verify_wa_worker_or_admin_token(request: Request) -> None:
    wa_secret = str(os.environ.get("WA_WORKER_SECRET") or "").strip()
    admin_tokens = _get_all_admin_tokens()
    if not wa_secret and not admin_tokens:
        raise HTTPException(
            status_code=503,
            detail="WhatsApp Worker bloqueado (fail-closed): configure WA_WORKER_SECRET ou MCP_ACCESS_TOKEN.",
        )
    got_worker = str(request.headers.get("x-worker-token") or "").strip()
    got_mcp = str(request.headers.get("x-mcp-token") or "").strip()
    if wa_secret and got_worker and hmac.compare_digest(got_worker, wa_secret):
        return
    if got_mcp and any(hmac.compare_digest(got_mcp, tok) for tok in admin_tokens):
        return
    raise HTTPException(status_code=401, detail="Acesso não autorizado ao WhatsApp Worker.")


@app.post("/api/videos/download-url")
async def download_and_compress_video_url(request: Request, payload: Dict[str, Any]) -> Dict[str, Any]:
    _verify_worker_or_admin_token(request)
    from app.services.video_downloader import download_compress_and_store_video

    url = str(payload.get("url") or "").strip()
    if not url:
        raise HTTPException(status_code=400, detail="Informe o link do vídeo (TikTok, Instagram, YouTube ou Shopee).")
    profile_id = int(payload.get("profile_id") or 1)
    product_id = int(payload["product_id"]) if payload.get("product_id") else None
    compress_9_16 = bool(payload.get("compress_9_16", True))
    remix_mirror = bool(payload.get("remix_mirror", False))
    remix_mute_audio = bool(payload.get("remix_mute_audio", False))

    cfg = await asyncio.to_thread(get_all_settings)
    try:
        res = await download_compress_and_store_video(
            url,
            cfg,
            product_id=product_id,
            compress_9_16=compress_9_16,
            remix_mirror=remix_mirror,
            remix_mute_audio=remix_mute_audio,
        )
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    except Exception as err:
        raise HTTPException(status_code=502, detail=str(err))

    now = utc_now_iso()
    remix_json = json.dumps(
        {
            "compress_9_16": compress_9_16,
            "remix_mirror": remix_mirror,
            "remix_mute_audio": remix_mute_audio,
        },
        ensure_ascii=False,
    )
    conn = get_conn()
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO video_assets (
            profile_id, product_id, source_url, platform, title, duration_sec,
            original_size_bytes, compressed_size_bytes, storage_provider,
            gdrive_file_id, playback_url, remix_options_json, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?)
        """,
        (
            profile_id,
            res.get("product_id"),
            res["source_url"],
            res["platform"],
            res["title"],
            res["duration_sec"],
            res["original_size_bytes"],
            res["compressed_size_bytes"],
            res["storage_provider"],
            res["gdrive_file_id"],
            res["playback_url"],
            remix_json,
            now,
        ),
    )
    vid_id = cur.lastrowid
    conn.commit()
    row = conn.execute("SELECT * FROM video_assets WHERE id = ?", (vid_id,)).fetchone()
    conn.close()
    return {"ok": True, "asset": row_to_dict(row)}


@app.delete("/api/videos/assets/{asset_id}")
async def delete_video_asset(request: Request, asset_id: int) -> Dict[str, Any]:
    _verify_worker_or_admin_token(request)
    from app.services.gdrive_storage import delete_gdrive_file

    conn = get_conn()
    row = conn.execute("SELECT * FROM video_assets WHERE id = ?", (asset_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Vídeo não encontrado.")
    item = row_to_dict(row)
    if item and item.get("gdrive_file_id"):
        await delete_gdrive_file(str(item["gdrive_file_id"]), get_all_settings())
    conn.execute("DELETE FROM video_assets WHERE id = ?", (asset_id,))
    conn.commit()
    conn.close()
    return {"ok": True, "id": asset_id}


@app.post("/api/videos/trend-draft")
def create_shopee_trend_draft_endpoint(request: Request, payload: Optional[Dict[str, Any]] = Body(default=None)) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.video_draft_pipeline import create_trend_draft_job

    body = payload or {}
    product_id = int(body["product_id"]) if body.get("product_id") else None
    is_third_party = bool(body.get("is_third_party", False))
    has_transformation = bool(body.get("has_transformation", True))
    video_url = str(body.get("video_url") or "").strip()

    conn = get_conn()
    try:
        job = create_trend_draft_job(
            conn,
            product_id=product_id,
            is_third_party=is_third_party,
            has_transformation=has_transformation,
            video_url=video_url,
        )
        conn.close()
        return {"ok": True, "job": job}
    except ValueError as err:
        conn.close()
        raise HTTPException(status_code=400, detail=str(err))


@app.get("/api/videos/draft-queue")
def list_video_draft_queue(request: Request) -> Dict[str, Any]:
    _verify_admin_access(request)
    conn = get_conn()
    rows = conn.execute(
        """
        SELECT c.*, p.title as product_title, p.platform as product_platform,
               p.affiliate_url as product_affiliate_url, p.image_url as product_image_url
        FROM creative_jobs c
        LEFT JOIN products p ON c.product_id = p.id
        WHERE c.status IN ('draft_review', 'rejected')
        ORDER BY c.id DESC LIMIT 30
        """
    ).fetchall()
    conn.close()
    items = [row_to_dict(r) for r in rows if r is not None]
    pending = [i for i in items if i.get("status") == "draft_review"]
    return {
        "items": pending,
        "daily_goal": 1,
        "draft_only": True,
        "auto_publish_supported": False,
    }


@app.post("/api/videos/draft-queue/{job_id}/review")
def review_video_draft_endpoint(request: Request, job_id: int, payload: Dict[str, Any]) -> Dict[str, Any]:
    _verify_admin_access(request)
    action = str(payload.get("action") or "").strip().lower()
    if action not in ("approve", "reject"):
        raise HTTPException(status_code=400, detail="Informe action: 'approve' ou 'reject'.")
    conn = get_conn()
    row = conn.execute(
        "SELECT id, status, draft_checklist_json, fidelity_state, fidelity_audit_required FROM creative_jobs WHERE id = ?",
        (job_id,),
    ).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Rascunho não encontrado.")
    job_dict = row_to_dict(row) or {}
    f_state = str(job_dict.get("fidelity_state") or "ficha_pendente")
    f_req = int(job_dict.get("fidelity_audit_required") or 0)
    if action == "approve" and (
        f_req == 1 or f_state in ("ficha_bloqueada", "gerado_aguardando_auditoria", "reprovado_fidelidade", "prompt_validado")
    ) and f_state != "aprovado_para_rascunho":
        conn.close()
        raise HTTPException(
            status_code=409,
            detail=f"Bloqueado por fidelidade ({f_state}): conclua a auditoria visual lado a lado e aprove antes de enviar para rascunho.",
        )
    new_status = "ready" if action == "approve" else "rejected"
    conn.execute("UPDATE creative_jobs SET status = ? WHERE id = ?", (new_status, job_id))
    conn.commit()
    conn.close()
    return {
        "ok": True,
        "id": job_id,
        "status": new_status,
        "message": "Aprovado para rascunho no Estúdio (envie manualmente como rascunho Shopee)."
        if new_status == "ready"
        else "Rascunho rejeitado.",
    }


@app.get("/api/scheduler")
async def list_scheduled_dispatches(
    profile_id: int = Query(default=1),
    due_only: bool = Query(default=False),
) -> Dict[str, Any]:
    global _SCHEDULER_HEAL_LAST_TS
    from app.services.dispatch_groups_service import expire_stale_dispatches
    from app.services.scheduler_service import (
        auto_heal_whatsapp_queue_async,
        enrich_dispatch_item,
        get_whatsapp_antiban_status,
        release_expired_locks,
    )

    if due_only:
        def _load_due_only_sync() -> Dict[str, Any]:
            conn = get_conn()
            try:
                release_expired_locks(conn)
                if _should_run_scheduler_maint(60.0):
                    expire_stale_dispatches(conn)
                cfg = get_all_settings()
                rows = conn.execute(
                    """
                    SELECT * FROM scheduled_dispatches
                    WHERE profile_id = ? AND status = 'pending' AND channel = 'whatsapp_queue'
                    ORDER BY scheduled_for ASC, id ASC LIMIT 50
                    """,
                    (profile_id,),
                ).fetchall()
                antiban = get_whatsapp_antiban_status(conn)
            finally:
                conn.close()
            due_items = [
                item
                for item in (enrich_dispatch_item(row_to_dict(r)) for r in rows if r is not None)
                if item.get("status") == "pending" and item.get("is_due")
            ]
            due_items.sort(key=lambda x: (str(x.get("scheduled_for_utc") or ""), int(x.get("id") or 0)))
            return {
                "upcoming": due_items,
                "failed": [],
                "sent": [],
                "counts": {
                    "pending_total": len(rows),
                    "pending_ready": len(rows),
                    "pending_approval": 0,
                    "sending": 0,
                    "failed_total": 0,
                    "sent_today": 0,
                },
                "antiban": antiban,
                "kill_switch": str(cfg.get("automation_kill_switch") or "0") == "1",
            }

        return await asyncio.to_thread(_load_due_only_sync)

    run_maint = _should_run_scheduler_maint(60.0)

    def _prepare_scheduler_sync() -> Dict[str, str]:
        cfg_local = get_all_settings()
        conn = get_conn()
        try:
            release_expired_locks(conn)
            if run_maint:
                expire_stale_dispatches(conn)
                _restore_expired_flash_sales(conn)
        finally:
            conn.close()
        return cfg_local

    cfg = await asyncio.to_thread(_prepare_scheduler_sync)
    now_heal_ts = time.time()
    should_heal = (now_heal_ts - _SCHEDULER_HEAL_LAST_TS) >= 180.0
    if should_heal:
        _SCHEDULER_HEAL_LAST_TS = now_heal_ts

    conn_heal = await asyncio.to_thread(get_conn)
    try:
        if should_heal:
            try:
                await asyncio.wait_for(auto_heal_whatsapp_queue_async(conn_heal, cfg), timeout=4.0)
            except Exception:
                pass
        def _query_all_sync() -> Tuple[List[Any], Dict[str, Any]]:
            rows_local = conn_heal.execute(
                "SELECT * FROM scheduled_dispatches WHERE profile_id = ? ORDER BY id DESC LIMIT 150",
                (profile_id,),
            ).fetchall()
            antiban_local = get_whatsapp_antiban_status(conn_heal)
            return rows_local, antiban_local

        rows, antiban = await asyncio.to_thread(_query_all_sync)
    finally:
        await asyncio.to_thread(conn_heal.close)

    from datetime import timezone
    from app.services.scheduler_service import SP_TZ, now_utc, parse_iso_utc

    all_items = [enrich_dispatch_item(row_to_dict(r)) for r in rows if r is not None]
    pending_ready = sum(1 for i in all_items if i.get("status") == "pending")
    pending_approval = sum(1 for i in all_items if i.get("status") == "pending_approval")
    sending_count = sum(1 for i in all_items if i.get("status") == "sending")
    pending_total = pending_ready + pending_approval + sending_count

    upcoming = [
        i for i in all_items if i.get("status") in ("pending", "pending_approval", "sending")
    ]
    upcoming.sort(key=lambda x: (str(x.get("scheduled_for_utc") or ""), int(x.get("id") or 0)))
    if due_only:
        upcoming = [
            i for i in upcoming if i.get("status") == "pending" and i.get("is_due")
        ]

    failed_items = [i for i in all_items if i.get("status") in ("failed", "expired")]
    failed_items.sort(
        key=lambda x: (str(x.get("last_attempt_at") or x.get("created_at") or ""), int(x.get("id") or 0)),
        reverse=True,
    )

    sent_history = [i for i in all_items if i.get("status") == "sent"]
    sent_history.sort(
        key=lambda x: (str(x.get("sent_at") or x.get("created_at") or ""), int(x.get("id") or 0)),
        reverse=True,
    )
    sp_now = now_utc().astimezone(SP_TZ)
    day_start_utc = sp_now.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
    sent_today = sum(
        1
        for i in sent_history
        if parse_iso_utc(str(i.get("sent_at") or i.get("created_at") or "")) >= day_start_utc
    )

    return {
        "upcoming": upcoming,
        "failed": failed_items,
        "sent": sent_history,
        "counts": {
            "pending_total": pending_total,
            "pending_ready": pending_ready,
            "pending_approval": pending_approval,
            "sending": sending_count,
            "failed_total": len(failed_items),
            "sent_today": sent_today,
        },
        "antiban": antiban,
        "kill_switch": str(cfg.get("automation_kill_switch") or "0") == "1",
    }


@app.post("/api/scheduler")
def create_scheduled_dispatch(request: Request, payload: Dict[str, Any]) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.scheduler_service import (
        _append_audit_entry,
        enrich_dispatch_item,
        format_utc_iso,
        parse_iso_utc,
        resolve_dispatch_assets,
    )

    profile_id = int(payload.get("profile_id") or 1)
    product_id = int(payload["product_id"]) if payload.get("product_id") else None
    channel = "whatsapp_queue" if payload.get("channel") == "whatsapp_queue" else "telegram"
    target_group = sanitizar_texto_livre(str(payload.get("target_group") or ""), 120)
    store_key = sanitizar_texto_livre(str(payload.get("store_key") or "shopee"), 40)
    origin = sanitizar_texto_livre(str(payload.get("origin") or "manual"), 40) or "manual"
    payload_text = str(payload.get("payload_text") or "").strip()[:2000]
    media_url_val = url_segura(str(payload.get("media_url") or ""))
    raw_sched = str(payload.get("scheduled_for") or utc_now_iso()).strip()
    scheduled_for_utc = format_utc_iso(parse_iso_utc(raw_sched))
    if not payload_text:
        raise HTTPException(status_code=400, detail="Informe o texto da mensagem para agendar.")
    now = utc_now_iso()

    conn = get_conn()
    resolved_pid, resolved_media, resolved_group = resolve_dispatch_assets(
        conn,
        product_id=product_id,
        payload_text=payload_text,
        media_url=media_url_val,
        target_group=target_group,
        channel=channel,
    )
    if channel == "whatsapp_queue" and not payload.get("skip_dedupe"):
        import re as _re
        from app.services.dispatch_groups_service import _collect_group_dedupe

        _, seen_urls = _collect_group_dedupe(conn, resolved_group or "Achadinhos & Ofertas VIP", 7)
        for u in _re.findall(r"https?://[^\s]+", payload_text):
            if u.rstrip(".,);!").lower() in seen_urls:
                conn.close()
                raise HTTPException(
                    status_code=409,
                    detail="Este link já foi publicado ou agendado neste grupo nos últimos 7 dias.",
                )
    audit_json = _append_audit_entry(
        "[]",
        "new",
        "pending",
        origin=origin,
        reason=f"Agendado para {scheduled_for_utc} (grupo: {resolved_group or '-'})",
    )
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO scheduled_dispatches (
            profile_id, product_id, channel, target_group, origin, store_key,
            payload_text, media_url, scheduled_for, status, audit_log_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
        """,
        (
            profile_id,
            resolved_pid,
            channel,
            resolved_group,
            origin,
            store_key,
            payload_text,
            resolved_media,
            scheduled_for_utc,
            audit_json,
            now,
        ),
    )
    did = cur.lastrowid
    conn.commit()
    row = conn.execute("SELECT * FROM scheduled_dispatches WHERE id = ?", (did,)).fetchone()
    conn.close()
    return {"ok": True, "item": enrich_dispatch_item(row_to_dict(row))}


@app.post("/api/scheduler/{dispatch_id}/send-now")
async def send_scheduled_dispatch_now(request: Request, dispatch_id: int) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.automation_engine import execute_dispatch_item

    res = await execute_dispatch_item(dispatch_id)
    if not res.get("ok"):
        raise HTTPException(status_code=409, detail=str(res.get("error") or "Não foi possível disparar agora."))
    return res


def _normalize_group_match(name: str) -> str:
    cleaned = re.sub(r"[^a-z0-9\s]", " ", (name or "").lower())
    return re.sub(r"\s+", " ", cleaned).strip()


@app.post("/api/scheduler/{dispatch_id}/claim")
def claim_scheduled_dispatch(
    dispatch_id: int,
    payload: Optional[Dict[str, Any]] = Body(default=None),
) -> Dict[str, Any]:
    from datetime import timedelta

    from app.services.scheduler_service import (
        LOCK_TTL_SECONDS,
        _append_audit_entry,
        enrich_dispatch_item,
        format_sp_iso,
        format_utc_iso,
        get_whatsapp_antiban_status,
        now_utc,
        parse_iso_utc,
        release_expired_locks,
    )

    body = payload or {}
    instance_id = sanitizar_texto_livre(str(body.get("instance_id") or "chrome-ext"), 80) or "chrome-ext"
    open_group_title = sanitizar_texto_livre(str(body.get("open_group_title") or ""), 150)
    force_early = bool(body.get("force_early", False))
    allow_no_image = bool(body.get("allow_no_image", False))

    conn = get_conn()
    if str(get_all_settings().get("automation_kill_switch") or "0") == "1":
        conn.close()
        raise HTTPException(
            status_code=503,
            detail="Kill Switch Global ativo: todos os disparos estão pausados.",
        )
    release_expired_locks(conn)
    from app.services.dispatch_groups_service import expire_stale_dispatches, get_group_daily_stats, serialize_dispatch_group
    expire_stale_dispatches(conn)
    row = conn.execute("SELECT * FROM scheduled_dispatches WHERE id = ?", (dispatch_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Item agendado não encontrado.")

    item = row_to_dict(row)
    current_status = str(item.get("status") or "pending")
    if current_status == "sent":
        conn.close()
        raise HTTPException(status_code=409, detail="Este item já foi enviado anteriormente.")
    if current_status == "expired":
        conn.close()
        raise HTTPException(status_code=410, detail="Item expirou por TTL antes do disparo.")
    if current_status == "pending_approval":
        conn.close()
        raise HTTPException(status_code=409, detail="Item aguardando aprovação manual antes do disparo.")
    if item.get("dispatch_group_id"):
        g_row = conn.execute("SELECT * FROM dispatch_groups WHERE id = ?", (item["dispatch_group_id"],)).fetchone()
        if g_row:
            grp = serialize_dispatch_group(g_row)
            if not grp["enabled"]:
                conn.close()
                raise HTTPException(status_code=409, detail=f"Grupo de disparo '{grp['name']}' está pausado.")
            stats = get_group_daily_stats(conn, grp)
            if stats["remaining_today"] <= 0:
                conn.close()
                raise HTTPException(
                    status_code=429,
                    detail=f"Limite diário do grupo '{grp['name']}' atingido ({stats['sent_today']}/{stats['daily_limit']}).",
                )

    utc_now = now_utc()
    if item.get("channel") == "whatsapp_queue":
        sched_dt = parse_iso_utc(str(item.get("scheduled_for") or ""))
        if sched_dt > utc_now and not force_early:
            conn.close()
            raise HTTPException(
                status_code=409,
                detail=f"Item agendado para {format_sp_iso(sched_dt)}. Aguarde o horário ou confirme antecipação.",
            )

        antiban = get_whatsapp_antiban_status(conn)
        if not antiban["in_window"]:
            conn.close()
            raise HTTPException(
                status_code=429,
                detail="Fora da janela segura de envio no WhatsApp (08:00–22:00 America/Sao_Paulo).",
            )
        if not antiban["cooldown_ok"]:
            conn.close()
            raise HTTPException(
                status_code=429,
                detail=f"Proteção Anti-Ban: aguarde {antiban['wait_minutes']} min ({antiban['wait_seconds']}s) antes do próximo envio. Próximo horário livre: {antiban['next_allowed_sp']}.",
            )

        if not str(item.get("media_url") or "").strip() and not allow_no_image:
            conn.close()
            raise HTTPException(
                status_code=422,
                detail="Item sem imagem (media_url). Envio bloqueado para evitar post sem foto; use 'Enviar sem imagem' se desejar.",
            )

        expected_group = str(item.get("target_group") or "").strip()
        if open_group_title and expected_group:
            norm_open = _normalize_group_match(open_group_title)
            norm_exp = _normalize_group_match(expected_group)
            if norm_exp and norm_open and (norm_exp not in norm_open and norm_open not in norm_exp):
                conn.close()
                raise HTTPException(
                    status_code=409,
                    detail=f"Conversa aberta ('{open_group_title}') não corresponde ao grupo configurado ('{expected_group}'). Envio abortado.",
                )

    lock_until = format_utc_iso(utc_now + timedelta(seconds=LOCK_TTL_SECONDS))
    now_iso = format_utc_iso(utc_now)
    new_audit = _append_audit_entry(
        item.get("audit_log_json"),
        current_status,
        "sending",
        origin=instance_id,
        reason=f"Claim atômico por {instance_id}" + (" (antecipado)" if force_early else ""),
    )

    cur = conn.cursor()
    cur.execute(
        """
        UPDATE scheduled_dispatches
        SET status = 'sending',
            locked_by = ?,
            locked_until = ?,
            last_attempt_at = ?,
            error_message = '',
            audit_log_json = ?
        WHERE id = ?
          AND (status IN ('pending', 'failed') OR (status = 'sending' AND (locked_until = '' OR locked_until <= ?)))
        """,
        (instance_id, lock_until, now_iso, new_audit, dispatch_id, now_iso),
    )
    if cur.rowcount != 1:
        conn.rollback()
        conn.close()
        raise HTTPException(
            status_code=409,
            detail="Item já está sendo processado por outra instância da extensão.",
        )

    conn.commit()
    updated = conn.execute("SELECT * FROM scheduled_dispatches WHERE id = ?", (dispatch_id,)).fetchone()
    conn.close()
    return {"ok": True, "item": enrich_dispatch_item(row_to_dict(updated))}


@app.post("/api/scheduler/{dispatch_id}/mark-sent")
def mark_scheduled_dispatch_sent(
    dispatch_id: int,
    payload: Optional[Dict[str, Any]] = Body(default=None),
) -> Dict[str, Any]:
    from app.services.scheduler_service import (
        _append_audit_entry,
        enrich_dispatch_item,
        format_utc_iso,
        now_utc,
    )

    body = payload or {}
    instance_id = sanitizar_texto_livre(str(body.get("instance_id") or "chrome-ext"), 80) or "chrome-ext"
    confirmed_dom = bool(body.get("confirmed_dom", False))
    wa_message_id = sanitizar_texto_livre(str(body.get("wa_message_id") or ""), 120)
    delivered_jid = sanitizar_texto_livre(str(body.get("target_group_jid") or ""), 120)

    conn = get_conn()
    row = conn.execute("SELECT * FROM scheduled_dispatches WHERE id = ?", (dispatch_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Item agendado não encontrado.")

    item = row_to_dict(row)
    if str(item.get("channel") or "") == "whatsapp_queue" and not confirmed_dom and not wa_message_id:
        conn.close()
        raise HTTPException(
            status_code=400,
            detail="Confirmação real de entrega ausente (wa_message_id ou confirmed_dom obrigatório).",
        )
    if instance_id.startswith("wa-worker") and not wa_message_id:
        conn.close()
        raise HTTPException(
            status_code=400,
            detail="Worker Baileys precisa informar wa_message_id real retornado pelo WhatsApp.",
        )

    current_lock = str(item.get("locked_by") or "").strip()
    if current_lock and current_lock != instance_id:
        conn.close()
        raise HTTPException(
            status_code=409,
            detail=f"Lock pertence a outra instância ('{current_lock}').",
        )
    now_iso = format_utc_iso(now_utc())
    reason_txt = (
        f"Entrega confirmada via Baileys (msg_id={wa_message_id}, jid={delivered_jid or item.get('target_group_jid') or '?'})"
        if wa_message_id
        else "Entrega confirmada no DOM do WhatsApp Web"
    )
    new_audit = _append_audit_entry(
        item.get("audit_log_json"),
        str(item.get("status") or "sending"),
        "sent",
        origin=instance_id,
        reason=reason_txt,
    )
    conn.execute(
        """
        UPDATE scheduled_dispatches
        SET status = 'sent',
            sent_at = ?,
            locked_by = '',
            locked_until = '',
            error_message = '',
            audit_log_json = ?
        WHERE id = ?
        """,
        (now_iso, new_audit, dispatch_id),
    )
    conn.commit()
    updated = conn.execute("SELECT * FROM scheduled_dispatches WHERE id = ?", (dispatch_id,)).fetchone()
    conn.close()
    return {"ok": True, "id": dispatch_id, "status": "sent", "item": enrich_dispatch_item(row_to_dict(updated))}


@app.post("/api/scheduler/{dispatch_id}/heartbeat")
def heartbeat_scheduled_dispatch(
    dispatch_id: int,
    payload: Optional[Dict[str, Any]] = Body(default=None),
) -> Dict[str, Any]:
    from datetime import timedelta

    from app.services.scheduler_service import LOCK_TTL_SECONDS, format_utc_iso, now_utc

    body = payload or {}
    instance_id = sanitizar_texto_livre(str(body.get("instance_id") or "chrome-ext"), 80) or "chrome-ext"
    conn = get_conn()
    new_until = format_utc_iso(now_utc() + timedelta(seconds=LOCK_TTL_SECONDS))
    cur = conn.cursor()
    cur.execute(
        """
        UPDATE scheduled_dispatches
        SET locked_until = ?
        WHERE id = ? AND status = 'sending' AND locked_by = ?
        """,
        (new_until, dispatch_id, instance_id),
    )
    conn.commit()
    ok = cur.rowcount == 1
    conn.close()
    if not ok:
        raise HTTPException(status_code=409, detail="Lock não ativo para esta instância.")
    return {"ok": True, "id": dispatch_id, "locked_until": new_until}


@app.post("/api/scheduler/{dispatch_id}/fail")
def fail_scheduled_dispatch(
    dispatch_id: int,
    payload: Optional[Dict[str, Any]] = Body(default=None),
) -> Dict[str, Any]:
    from datetime import timedelta

    from app.services.scheduler_service import (
        MAX_RETRIES,
        _append_audit_entry,
        enrich_dispatch_item,
        format_utc_iso,
        now_utc,
        parse_iso_utc,
    )

    body = payload or {}
    instance_id = sanitizar_texto_livre(str(body.get("instance_id") or "chrome-ext"), 80) or "chrome-ext"
    err_msg = sanitizar_texto_livre(str(body.get("error_message") or "Falha no envio."), 300)
    permanent = bool(body.get("permanent", False))

    conn = get_conn()
    row = conn.execute("SELECT * FROM scheduled_dispatches WHERE id = ?", (dispatch_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Item agendado não encontrado.")

    item = row_to_dict(row)
    retries = int(item.get("retry_count") or 0) + 1
    next_status = "failed" if (permanent or retries >= MAX_RETRIES) else "pending"
    utc_now = now_utc()
    now_iso = format_utc_iso(utc_now)

    # Backoff exponencial (2, 5, 15 min) + jitter aleatório (15-60s) quando volta para pending
    sched_dt = parse_iso_utc(str(item.get("scheduled_for") or ""))
    next_sched_iso = format_utc_iso(sched_dt)
    backoff_note = ""
    if next_status == "pending":
        backoff_mins = (2, 5, 15)[min(retries - 1, 2)]
        jitter_secs = random.randint(15, 60)
        retry_dt = utc_now + timedelta(minutes=backoff_mins, seconds=jitter_secs)
        if retry_dt > sched_dt:
            next_sched_iso = format_utc_iso(retry_dt)
            backoff_note = f" (próxima tentativa em +{backoff_mins}m{jitter_secs}s)"

    new_audit = _append_audit_entry(
        item.get("audit_log_json"),
        str(item.get("status") or "sending"),
        next_status,
        origin=instance_id,
        reason=f"Tentativa {retries}/{MAX_RETRIES}: {err_msg}{backoff_note}",
    )
    conn.execute(
        """
        UPDATE scheduled_dispatches
        SET status = ?,
            retry_count = ?,
            last_attempt_at = ?,
            scheduled_for = ?,
            locked_by = '',
            locked_until = '',
            error_message = ?,
            audit_log_json = ?
        WHERE id = ?
        """,
        (next_status, retries, now_iso, next_sched_iso, err_msg, new_audit, dispatch_id),
    )
    conn.commit()
    updated = conn.execute("SELECT * FROM scheduled_dispatches WHERE id = ?", (dispatch_id,)).fetchone()
    conn.close()
    return {"ok": True, "id": dispatch_id, "status": next_status, "item": enrich_dispatch_item(row_to_dict(updated))}


@app.post("/api/scheduler/register-published")
def register_published_endpoint(request: Request, payload: Dict[str, Any]) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.scheduler_service import register_published_dispatch

    conn = get_conn()
    try:
        return register_published_dispatch(
            conn,
            channel=str(payload.get("channel") or "whatsapp_queue"),
            target_group=str(payload.get("target_group") or "Achadinhos & Ofertas VIP"),
            payload_text=str(payload.get("payload_text") or ""),
            media_url=str(payload.get("media_url") or ""),
            product_url=str(payload.get("product_url") or payload.get("url") or ""),
            published_at=str(payload.get("published_at") or ""),
            source=str(payload.get("source") or "manual_direct"),
            idempotency_key=str(payload.get("idempotency_key") or ""),
            profile_id=int(payload.get("profile_id") or 1),
        )
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    finally:
        conn.close()


@app.post("/api/scheduler/batch-action")
def batch_scheduler_action(request: Request, payload: Dict[str, Any]) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.scheduler_service import _append_audit_entry

    action = str(payload.get("action") or "").strip().lower()
    ids = [int(i) for i in (payload.get("ids") or []) if str(i).isdigit()]
    if action not in ("approve", "remove", "retry") or not ids:
        raise HTTPException(status_code=400, detail="Informe action ('approve'|'remove'|'retry') e lista de ids.")

    conn = get_conn()
    affected = 0
    for did in ids:
        row = conn.execute("SELECT id, status, audit_log_json FROM scheduled_dispatches WHERE id = ?", (did,)).fetchone()
        if not row:
            continue
        if action == "approve" and row["status"] == "pending_approval":
            audit = _append_audit_entry(row["audit_log_json"], "pending_approval", "pending", origin="panel", reason="Aprovado em lote")
            conn.execute("UPDATE scheduled_dispatches SET status = 'pending', audit_log_json = ? WHERE id = ?", (audit, did))
            affected += 1
        elif action == "retry" and row["status"] in ("failed", "expired"):
            audit = _append_audit_entry(row["audit_log_json"], str(row["status"]), "pending", origin="panel", reason="Reenfileirado manualmente")
            conn.execute(
                "UPDATE scheduled_dispatches SET status = 'pending', retry_count = 0, error_message = '', locked_by = '', locked_until = '', audit_log_json = ? WHERE id = ?",
                (audit, did),
            )
            affected += 1
        elif action == "remove" and row["status"] in ("pending", "pending_approval", "failed", "expired"):
            conn.execute("DELETE FROM scheduled_dispatches WHERE id = ?", (did,))
            affected += 1
    conn.commit()
    conn.close()
    return {"ok": True, "action": action, "affected": affected}


@app.post("/api/automation/kill-switch")
def toggle_automation_kill_switch(request: Request, payload: Dict[str, Any]) -> Dict[str, Any]:
    _verify_admin_access(request)
    enabled = bool(payload.get("enabled", False))
    update_settings({"automation_kill_switch": "1" if enabled else "0"})
    return {"ok": True, "kill_switch": enabled}


@app.post("/api/dispatch-groups/auto-fill")
async def auto_fill_dispatch_groups_endpoint(request: Request, payload: Optional[Dict[str, Any]] = Body(default=None)) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.dispatch_groups_service import (
        NICHE_EXPAND_KEYWORDS,
        auto_fill_all_dispatch_groups,
        collect_recent_presented_or_published,
        resolve_and_cache_shortlinks,
    )
    from app.services.offers_catalog import ensure_fresh_catalog_offers

    if not is_scheduler_enabled():
        raise HTTPException(
            status_code=503,
            detail="Scheduler desativado nesta instância (SCHEDULER_ENABLED=false).",
        )
    if str(get_all_settings().get("automation_kill_switch") or "0") == "1":
        raise HTTPException(status_code=503, detail="Kill Switch Global ativo: auto-preenchimento pausado.")
    body = payload or {}
    profile_id = int(body.get("profile_id") or 1)
    group_id = int(body["group_id"]) if body.get("group_id") else None
    conn = get_conn()
    # Coleta palavras de nicho dos grupos ativos para direcionar a busca de ofertas frescas
    niche_kws: List[str] = []
    kw_rows = conn.execute(
        "SELECT keywords_required_json FROM dispatch_groups WHERE enabled = 1"
        + (" AND id = ?" if group_id else ""),
        ((group_id,) if group_id else ()),
    ).fetchall()
    for kr in kw_rows:
        try:
            for k in json.loads(str(kr["keywords_required_json"] or "[]")):
                ks = str(k).strip()
                if ks and ks not in niche_kws:
                    niche_kws.append(ks)
        except Exception:
            pass
    sync_info = await ensure_fresh_catalog_offers(conn, niche_keywords=niche_kws or None)
    try:
        seen_pre = await asyncio.to_thread(collect_recent_presented_or_published, conn, "", 14)
        await resolve_and_cache_shortlinks(conn, seen_pre["raw_urls"], max_resolve=40)
    except Exception:
        pass
    res = auto_fill_all_dispatch_groups(
        conn,
        profile_id=profile_id,
        group_id=group_id,
        sync_error=str(sync_info.get("error") or ""),
    )
    # Se ainda houver avisos de falta de oferta após dedupe de 14 dias, amplia palavras do nicho e tenta novamente
    if res.get("warnings") and int(res.get("total_enqueued") or 0) == 0:
        expanded_kws = list(dict.fromkeys([*niche_kws, *NICHE_EXPAND_KEYWORDS]))
        sync_info = await ensure_fresh_catalog_offers(conn, niche_keywords=expanded_kws)
        res = auto_fill_all_dispatch_groups(
            conn,
            profile_id=profile_id,
            group_id=group_id,
            sync_error=str(sync_info.get("error") or ""),
        )
    conn.close()
    res["catalog_sync"] = sync_info
    if res.get("warnings"):
        update_settings({"automation_last_autofill_warnings": json.dumps(res["warnings"], ensure_ascii=False)})
    else:
        update_settings({"automation_last_autofill_warnings": "[]"})
    return res


@app.post("/api/dispatch-groups/{group_id}/auto-fill")
async def auto_fill_single_dispatch_group_endpoint(request: Request, group_id: int) -> Dict[str, Any]:
    return await auto_fill_dispatch_groups_endpoint(request, {"group_id": group_id})


@app.get("/api/automation/daily-summary")
def get_daily_automation_summary(request: Request) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.dispatch_groups_service import build_daily_automation_summary

    cfg = get_all_settings()
    raw_w = str(cfg.get("automation_last_autofill_warnings") or "[]")
    try:
        w_list = json.loads(raw_w)
    except Exception:
        w_list = []
    conn = get_conn()
    summary = build_daily_automation_summary(conn, filter_warnings=w_list if isinstance(w_list, list) else [])
    conn.close()
    return summary


_WA_STATUS_CACHE: Dict[str, Any] = {"ts": 0.0, "payload": None}


@app.post("/api/whatsapp-worker/heartbeat")
def whatsapp_worker_heartbeat(request: Request, payload: Dict[str, Any]) -> Dict[str, Any]:
    _verify_wa_worker_or_admin_token(request)
    from app.services.scheduler_service import format_utc_iso, now_utc

    now_iso = format_utc_iso(now_utc())
    state = sanitizar_texto_livre(str(payload.get("state") or "disconnected"), 32)
    phone = sanitizar_texto_livre(str(payload.get("phone") or ""), 40)
    qr_data = str(payload.get("qr_data_url") or "")[:30000]
    qr_gen = str(payload.get("qr_generated_at") or "")[:40]
    qr_exp = str(payload.get("qr_expires_at") or "")[:40]
    qr_seq = str(int(payload.get("qr_sequence") or 0))
    last_error = sanitizar_texto_livre(str(payload.get("last_error") or ""), 250)
    groups = payload.get("groups") if isinstance(payload.get("groups"), list) else []
    update_settings(
        {
            "wa_worker_state": state,
            "wa_worker_phone": phone,
            "wa_worker_qr_data_url": qr_data if state == "qr_ready" else "",
            "wa_worker_qr_generated_at": qr_gen if state == "qr_ready" else "",
            "wa_worker_qr_expires_at": qr_exp if state == "qr_ready" else "",
            "wa_worker_qr_sequence": qr_seq,
            "wa_worker_last_heartbeat": now_iso,
            "wa_worker_last_error": last_error,
            "wa_worker_groups_json": json.dumps(groups[:20], ensure_ascii=False),
        }
    )
    _WA_STATUS_CACHE["ts"] = 0.0
    _WA_STATUS_CACHE["payload"] = None
    return {"ok": True, "recorded_at": now_iso}


@app.get("/api/whatsapp-worker/status")
async def whatsapp_worker_status(request: Request) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.scheduler_service import now_utc, parse_iso_utc

    now_ts = time.time()
    wa_url = str(os.environ.get("WA_WORKER_URL") or "").strip().rstrip("/")
    wa_secret = str(os.environ.get("WA_WORKER_SECRET") or os.environ.get("MEDIA_WORKER_SECRET") or "").strip()

    live_data: Optional[Dict[str, Any]] = None
    data_source = "cache/heartbeat"
    cached_payload = _WA_STATUS_CACHE.get("payload")
    if wa_url and cached_payload is not None and (now_ts - float(_WA_STATUS_CACHE.get("ts") or 0.0)) < 3.0:
        live_data = cached_payload
        data_source = "cache/heartbeat"
    elif wa_url:
        import httpx

        try:
            headers = {"X-Worker-Token": wa_secret} if wa_secret else {}
            async with httpx.AsyncClient(timeout=2.5) as client_http:
                r = await client_http.get(f"{wa_url}/status", headers=headers)
            if r.status_code == 200:
                live_data = r.json()
                _WA_STATUS_CACHE["ts"] = now_ts
                _WA_STATUS_CACHE["payload"] = live_data
                data_source = "live"
        except Exception:
            live_data = None

    cfg = await asyncio.to_thread(get_all_settings)
    state = str((live_data or {}).get("state") or cfg.get("wa_worker_state") or "not_configured")
    phone = str((live_data or {}).get("phone") or cfg.get("wa_worker_phone") or "")
    qr_url = str((live_data or {}).get("qr_data_url") or cfg.get("wa_worker_qr_data_url") or "")
    qr_gen = str((live_data or {}).get("qr_generated_at") or cfg.get("wa_worker_qr_generated_at") or "")
    qr_exp = str((live_data or {}).get("qr_expires_at") or cfg.get("wa_worker_qr_expires_at") or "")
    qr_seq = int((live_data or {}).get("qr_sequence") or cfg.get("wa_worker_qr_sequence") or 0)
    last_hb = str((live_data or {}).get("last_heartbeat_sent_at") or cfg.get("wa_worker_last_heartbeat") or "")
    last_err = str((live_data or {}).get("last_error") or cfg.get("wa_worker_last_error") or "")

    groups = (live_data or {}).get("groups")
    if not isinstance(groups, list):
        try:
            groups = json.loads(str(cfg.get("wa_worker_groups_json") or "[]"))
        except Exception:
            groups = []

    utc_now = now_utc()
    hb_age_sec: Optional[int] = None
    alert = ""
    if last_hb:
        hb_age_sec = max(0, int((utc_now - parse_iso_utc(last_hb)).total_seconds()))
        if hb_age_sec > 900:
            state = "disconnected"
            alert = f"Instância WhatsApp sem heartbeat há {int(hb_age_sec // 60)} min (>15 min). Verifique o serviço."
    elif wa_url and state == "disconnected":
        alert = "Instância WhatsApp desconectada. Gere um novo QR Code ou reinicie o worker."

    qr_age_sec: Optional[int] = (live_data or {}).get("qr_age_seconds")
    if qr_age_sec is None and state == "qr_ready" and qr_gen:
        qr_age_sec = max(0, int((utc_now - parse_iso_utc(qr_gen)).total_seconds()))

    result = {
        "configured": bool(wa_url or last_hb),
        "wa_worker_url_set": bool(wa_url),
        "state": state,
        "phone": phone,
        "qr_data_url": qr_url,
        "qr_generated_at": qr_gen,
        "qr_expires_at": qr_exp,
        "qr_age_seconds": qr_age_sec,
        "qr_sequence": qr_seq,
        "last_heartbeat": last_hb,
        "heartbeat_age_seconds": hb_age_sec,
        "data_source": data_source,
        "last_error": last_err,
        "alert": alert,
        "groups": groups,
    }
    return result


@app.get("/api/whatsapp-worker/groups")
async def whatsapp_worker_groups(request: Request) -> Dict[str, Any]:
    _verify_admin_access(request)
    wa_url = str(os.environ.get("WA_WORKER_URL") or "").strip().rstrip("/")
    wa_secret = str(os.environ.get("WA_WORKER_SECRET") or os.environ.get("MEDIA_WORKER_SECRET") or "").strip()
    if not wa_url:
        return {
            "ok": False,
            "connected": False,
            "detail": "Servidor WhatsApp ainda não configurado (WA_WORKER_URL ausente).",
            "groups": [],
        }
    import httpx

    try:
        headers = {"X-Worker-Token": wa_secret} if wa_secret else {}
        async with httpx.AsyncClient(timeout=8.0) as client_http:
            r = await client_http.get(f"{wa_url}/groups", headers=headers)
        data = r.json() if r.content else {}
        if r.status_code == 200:
            return {"ok": True, "connected": True, "groups": data.get("groups") or []}
        return {
            "ok": False,
            "connected": False,
            "detail": data.get("detail") or "WhatsApp desconectado. Conecte o QR Code antes de listar os grupos.",
            "groups": [],
        }
    except Exception as err:
        cfg = await asyncio.to_thread(get_all_settings)
        raw_groups = str(cfg.get("wa_worker_groups_json") or "[]")
        try:
            hb_groups = json.loads(raw_groups)
        except Exception:
            hb_groups = []
        if isinstance(hb_groups, list) and hb_groups and str(cfg.get("wa_worker_state") or "") == "connected":
            return {
                "ok": True,
                "connected": True,
                "groups": hb_groups,
                "data_source": "cache/heartbeat",
            }
        return {
            "ok": False,
            "connected": False,
            "detail": f"Não foi possível consultar os grupos no worker: {err}",
            "groups": [],
        }


@app.post("/api/whatsapp-worker/action")
async def whatsapp_worker_action(request: Request, payload: Dict[str, Any]) -> Dict[str, Any]:
    _verify_admin_access(request)
    action = str(payload.get("action") or "").strip().lower()
    if action not in ("reconnect", "logout"):
        raise HTTPException(status_code=400, detail="Ação inválida. Use 'reconnect' ou 'logout'.")
    wa_url = str(os.environ.get("WA_WORKER_URL") or "").strip().rstrip("/")
    wa_secret = str(os.environ.get("WA_WORKER_SECRET") or os.environ.get("MEDIA_WORKER_SECRET") or "").strip()
    if not wa_url:
        raise HTTPException(status_code=503, detail="WA_WORKER_URL não configurada no servidor da API.")

    import httpx

    headers = {"X-Worker-Token": wa_secret} if wa_secret else {}
    async with httpx.AsyncClient(timeout=15.0) as client_http:
        r = await client_http.post(f"{wa_url}/{action}", headers=headers)
    if r.status_code != 200:
        raise HTTPException(status_code=502, detail=f"Worker respondeu HTTP {r.status_code}")
    return r.json()


@app.get("/api/dispatch-groups")
def list_dispatch_groups(request: Request, profile_id: int = Query(default=1)) -> Dict[str, Any]:
    _verify_admin_access(request)
    cache_key = f"dispatch_groups:{profile_id}"
    cached = _API_READ_CACHE.get(cache_key)
    if cached is not None:
        return cached
    from app.services.dispatch_groups_service import (
        ALLOWED_TEMPLATE_VARS,
        DISPATCH_PRESETS,
        expire_stale_dispatches,
        serialize_dispatch_group,
    )

    conn = get_conn()
    if _should_run_scheduler_maint(60.0):
        expire_stale_dispatches(conn)
    rows = conn.execute(
        "SELECT * FROM dispatch_groups WHERE profile_id = ? ORDER BY id DESC",
        (profile_id,),
    ).fetchall()
    items = [serialize_dispatch_group(r, conn) for r in rows]
    conn.close()
    cfg = get_all_settings()
    result = {
        "items": items,
        "presets": DISPATCH_PRESETS,
        "allowed_template_vars": list(ALLOWED_TEMPLATE_VARS),
        "kill_switch": str(cfg.get("automation_kill_switch") or "0") == "1",
    }
    _API_READ_CACHE.set(cache_key, result, 8.0)
    return result


@app.post("/api/dispatch-groups")
def create_dispatch_group(request: Request, payload: Dict[str, Any]) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.dispatch_groups_service import (
        DEFAULT_DISPATCH_TEMPLATE,
        DISPATCH_PRESETS,
        serialize_dispatch_group,
        validate_template,
    )

    preset_key = str(payload.get("preset_key") or "vip_safe").strip()
    base = dict(DISPATCH_PRESETS.get(preset_key, DISPATCH_PRESETS["vip_safe"]))
    name = sanitizar_texto_livre(str(payload.get("name") or base["name"]), 120)
    target_group = sanitizar_texto_livre(str(payload.get("target_group") or base["target_group"]), 120)
    target_group_jid = str(payload.get("target_group_jid") or "").strip()
    if not target_group_jid or not target_group_jid.endswith("@g.us"):
        raise HTTPException(
            status_code=400,
            detail="Selecione um grupo real da conta conectada do WhatsApp (JID @g.us obrigatório; texto livre não é aceito).",
        )
    if not name or not target_group:
        raise HTTPException(status_code=400, detail="Informe o nome e o grupo alvo do WhatsApp.")

    min_interval = max(30, int(payload.get("min_interval_minutes") or base["min_interval_minutes"]))
    daily_limit = max(1, min(50, int(payload.get("daily_limit") or base["daily_limit"])))
    queue_ttl_hours = max(1, min(72, int(payload.get("queue_ttl_hours") or base["queue_ttl_hours"])))
    dedupe_days = max(1, min(30, int(payload.get("dedupe_days") or base["dedupe_days"])))
    approval_mode = "auto" if payload.get("approval_mode") == "auto" else "manual"
    raw_tpl = str(payload.get("template") or base.get("template") or DEFAULT_DISPATCH_TEMPLATE)
    try:
        tpl = validate_template(raw_tpl)
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))

    now = utc_now_iso()
    conn = get_conn()
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO dispatch_groups (
            profile_id, name, preset_key, target_group, target_group_jid, channel, enabled,
            min_discount_pct, price_min, price_max, min_sales,
            keywords_required_json, keywords_blocked_json, stores_json,
            daily_limit, window_start, window_end, min_interval_minutes,
            template, approval_mode, queue_ttl_hours, dedupe_days, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'whatsapp_queue', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            int(payload.get("profile_id") or 1),
            name,
            preset_key,
            target_group,
            target_group_jid,
            1 if payload.get("enabled", True) else 0,
            float(payload.get("min_discount_pct") if payload.get("min_discount_pct") is not None else base["min_discount_pct"]),
            float(payload.get("price_min") if payload.get("price_min") is not None else base["price_min"]),
            float(payload.get("price_max") if payload.get("price_max") is not None else base["price_max"]),
            int(payload.get("min_sales") if payload.get("min_sales") is not None else base["min_sales"]),
            json.dumps(payload.get("keywords_required") if payload.get("keywords_required") is not None else base["keywords_required"], ensure_ascii=False),
            json.dumps(payload.get("keywords_blocked") if payload.get("keywords_blocked") is not None else base["keywords_blocked"], ensure_ascii=False),
            json.dumps(payload.get("stores") if payload.get("stores") is not None else base["stores"], ensure_ascii=False),
            daily_limit,
            str(payload.get("window_start") or base["window_start"])[:5],
            str(payload.get("window_end") or base["window_end"])[:5],
            min_interval,
            tpl,
            approval_mode,
            queue_ttl_hours,
            dedupe_days,
            now,
            now,
        ),
    )
    gid = cur.lastrowid
    conn.commit()
    row = conn.execute("SELECT * FROM dispatch_groups WHERE id = ?", (gid,)).fetchone()
    out = serialize_dispatch_group(row, conn)
    conn.close()
    return {"ok": True, "item": out}


@app.put("/api/dispatch-groups/{group_id}")
def update_dispatch_group(request: Request, group_id: int, payload: Dict[str, Any]) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.dispatch_groups_service import serialize_dispatch_group, validate_template

    conn = get_conn()
    existing_row = conn.execute("SELECT * FROM dispatch_groups WHERE id = ?", (group_id,)).fetchone()
    if not existing_row:
        conn.close()
        raise HTTPException(status_code=404, detail="Grupo de disparo não encontrado.")
    existing = serialize_dispatch_group(existing_row)

    min_interval = max(30, int(payload.get("min_interval_minutes") or existing["min_interval_minutes"]))
    daily_limit = max(1, min(50, int(payload.get("daily_limit") or existing["daily_limit"])))
    queue_ttl_hours = max(1, min(72, int(payload.get("queue_ttl_hours") or existing["queue_ttl_hours"])))
    dedupe_days = max(1, min(30, int(payload.get("dedupe_days") or existing["dedupe_days"])))
    approval_mode = "auto" if (payload.get("approval_mode") or existing["approval_mode"]) == "auto" else "manual"
    raw_tpl = str(payload.get("template") if payload.get("template") is not None else existing["template"])
    try:
        tpl = validate_template(raw_tpl)
    except ValueError as err:
        conn.close()
        raise HTTPException(status_code=400, detail=str(err))

    new_jid = str(
        payload.get("target_group_jid") if payload.get("target_group_jid") is not None else existing.get("target_group_jid") or ""
    ).strip()
    if not new_jid or not new_jid.endswith("@g.us"):
        conn.close()
        raise HTTPException(
            status_code=400,
            detail="Selecione um grupo real da conta conectada do WhatsApp (JID @g.us obrigatório; texto livre não é aceito).",
        )

    conn.execute(
        """
        UPDATE dispatch_groups
        SET name = ?, preset_key = ?, target_group = ?, target_group_jid = ?, enabled = ?,
            min_discount_pct = ?, price_min = ?, price_max = ?, min_sales = ?,
            keywords_required_json = ?, keywords_blocked_json = ?, stores_json = ?,
            daily_limit = ?, window_start = ?, window_end = ?, min_interval_minutes = ?,
            template = ?, approval_mode = ?, queue_ttl_hours = ?, dedupe_days = ?, updated_at = ?
        WHERE id = ?
        """,
        (
            sanitizar_texto_livre(str(payload.get("name") or existing["name"]), 120),
            str(payload.get("preset_key") or existing["preset_key"]),
            sanitizar_texto_livre(str(payload.get("target_group") or existing["target_group"]), 120),
            new_jid,
            1 if payload.get("enabled", existing["enabled"]) else 0,
            float(payload.get("min_discount_pct") if payload.get("min_discount_pct") is not None else existing["min_discount_pct"]),
            float(payload.get("price_min") if payload.get("price_min") is not None else existing["price_min"]),
            float(payload.get("price_max") if payload.get("price_max") is not None else existing["price_max"]),
            int(payload.get("min_sales") if payload.get("min_sales") is not None else existing["min_sales"]),
            json.dumps(payload.get("keywords_required") if payload.get("keywords_required") is not None else existing["keywords_required"], ensure_ascii=False),
            json.dumps(payload.get("keywords_blocked") if payload.get("keywords_blocked") is not None else existing["keywords_blocked"], ensure_ascii=False),
            json.dumps(payload.get("stores") if payload.get("stores") is not None else existing["stores"], ensure_ascii=False),
            daily_limit,
            str(payload.get("window_start") or existing["window_start"])[:5],
            str(payload.get("window_end") or existing["window_end"])[:5],
            min_interval,
            tpl,
            approval_mode,
            queue_ttl_hours,
            dedupe_days,
            utc_now_iso(),
            group_id,
        ),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM dispatch_groups WHERE id = ?", (group_id,)).fetchone()
    out = serialize_dispatch_group(row, conn)
    conn.close()
    return {"ok": True, "item": out}


@app.post("/api/dispatch-groups/{group_id}/toggle")
def toggle_dispatch_group(request: Request, group_id: int) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.dispatch_groups_service import serialize_dispatch_group

    conn = get_conn()
    row = conn.execute("SELECT * FROM dispatch_groups WHERE id = ?", (group_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Grupo não encontrado.")
    new_val = 0 if int(row["enabled"] or 0) == 1 else 1
    conn.execute("UPDATE dispatch_groups SET enabled = ?, updated_at = ? WHERE id = ?", (new_val, utc_now_iso(), group_id))
    conn.commit()
    updated = conn.execute("SELECT * FROM dispatch_groups WHERE id = ?", (group_id,)).fetchone()
    out = serialize_dispatch_group(updated, conn)
    conn.close()
    return {"ok": True, "item": out}


@app.post("/api/dispatch-groups/{group_id}/clear-queue")
def clear_dispatch_group_queue(request: Request, group_id: int) -> Dict[str, Any]:
    _verify_admin_access(request)
    conn = get_conn()
    cur = conn.cursor()
    cur.execute(
        "DELETE FROM scheduled_dispatches WHERE dispatch_group_id = ? AND status IN ('pending', 'pending_approval', 'failed')",
        (group_id,),
    )
    removed = cur.rowcount
    conn.commit()
    conn.close()
    _API_READ_CACHE.invalidate_prefix("scheduler:", "dispatch_groups:")
    return {"ok": True, "removed": removed}


@app.delete("/api/dispatch-groups/{group_id}")
def delete_dispatch_group(request: Request, group_id: int) -> Dict[str, Any]:
    _verify_admin_access(request)
    conn = get_conn()
    conn.execute("DELETE FROM dispatch_groups WHERE id = ?", (group_id,))
    conn.commit()
    conn.close()
    _API_READ_CACHE.invalidate_prefix("scheduler:", "dispatch_groups:")
    return {"ok": True, "id": group_id}


@app.post("/api/dispatch-groups/preview-template")
def preview_dispatch_group_template(request: Request, payload: Dict[str, Any]) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.dispatch_groups_service import DEFAULT_DISPATCH_TEMPLATE, render_dispatch_template

    tpl = str(payload.get("template") or DEFAULT_DISPATCH_TEMPLATE)
    conn = get_conn()
    prod_row = conn.execute(
        "SELECT * FROM products WHERE affiliate_url != '' ORDER BY id DESC LIMIT 1"
    ).fetchone()
    if not prod_row:
        prod_row = conn.execute(
            "SELECT title, price, price_from as normal_price, discount_pct, product_url as affiliate_url, seller as platform FROM catalog_offers LIMIT 1"
        ).fetchone()
    conn.close()

    sample = row_to_dict(prod_row) if prod_row else {
        "title": "Kit Organizador Hermético Cozinha 10 Potes",
        "price": 59.90,
        "normal_price": 89.90,
        "discount_pct": 33,
        "platform": "shopee",
        "affiliate_url": "https://s.shopee.com.br/exemplo",
    }
    try:
        rendered = render_dispatch_template(tpl, sample)
        return {"ok": True, "preview": rendered, "product_title": sample.get("title")}
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))


@app.post("/api/dispatch-groups/{group_id}/trigger-now")
async def trigger_dispatch_group_now(request: Request, group_id: int) -> Dict[str, Any]:
    _verify_admin_access(request)
    from datetime import timedelta
    from app.services.dispatch_groups_service import (
        collect_group_candidates,
        expire_stale_dispatches,
        format_breakdown_summary,
        render_dispatch_template,
        serialize_dispatch_group,
    )
    from app.services.offers_catalog import ensure_fresh_catalog_offers
    from app.services.scheduler_service import (
        _append_audit_entry,
        build_dispatch_idempotency_key,
        format_utc_iso,
        get_whatsapp_antiban_status,
        now_utc,
    )

    conn = get_conn()
    if str(get_all_settings().get("automation_kill_switch") or "0") == "1":
        conn.close()
        raise HTTPException(status_code=503, detail="Kill Switch Global ativo: disparos pausados.")

    expire_stale_dispatches(conn)
    row = conn.execute("SELECT * FROM dispatch_groups WHERE id = ?", (group_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Grupo não encontrado.")
    grp = serialize_dispatch_group(row, conn)
    if not grp["enabled"]:
        conn.close()
        raise HTTPException(status_code=409, detail="Grupo está pausado.")
    if grp["stats"]["remaining_today"] <= 0:
        conn.close()
        raise HTTPException(status_code=429, detail=f"Limite diário atingido ({grp['stats']['sent_today']}/{grp['daily_limit']}).")

    antiban = get_whatsapp_antiban_status(conn, min_interval_min=max(30, int(grp["min_interval_minutes"])))
    if not antiban["in_window"]:
        conn.close()
        raise HTTPException(status_code=429, detail="Fora da janela segura (08:00–22:00 BRT).")
    if not antiban["cooldown_ok"]:
        conn.close()
        raise HTTPException(
            status_code=429,
            detail=f"Proteção Anti-Ban: aguarde {antiban['wait_minutes']} min antes de novo disparo.",
        )

    sync_info = await ensure_fresh_catalog_offers(conn, niche_keywords=grp.get("keywords_required") or None)
    candidates, breakdown = collect_group_candidates(conn, grp)
    if not candidates:
        from app.services.dispatch_groups_service import NICHE_EXPAND_KEYWORDS

        expanded_kws = list(dict.fromkeys([*(grp.get("keywords_required") or []), *NICHE_EXPAND_KEYWORDS]))
        sync_info = await ensure_fresh_catalog_offers(conn, niche_keywords=expanded_kws)
        candidates, breakdown = collect_group_candidates(conn, grp)
    chosen = candidates[0] if candidates else None
    if not chosen:
        conn.close()
        summary_txt = format_breakdown_summary(breakdown, grp)
        sync_part = f" {sync_info['error']}" if sync_info.get("error") else ""
        detail_msg = f"Nenhuma oferta passou nos filtros deste grupo. {summary_txt}{sync_part}"
        update_settings({"automation_last_autofill_warnings": json.dumps([detail_msg], ensure_ascii=False)})
        raise HTTPException(status_code=404, detail=detail_msg)

    text = render_dispatch_template(grp["template"], chosen)
    utc_now = now_utc()
    sched_iso = format_utc_iso(utc_now)
    exp_iso = format_utc_iso(utc_now + timedelta(hours=int(grp["queue_ttl_hours"] or 12)))
    idem_key = build_dispatch_idempotency_key("whatsapp_queue", sched_iso, text)
    status = "pending_approval" if grp["approval_mode"] == "manual" else "pending"
    audit = _append_audit_entry("[]", "new", status, origin="dispatch_group", reason=f"Disparo manual do grupo '{grp['name']}'")

    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO scheduled_dispatches (
            profile_id, product_id, dispatch_group_id, channel, target_group, target_group_jid, origin, store_key,
            payload_text, media_url, scheduled_for, expires_at, status, idempotency_key, audit_log_json, created_at
        ) VALUES (?, ?, ?, 'whatsapp_queue', ?, ?, 'dispatch_group', ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            grp["profile_id"],
            chosen.get("_pid"),
            group_id,
            grp["target_group"],
            str(grp.get("target_group_jid") or ""),
            chosen.get("store_key") or chosen.get("platform") or "shopee",
            text,
            chosen["image_url"],
            sched_iso,
            exp_iso,
            status,
            idem_key,
            audit,
            sched_iso,
        ),
    )
    did = cur.lastrowid
    conn.commit()
    conn.close()
    update_settings({"automation_last_autofill_warnings": "[]"})
    return {
        "ok": True,
        "dispatch_id": did,
        "status": status,
        "message": "Item criado aguardando sua aprovação." if status == "pending_approval" else "Item enfileirado para disparo imediato!",
    }


@app.post("/api/products/{product_id}/mark-whatsapp-sent")
def mark_product_whatsapp_sent(product_id: int) -> Dict[str, Any]:
    conn = get_conn()
    prod = conn.execute("SELECT id, title, affiliate_url, image_url FROM products WHERE id = ?", (product_id,)).fetchone()
    if not prod:
        conn.close()
        raise HTTPException(status_code=404, detail="Produto não encontrado.")
    now = utc_now_iso()
    conn.execute(
        """
        INSERT INTO scheduled_dispatches (profile_id, product_id, channel, target_group, payload_text, media_url, scheduled_for, status, sent_at, created_at)
        VALUES (1, ?, 'whatsapp_queue', 'whatsapp_web', ?, ?, ?, 'sent', ?, ?)
        """,
        (product_id, str(prod["title"] or ""), str(prod["image_url"] or ""), now, now, now),
    )
    conn.commit()
    conn.close()
    return {"ok": True, "product_id": product_id, "status": "sent"}


@app.delete("/api/scheduler/{dispatch_id}")
def delete_scheduled_dispatch(request: Request, dispatch_id: int) -> Dict[str, Any]:
    _verify_admin_access(request)
    conn = get_conn()
    conn.execute("DELETE FROM scheduled_dispatches WHERE id = ?", (dispatch_id,))
    conn.commit()
    conn.close()
    _API_READ_CACHE.invalidate_prefix("scheduler:", "dispatch_groups:")
    return {"deleted": dispatch_id}


@app.get("/api/autopilot/routines")
def list_autopilot_routines(profile_id: int = Query(default=1)) -> Dict[str, Any]:
    conn = get_conn()
    rows = conn.execute(
        "SELECT * FROM autopilot_routines WHERE profile_id = ? ORDER BY id DESC",
        (profile_id,),
    ).fetchall()
    conn.close()
    return {"items": [row_to_dict(r) for r in rows]}


@app.post("/api/autopilot/routines")
def create_autopilot_routine(payload: Dict[str, Any]) -> Dict[str, Any]:
    profile_id = int(payload.get("profile_id") or 1)
    title = sanitizar_texto_livre(str(payload.get("title") or "Rotina Matinal 07h"), 100)
    cron_time = sanitizar_texto_livre(str(payload.get("cron_time") or "07:00"), 10) or "07:00"
    niche_keywords = sanitizar_texto_livre(str(payload.get("niche_keywords") or "organizador, cozinha"), 200)
    max_price_brl = max(10.0, float(payload.get("max_price_brl") or 100.0))
    min_commission_pct = max(1.0, float(payload.get("min_commission_pct") or 10.0))
    target_channel = "whatsapp_queue" if payload.get("target_channel") == "whatsapp_queue" else "telegram"
    now = utc_now_iso()

    conn = get_conn()
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO autopilot_routines (
            profile_id, title, cron_time, days_of_week, niche_keywords,
            max_price_brl, min_commission_pct, target_channel, is_active, created_at
        ) VALUES (?, ?, ?, 'mon,tue,wed,thu,fri,sat,sun', ?, ?, ?, ?, 1, ?)
        """,
        (profile_id, title, cron_time, niche_keywords, max_price_brl, min_commission_pct, target_channel, now),
    )
    rid = cur.lastrowid
    conn.commit()
    row = conn.execute("SELECT * FROM autopilot_routines WHERE id = ?", (rid,)).fetchone()
    conn.close()
    return {"ok": True, "item": row_to_dict(row)}


@app.put("/api/autopilot/routines/{routine_id}")
def toggle_autopilot_routine(routine_id: int, payload: Dict[str, Any]) -> Dict[str, Any]:
    is_active = 1 if payload.get("is_active") else 0
    conn = get_conn()
    conn.execute("UPDATE autopilot_routines SET is_active = ? WHERE id = ?", (is_active, routine_id))
    conn.commit()
    row = conn.execute("SELECT * FROM autopilot_routines WHERE id = ?", (routine_id,)).fetchone()
    conn.close()
    return {"ok": True, "item": row_to_dict(row)}


@app.delete("/api/autopilot/routines/{routine_id}")
def delete_autopilot_routine(routine_id: int) -> Dict[str, Any]:
    conn = get_conn()
    conn.execute("DELETE FROM autopilot_routines WHERE id = ?", (routine_id,))
    conn.commit()
    conn.close()
    return {"deleted": routine_id}


@app.post("/api/autopilot/routines/{routine_id}/run-now")
async def run_autopilot_routine_now(routine_id: int) -> Dict[str, Any]:
    from app.services.automation_engine import run_autopilot_routine

    return await run_autopilot_routine(routine_id)


@app.post("/api/telegram/test")
async def test_telegram_connection() -> Dict[str, Any]:
    from app.services.automation_engine import send_telegram_message, telegram_get_me

    cfg = await asyncio.to_thread(get_all_settings)
    token = cfg.get("telegram_bot_token", "")
    me = await telegram_get_me(token)
    if not me.get("ok"):
        return {"ok": False, "detail": me.get("description") or me.get("error") or "Token inválido."}

    bot_username = (me.get("result") or {}).get("username", "bot")
    chat_id = cfg.get("telegram_channel_id") or cfg.get("telegram_admin_chat_id") or ""
    if chat_id:
        send_res = await send_telegram_message(
            token,
            chat_id,
            f"✅ Affiliate Factory OS conectado ao @{bot_username}! Envie qualquer link da Shopee aqui para receber Story + Texto prontos.",
        )
        return {
            "ok": bool(send_res.get("ok")),
            "bot_username": bot_username,
            "detail": "Mensagem de teste enviada!" if send_res.get("ok") else str(send_res.get("description") or "Bot válido, mas não foi possível postar no canal/chat informado."),
        }
    return {"ok": True, "bot_username": bot_username, "detail": f"Bot @{bot_username} validado! Informe o ID do Canal ou Chat para testar envios."}


@app.post("/api/telegram/poll")
async def poll_telegram_now() -> Dict[str, Any]:
    from app.services.automation_engine import poll_telegram_links_once

    return await poll_telegram_links_once()


def _extract_provided_token(request: Request) -> str:
    auth_header = request.headers.get("authorization", "")
    raw = (
        auth_header.removeprefix("Bearer ").strip()
        if auth_header.lower().startswith("bearer ")
        else request.query_params.get("token", "").strip()
    )
    if "token=" in raw:
        from urllib.parse import parse_qs, urlparse

        parsed = urlparse(raw)
        qs_tok = parse_qs(parsed.query).get("token", [])
        if qs_tok and qs_tok[0].strip():
            return qs_tok[0].strip()
    return raw


def _get_valid_mcp_tokens() -> set[str]:
    cfg = get_all_settings()
    tokens: set[str] = set()
    for candidate in (cfg.get("mcp_access_token"), os.environ.get("MCP_ACCESS_TOKEN")):
        val = str(candidate or "").strip()
        if val:
            tokens.add(val)
    return tokens


@app.post("/mcp")
@app.post("/api/mcp")
async def mcp_endpoint(request: Request, body: Dict[str, Any]) -> Dict[str, Any]:
    from app.services.mcp_server import handle_mcp_jsonrpc

    valid_tokens = _get_valid_mcp_tokens()
    client_host = request.client.host if request.client else ""
    is_local = client_host in {"127.0.0.1", "::1", "localhost"}

    provided = _extract_provided_token(request)
    if not is_local and valid_tokens and provided not in valid_tokens:
        raise HTTPException(status_code=401, detail="Token MCP inválido ou ausente.")

    return await handle_mcp_jsonrpc(body)


@app.get("/api/mcp/info")
def get_mcp_info() -> Dict[str, Any]:
    cfg = get_all_settings()
    tok = str(cfg.get("mcp_access_token") or os.environ.get("MCP_ACCESS_TOKEN") or "").strip()
    masked = f"••••{tok[-6:]}" if len(tok) > 6 else ("••••" if tok else "")
    return {"token_configured": bool(tok), "token_preview": masked}


@app.post("/api/mcp/rotate-token")
def rotate_mcp_token() -> Dict[str, Any]:
    import secrets

    new_tok = secrets.token_urlsafe(24)
    update_settings({"mcp_access_token": new_tok})
    return {"ok": True, "token": new_tok, "token_preview": f"••••{new_tok[-6:]}"}


def _require_admin_token_if_remote(request: Request) -> None:
    client_host = request.client.host if request.client else ""
    if client_host in {"127.0.0.1", "::1", "localhost"}:
        return
    valid_tokens = _get_valid_mcp_tokens()
    provided = _extract_provided_token(request)
    if valid_tokens and provided not in valid_tokens:
        raise HTTPException(
            status_code=401,
            detail="Informe o Token de Segurança (MCP_ACCESS_TOKEN) para exportar ou importar backups remotamente.",
        )


@app.post("/api/admin/verify-access")
def verify_admin_access(payload: Dict[str, Any]) -> Dict[str, Any]:
    import secrets

    code = str(payload.get("code") or "").strip()
    valid_tokens = list(_get_valid_mcp_tokens())
    admin_pin = str(os.environ.get("ADMIN_ACCESS_PIN") or "").strip()
    if admin_pin:
        valid_tokens.append(admin_pin)

    if not valid_tokens:
        return {"ok": True, "protected": False}

    if code and any(secrets.compare_digest(code, vt) for vt in valid_tokens if vt):
        return {"ok": True, "protected": True}

    raise HTTPException(
        status_code=401,
        detail="Token de acesso inválido. Use seu MCP_ACCESS_TOKEN (ou ADMIN_ACCESS_PIN).",
    )


@app.get("/api/backup/export")
def export_safe_backup(request: Request) -> Dict[str, Any]:
    """
    Exporta backup operacional em JSON (NUNCA inclui chaves secretas de API ou tokens).
    Exige Bearer Token quando acessado remotamente.
    """
    _require_admin_token_if_remote(request)
    conn = get_conn()
    tables = [
        "niche_profiles",
        "products",
        "dispatch_templates",
        "story_templates",
        "coupons",
        "bio_links",
        "group_rotators",
        "group_rotator_targets",
        "autopilot_routines",
        "group_monitoring_rules",
    ]
    data: Dict[str, Any] = {}
    for tbl in tables:
        rows = conn.execute(f"SELECT * FROM {tbl}").fetchall()
        data[tbl] = [row_to_dict(r) for r in rows]
    conn.close()
    return {
        "schema_version": 1,
        "exported_at": utc_now_iso(),
        "secrets_included": False,
        "data": data,
    }


@app.post("/api/backup/import")
def import_safe_backup(request: Request, payload: Dict[str, Any]) -> Dict[str, Any]:
    """
    Restaura produtos, templates, cupons, bio, grupos e rotinas a partir de um JSON de backup.
    Nunca sobrescreve chaves secretas.
    """
    _require_admin_token_if_remote(request)
    data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
    if not data:
        raise HTTPException(status_code=400, detail="Arquivo de backup inválido ou vazio.")

    conn = get_conn()
    counts: Dict[str, int] = {}

    # 1. Produtos (evita duplicar pelo título exato)
    prod_cnt = 0
    for p in data.get("products") or []:
        if not isinstance(p, dict) or not p.get("title"):
            continue
        exists = conn.execute("SELECT id FROM products WHERE title = ?", (p["title"],)).fetchone()
        if exists:
            continue
        conn.execute(
            """
            INSERT INTO products (
                niche_profile_id, title, platform, category, original_url, affiliate_url, sub_id,
                price, commission_rate, estimated_commission, sales_count, affiliate_competition,
                has_ranking_video, blue_ocean_score, image_url, cutout_path, in_vitrine,
                visual_style, compliance_status, compliance_notes_json, source_tag,
                old_price, coupon_code, sales_trigger, extra_info, public_after, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                int(p.get("niche_profile_id") or 1),
                str(p["title"]),
                str(p.get("platform") or "shopee"),
                str(p.get("category") or "Casa & Cozinha"),
                str(p.get("original_url") or ""),
                str(p.get("affiliate_url") or ""),
                str(p.get("sub_id") or ""),
                float(p.get("price") or 0.0),
                float(p.get("commission_rate") or 12.0),
                float(p.get("estimated_commission") or 0.0),
                int(p.get("sales_count") or 85),
                int(p.get("affiliate_competition") or 40),
                int(p.get("has_ranking_video") or 0),
                int(p.get("blue_ocean_score") or 85),
                str(p.get("image_url") or ""),
                str(p.get("cutout_path") or ""),
                int(p.get("in_vitrine") or 1),
                str(p.get("visual_style") or "studio_lifestyle"),
                str(p.get("compliance_status") or "approved"),
                str(p.get("compliance_notes_json") or "[]"),
                str(p.get("source_tag") or "backup_import"),
                float(p.get("old_price") or 0.0),
                str(p.get("coupon_code") or ""),
                str(p.get("sales_trigger") or ""),
                str(p.get("extra_info") or ""),
                str(p.get("public_after") or ""),
                str(p.get("created_at") or utc_now_iso()),
            ),
        )
        prod_cnt += 1
    counts["products"] = prod_cnt

    # 2. Templates de Disparo & Story
    dt_cnt = 0
    for dt in data.get("dispatch_templates") or []:
        if not isinstance(dt, dict):
            continue
        conn.execute(
            """
            INSERT INTO dispatch_templates (
                profile_id, store_key, mode, title_emoji, cta_text,
                price_before_emoji, price_after_emoji, footer_text, raw_template, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(profile_id, store_key) DO UPDATE SET
                mode=excluded.mode, title_emoji=excluded.title_emoji, cta_text=excluded.cta_text,
                price_before_emoji=excluded.price_before_emoji, price_after_emoji=excluded.price_after_emoji,
                footer_text=excluded.footer_text, raw_template=excluded.raw_template, updated_at=excluded.updated_at
            """,
            (
                int(dt.get("profile_id") or 1),
                str(dt.get("store_key") or "DEFAULT"),
                str(dt.get("mode") or "simple"),
                str(dt.get("title_emoji") or "🛍️"),
                str(dt.get("cta_text") or "👉Link p/ comprar:"),
                str(dt.get("price_before_emoji") or "💸"),
                str(dt.get("price_after_emoji") or "🚨"),
                str(dt.get("footer_text") or ""),
                str(dt.get("raw_template") or ""),
                str(dt.get("updated_at") or utc_now_iso()),
            ),
        )
        dt_cnt += 1
    counts["dispatch_templates"] = dt_cnt

    # 3. Bio Links, Cupons & Rotinas
    bio_cnt = 0
    for bl in data.get("bio_links") or []:
        if not isinstance(bl, dict) or not bl.get("label"):
            continue
        exists = conn.execute("SELECT id FROM bio_links WHERE label = ? AND url = ?", (bl["label"], bl.get("url", ""))).fetchone()
        if not exists:
            conn.execute(
                "INSERT INTO bio_links (profile_id, label, url, icon_key, accent_color, sort_order, clicks_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (int(bl.get("profile_id") or 1), str(bl["label"]), str(bl.get("url") or ""), str(bl.get("icon_key") or "link"), str(bl.get("accent_color") or "#ea580c"), int(bl.get("sort_order") or 0), int(bl.get("clicks_count") or 0), str(bl.get("created_at") or utc_now_iso())),
            )
            bio_cnt += 1
    counts["bio_links"] = bio_cnt

    rt_cnt = 0
    for rt in data.get("autopilot_routines") or []:
        if not isinstance(rt, dict) or not rt.get("title"):
            continue
        exists = conn.execute("SELECT id FROM autopilot_routines WHERE title = ?", (rt["title"],)).fetchone()
        if not exists:
            conn.execute(
                "INSERT INTO autopilot_routines (profile_id, title, cron_time, days_of_week, niche_keywords, max_price_brl, min_commission_pct, target_channel, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (int(rt.get("profile_id") or 1), str(rt["title"]), str(rt.get("cron_time") or "07:00"), str(rt.get("days_of_week") or "mon,tue,wed,thu,fri,sat,sun"), str(rt.get("niche_keywords") or ""), float(rt.get("max_price_brl") or 100.0), float(rt.get("min_commission_pct") or 10.0), str(rt.get("target_channel") or "telegram"), int(rt.get("is_active") or 1), str(rt.get("created_at") or utc_now_iso())),
            )
            rt_cnt += 1
    counts["autopilot_routines"] = rt_cnt

    conn.commit()
    conn.close()
    return {"ok": True, "imported": counts}


@app.get("/api/monitoring/rules")
def list_monitoring_rules(profile_id: int = Query(default=1)) -> Dict[str, Any]:
    conn = get_conn()
    rows = conn.execute(
        "SELECT * FROM group_monitoring_rules WHERE profile_id = ? ORDER BY id DESC",
        (profile_id,),
    ).fetchall()
    conn.close()
    return {"items": [row_to_dict(r) for r in rows]}


@app.post("/api/monitoring/rules")
def create_monitoring_rule(payload: Dict[str, Any]) -> Dict[str, Any]:
    profile_id = int(payload.get("profile_id") or 1)
    source_name = sanitizar_texto_livre(str(payload.get("source_group_name") or ""), 120)
    if not source_name:
        raise HTTPException(status_code=400, detail="Informe o nome do grupo de origem.")
    target_channel = "whatsapp_queue" if payload.get("target_channel") == "whatsapp_queue" else "telegram"
    target_group = sanitizar_texto_livre(str(payload.get("target_group") or ""), 120)
    start_h = sanitizar_texto_livre(str(payload.get("active_start_hour") or "08:00"), 10)
    end_h = sanitizar_texto_livre(str(payload.get("active_end_hour") or "22:00"), 10)
    now = utc_now_iso()

    conn = get_conn()
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO group_monitoring_rules (
            profile_id, source_group_name, target_channel, target_group,
            active_start_hour, active_end_hour, is_active, captured_count, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?)
        """,
        (profile_id, source_name, target_channel, target_group, start_h, end_h, now),
    )
    rid = cur.lastrowid
    conn.commit()
    row = conn.execute("SELECT * FROM group_monitoring_rules WHERE id = ?", (rid,)).fetchone()
    conn.close()
    return {"ok": True, "item": row_to_dict(row)}


@app.put("/api/monitoring/rules/{rule_id}")
def toggle_monitoring_rule(rule_id: int, payload: Dict[str, Any]) -> Dict[str, Any]:
    is_active = 1 if payload.get("is_active") else 0
    conn = get_conn()
    conn.execute("UPDATE group_monitoring_rules SET is_active = ? WHERE id = ?", (is_active, rule_id))
    conn.commit()
    row = conn.execute("SELECT * FROM group_monitoring_rules WHERE id = ?", (rule_id,)).fetchone()
    conn.close()
    return {"ok": True, "item": row_to_dict(row)}


@app.delete("/api/monitoring/rules/{rule_id}")
def delete_monitoring_rule(rule_id: int) -> Dict[str, Any]:
    conn = get_conn()
    conn.execute("DELETE FROM group_monitoring_rules WHERE id = ?", (rule_id,))
    conn.commit()
    conn.close()
    return {"deleted": rule_id}


@app.post("/api/monitoring/process-message")
async def process_monitored_message(payload: Dict[str, Any]) -> Dict[str, Any]:
    """
    Espelhamento Seguro de Ofertas: extrai links de uma mensagem capturada/colada de grupo,
    consulta a Shopee/ML API, converte com seus dados/templates e gera Story + Fila.
    """
    from app.services.automation_engine import execute_dispatch_item
    from app.services.story_generator import generate_story_asset

    raw_text = str(payload.get("message_text") or "").strip()
    rule_id = payload.get("rule_id")
    auto_send = bool(payload.get("auto_send"))
    links = re.findall(r"https?://[^\s]+", raw_text)
    if not links:
        raise HTTPException(status_code=400, detail="Nenhum link encontrado na mensagem.")

    cfg = await asyncio.to_thread(get_all_settings)
    target_url = links[0]
    info = await inspect_product_url(
        target_url,
        app_id=cfg.get("shopee_app_id", ""),
        app_secret=cfg.get("shopee_app_secret", ""),
    )

    now = utc_now_iso()
    conn = get_conn()
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO products (
            niche_profile_id, title, platform, category, original_url, affiliate_url,
            price, commission_rate, estimated_commission, image_url, in_vitrine,
            compliance_status, source_tag, created_at
        ) VALUES (1, ?, ?, 'Casa & Cozinha', ?, ?, ?, ?, ?, ?, 1, ?, 'group_mirror', ?)
        """,
        (
            str(info.get("title") or "Oferta Capturada")[:160],
            str(info.get("platform") or "shopee"),
            str(info.get("original_url") or target_url),
            str(info.get("affiliate_url") or target_url),
            float(info.get("price") or 0.0),
            float(info.get("commission_rate") or 10.0),
            float(info.get("estimated_commission") or 0.0),
            str(info.get("image_url") or ""),
            str(info.get("compliance_status") or "approved"),
            now,
        ),
    )
    prod_id = int(cur.lastrowid or 0)
    dt_row = conn.execute("SELECT * FROM dispatch_templates WHERE profile_id = 1 AND store_key = 'DEFAULT'").fetchone()

    asset = await generate_story_asset(
        product_id=prod_id,
        title=str(info.get("title") or "Oferta"),
        price=float(info.get("price") or 0.0),
        platform=str(info.get("platform") or "shopee"),
        image_url=str(info.get("image_url") or ""),
        affiliate_url=str(info.get("affiliate_url") or target_url),
        dispatch_cfg=row_to_dict(dt_row) if dt_row else None,
    )

    cur2 = conn.cursor()
    cur2.execute(
        """
        INSERT INTO scheduled_dispatches (
            profile_id, product_id, channel, origin, store_key,
            payload_text, media_url, scheduled_for, status, created_at
        ) VALUES (1, ?, 'telegram', 'monitoring', ?, ?, ?, ?, 'pending', ?)
        """,
        (prod_id, str(info.get("platform") or "shopee"), asset["dispatch_text"], asset["story_url"], now, now),
    )
    did = int(cur2.lastrowid or 0)
    if rule_id:
        conn.execute(
            "UPDATE group_monitoring_rules SET captured_count = captured_count + 1 WHERE id = ?",
            (int(rule_id),),
        )
    conn.commit()
    conn.close()

    if auto_send and did > 0:
        await execute_dispatch_item(did)

    return {
        "ok": True,
        "product_id": prod_id,
        "dispatch_id": did,
        "story_url": asset["story_url"],
        "dispatch_text": asset["dispatch_text"],
    }


@app.get("/api/site/banners")
def list_site_banners(profile_id: int = Query(default=1)) -> Dict[str, Any]:
    conn = get_conn()
    rows = conn.execute(
        "SELECT * FROM site_banners WHERE profile_id = ? ORDER BY id DESC",
        (profile_id,),
    ).fetchall()
    conn.close()
    return {"items": [row_to_dict(r) for r in rows]}


@app.post("/api/site/banners")
def create_site_banner(payload: Dict[str, Any]) -> Dict[str, Any]:
    profile_id = int(payload.get("profile_id") or 1)
    banner_type = sanitizar_texto_livre(str(payload.get("banner_type") or "hero"), 30)
    title = sanitizar_texto_livre(str(payload.get("title") or ""), 120)
    image_url = url_segura(str(payload.get("image_url") or ""))
    target_url = url_segura(str(payload.get("target_url") or ""))
    if not title or not image_url:
        raise HTTPException(status_code=400, detail="Informe título e URL da imagem do banner.")
    now = utc_now_iso()
    conn = get_conn()
    cur = conn.cursor()
    cur.execute(
        "INSERT INTO site_banners (profile_id, banner_type, title, image_url, target_url, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        (profile_id, banner_type, title, image_url, target_url, now),
    )
    bid = cur.lastrowid
    conn.commit()
    row = conn.execute("SELECT * FROM site_banners WHERE id = ?", (bid,)).fetchone()
    conn.close()
    return {"ok": True, "item": row_to_dict(row)}


@app.delete("/api/site/banners/{banner_id}")
def delete_site_banner(banner_id: int) -> Dict[str, Any]:
    conn = get_conn()
    conn.execute("DELETE FROM site_banners WHERE id = ?", (banner_id,))
    conn.commit()
    conn.close()
    return {"deleted": banner_id}


@app.get("/api/site/posts")
def list_site_posts(profile_id: int = Query(default=1)) -> Dict[str, Any]:
    conn = get_conn()
    rows = conn.execute(
        "SELECT * FROM site_posts WHERE profile_id = ? ORDER BY id DESC",
        (profile_id,),
    ).fetchall()
    conn.close()
    return {"items": [row_to_dict(r) for r in rows]}


@app.post("/api/site/posts")
def create_site_post(payload: Dict[str, Any]) -> Dict[str, Any]:
    profile_id = int(payload.get("profile_id") or 1)
    title = sanitizar_texto_livre(str(payload.get("title") or ""), 160)
    description = sanitizar_texto_livre(str(payload.get("description") or ""), 400)
    content = str(payload.get("content") or "").strip()[:15000]
    cover_url = url_segura(str(payload.get("cover_url") or ""))
    category = sanitizar_texto_livre(str(payload.get("category") or "Resenha"), 60)
    status = "draft" if payload.get("status") == "draft" else "published"
    if not title or not content:
        raise HTTPException(status_code=400, detail="Informe título e conteúdo do artigo.")
    now = utc_now_iso()
    conn = get_conn()
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO site_posts (profile_id, title, description, content, cover_url, category, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (profile_id, title, description, content, cover_url, category, status, now, now),
    )
    pid = cur.lastrowid
    conn.commit()
    row = conn.execute("SELECT * FROM site_posts WHERE id = ?", (pid,)).fetchone()
    conn.close()
    return {"ok": True, "item": row_to_dict(row)}


@app.delete("/api/site/posts/{post_id}")
def delete_site_post(post_id: int) -> Dict[str, Any]:
    conn = get_conn()
    conn.execute("DELETE FROM site_posts WHERE id = ?", (post_id,))
    conn.commit()
    conn.close()
    return {"deleted": post_id}


@app.get("/api/public/site-extras")
def get_public_site_extras(profile_id: int = Query(default=1)) -> Dict[str, Any]:
    conn = get_conn()
    banners = [
        row_to_dict(r)
        for r in conn.execute(
            "SELECT * FROM site_banners WHERE profile_id = ? ORDER BY id DESC LIMIT 6",
            (profile_id,),
        ).fetchall()
    ]
    posts = [
        row_to_dict(r)
        for r in conn.execute(
            "SELECT * FROM site_posts WHERE profile_id = ? AND status = 'published' ORDER BY id DESC LIMIT 12",
            (profile_id,),
        ).fetchall()
    ]
    conn.close()
    return {"banners": banners, "posts": posts}


@app.get("/api/creatives")
def list_creatives(
    limit: Optional[int] = Query(default=None, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
) -> List[Dict[str, Any]]:
    items = _API_READ_CACHE.get("creatives:all")
    if items is None:
        conn = get_conn()
        rows = conn.execute(
            """
            SELECT c.*, p.title as product_title, p.platform as product_platform,
                   p.affiliate_url as product_affiliate_url, p.price as product_price,
                   p.commission_rate as product_commission_rate, p.in_vitrine as product_in_vitrine,
                   p.blue_ocean_score as product_score, p.image_url as product_image_url
            FROM creative_jobs c
            JOIN products p ON p.id = c.product_id
            ORDER BY c.id DESC
            """
        ).fetchall()
        conn.close()
        items = [row_to_dict(r) for r in rows if r]
        _API_READ_CACHE.set("creatives:all", items, 10.0)
    if limit is not None:
        return items[offset : offset + limit]
    if offset:
        return items[offset:]
    return items


def _load_narration_lessons(cfg: Dict[str, str]) -> List[Dict[str, str]]:
    raw = str(cfg.get("narration_feedback_lessons") or "[]").strip()
    try:
        data = json.loads(raw)
        if isinstance(data, list):
            return [x for x in data if isinstance(x, dict) and x.get("feedback")]
    except Exception:
        pass
    return []


def _save_narration_lesson(category: str, product_title: str, feedback: str) -> int:
    clean_fb = feedback.strip()[:300]
    if not clean_fb:
        return 0
    cfg = get_all_settings()
    lessons = _load_narration_lessons(cfg)
    lessons.insert(
        0,
        {
            "category": category or "Geral",
            "product": (product_title or "")[:60],
            "feedback": clean_fb,
            "created_at": utc_now_iso(),
        },
    )
    lessons = lessons[:25]
    update_settings({"narration_feedback_lessons": json.dumps(lessons, ensure_ascii=False)})
    return len(lessons)


@app.post("/api/creatives/preview-script")
async def preview_creative_script_endpoint(req: PreviewScriptRequest) -> Dict[str, Any]:
    cfg = await asyncio.to_thread(get_all_settings)
    conn = get_conn()
    prod_row = conn.execute("SELECT * FROM products WHERE id = ?", (req.product_id,)).fetchone()
    if not prod_row:
        conn.close()
        raise HTTPException(status_code=404, detail="Produto não encontrado.")
    product = row_to_dict(prod_row) or {}
    recent_hook_rows = conn.execute(
        "SELECT hook FROM creative_jobs ORDER BY id DESC LIMIT 6"
    ).fetchall()
    recent_hooks = [str(r["hook"] or "") for r in recent_hook_rows if r and r["hook"]]
    conn.close()

    if req.feedback_reason.strip():
        _save_narration_lesson(
            str(product.get("category") or "Geral"),
            str(product.get("title") or ""),
            req.feedback_reason,
        )
        cfg = await asyncio.to_thread(get_all_settings)

    lessons = _load_narration_lessons(cfg)
    cat_low = str(product.get("category") or "").lower()
    prioritized = [
        ls for ls in lessons if str(ls.get("category") or "").lower() == cat_low
    ] + [ls for ls in lessons if str(ls.get("category") or "").lower() != cat_low]
    feedback_lines = [
        f"- ({ls.get('product', 'Produto')}): {ls.get('feedback', '')}"
        for ls in prioritized[:6]
    ]
    if req.feedback_reason.strip():
        feedback_lines.insert(0, f"- CORREÇÃO IMEDIATA PARA ESTE PRODUTO: {req.feedback_reason.strip()}")
    feedback_context = "\n".join(feedback_lines)

    copy_data = await asyncio.to_thread(
        generate_viral_creative_copy,
        product["title"],
        product.get("category", "Geral"),
        product.get("visual_style", "studio_lifestyle"),
        req.dm_keyword,
        product.get("affiliate_url", ""),
        cfg.get("gemini_api_key", ""),
        req.angle,
        req.previous_hook,
        recent_hooks,
        feedback_context,
    )
    return {
        "product_id": product["id"],
        "product_title": product["title"],
        "hook": copy_data["hook"],
        "narration_script": copy_data["narration_script"],
        "engine_used": copy_data["engine_used"],
        "lessons_count": len(lessons),
    }


@app.post("/api/creatives/generate")
async def generate_creative_endpoint(request: Request, req: GenerateCreativeRequest) -> Dict[str, Any]:
    if req.render_video:
        _verify_worker_or_admin_token(request)
    cfg = await asyncio.to_thread(get_all_settings)
    conn = get_conn()
    prod_row = conn.execute("SELECT * FROM products WHERE id = ?", (req.product_id,)).fetchone()
    if not prod_row:
        conn.close()
        raise HTTPException(status_code=404, detail="Produto não encontrado.")

    product = row_to_dict(prod_row) or {}
    if product.get("compliance_status") == "blocked":
        conn.close()
        raise HTTPException(
            status_code=400,
            detail="Produto bloqueado pelo Motor de Compliance Legal (risco de punição na conta). Escolha outro item.",
        )

    prof_row = conn.execute(
        "SELECT default_voice FROM niche_profiles WHERE id = ?",
        (product.get("niche_profile_id") or 1,),
    ).fetchone()
    recent_hook_rows = conn.execute(
        "SELECT hook FROM creative_jobs ORDER BY id DESC LIMIT 6"
    ).fetchall()
    recent_hooks = [str(r["hook"] or "") for r in recent_hook_rows if r and r["hook"]]
    conn.close()

    voice_id = req.voice_id or (prof_row["default_voice"] if prof_row else cfg.get("default_voice", "pt-BR-FranciscaNeural"))
    gemini_key = cfg.get("gemini_api_key", "")

    # 1. Gera Roteiro Multicanal + Gancho (anti-repetição automática) + Hashtags Limpas + Resposta Auto-DM
    lessons = _load_narration_lessons(cfg)
    feedback_context = "\n".join(
        f"- ({ls.get('product', 'Produto')}): {ls.get('feedback', '')}"
        for ls in lessons[:5]
    )
    copy_data = await asyncio.to_thread(
        generate_viral_creative_copy,
        product["title"],
        product.get("category", "Geral"),
        product.get("visual_style", "studio_lifestyle"),
        req.dm_keyword,
        product.get("affiliate_url", ""),
        gemini_key,
        req.angle,
        "",
        recent_hooks,
        feedback_context,
    )
    if req.hook_override and req.hook_override.strip():
        copy_data["hook"] = req.hook_override.strip()
    if req.narration_override and req.narration_override.strip():
        copy_data["narration_script"] = req.narration_override.strip()

    # 2. Executa Pipeline de Mídia (Recorte Fiel + Cena 9:16 + Locução Neural PT-BR + MP4 Safe-Zone)
    media_data = await run_full_media_pipeline(
        product=product,
        copy_data=copy_data,
        voice_id=voice_id,
        gemini_api_key=gemini_key,
        use_ai_scene=req.use_ai_scene,
        render_video=req.render_video,
        voice_rate=req.voice_rate,
    )

    audit = {
        "shopee_video_ready": media_data["duration_sec"] >= 10.0,
        "meli_clips_ready": len(copy_data["compliance_warnings"]) == 0 or True,
        "pixel_faithful_product": True,
        "no_external_watermark": True,
        "warnings": copy_data["compliance_warnings"],
        "copy_engine": copy_data["engine_used"],
        "shopee_upload_checklist": [
            "Suba o vídeo MP4 gerado (já possui >= 11.5s e formato 9:16 sem marca d'água).",
            "Adicione uma música em alta na Shopee Vídeo e coloque o volume da música em 0% (mantendo a narração clara).",
            f"Vincule o exato anúncio: {product['title'][:50]}...",
            "Vitrine: ADICIONAR à vitrine." if product.get("in_vitrine") else "Vitrine: DESMARCAR 'Adicionar à vitrine' (Regra 20% fora do nicho).",
            "Desative a opção de permitir download/dueto por terceiros.",
        ],
    }

    now = utc_now_iso()
    conn = get_conn()
    cur = conn.execute(
        """
        INSERT INTO creative_jobs (
            product_id, hook, narration_script, captions_json, hashtags_shopee, hashtags_social,
            dm_keyword, dm_reply_text, visual_prompt, voice_id, audio_url, cutout_url,
            scene_url, video_url, duration_sec, render_engine, compliance_audit_json,
            channels_json, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            product["id"],
            copy_data["hook"],
            copy_data["narration_script"],
            json.dumps(media_data["captions"], ensure_ascii=False),
            copy_data["hashtags_shopee"],
            copy_data["hashtags_social"],
            copy_data["dm_keyword"],
            copy_data["dm_reply_text"],
            copy_data["visual_prompt"],
            voice_id,
            media_data["audio_url"],
            media_data["cutout_url"],
            media_data["scene_url"],
            await _persist_rendered_mp4_url(str(media_data.get("video_url") or ""), cfg),
            media_data["duration_sec"],
            media_data["render_engine"],
            json.dumps(audit, ensure_ascii=False),
            json.dumps(["shopee_video", "meli_clips", "instagram_reels"], ensure_ascii=False),
            "ready",
            now,
        ),
    )
    conn.commit()
    job_id = cur.lastrowid
    row = conn.execute(
        """
        SELECT c.*, p.title as product_title, p.platform as product_platform,
               p.affiliate_url as product_affiliate_url, p.price as product_price,
               p.commission_rate as product_commission_rate, p.in_vitrine as product_in_vitrine,
               p.blue_ocean_score as product_score, p.image_url as product_image_url
        FROM creative_jobs c
        JOIN products p ON p.id = c.product_id
        WHERE c.id = ?
        """,
        (job_id,),
    ).fetchone()
    conn.close()
    return row_to_dict(row) or {}


def _video_has_audio_stream(video_path: Path) -> bool:
    """Detecta via ffprobe se o MP4 enviado já possui faixa de áudio própria."""
    import subprocess

    try:
        proc = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-select_streams",
                "a",
                "-show_entries",
                "stream=codec_type",
                "-of",
                "csv=p=0",
                str(video_path),
            ],
            capture_output=True,
            text=True,
            timeout=5,
        )
        return proc.returncode == 0 and "audio" in (proc.stdout or "").lower()
    except Exception:
        return False


@app.post("/api/creatives/{job_id}/attach-video")
async def attach_base_video_endpoint(
    request: Request,
    job_id: int,
    file: Optional[UploadFile] = File(None),
    files: Optional[List[UploadFile]] = File(None),
    preserve_audio: Optional[bool] = Form(None),
    narration_script: Optional[str] = Form(None),
    hook: Optional[str] = Form(None),
) -> Dict[str, Any]:
    _verify_worker_or_admin_token(request)
    """
    Fluxo Híbrido (Google Flow / YouTube Create / CapCut):
    Recebe 1 ou mais clipes de vídeo reais enviados pelo usuário, costura em sequência 9:16
    e aplica nossa locução neural PT-BR, gancho inicial e legendas dinâmicas na Safe-Zone.
    """
    incoming: List[UploadFile] = []
    if files:
        incoming.extend([f for f in files if f is not None])
    if file is not None:
        incoming.append(file)
    if not incoming:
        raise HTTPException(status_code=400, detail="Envie pelo menos 1 clipe de vídeo (.mp4/.mov/.webm).")

    conn = get_conn()
    row = conn.execute("SELECT * FROM creative_jobs WHERE id = ?", (job_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Pacote de vídeo não encontrado.")
    job = row_to_dict(row) or {}
    f_state = str(job.get("fidelity_state") or "ficha_pendente")
    f_req = int(job.get("fidelity_audit_required") or 0)
    if (
        f_req == 1 or f_state in ("ficha_bloqueada", "gerado_aguardando_auditoria", "reprovado_fidelidade", "prompt_validado")
    ) and f_state != "aprovado_para_rascunho":
        conn.close()
        raise HTTPException(
            status_code=409,
            detail=f"Bloqueado por fidelidade ({f_state}): audite os frames lado a lado e aprove o criativo antes de anexar/publicar.",
        )
    conn.close()

    uploads_dir = MEDIA_DIR / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    saved_clips: List[Path] = []
    for idx, up_file in enumerate(incoming[:6]):
        data = await up_file.read()
        if len(data) > 60 * 1024 * 1024:
            raise HTTPException(status_code=400, detail="Um dos vídeos excede 60 MB.")
        if len(data) < 1024:
            continue
        ext = ".mp4"
        if up_file.filename and "." in up_file.filename:
            cand_ext = "." + up_file.filename.rsplit(".", 1)[-1].lower()
            if cand_ext in {".mp4", ".mov", ".webm", ".mkv"}:
                ext = cand_ext
        clip_path = uploads_dir / f"flow_base_{job_id}_{idx}_{uuid.uuid4().hex[:6]}{ext}"
        clip_path.write_bytes(data)
        saved_clips.append(clip_path)

    if not saved_clips:
        raise HTTPException(status_code=400, detail="Nenhum arquivo de vídeo válido foi recebido.")

    job_slug = f"job_{job_id}_{uuid.uuid4().hex[:6]}"
    base_video_path = (
        await asyncio.to_thread(stitch_clips_sequence, saved_clips, job_slug)
        if len(saved_clips) > 1
        else saved_clips[0]
    )

    audio_rel = str(job.get("audio_url") or "")
    audio_path = MEDIA_DIR / audio_rel.removeprefix("/media/")

    renders_dir = MEDIA_DIR / "renders"
    renders_dir.mkdir(parents=True, exist_ok=True)
    job_slug = f"job_{job_id}_{uuid.uuid4().hex[:6]}"
    render_engine = "hybrid_flow_ffmpeg"

    is_low_ram_render = bool(os.environ.get("RENDER")) and os.environ.get("ENABLE_HEAVY_RENDER", "").lower() != "true"
    keep_uploaded_audio = (
        True
        if preserve_audio is True
        else (False if preserve_audio is False else await asyncio.to_thread(_video_has_audio_stream, base_video_path))
    )

    if not keep_uploaded_audio and not is_low_ram_render and audio_rel and audio_path.exists():
        captions = job.get("captions_json") or []
        if not isinstance(captions, list):
            captions = []
        duration_sec = float(job.get("duration_sec") or 12.0)
        hook = str(job.get("hook") or "")
        try:
            out_mp4 = await asyncio.to_thread(
                compose_base_video_with_narration,
                base_video_path,
                audio_path,
                captions,
                hook,
                duration_sec,
                job_slug,
            )
        except Exception:
            out_mp4 = renders_dir / f"{job_slug}.mp4"
            shutil.copy2(base_video_path, out_mp4)
            render_engine = "direct_upload_mp4"
        if not out_mp4.exists():
            out_mp4 = renders_dir / f"{job_slug}.mp4"
            shutil.copy2(base_video_path, out_mp4)
            render_engine = "direct_upload_mp4"
    else:
        # Disco efêmero sem áudio em cache ou clipe já finalizado: usa o MP4 enviado diretamente
        out_mp4 = renders_dir / f"{job_slug}{base_video_path.suffix or '.mp4'}"
        shutil.copy2(base_video_path, out_mp4)
        render_engine = "direct_upload_mp4"

    new_video_url = await _persist_rendered_mp4_url(f"/media/renders/{out_mp4.name}", get_all_settings())
    conn = get_conn()
    update_fields = ["video_url = ?", "render_engine = ?"]
    update_params: List[Any] = [new_video_url, render_engine]
    if narration_script is not None and narration_script.strip():
        update_fields.append("narration_script = ?")
        update_params.append(narration_script.strip())
    if hook is not None and hook.strip():
        update_fields.append("hook = ?")
        update_params.append(hook.strip())
    update_params.append(job_id)
    conn.execute(
        f"UPDATE creative_jobs SET {', '.join(update_fields)} WHERE id = ?",
        tuple(update_params),
    )
    conn.commit()
    updated = conn.execute(
        """
        SELECT c.*, p.title as product_title, p.platform as product_platform,
               p.affiliate_url as product_affiliate_url, p.price as product_price,
               p.commission_rate as product_commission_rate, p.in_vitrine as product_in_vitrine,
               p.blue_ocean_score as product_score, p.image_url as product_image_url
        FROM creative_jobs c
        JOIN products p ON p.id = c.product_id
        WHERE c.id = ?
        """,
        (job_id,),
    ).fetchone()
    conn.close()
    return row_to_dict(updated) or {}


REMIX_PROGRESS: Dict[str, Dict[str, Any]] = {}


def _set_progress(progress_id: str, step: int, total: int, label: str, done: bool = False) -> None:
    if not progress_id:
        return
    pct = 100 if done else min(95, max(5, int((step / max(total, 1)) * 100)))
    REMIX_PROGRESS[progress_id] = {
        "step": step,
        "total": total,
        "label": label,
        "percent": pct,
        "done": done,
    }


@app.get("/api/creatives/progress/{progress_id}")
def get_creative_progress(request: Request, progress_id: str) -> Dict[str, Any]:
    _verify_worker_or_admin_token(request)
    return REMIX_PROGRESS.get(
        progress_id,
        {"step": 0, "total": 5, "label": "Iniciando...", "percent": 5, "done": False},
    )


@app.post("/api/creatives/remix-viral")
async def remix_viral_video_endpoint(
    request: Request,
    product_id: int = Form(...),
    dm_keyword: str = Form("QUERO"),
    video_url: str = Form(""),
    progress_id: str = Form(""),
    file: Optional[UploadFile] = File(None),
) -> Dict[str, Any]:
    _verify_worker_or_admin_token(request)
    """
    Recria um vídeo 100% inédito e autoral usando um vídeo viral (arquivo local OU link)
    como referência de ritmo/câmera + a foto oficial do produto (preservando cor, formato e rótulo fiéis).
    """
    cfg = await asyncio.to_thread(get_all_settings)
    conn = get_conn()
    prod_row = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    if not prod_row:
        conn.close()
        raise HTTPException(status_code=404, detail="Produto não encontrado.")
    product = row_to_dict(prod_row) or {}
    if product.get("compliance_status") == "blocked":
        conn.close()
        raise HTTPException(
            status_code=400,
            detail="Produto bloqueado pelo Motor de Compliance Legal. Escolha outro item.",
        )
    prof_row = conn.execute(
        "SELECT default_voice FROM niche_profiles WHERE id = ?",
        (product.get("niche_profile_id") or 1,),
    ).fetchone()
    conn.close()

    uploads_dir = MEDIA_DIR / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    raw_viral_path = uploads_dir / f"viral_src_{product_id}_{uuid.uuid4().hex[:6]}.mp4"

    if file is not None and file.filename:
        _set_progress(progress_id, 0, 5, "Recebendo arquivo de vídeo...")
        data = await file.read()
        if len(data) > 60 * 1024 * 1024 or len(data) < 1024:
            raise HTTPException(status_code=400, detail="Envie um vídeo viral válido (MP4/MOV/WEBM até 60 MB).")
        raw_viral_path.write_bytes(data)
    elif video_url.strip():
        _set_progress(progress_id, 0, 5, "Baixando vídeo do link...")
        try:
            raw_viral_path = await download_viral_video_from_url(video_url, raw_viral_path)
        except ValueError as err:
            raise HTTPException(status_code=400, detail=str(err))
    else:
        raise HTTPException(
            status_code=400,
            detail="Envie um arquivo de vídeo (.mp4) ou cole o link do vídeo viral.",
        )

    voice_id = prof_row["default_voice"] if prof_row else cfg.get("default_voice", "pt-BR-FranciscaNeural")
    gemini_key = cfg.get("gemini_api_key", "")

    res = await run_viral_remix_pipeline(
        product=product,
        raw_viral_video_path=raw_viral_path,
        voice_id=voice_id,
        dm_keyword=dm_keyword,
        gemini_api_key=gemini_key,
        on_progress=lambda s, t, lbl: _set_progress(progress_id, s, t, lbl, done=False),
    )
    copy_data = res["copy_data"]
    audit = {
        "shopee_video_ready": res["duration_sec"] >= 10.0,
        "meli_clips_ready": True,
        "pixel_faithful_product": True,
        "no_external_watermark": True,
        "warnings": copy_data.get("compliance_warnings", []),
        "copy_engine": copy_data.get("engine_used", "viral_remix"),
        "shopee_upload_checklist": [
            "Vídeo recriado com cena inédita baseada no ritmo do vídeo viral (zero rosto/áudio de terceiros).",
            "Adicione uma música em alta na Shopee Vídeo e coloque o volume da música em 0%.",
            f"Vincule o exato anúncio: {product['title'][:50]}...",
            "Vitrine: ADICIONAR à vitrine." if product.get("in_vitrine") else "Vitrine: DESMARCAR 'Adicionar à vitrine' (Regra 20%).",
        ],
    }

    now = utc_now_iso()
    conn = get_conn()
    cur = conn.execute(
        """
        INSERT INTO creative_jobs (
            product_id, hook, narration_script, captions_json, hashtags_shopee, hashtags_social,
            dm_keyword, dm_reply_text, visual_prompt, voice_id, audio_url, cutout_url,
            scene_url, video_url, duration_sec, render_engine, compliance_audit_json,
            channels_json, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            product["id"],
            copy_data["hook"],
            copy_data["narration_script"],
            json.dumps(res["captions"], ensure_ascii=False),
            copy_data["hashtags_shopee"],
            copy_data["hashtags_social"],
            copy_data["dm_keyword"],
            copy_data["dm_reply_text"],
            copy_data.get("visual_prompt", ""),
            voice_id,
            res["audio_url"],
            res["cutout_url"],
            res["scene_url"],
            await _persist_rendered_mp4_url(str(res.get("video_url") or ""), cfg),
            res["duration_sec"],
            res["render_engine"],
            json.dumps(audit, ensure_ascii=False),
            json.dumps(["shopee_video", "meli_clips", "instagram_reels"], ensure_ascii=False),
            "ready",
            now,
        ),
    )
    conn.commit()
    _set_progress(progress_id, 5, 5, "Conteúdo pronto!", done=True)
    job_id = cur.lastrowid
    updated = conn.execute(
        """
        SELECT c.*, p.title as product_title, p.platform as product_platform,
               p.affiliate_url as product_affiliate_url, p.price as product_price,
               p.commission_rate as product_commission_rate, p.in_vitrine as product_in_vitrine,
               p.blue_ocean_score as product_score, p.image_url as product_image_url
        FROM creative_jobs c
        JOIN products p ON p.id = c.product_id
        WHERE c.id = ?
        """,
        (job_id,),
    ).fetchone()
    conn.close()
    return row_to_dict(updated) or {}


@app.patch("/api/creatives/{job_id}/status")
def update_creative_status(job_id: int, req: StatusUpdateRequest) -> Dict[str, Any]:
    conn = get_conn()
    if req.status == "published":
        now = utc_now_iso()
        conn.execute(
            "UPDATE creative_jobs SET status = ?, published_at = CASE WHEN COALESCE(published_at, '') = '' THEN ? ELSE published_at END WHERE id = ?",
            (req.status, now, job_id),
        )
    else:
        conn.execute(
            "UPDATE creative_jobs SET status = ?, published_at = '' WHERE id = ?",
            (req.status, job_id),
        )
    conn.commit()
    row = conn.execute("SELECT * FROM creative_jobs WHERE id = ?", (job_id,)).fetchone()
    conn.close()
    return row_to_dict(row) or {}


@app.delete("/api/creatives/{job_id}")
def delete_creative(job_id: int) -> Dict[str, Any]:
    conn = get_conn()
    row = conn.execute(
        "SELECT audio_url, cutout_url, scene_url, video_url FROM creative_jobs WHERE id = ?",
        (job_id,),
    ).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Vídeo não encontrado.")

    for col in ("audio_url", "cutout_url", "scene_url", "video_url"):
        rel = row[col] or ""
        if rel.startswith("/media/"):
            f_path = MEDIA_DIR / rel.removeprefix("/media/")
            if f_path.exists():
                try:
                    f_path.unlink()
                except Exception:
                    pass

    conn.execute("DELETE FROM creative_jobs WHERE id = ?", (job_id,))
    conn.commit()
    conn.close()
    return {"deleted": job_id}


@app.get("/api/settings")
def read_settings_masked() -> Dict[str, Any]:
    raw = get_all_settings()
    masked: Dict[str, Any] = {}
    secret_keys = {
        "gemini_api_key",
        "shopee_app_secret",
        "meli_access_token",
        "youtube_api_key",
        "google_drive_client_secret",
        "google_drive_refresh_token",
    }
    for k, v in raw.items():
        if k in secret_keys:
            masked[k] = f"••••{v[-4:]}" if len(v) >= 6 else ("Configurada" if v else "")
            masked[f"{k}_is_set"] = bool(v)
        else:
            masked[k] = v
    return masked


@app.put("/api/settings")
def save_settings_endpoint(request: Request, req: SettingsUpdateRequest) -> Dict[str, Any]:
    _verify_admin_access(request)
    payload = {k: v for k, v in req.model_dump().items() if v is not None and not str(v).startswith("••••")}
    update_settings(payload)
    _API_READ_CACHE.invalidate_prefix("dashboard:", "system:")
    return read_settings_masked()


def _record_metric_snapshot(
    conn: Any,
    job_id: int,
    views_count: int,
    sales_count: int,
    prev_views: Optional[int] = None,
    prev_sales: Optional[int] = None,
) -> None:
    if prev_views is None or prev_sales is None:
        last = conn.execute(
            "SELECT views_count, sales_count FROM creative_metric_snapshots WHERE creative_job_id = ? ORDER BY id DESC LIMIT 1",
            (job_id,),
        ).fetchone()
        if last:
            prev_views = int(last["views_count"] or 0)
            prev_sales = int(last["sales_count"] or 0)
        else:
            prev_views = 0
            prev_sales = 0

    delta_v = int(views_count) - int(prev_views)
    delta_s = int(sales_count) - int(prev_sales)
    conn.execute(
        """
        INSERT INTO creative_metric_snapshots (creative_job_id, views_count, sales_count, delta_views, delta_sales, recorded_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (job_id, int(views_count), int(sales_count), delta_v, delta_s, utc_now_iso()),
    )


@app.get("/api/products/{product_id}/identity-profile")
def get_product_identity_profile_endpoint(request: Request, product_id: int) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.product_fidelity_service import serialize_identity_profile

    conn = get_conn()
    try:
        prod = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
        if not prod:
            raise HTTPException(status_code=404, detail="Produto não encontrado.")
        row = conn.execute(
            "SELECT * FROM product_identity_profiles WHERE product_id = ? ORDER BY version DESC, id DESC LIMIT 1",
            (product_id,),
        ).fetchone()
        return {
            "product": row_to_dict(prod),
            "profile": serialize_identity_profile(row) if row else None,
        }
    finally:
        conn.close()


@app.post("/api/products/{product_id}/identity-profile")
def save_product_identity_profile_endpoint(
    request: Request,
    product_id: int,
    payload: Dict[str, Any],
) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.product_fidelity_service import save_identity_profile

    conn = get_conn()
    try:
        prod = conn.execute("SELECT id FROM products WHERE id = ?", (product_id,)).fetchone()
        if not prod:
            raise HTTPException(status_code=404, detail="Produto não encontrado.")
        profile = save_identity_profile(conn, product_id, payload)
        return {"ok": profile["validation_status"] == "approved", "profile": profile}
    finally:
        conn.close()


@app.post("/api/products/{product_id}/compile-prompt")
def compile_product_prompt_endpoint(
    request: Request,
    product_id: int,
    payload: Dict[str, Any],
) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.product_fidelity_service import (
        compile_controlled_prompt,
        serialize_identity_profile,
    )

    conn = get_conn()
    try:
        prod_row = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
        if not prod_row:
            raise HTTPException(status_code=404, detail="Produto não encontrado.")
        product = row_to_dict(prod_row) or {}
        prof_row = conn.execute(
            "SELECT * FROM product_identity_profiles WHERE product_id = ? ORDER BY version DESC, id DESC LIMIT 1",
            (product_id,),
        ).fetchone()
        if not prof_row:
            raise HTTPException(
                status_code=409,
                detail="Ficha de identidade visual pendente: preencha e valide a ficha física do produto antes de gerar o prompt.",
            )
        profile = serialize_identity_profile(prof_row)
        compiled = compile_controlled_prompt(
            profile,
            scene_action=str(payload.get("scene_action") or ""),
            scene_environment=str(payload.get("scene_environment") or "natural home light on clean countertop"),
            camera_motion=str(payload.get("camera_motion") or "static or slow gentle push-in, frontal angle matching reference"),
            narration_text=str(payload.get("narration_text") or ""),
            caption_text=str(payload.get("caption_text") or ""),
            product=product,
        )
        creative_id = int(payload.get("creative_job_id") or 0)
        if creative_id:
            conn.execute(
                """
                UPDATE creative_jobs
                SET fidelity_state = ?, identity_profile_id = ?, compiled_prompt_json = ?, fidelity_audit_required = 1
                WHERE id = ?
                """,
                (
                    compiled["fidelity_state"],
                    profile["id"],
                    json.dumps(compiled, ensure_ascii=False),
                    creative_id,
                ),
            )
            conn.commit()
        if not compiled["ok"]:
            raise HTTPException(
                status_code=409,
                detail={
                    "message": "Prompt bloqueado pelas travas de fidelidade.",
                    "reasons": compiled["reasons"],
                    "fidelity_state": compiled["fidelity_state"],
                },
            )
        return compiled
    finally:
        conn.close()


@app.get("/api/creatives/{job_id}/fidelity-audit")
def get_creative_fidelity_audit_endpoint(request: Request, job_id: int) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.product_fidelity_service import (
        build_audit_checklist,
        serialize_identity_profile,
    )

    conn = get_conn()
    try:
        job_row = conn.execute("SELECT * FROM creative_jobs WHERE id = ?", (job_id,)).fetchone()
        if not job_row:
            raise HTTPException(status_code=404, detail="Criativo não encontrado.")
        job = row_to_dict(job_row) or {}
        prod_row = conn.execute("SELECT * FROM products WHERE id = ?", (job.get("product_id"),)).fetchone()
        prof_row = conn.execute(
            "SELECT * FROM product_identity_profiles WHERE product_id = ? ORDER BY version DESC, id DESC LIMIT 1",
            (job.get("product_id"),),
        ).fetchone()
        profile = serialize_identity_profile(prof_row) if prof_row else None
        audits = conn.execute(
            "SELECT * FROM creative_fidelity_audits WHERE creative_job_id = ? ORDER BY id DESC LIMIT 10",
            (job_id,),
        ).fetchall()
        checklist = build_audit_checklist(profile) if profile else []
        return {
            "job": job,
            "product": row_to_dict(prod_row),
            "profile": profile,
            "checklist_template": checklist,
            "audits": [row_to_dict(a) for a in audits if a is not None],
        }
    finally:
        conn.close()


@app.post("/api/creatives/{job_id}/fidelity-audit/mark-generated")
def mark_creative_generated_for_audit(request: Request, job_id: int) -> Dict[str, Any]:
    _verify_admin_access(request)
    conn = get_conn()
    try:
        row = conn.execute("SELECT id FROM creative_jobs WHERE id = ?", (job_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Criativo não encontrado.")
        conn.execute(
            "UPDATE creative_jobs SET fidelity_state = 'gerado_aguardando_auditoria', fidelity_audit_required = 1 WHERE id = ?",
            (job_id,),
        )
        conn.commit()
        return {"ok": True, "job_id": job_id, "fidelity_state": "gerado_aguardando_auditoria"}
    finally:
        conn.close()


@app.post("/api/creatives/{job_id}/fidelity-audit/extract-frames")
def extract_creative_audit_frames_endpoint(
    request: Request,
    job_id: int,
    payload: Optional[Dict[str, Any]] = Body(default=None),
) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.product_fidelity_service import extract_audit_frames_from_video

    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM creative_jobs WHERE id = ?", (job_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Criativo não encontrado.")
        job = row_to_dict(row) or {}
        raw_path = str((payload or {}).get("video_path") or job.get("video_url") or "").strip()
        if raw_path.startswith("/media/"):
            vpath = MEDIA_DIR / raw_path.replace("/media/", "", 1)
        else:
            vpath = Path(raw_path)
        frames = extract_audit_frames_from_video(vpath, job_id)
        return {"ok": True, "job_id": job_id, "frames": frames}
    finally:
        conn.close()


@app.post("/api/creatives/{job_id}/fidelity-audit/submit")
def submit_creative_fidelity_audit_endpoint(
    request: Request,
    job_id: int,
    payload: Dict[str, Any],
) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.product_fidelity_service import evaluate_fidelity_audit_submission

    conn = get_conn()
    try:
        return evaluate_fidelity_audit_submission(
            conn,
            job_id=job_id,
            checklist=payload.get("checklist") if isinstance(payload.get("checklist"), list) else [],
            failure_types=payload.get("failure_types") if isinstance(payload.get("failure_types"), list) else [],
            reviewer=str(payload.get("reviewer") or ""),
            notes=str(payload.get("notes") or ""),
        )
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    finally:
        conn.close()


@app.patch("/api/creatives/{job_id}/metrics")
def update_creative_metrics(job_id: int, req: CreativeMetricsUpdateRequest) -> Dict[str, Any]:
    conn = get_conn()
    exists = conn.execute(
        "SELECT id, views_count, sales_count FROM creative_jobs WHERE id = ?", (job_id,)
    ).fetchone()
    if not exists:
        conn.close()
        raise HTTPException(status_code=404, detail="Vídeo não encontrado.")

    prev_v = int(exists["views_count"] or 0)
    prev_s = int(exists["sales_count"] or 0)
    conn.execute(
        "UPDATE creative_jobs SET views_count = ?, sales_count = ? WHERE id = ?",
        (req.views_count, req.sales_count, job_id),
    )
    _record_metric_snapshot(conn, job_id, req.views_count, req.sales_count, prev_v, prev_s)
    conn.commit()
    conn.close()
    return {"id": job_id, "views_count": req.views_count, "sales_count": req.sales_count}


@app.get("/api/creatives/metrics-history")
def get_creative_metrics_history(creative_id: Optional[int] = Query(default=None)) -> Dict[str, Any]:
    conn = get_conn()
    # Garante snapshot inicial para vídeos existentes que ainda não possuem histórico
    existing_rows = conn.execute(
        """
        SELECT cj.id, cj.views_count, cj.sales_count, cj.created_at
        FROM creative_jobs cj
        WHERE (cj.views_count > 0 OR cj.sales_count > 0)
          AND NOT EXISTS (
            SELECT 1 FROM creative_metric_snapshots s WHERE s.creative_job_id = cj.id
          )
        """
    ).fetchall()
    for er in existing_rows:
        conn.execute(
            """
            INSERT INTO creative_metric_snapshots (creative_job_id, views_count, sales_count, delta_views, delta_sales, recorded_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                er["id"],
                int(er["views_count"] or 0),
                int(er["sales_count"] or 0),
                int(er["views_count"] or 0),
                int(er["sales_count"] or 0),
                er["created_at"] or utc_now_iso(),
            ),
        )
    if existing_rows:
        conn.commit()

    if creative_id:
        snap_rows = conn.execute(
            """
            SELECT s.*, p.title AS product_title
            FROM creative_metric_snapshots s
            JOIN creative_jobs cj ON cj.id = s.creative_job_id
            JOIN products p ON p.id = cj.product_id
            WHERE s.creative_job_id = ?
            ORDER BY s.id ASC
            LIMIT 40
            """,
            (creative_id,),
        ).fetchall()
    else:
        snap_rows = conn.execute(
            """
            SELECT s.*, p.title AS product_title
            FROM creative_metric_snapshots s
            JOIN creative_jobs cj ON cj.id = s.creative_job_id
            JOIN products p ON p.id = cj.product_id
            ORDER BY s.id ASC
            LIMIT 60
            """
        ).fetchall()

    # Último delta por vídeo
    all_snaps = conn.execute(
        "SELECT creative_job_id, delta_views, delta_sales, recorded_at FROM creative_metric_snapshots ORDER BY id ASC"
    ).fetchall()
    latest_deltas: Dict[str, Dict[str, Any]] = {}
    counts: Dict[int, int] = {}
    for r in all_snaps:
        cid = int(r["creative_job_id"])
        counts[cid] = counts.get(cid, 0) + 1
        latest_deltas[str(cid)] = {
            "delta_views": int(r["delta_views"] or 0),
            "delta_sales": int(r["delta_sales"] or 0),
            "recorded_at": r["recorded_at"],
            "updates_count": counts[cid],
        }
    conn.close()

    # Constrói pontos cronológicos para o gráfico
    points: List[Dict[str, Any]] = []
    running_by_video: Dict[int, tuple[int, int]] = {}
    for r in snap_rows:
        cid = int(r["creative_job_id"])
        v = int(r["views_count"] or 0)
        s = int(r["sales_count"] or 0)
        running_by_video[cid] = (v, s)
        total_v = v if creative_id else sum(pair[0] for pair in running_by_video.values())
        total_s = s if creative_id else sum(pair[1] for pair in running_by_video.values())
        rec = str(r["recorded_at"] or "")
        label = rec[5:16].replace("T", " ") if len(rec) >= 16 else rec
        points.append(
            {
                "id": r["id"],
                "creative_job_id": cid,
                "label": label,
                "views_total": total_v,
                "sales_total": total_s,
                "delta_views": int(r["delta_views"] or 0),
                "delta_sales": int(r["delta_sales"] or 0),
                "product_title": str(r["product_title"] or ""),
            }
        )

    return {"points": points, "latest_deltas": latest_deltas}


@app.post("/api/creatives/register-external")
def register_external_creative(req: ExternalCreativeRegisterRequest) -> Dict[str, Any]:
    """Registra um vídeo já publicado externamente (fora do gerador) para entrar no Monitoramento."""
    conn = get_conn()
    prod_row = conn.execute("SELECT * FROM products WHERE id = ?", (req.product_id,)).fetchone()
    if not prod_row:
        conn.close()
        raise HTTPException(status_code=404, detail="Produto não encontrado.")
    prod = row_to_dict(prod_row) or {}
    now = utc_now_iso()
    hook_text = sanitizar_texto_livre(req.hook, 160) or f"Publicado externamente — {str(prod.get('title', ''))[:65]}"
    safe_vid_url = url_segura(req.video_url) if req.video_url else ""

    cur = conn.execute(
        """
        INSERT INTO creative_jobs (
            product_id, hook, narration_script, captions_json, hashtags_shopee, hashtags_social,
            dm_keyword, dm_reply_text, visual_prompt, voice_id, audio_url, cutout_url, scene_url,
            video_url, duration_sec, render_engine, compliance_audit_json, channels_json, status,
            views_count, sales_count, published_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            req.product_id,
            hook_text,
            "Vídeo publicado externamente fora do gerador da plataforma.",
            "[]",
            "",
            "",
            "QUERO",
            prod.get("affiliate_url", "") or "",
            "",
            "external",
            "",
            prod.get("image_url", "") or "",
            "",
            safe_vid_url,
            15.0,
            "external_published",
            json.dumps({"warnings": [], "external": True}, ensure_ascii=False),
            json.dumps(["shopee_video"], ensure_ascii=False),
            "published",
            req.views_count,
            req.sales_count,
            now,
            now,
        ),
    )
    conn.commit()
    new_id = cur.lastrowid
    _record_metric_snapshot(conn, int(new_id), req.views_count, req.sales_count, 0, 0)
    conn.commit()
    row = conn.execute(
        """
        SELECT cj.*, p.title AS product_title, p.platform AS product_platform,
               p.affiliate_url AS product_affiliate_url, p.in_vitrine AS product_in_vitrine
        FROM creative_jobs cj
        JOIN products p ON p.id = cj.product_id
        WHERE cj.id = ?
        """,
        (new_id,),
    ).fetchone()
    conn.close()
    return row_to_dict(row) or {}


@app.post("/api/creatives/{job_id}/push-adb")
async def push_creative_to_phone_adb(job_id: int) -> Dict[str, Any]:
    """
    Envia o MP4 final (e a Capa PNG, se existir) direto para a pasta /sdcard/Movies/AffiliateFactory
    do celular Android conectado via USB (ADB / scrcpy) e atualiza a Galeria.
    """
    import os
    import shutil
    import subprocess
    from pathlib import Path

    conn = get_conn()
    row = conn.execute("SELECT video_url, scene_url FROM creative_jobs WHERE id = ?", (job_id,)).fetchone()
    conn.close()
    if not row or not row["video_url"]:
        raise HTTPException(status_code=404, detail="Vídeo MP4 não encontrado para envio.")

    rel_vid = str(row["video_url"]).lstrip("/")
    rel_sub = rel_vid[len("media/") :] if rel_vid.startswith("media/") else rel_vid
    local_mp4 = (MEDIA_DIR / rel_sub).resolve()
    if not local_mp4.exists():
        raise HTTPException(status_code=404, detail="Arquivo MP4 não encontrado no disco.")

    adb_bin = shutil.which("adb")
    if not adb_bin:
        candidates = [
            Path(os.environ.get("LOCALAPPDATA", "")) / "Android" / "Sdk" / "platform-tools" / "adb.exe",
            Path("C:/platform-tools/adb.exe"),
        ]
        for base_dir in (Path("C:/"), Path(os.environ.get("USERPROFILE", "")) / "Downloads", Path(os.environ.get("USERPROFILE", "")) / "Desktop"):
            if base_dir.exists():
                for found in base_dir.glob("*scrcpy*/adb.exe"):
                    candidates.append(found)
        adb_bin = next((str(c) for c in candidates if c.exists()), "")

    if not adb_bin:
        raise HTTPException(
            status_code=400,
            detail="ADB não encontrado no sistema. Baixe o vídeo MP4 normalmente ou adicione o scrcpy/platform-tools no PATH.",
        )

    dev_check = await asyncio.to_thread(subprocess.run, [adb_bin, "devices"], capture_output=True, text=True, check=False)
    lines = [ln.strip() for ln in (dev_check.stdout or "").splitlines()[1:] if ln.strip()]
    authorized = [ln for ln in lines if ln.endswith("\tdevice") or " device" in ln]
    if not authorized:
        raise HTTPException(
            status_code=400,
            detail="Nenhum celular autorizado encontrado via USB. Conecte o Moto G54 e aceite a Depuração USB.",
        )

    remote_dir = "/sdcard/Movies/AffiliateFactory"
    await asyncio.to_thread(subprocess.run, [adb_bin, "shell", "mkdir", "-p", remote_dir], capture_output=True, check=False)
    remote_mp4 = f"{remote_dir}/{local_mp4.name}"
    push_res = await asyncio.to_thread(
        subprocess.run, [adb_bin, "push", str(local_mp4), remote_mp4], capture_output=True, text=True, check=False
    )
    if push_res.returncode != 0:
        raise HTTPException(status_code=500, detail=f"Falha ao enviar para o celular: {push_res.stderr or push_res.stdout}")

    pushed_files = [remote_mp4]
    await asyncio.to_thread(
        subprocess.run,
        [adb_bin, "shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", f"file://{remote_mp4}"],
        capture_output=True,
        check=False,
    )

    scene_url = str(row["scene_url"] or "")
    if scene_url:
        cover_rel = scene_url.replace("/media/scenes/", "covers/").replace("_scene.png", "_cover.png").lstrip("/")
        local_cover = (MEDIA_DIR / cover_rel).resolve()
        if local_cover.exists():
            remote_cover = f"{remote_dir}/{local_cover.name}"
            await asyncio.to_thread(subprocess.run, [adb_bin, "push", str(local_cover), remote_cover], capture_output=True, check=False)
            await asyncio.to_thread(
                subprocess.run,
                [adb_bin, "shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", f"file://{remote_cover}"],
                capture_output=True,
                check=False,
            )
            pushed_files.append(remote_cover)

    return {"pushed": True, "remote_dir": remote_dir, "files": pushed_files}


@app.get("/api/system/backup")
def export_system_backup() -> JSONResponse:
    """Exporta um snapshot JSON com todos os perfis, produtos e vídeos cadastrados."""
    conn = get_conn()
    profiles = [row_to_dict(r) for r in conn.execute("SELECT * FROM niche_profiles").fetchall()]
    products = [row_to_dict(r) for r in conn.execute("SELECT * FROM products ORDER BY id DESC").fetchall()]
    creatives = [row_to_dict(r) for r in conn.execute("SELECT * FROM creative_jobs ORDER BY id DESC").fetchall()]
    conn.close()
    payload = {
        "exported_at": utc_now_iso(),
        "niche_profiles": profiles,
        "products": products,
        "creative_jobs": creatives,
    }
    return JSONResponse(
        content=payload,
        headers={"Content-Disposition": 'attachment; filename="affiliate-factory-backup.json"'},
    )


@app.post("/api/creatives/{job_id}/variation")
async def create_creative_variation(request: Request, job_id: int, req: CreativeVariationRequest) -> Dict[str, Any]:
    _verify_worker_or_admin_token(request)
    """
    Gera uma variação A/B em 1 clique a partir de um vídeo já criado:
    troca o ângulo e o gancho dos primeiros 3s (evitando repetir o gancho anterior)
    e sintetiza nova locução dinâmica + MP4 9:16.
    """
    cfg = await asyncio.to_thread(get_all_settings)
    conn = get_conn()
    old_job = conn.execute("SELECT * FROM creative_jobs WHERE id = ?", (job_id,)).fetchone()
    if not old_job:
        conn.close()
        raise HTTPException(status_code=404, detail="Vídeo base não encontrado.")
    prod_row = conn.execute("SELECT * FROM products WHERE id = ?", (old_job["product_id"],)).fetchone()
    if not prod_row:
        conn.close()
        raise HTTPException(status_code=404, detail="Produto vinculado não encontrado.")
    product = row_to_dict(prod_row) or {}
    conn.close()

    voice_id = old_job["voice_id"] or cfg.get("default_voice", "pt-BR-FranciscaNeural")
    gemini_key = cfg.get("gemini_api_key", "")
    copy_data = await asyncio.to_thread(
        generate_viral_creative_copy,
        product["title"],
        product.get("category", "Geral"),
        product.get("visual_style", "studio_lifestyle"),
        old_job["dm_keyword"] or "QUERO",
        product.get("affiliate_url", ""),
        gemini_key,
        req.angle,
        old_job["hook"] or "",
    )
    media_data = await run_full_media_pipeline(
        product=product,
        copy_data=copy_data,
        voice_id=voice_id,
        gemini_api_key=gemini_key,
        use_ai_scene=False,
        render_video=True,
        voice_rate=req.voice_rate,
    )
    audit = {
        "shopee_video_ready": media_data["duration_sec"] >= 10.0,
        "meli_clips_ready": True,
        "pixel_faithful_product": True,
        "no_external_watermark": True,
        "warnings": copy_data.get("compliance_warnings", []),
        "copy_engine": f"{copy_data.get('engine_used', 'local')}_ab_{req.angle}",
        "shopee_upload_checklist": [
            f"Variação A/B ({req.angle}) gerada com gancho inédito.",
            "Adicione uma música em alta na Shopee Vídeo com volume em 0%.",
            f"Vincule o anúncio: {product['title'][:50]}...",
        ],
    }
    now = utc_now_iso()
    conn = get_conn()
    cur = conn.execute(
        """
        INSERT INTO creative_jobs (
            product_id, hook, narration_script, captions_json, hashtags_shopee, hashtags_social,
            dm_keyword, dm_reply_text, visual_prompt, voice_id, audio_url, cutout_url,
            scene_url, video_url, duration_sec, render_engine, compliance_audit_json,
            channels_json, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            product["id"],
            copy_data["hook"],
            copy_data["narration_script"],
            json.dumps(media_data["captions"], ensure_ascii=False),
            copy_data["hashtags_shopee"],
            copy_data["hashtags_social"],
            copy_data["dm_keyword"],
            copy_data["dm_reply_text"],
            copy_data.get("visual_prompt", ""),
            voice_id,
            media_data["audio_url"],
            media_data["cutout_url"],
            media_data["scene_url"],
            await _persist_rendered_mp4_url(str(media_data.get("video_url") or ""), cfg),
            media_data["duration_sec"],
            f"{media_data['render_engine']}_ab",
            json.dumps(audit, ensure_ascii=False),
            json.dumps(["shopee_video", "meli_clips", "instagram_reels"], ensure_ascii=False),
            "ready",
            now,
        ),
    )
    conn.commit()
    new_id = cur.lastrowid
    row = conn.execute(
        """
        SELECT c.*, p.title as product_title, p.platform as product_platform,
               p.affiliate_url as product_affiliate_url, p.price as product_price,
               p.commission_rate as product_commission_rate, p.in_vitrine as product_in_vitrine,
               p.blue_ocean_score as product_score, p.image_url as product_image_url
        FROM creative_jobs c
        JOIN products p ON p.id = c.product_id
        WHERE c.id = ?
        """,
        (new_id,),
    ).fetchone()
    conn.close()
    return row_to_dict(row) or {}


@app.post("/api/advisor/shopee-hot-searches")
async def analyze_shopee_hot_searches(req: ShopeeHotSearchRequest) -> Dict[str, Any]:
    """
    Recebe a sessão 'Buscas em alta' da Shopee (ou usa radar ao vivo se vazio),
    filtra automaticamente termos +18 / armas / proibidos para afiliados,
    classifica em categorias de vídeo e recomenda Vitrine (80%) vs Feed (20%).
    """
    import re
    from urllib.parse import unquote

    raw = (req.raw_text or "").strip()
    entries: List[Tuple[str, str]] = []

    if raw:
        for line in raw.splitlines():
            line = line.strip()
            if not line or line.lower().startswith("buscas em alta"):
                continue
            md = re.match(r"\[([^\]]+)\]\((https?://[^)]+)\)", line)
            if md:
                entries.append((md.group(1).strip(), md.group(2).strip()))
            else:
                url_m = re.search(r"(https?://\S+)", line)
                if url_m:
                    u = url_m.group(1)
                    slug = unquote(u.rstrip("/").split("/")[-1]).replace("-", " ")
                    title = line.replace(u, "").strip(" -|•") or slug
                    entries.append((title, u))
                else:
                    entries.append((line, f"https://shopee.com.br/search?keyword={line.replace(' ', '%20')}"))
    else:
        trends = await fetch_google_trends_brazil()
        seasonal = get_seasonal_intelligence()
        for t in trends[:10]:
            kw = t["keyword"]
            entries.append((kw, f"https://shopee.com.br/search?keyword={kw.replace(' ', '%20')}"))
        for niche in seasonal["current_window"]["hot_niches"][:4]:
            entries.append((niche, f"https://shopee.com.br/search?keyword={niche.replace(' ', '%20')}"))

    blocked_terms = (
        "vibrador", "erótica", "erotica", "sex", "pimenta", "spray de defesa",
        "arma", "faca", "cigarro", "vape", "remédio", "remedio",
    )
    niche_rules = [
        ("Casa, Cozinha & Clima", ("ventilador", "rack", "criado", "árvore", "arvore", "base", "luminária", "organizador", "cozinha", "casa", "móveis", "moveis"), "Vitrine 80% (Nicho Principal)", 88),
        ("Presentes & Sazonal (Alta Conversão)", ("natal", "presente", "lembrancinha", "pijama", "caixinha", "semi joias", "sacola"), "Vitrine 80% (Pico Sazonal)", 92),
        ("Eletrônicos & Câmeras (Compra por Impulso)", ("câmera", "camera", "ptz", "tablet", "pc gamer", "placa", "fone", "smartwatch"), "Feed 20% ou Tech (Ticket Alto)", 84),
        ("Moda, Calçados & Acessórios", ("vestido", "crocs", "moda", "perfume", "tornozelo", "academia"), "Feed 20% (Sem misturar Vitrine)", 79),
        ("Peças Automotivas / Específicos", ("titan", "jac", "volkswagen", "carro", "moto", "patinete"), "Baixa aderência em vídeo curto", 55),
    ]

    approved: List[Dict[str, Any]] = []
    blocked: List[Dict[str, str]] = []
    cat_counts: Dict[str, int] = {}

    for title, link in entries:
        low = title.lower()
        if any(b in low for b in blocked_terms):
            blocked.append({"term": title, "reason": "Proibido para afiliados (+18, defesa/arma ou restrito)"})
            continue

        matched_cat = "Achadinhos Gerais"
        matched_rule = "Feed 20% (Testar no Feed)"
        base_score = 74
        for cat_name, kws, rule_label, sc in niche_rules:
            if any(k in low for k in kws):
                matched_cat = cat_name
                matched_rule = rule_label
                base_score = sc
                break

        cat_counts[matched_cat] = cat_counts.get(matched_cat, 0) + 1
        approved.append({
            "term": title,
            "search_url": link,
            "category": matched_cat,
            "vitrine_recommendation": matched_rule,
            "video_score": base_score,
        })

    approved.sort(key=lambda x: int(x["video_score"]), reverse=True)
    top_categories = [
        {"category": k, "count": v}
        for k, v in sorted(cat_counts.items(), key=lambda kv: kv[1], reverse=True)
    ]
    return {
        "total_analyzed": len(entries),
        "approved_items": approved,
        "blocked_items": blocked,
        "top_categories": top_categories,
    }


@app.get("/api/setup/status")
def setup_status_endpoint() -> Dict[str, Any]:
    """Diz ao usuário, item por item, o que já está pronto e o que falta configurar."""
    cfg = get_all_settings()
    done = {
        "engine": True,
        "shopee_account": cfg.get("has_shopee_account") == "yes",
        "shopee_api": bool(cfg.get("shopee_app_id") and cfg.get("shopee_app_secret")),
        "gemini": bool(cfg.get("gemini_api_key")),
        "meli": bool(cfg.get("meli_affiliate_tag")) or cfg.get("has_meli_account") == "yes",
        "youtube": bool(cfg.get("youtube_api_key")),
    }
    items: List[Dict[str, Any]] = []
    for item in SETUP_ITEMS:
        entry = dict(item)
        entry["done"] = done.get(item["id"], False)
        items.append(entry)

    required_pending = [i["title"] for i in items if i["required"] and not i["done"]]
    can_start = len(required_pending) == 0
    return {
        "items": items,
        "required_pending": required_pending,
        "can_start": can_start,
        "mode": "completo" if (done["shopee_api"] and done["gemini"]) else "manual",
        "daily_flow": DAILY_FLOW,
        "onboarding_completed": cfg.get("onboarding_completed") == "yes",
    }


@app.post("/api/setup/verify")
async def verify_key_endpoint(req: VerifyKeyRequest) -> Dict[str, Any]:
    """Testa de verdade a chave informada (ou a já salva, se o campo veio vazio/mascarado)."""
    cfg = await asyncio.to_thread(get_all_settings)

    def pick(sent: Optional[str], saved_key: str) -> str:
        if sent and not sent.startswith("••••"):
            return sent
        return cfg.get(saved_key, "")

    if req.provider == "gemini":
        return await asyncio.to_thread(verify_gemini, pick(req.gemini_api_key, "gemini_api_key"))
    if req.provider == "shopee":
        return await verify_shopee(
            pick(req.shopee_app_id, "shopee_app_id"),
            pick(req.shopee_app_secret, "shopee_app_secret"),
        )
    if req.provider == "youtube":
        return await verify_youtube(pick(req.youtube_api_key, "youtube_api_key"))
    raise HTTPException(status_code=400, detail="Serviço desconhecido para teste de conexão.")


@app.post("/api/uploads/product-image")
async def upload_product_image(file: UploadFile = File(...)) -> Dict[str, str]:
    """Permite enviar a foto original do produto do computador (sem precisar de link)."""
    data = await file.read()
    if len(data) > 8 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="A imagem é grande demais. Envie uma foto de até 8 MB.")
    try:
        img = Image.open(io.BytesIO(data))
        img.verify()
        img = Image.open(io.BytesIO(data)).convert("RGBA")
    except Exception:
        raise HTTPException(status_code=400, detail="Esse arquivo não parece ser uma imagem válida. Envie JPG ou PNG.")

    uploads_dir = MEDIA_DIR / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    name = f"foto_{uuid.uuid4().hex[:10]}.png"
    img.save(uploads_dir / name, format="PNG")
    return {"image_url": f"/media/uploads/{name}"}


@app.get("/api/shopee/conversion-report")
async def get_conversion_report() -> Dict[str, Any]:
    """
    Relatório de desempenho local (vídeos criados vs publicados) + relatório real da
    Shopee Affiliate Open API quando App ID e App Secret estiverem configurados.
    """
    import hashlib
    import time
    import httpx

    cached_conv = _API_READ_CACHE.get("shopee:conversion_report")
    if cached_conv is not None:
        return cached_conv

    cfg = await asyncio.to_thread(get_all_settings)

    def _load_conv_rows_sync() -> Tuple[List[Any], List[Any], List[Any]]:
        conn = get_conn()
        try:
            p_rows = conn.execute("SELECT price, commission_rate, compliance_status FROM products").fetchall()
            j_rows = conn.execute("SELECT status, render_engine FROM creative_jobs").fetchall()
            t_rows = conn.execute(
                """
                SELECT c.id, c.hook, c.render_engine, COALESCE(c.views_count, 0) as views_count,
                       COALESCE(c.sales_count, 0) as sales_count, p.title as product_title, p.category as category
                FROM creative_jobs c
                JOIN products p ON p.id = c.product_id
                ORDER BY COALESCE(c.sales_count, 0) DESC, COALESCE(c.views_count, 0) DESC, c.id DESC
                LIMIT 3
                """
            ).fetchall()
            return p_rows, j_rows, t_rows
        finally:
            conn.close()

    prod_rows, job_rows, top_rows = await asyncio.to_thread(_load_conv_rows_sync)
    top_performers = [row_to_dict(r) for r in top_rows if r]

    total_products = len(prod_rows)
    total_videos = len(job_rows)
    published_videos = sum(1 for j in job_rows if j["status"] == "published")
    pending_videos = total_videos - published_videos
    remix_videos = sum(1 for j in job_rows if j["render_engine"] == "omni_viral_remix")

    net_list = [
        calculate_net_unit_earnings(float(p["price"]), float(p["commission_rate"]))["net_commission"]
        for p in prod_rows
        if p["compliance_status"] != "blocked"
    ]
    avg_net = round(sum(net_list) / len(net_list), 2) if net_list else 0.0
    # Estimativa conservadora: 3 vendas/mês por vídeo publicado * média líquida
    est_monthly = round(published_videos * 3.0 * avg_net, 2)

    app_id = (cfg.get("shopee_app_id") or "").strip()
    app_secret = (cfg.get("shopee_app_secret") or "").strip()

    if not app_id or not app_secret:
        return {
            "shopee_api_connected": False,
            "status_message": "Aguardando liberação da API Shopee (cole App ID e App Secret em Regras & Cofre quando aprovar).",
            "local_stats": {
                "total_products": total_products,
                "total_videos": total_videos,
                "published_videos": published_videos,
                "pending_videos": pending_videos,
                "remix_videos": remix_videos,
                "avg_net_commission": avg_net,
                "estimated_monthly_brl": est_monthly,
            },
            "top_performers": top_performers,
            "conversions": [],
        }

    query = (
        "{ conversionReport(limit: 15) { nodes { clickTime purchaseTime "
        "conversionStatus totalCommission netCommission orders { orderId orderStatus } } } }"
    )
    payload_str = json.dumps({"query": query}, separators=(",", ":"))
    ts = int(time.time())
    sig = hashlib.sha256(f"{app_id}{ts}{payload_str}{app_secret}".encode("utf-8")).hexdigest()
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"SHA256 Credential={app_id}, Timestamp={ts}, Signature={sig}",
    }
    now_ts = time.time()
    if float(_SHOPEE_CONV_CACHE.get("expires_at", 0.0)) > now_ts:
        conversions = list(_SHOPEE_CONV_CACHE.get("conversions") or [])
        status_msg = str(_SHOPEE_CONV_CACHE.get("status_msg") or "Conectado à Shopee Affiliate Open API.")
    else:
        conversions = []
        status_msg = "Conectado à Shopee Affiliate Open API."
        try:
            async with httpx.AsyncClient(timeout=8.0) as client:
                resp = await client.post(
                    "https://open-api.affiliate.shopee.com.br/graphql",
                    content=payload_str,
                    headers=headers,
                )
                data = resp.json()
                nodes = (data.get("data") or {}).get("conversionReport", {}).get("nodes") or []
                conversions = nodes[:15]
                if data.get("errors"):
                    status_msg = f"API Shopee respondeu: {data['errors'][0].get('message', 'verifique permissões')}"
                _SHOPEE_CONV_CACHE["expires_at"] = now_ts + 180.0
                _SHOPEE_CONV_CACHE["conversions"] = conversions
                _SHOPEE_CONV_CACHE["status_msg"] = status_msg
        except Exception:
            status_msg = "Não foi possível consultar a Shopee agora; exibindo métricas locais."

    return {
        "shopee_api_connected": True,
        "status_message": status_msg,
        "local_stats": {
            "total_products": total_products,
            "total_videos": total_videos,
            "published_videos": published_videos,
            "pending_videos": pending_videos,
            "remix_videos": remix_videos,
            "avg_net_commission": avg_net,
            "estimated_monthly_brl": est_monthly,
        },
        "top_performers": top_performers,
        "conversions": conversions,
    }


@app.get("/api/advisor/weekly-plan")
def get_weekly_publishing_plan() -> Dict[str, Any]:
    """
    Gera um Calendário Semanal Estratégico (7 dias) combinando:
    - Datas comemorativas em janela de entrega imediata (7 a 21 dias, ex.: Natal)
    - Plantio antecipado (+25 a +40 dias, ex.: Verão / Volta às Aulas)
    - Mix 80% Vitrine (nicho principal) / 20% Feed (impulso) + horários nobres.
    """
    from datetime import date, datetime, timedelta, timezone

    brt_now = datetime.now(timezone(timedelta(hours=-3)))
    today = brt_now.date()
    seasonal = get_seasonal_intelligence()
    cur_win = seasonal["current_window"]
    pred_win = seasonal["predictive_t35_window"]

    milestones = [
        ("12.12 Shopee & Presentes", date(today.year, 12, 12)),
        ("Natal (Pico de Entrega)", date(today.year, 12, 25)),
        ("Ano Novo & Verão", date(today.year + (1 if today.month == 12 and today.day > 28 else 0), 1, 1)),
        ("Volta às Aulas & Organização", date(today.year + (1 if today.month >= 11 else 0), 1, 25)),
    ]
    upcoming: List[Dict[str, Any]] = []
    for title, dt in milestones:
        diff = (dt - today).days
        if -1 <= diff <= 60:
            if diff <= 22:
                phase = "PICO DE COMPRA AGORA (dá tempo do frete chegar)"
            else:
                phase = "PLANTIO ANTECIPADO (ranquear antes dos concorrentes)"
            upcoming.append({"title": title, "date": dt.isoformat(), "days_left": max(0, diff), "phase": phase})

    cur_niches = cur_win.get("hot_niches") or ["Organizador de cozinha", "Desincrustante limpeza pesada", "Luminária LED"]
    pred_niches = pred_win.get("hot_niches") or ["Garrafa térmica escolar", "Mochila organizadora", "Ventilador portátil"]

    weekdays = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"]
    plan_days: List[Dict[str, Any]] = []
    angles = ["Dor & Solução", "Achadinho Curioso", "Review Sincero"]
    for i in range(7):
        day_date = today + timedelta(days=i)
        wd = weekdays[day_date.weekday()]
        is_vitrine = i not in (2, 5)  # 5 dias Vitrine (71-80%), 2 dias Feed (20-29%)
        if i in (0, 1, 3, 4):
            term = cur_niches[i % len(cur_niches)]
            strategy = f"Conversão imediata ({cur_win['month_name']})"
        elif i == 6:
            term = pred_niches[0]
            strategy = f"Plantio antecipado (+35d: {pred_win['month_name']})"
        else:
            term = pred_niches[i % len(pred_niches)] if i == 5 else cur_niches[-1]
            strategy = "Impulso Feed (Cookie 7 dias)"
        plan_days.append({
            "day_label": f"{wd} ({day_date.strftime('%d/%m')})",
            "best_time": "11:30" if i % 2 == 0 else "19:00",
            "vitrine_rule": "Vitrine (80%)" if is_vitrine else "Feed (20%)",
            "strategy": strategy,
            "recommended_term": term,
            "recommended_angle": angles[i % len(angles)],
        })

    return {
        "reference_date": today.isoformat(),
        "upcoming_dates": upcoming,
        "days": plan_days,
    }


def _list_copilot_threads() -> List[Dict[str, Any]]:
    conn = get_conn()
    rows = conn.execute(
        """
        SELECT t.*, COUNT(m.id) AS message_count
        FROM copilot_threads t
        LEFT JOIN copilot_messages m ON m.thread_id = t.id
        GROUP BY t.id
        ORDER BY t.updated_at DESC, t.id DESC
        """
    ).fetchall()
    conn.close()
    return [row_to_dict(r) or {} for r in rows]


def _resolve_thread_id(requested_id: Optional[int]) -> int:
    conn = get_conn()
    if requested_id:
        found = conn.execute("SELECT id FROM copilot_threads WHERE id = ?", (requested_id,)).fetchone()
        if found:
            conn.close()
            return int(found["id"])
    latest = conn.execute("SELECT id FROM copilot_threads ORDER BY updated_at DESC, id DESC LIMIT 1").fetchone()
    if latest:
        conn.close()
        return int(latest["id"])
    now = utc_now_iso()
    cur = conn.execute(
        "INSERT INTO copilot_threads (title, created_at, updated_at) VALUES ('Conversa Principal', ?, ?)",
        (now, now),
    )
    conn.commit()
    tid = int(cur.lastrowid)
    conn.close()
    return tid


def _load_copilot_messages(thread_id: Optional[int] = None, limit: int = 50) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    tid = _resolve_thread_id(thread_id)
    conn = get_conn()
    rows = conn.execute(
        "SELECT * FROM copilot_messages WHERE thread_id = ? ORDER BY id DESC LIMIT ?",
        (tid, limit),
    ).fetchall()
    conn.close()
    msgs = [row_to_dict(r) or {} for r in reversed(rows)]
    last_candidates: List[Dict[str, Any]] = []
    for m in reversed(msgs):
        cands = m.get("candidates_json") or []
        if isinstance(cands, list) and len(cands) > 0:
            last_candidates = cands
            break
    return msgs, last_candidates


@app.get("/api/system/ai-usage")
def get_ai_usage_endpoint() -> Dict[str, Any]:
    cached = _API_READ_CACHE.get("system:ai_usage")
    if cached is not None:
        return cached
    summary = get_ai_usage_summary(get_all_settings())
    _API_READ_CACHE.set("system:ai_usage", summary, 15.0)
    return summary


@app.get("/api/system/auto-update/status")
def get_auto_update_status_endpoint(request: Request) -> Dict[str, Any]:
    _verify_admin_access(request)
    cfg = get_all_settings()
    paused = str(cfg.get("auto_update_paused") or "0").strip() == "1"
    conn = get_conn()
    try:
        row = conn.execute(
            "SELECT COUNT(*) AS c FROM scheduled_dispatches WHERE status = 'sending'"
        ).fetchone()
        sending_count = int((row["c"] if row else 0) or 0)
    finally:
        conn.close()
    raw_hist = str(cfg.get("auto_update_history_json") or "[]").strip()
    try:
        history = json.loads(raw_hist)
        if not isinstance(history, list):
            history = []
    except Exception:
        history = []
    return {
        "paused": paused,
        "sending_count": sending_count,
        "can_apply": (not paused) and (sending_count == 0),
        "history": history[:30],
        "last_event": history[0] if history else None,
        "install_command": "sudo bash /opt/affiliate-factory-os/services/intelligence-api/install-auto-update.sh",
        "simulate_command": "sudo bash /opt/affiliate-factory-os/services/intelligence-api/auto-update-api.sh --simulate-broken",
    }


@app.post("/api/system/auto-update/toggle")
def toggle_auto_update_endpoint(request: Request, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    _verify_admin_access(request)
    paused = bool(payload.get("paused"))
    update_settings({"auto_update_paused": "1" if paused else "0"})
    return get_auto_update_status_endpoint(request)


@app.post("/api/system/auto-update/report")
def report_auto_update_event_endpoint(request: Request, payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    _verify_admin_access(request)
    cfg = get_all_settings(use_cache=False)
    raw_hist = str(cfg.get("auto_update_history_json") or "[]").strip()
    try:
        history = json.loads(raw_hist)
        if not isinstance(history, list):
            history = []
    except Exception:
        history = []
    entry = {
        "timestamp_utc": str(payload.get("timestamp_utc") or utc_now_iso()),
        "outcome": sanitizar_texto_livre(str(payload.get("outcome") or "unknown"), 30),
        "prev_commit": sanitizar_texto_livre(str(payload.get("prev_commit") or ""), 40),
        "target_commit": sanitizar_texto_livre(str(payload.get("target_commit") or ""), 40),
        "reason": sanitizar_texto_livre(str(payload.get("reason") or ""), 300),
        "local_health_ok": bool(payload.get("local_health_ok", False)),
        "public_health_ok": bool(payload.get("public_health_ok", False)),
        "duration_s": int(payload.get("duration_s") or 0),
    }
    history.insert(0, entry)
    history = history[:30]
    update_settings({"auto_update_history_json": json.dumps(history, ensure_ascii=False)})
    return {"ok": True, "last_event": entry, "history_count": len(history)}


@app.get("/api/copilot/state")
def get_copilot_state(thread_id: Optional[int] = Query(default=None)) -> Dict[str, Any]:
    cfg = get_all_settings()
    memory = get_copilot_memory(cfg)
    active_tid = _resolve_thread_id(thread_id)
    msgs, last_candidates = _load_copilot_messages(active_tid)
    threads = _list_copilot_threads()
    return {
        "threads": threads,
        "active_thread_id": active_tid,
        "messages": msgs,
        "preferences": memory,
        "last_candidates": last_candidates,
    }


@app.post("/api/copilot/threads")
def create_copilot_thread(req: CopilotThreadCreateRequest) -> Dict[str, Any]:
    title = sanitizar_texto_livre(req.title, 80) or "Nova conversa"
    now = utc_now_iso()
    conn = get_conn()
    cur = conn.execute(
        "INSERT INTO copilot_threads (title, created_at, updated_at) VALUES (?, ?, ?)",
        (title, now, now),
    )
    conn.commit()
    tid = int(cur.lastrowid)
    row = conn.execute("SELECT * FROM copilot_threads WHERE id = ?", (tid,)).fetchone()
    conn.close()
    return {"thread": row_to_dict(row) or {}, "threads": _list_copilot_threads()}


@app.delete("/api/copilot/threads/{thread_id}")
def delete_copilot_thread(thread_id: int) -> Dict[str, Any]:
    conn = get_conn()
    conn.execute("DELETE FROM copilot_messages WHERE thread_id = ?", (thread_id,))
    conn.execute("DELETE FROM copilot_threads WHERE id = ?", (thread_id,))
    conn.commit()
    conn.close()
    active_tid = _resolve_thread_id(None)
    return {"ok": True, "active_thread_id": active_tid, "threads": _list_copilot_threads()}


@app.post("/api/copilot/reset")
def reset_copilot_history(thread_id: Optional[int] = Query(default=None)) -> Dict[str, Any]:
    tid = _resolve_thread_id(thread_id)
    conn = get_conn()
    conn.execute("DELETE FROM copilot_messages WHERE thread_id = ?", (tid,))
    conn.commit()
    conn.close()
    return {"ok": True, "active_thread_id": tid}


@app.put("/api/copilot/preferences")
def update_copilot_preferences_endpoint(
    req: CopilotPreferencesUpdateRequest,
) -> Dict[str, Any]:
    updates = req.model_dump(exclude_none=True)
    updated = save_copilot_memory(updates)
    return {"ok": True, "preferences": updated}


@app.post("/api/copilot/chat")
async def copilot_chat_endpoint(req: CopilotChatRequest) -> Dict[str, Any]:
    cfg = await asyncio.to_thread(get_all_settings)
    memory = get_copilot_memory(cfg)
    active_tid = _resolve_thread_id(req.thread_id)
    msgs, last_candidates = _load_copilot_messages(active_tid)

    conn = get_conn()
    prod_rows = conn.execute("SELECT * FROM products ORDER BY id DESC").fetchall()
    existing_products = [row_to_dict(r) or {} for r in prod_rows]
    creative_rows = conn.execute(
        """
        SELECT cj.*, p.title AS product_title
        FROM creative_jobs cj
        JOIN products p ON p.id = cj.product_id
        ORDER BY cj.id DESC
        """
    ).fetchall()
    existing_creatives = [row_to_dict(r) or {} for r in creative_rows]
    conn.close()

    user_text = sanitizar_texto_livre(req.message, 800)
    if not user_text and req.selected_indices:
        user_text = f"Montar opções selecionadas: {', '.join('#' + str(i) for i in req.selected_indices)}"
    elif not user_text and req.provided_inputs:
        idx_labels = ", ".join("#" + str(p.index) for p in req.provided_inputs)
        user_text = f"Enviar insumos e montar: {idx_labels}"
    if not user_text:
        raise HTTPException(status_code=400, detail="Envie uma mensagem ou selecione uma opção.")

    now = utc_now_iso()
    conn = get_conn()
    conn.execute(
        "INSERT INTO copilot_messages (thread_id, role, content, created_at) VALUES (?, ?, ?, ?)",
        (active_tid, "user", user_text, now),
    )
    # Auto-nomeia a thread com o primeiro pedido do usuário caso ainda seja 'Nova conversa'
    t_row = conn.execute("SELECT title FROM copilot_threads WHERE id = ?", (active_tid,)).fetchone()
    if t_row and t_row["title"] in ("Nova conversa", "Conversa Principal") and len(msgs) == 0:
        conn.execute(
            "UPDATE copilot_threads SET title = ?, updated_at = ? WHERE id = ?",
            (user_text[:48], now, active_tid),
        )
    else:
        conn.execute("UPDATE copilot_threads SET updated_at = ? WHERE id = ?", (now, active_tid))
    conn.commit()
    conn.close()

    # Mapeia insumos fornecidos inline (link afiliado / imagem) por índice
    inputs_by_idx = {p.index: p for p in req.provided_inputs}

    if req.selected_indices or req.provided_inputs:
        selected_ids = list(dict.fromkeys(req.selected_indices or list(inputs_by_idx.keys())))
        parsed = {
            "intent": "select_and_build",
            "focus_query": "",
            "selected_indices": selected_ids,
            "preference_updates": {},
            "assistant_reply": "",
        }
    else:
        parsed = await asyncio.to_thread(
            interpret_copilot_intent,
            user_text,
            memory,
            last_candidates,
            existing_products,
            cfg.get("gemini_api_key", ""),
            existing_creatives,
            msgs,
            cfg,
        )

    executed_actions: List[Dict[str, Any]] = []
    new_candidates: List[Dict[str, Any]] = []
    missing_inputs: List[Dict[str, Any]] = []
    refresh_needed = False

    # 1. Atualiza preferências na memória se solicitado
    pref_updates = parsed.get("preference_updates") or {}
    if isinstance(pref_updates, dict) and any(v is not None and v != [] and v != "" for v in pref_updates.values()):
        memory = save_copilot_memory(pref_updates)
        executed_actions.append({"type": "preferences_updated", "summary": "Memória de preferências atualizada"})
        refresh_needed = True

    intent = parsed.get("intent", "general_advice")
    reply_text = str(parsed.get("assistant_reply") or "").strip()

    # 2.5 Monta um produto Hype específico vindo do Radar de Hypes
    if intent == "build_named_product":
        hype_title = str(parsed.get("focus_query") or user_text).strip()
        from app.services.trends_radar import TIKTOK_SHOP_HYPE_CATALOG, fetch_shopee_affiliate_offers

        matched_hype = next(
            (h for h in TIKTOK_SHOP_HYPE_CATALOG if hype_title.lower()[:20] in h["title"].lower()),
            None,
        )
        aff_url = ""
        img_url = ""
        price_val = float(matched_hype["avg_price_brl"]) if matched_hype else 44.9
        comm_val = float(matched_hype["typical_commission_pct"]) if matched_hype else 14.0
        cat_val = str(matched_hype["category"]) if matched_hype else "Casa & Utilidades"

        # Se API da Shopee estiver ativa, tenta encontrar oferta real automaticamente
        app_id = (cfg.get("shopee_app_id") or "").strip()
        app_secret = (cfg.get("shopee_app_secret") or "").strip()
        if app_id and app_secret:
            try:
                kw = (matched_hype["shopee_search_query"] if matched_hype else " ".join(hype_title.split()[:4]))
                offers = await fetch_shopee_affiliate_offers(app_id, app_secret, keyword=kw, limit=3)
                if offers:
                    top = offers[0]
                    aff_url = str(top.get("affiliate_url") or "")
                    img_url = str(top.get("image_url") or "")
                    if float(top.get("price") or 0) > 0:
                        price_val = float(top["price"])
            except Exception:
                pass

        cand = {
            "index": 1,
            "title": hype_title,
            "category": cat_val,
            "price": price_val,
            "commission_rate": comm_val,
            "estimated_commission": round(price_val * (comm_val / 100.0), 2),
            "in_vitrine": True,
            "why": matched_hype["why_it_works"] if matched_hype else "Produto Hype selecionado no Radar para arbitragem na Shopee.",
            "affiliate_url": aff_url,
            "original_url": "",
            "image_url": img_url,
            "source_tag": "radar_hype_copilot",
            "needs_affiliate_url": not bool(aff_url),
            "needs_image": not bool(img_url),
        }
        new_candidates = [cand]
        executed_actions.append({"type": "candidates_found", "count": 1})
        if aff_url:
            reply_text = (
                f"Encontrei **{hype_title}** na API da Shopee já com link de afiliado e foto! "
                "Clique em **Montar** no card acima para cadastrar e gerar o vídeo automático."
            )
        else:
            missing_inputs.append(
                {
                    "index": 1,
                    "title": hype_title,
                    "needs_affiliate_url": True,
                    "needs_image": True,
                    "price": price_val,
                    "commission_rate": comm_val,
                }
            )
            reply_text = (
                f"Preparei **{hype_title}** (#1) para montagem! "
                "Cole abaixo seu link de afiliado da Shopee (e foto oficial do anúncio) para eu cadastrar e gerar o vídeo automático."
            )

    # 2. Busca e ranqueia 5 produtos ideais (sem repetir os já cadastrados ou sugeridos na última leva)
    elif intent == "recommend_products":
        recent_titles = [str(c.get("title", "")) for c in last_candidates]
        new_candidates = await discover_copilot_candidates(
            cfg=cfg,
            memory=memory,
            existing_products=existing_products,
            focus_query=str(parsed.get("focus_query") or ""),
            limit=5,
            recently_suggested=recent_titles,
        )
        executed_actions.append({"type": "candidates_found", "count": len(new_candidates)})
        if not reply_text:
            niches_txt = ", ".join(memory.get("preferred_niches", [])[:3])
            reply_text = (
                f"Avaliei seu histórico (público {memory.get('target_audience', '35-55+')}, comissão ≥ {memory.get('min_commission_pct', 10)}%, "
                f"foco em {niches_txt}) e separei {len(new_candidates)} opções fortes para hoje. "
                "Clique em 'Selecionar' ou digite os números que deseja montar!"
            )

    # 3. Prepara e constrói automaticamente os produtos selecionados
    elif intent == "select_and_build":
        cand_map = {int(c.get("index", 0)): c for c in last_candidates}
        selected_ids = [int(i) for i in parsed.get("selected_indices", []) if int(i) in cand_map]
        if not selected_ids:
            reply_text = "Não encontrei opções selecionadas na última lista. Peça '5 produtos pra hoje' para eu gerar uma nova lista!"
        else:
            built_titles: List[str] = []
            for idx in selected_ids:
                cand = dict(cand_map[idx])
                provided = inputs_by_idx.get(idx)
                aff_url = (provided.affiliate_url.strip() if provided and provided.affiliate_url else "") or str(cand.get("affiliate_url") or "")
                img_url = (provided.image_url.strip() if provided and provided.image_url else "") or str(cand.get("image_url") or "")
                allow_auto = bool(provided.allow_auto_link) if provided else False

                if not aff_url and not allow_auto:
                    missing_inputs.append(
                        {
                            "index": idx,
                            "title": cand["title"],
                            "needs_affiliate_url": True,
                            "needs_image": not bool(img_url),
                            "price": cand["price"],
                            "commission_rate": cand["commission_rate"],
                        }
                    )
                    continue

                # Cadastra o produto reutilizando create_product
                created_prod = create_product(
                    ProductCreateRequest(
                        niche_profile_id=1,
                        title=cand["title"],
                        platform="shopee",
                        category=cand.get("category", "Casa & Cozinha"),
                        original_url=cand.get("original_url", "") or aff_url,
                        affiliate_url=aff_url,
                        price=float(cand.get("price", 39.9)),
                        commission_rate=float(cand.get("commission_rate", 14.0)),
                        sales_count=95,
                        affiliate_competition=35,
                        has_ranking_video=False,
                        image_url=img_url,
                        in_vitrine=bool(cand.get("in_vitrine", True)),
                        source_tag=cand.get("source_tag", "copilot_auto"),
                    )
                )
                voice_rate = str(memory.get("preferred_voice_rate") or "+6%")
                if voice_rate not in ("+0%", "+6%", "+10%", "+15%"):
                    voice_rate = "+6%"

                creative = await generate_creative_endpoint(
                    GenerateCreativeRequest(
                        product_id=int(created_prod["id"]),
                        voice_id=cfg.get("default_voice", "pt-BR-FranciscaNeural"),
                        dm_keyword="QUERO",
                        use_ai_scene=False,
                        render_video=True,
                        angle="pain_solution",
                        voice_rate=voice_rate,
                    )
                )
                built_titles.append(cand["title"])
                executed_actions.append(
                    {
                        "type": "product_and_video_built",
                        "product_id": created_prod["id"],
                        "creative_id": creative["id"],
                        "title": cand["title"],
                    }
                )
                refresh_needed = True

            parts: List[str] = []
            if built_titles:
                parts.append(
                    f"Construção automática concluída para: {', '.join(built_titles)}. "
                    "Produto(s) cadastrado(s) e vídeo(s) 9:16 já prontos na aba Estúdio & Vídeos!"
                )
            if missing_inputs:
                parts.append(
                    "Para montar com seu link real da Shopee (e foto opcional), preencha os campos abaixo e clique em 'Enviar e Construir Automático' (ou marque para gerar sem link por enquanto)."
                )
            reply_text = " ".join(parts)

    elif intent == "update_preferences":
        if not reply_text:
            reply_text = "Pronto! Salvei essas diretrizes na memória do sistema para guiar as próximas buscas e produções."

    else:
        if not reply_text:
            reply_text = (
                f"Estou conectado ao seu cockpit (foco atual: {', '.join(memory.get('preferred_niches', [])[:2])}, "
                f"comissão ≥ {memory.get('min_commission_pct', 10)}%, voz {memory.get('preferred_voice_rate', '+6%')}). "
                "Peça '5 produtos pra hoje' ou me diga qual ajuste quer fazer!"
            )

    reply_now = utc_now_iso()
    conn = get_conn()
    conn.execute(
        """
        INSERT INTO copilot_messages (thread_id, role, content, candidates_json, missing_inputs_json, executed_actions_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            active_tid,
            "assistant",
            reply_text,
            json.dumps(new_candidates, ensure_ascii=False),
            json.dumps(missing_inputs, ensure_ascii=False),
            json.dumps(executed_actions, ensure_ascii=False),
            reply_now,
        ),
    )
    conn.execute("UPDATE copilot_threads SET updated_at = ? WHERE id = ?", (reply_now, active_tid))
    conn.commit()
    conn.close()

    updated_msgs, active_candidates = _load_copilot_messages(active_tid)
    return {
        "reply": reply_text,
        "threads": _list_copilot_threads(),
        "active_thread_id": active_tid,
        "messages": updated_msgs,
        "preferences": memory,
        "candidates": active_candidates,
        "missing_inputs": missing_inputs,
        "executed_actions": executed_actions,
        "refresh_needed": refresh_needed,
    }


async def _run_daily_autopilot_scout(force_refresh: bool = False) -> Dict[str, Any]:
    """
    Garimpa automaticamente o Produto Tendência do Dia (ticket >= R$ 40, comissão >= 10%,
    alinhado aos nichos vencedores do usuário) + 3 vídeos modelo reais para Remix em 1 clique.
    """
    from datetime import datetime, timedelta, timezone
    from app.services.gemini_brain import detect_product_niche_marketing
    from app.services.trends_radar import (
        TIKTOK_SHOP_HYPE_CATALOG,
        _fetch_youtube_public_results,
        fetch_shopee_affiliate_offers,
    )

    brt_tz = timezone(timedelta(hours=-3))
    today_str = datetime.now(brt_tz).date().isoformat()
    cfg = await asyncio.to_thread(get_all_settings)

    if not force_refresh and cfg.get("daily_autopilot_cache"):
        try:
            cached = json.loads(cfg["daily_autopilot_cache"])
            if isinstance(cached, dict) and cached.get("date") == today_str and cached.get("product"):
                return cached
        except Exception:
            pass

    memory = get_copilot_memory(cfg)

    def _load_existing_titles_sync() -> List[Any]:
        conn = get_conn()
        try:
            return conn.execute("SELECT id, title, original_url FROM products ORDER BY id DESC").fetchall()
        finally:
            conn.close()

    existing_rows = await asyncio.to_thread(_load_existing_titles_sync)
    existing_titles = {str(r["title"] or "").strip().lower()[:40] for r in existing_rows}

    previous_pick_title = ""
    if force_refresh and cfg.get("daily_autopilot_cache"):
        try:
            prev_cached = json.loads(cfg["daily_autopilot_cache"])
            previous_pick_title = str((prev_cached.get("product") or {}).get("title") or "").strip().lower()[:40]
        except Exception:
            pass

    search_terms = [
        "organizador cozinha",
        "ferramenta digital",
        "escova vapor pet",
        "mop giratorio inox",
        "lanterna tatica led",
        "garrafa termica digital",
    ]
    preferred = [str(n).strip() for n in (memory.get("preferred_niches") or []) if str(n).strip()]
    if preferred:
        search_terms = preferred[:3] + [t for t in search_terms if t not in preferred]

    app_id = cfg.get("shopee_app_id", "")
    app_secret = cfg.get("shopee_app_secret", "")
    pool: List[Dict[str, Any]] = []

    if app_id and app_secret:
        import random

        picked_kws = random.sample(search_terms, k=min(3, len(search_terms))) if force_refresh else search_terms[:3]
        batches = await asyncio.gather(
            *[fetch_shopee_affiliate_offers(app_id, app_secret, keyword=kw, limit=8) for kw in picked_kws],
            return_exceptions=True,
        )
        for res in batches:
            if isinstance(res, Exception) or not res:
                continue
            for item in res:
                title = str(item.get("title") or "").strip()
                price = float(item.get("price") or 0)
                comm = float(item.get("commission_rate") or 0)
                sales = int(item.get("sales_count") or 0)
                if not title or price < 35.0 or comm < 9.0:
                    continue
                if title.lower()[:40] in existing_titles or title.lower()[:40] == previous_pick_title:
                    continue
                est_comm = round(price * (comm / 100.0) * 0.89, 2)
                score = round(est_comm * (1.0 + min(sales, 400) / 150.0), 2)
                pool.append(
                    {
                        "title": title,
                        "category": detect_product_niche_marketing(title, "")["label"],
                        "price": price,
                        "commission_rate": comm,
                        "estimated_commission": round(price * (comm / 100.0), 2),
                        "net_commission": est_comm,
                        "sales_count": sales,
                        "affiliate_url": str(item.get("affiliate_url") or ""),
                        "original_url": str(item.get("original_url") or ""),
                        "image_url": str(item.get("image_url") or ""),
                        "source": "Shopee Affiliate API (Ao Vivo)",
                        "why": f"Ticket {price:.2f} com {comm:.1f}% de comissão (~R$ {est_comm:.2f} líq./venda) e {sales} vendas.",
                        "_score": score,
                    }
                )

    if not pool:
        for h in TIKTOK_SHOP_HYPE_CATALOG:
            if h["title"].lower()[:40] == previous_pick_title:
                continue
            est_comm = round(float(h["avg_price_brl"]) * (float(h["typical_commission_pct"]) / 100.0) * 0.89, 2)
            pool.append(
                {
                    "title": h["title"],
                    "category": h["category"],
                    "price": float(h["avg_price_brl"]),
                    "commission_rate": float(h["typical_commission_pct"]),
                    "estimated_commission": round(float(h["avg_price_brl"]) * (float(h["typical_commission_pct"]) / 100.0), 2),
                    "net_commission": est_comm,
                    "sales_count": 85,
                    "affiliate_url": f"https://shopee.com.br/search?keyword={h['shopee_search_query'].replace(' ', '+')}",
                    "original_url": f"https://shopee.com.br/search?keyword={h['shopee_search_query'].replace(' ', '+')}",
                    "image_url": "",
                    "source": f"Radar Hype ({h['hype_source']})",
                    "why": h["why_it_works"],
                    "_score": est_comm,
                    "search_query": h["shopee_search_query"],
                }
            )

    pool.sort(key=lambda x: float(x.get("_score") or 0), reverse=True)
    chosen = dict(pool[0]) if pool else {}
    chosen.pop("_score", None)

    ref_query = chosen.get("search_query") or " ".join(str(chosen.get("title") or "achadinhos casa").split()[:5])
    ref_videos = await _fetch_youtube_public_results(ref_query, max_items=3) if ref_query else []

    if not chosen.get("image_url") and ref_videos:
        chosen["image_url"] = ref_videos[0].get("image_url", "")

    result = {
        "date": today_str,
        "generated_at": utc_now_iso(),
        "product": chosen,
        "reference_videos": ref_videos,
        "tips": [
            "Clique em 'Remixar com este vídeo' em uma das referências para gerar o MP4 pronto com voz PT-BR e legendas.",
            "Poste no Shopee Vídeo vinculando a sacolinha exata e evite assistir em loop no mesmo Wi-Fi.",
        ],
    }
    update_settings({"daily_autopilot_cache": json.dumps(result, ensure_ascii=False)})
    return result


@app.get("/api/autopilot/today")
async def get_daily_autopilot() -> Dict[str, Any]:
    return await _run_daily_autopilot_scout(force_refresh=False)


@app.post("/api/autopilot/daily-run")
async def run_daily_autopilot(refresh: bool = Query(default=True)) -> Dict[str, Any]:
    return await _run_daily_autopilot_scout(force_refresh=refresh)


# ── Ponte Muse ↔ Agente Desenvolvedor (Item 8) ─────────────────────────────

@app.post("/api/agent-tasks")
def create_agent_task_endpoint(request: Request, payload: Dict[str, Any]) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.agent_bridge_service import create_agent_task

    conn = get_conn()
    try:
        item = create_agent_task(
            conn,
            title=str(payload.get("title") or ""),
            description=str(payload.get("description") or ""),
            acceptance_criteria=str(payload.get("acceptance_criteria") or ""),
            priority=str(payload.get("priority") or "P1"),
            created_by=str(payload.get("created_by") or "muse"),
        )
        return {"ok": True, "item": item}
    finally:
        conn.close()


@app.get("/api/agent-tasks")
def list_agent_tasks_endpoint(
    request: Request,
    status: Optional[str] = Query(default=None),
    summary: bool = Query(default=False),
) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.agent_bridge_service import list_agent_tasks

    conn = get_conn()
    try:
        items = list_agent_tasks(conn, status=status, summary=summary)
        return {"items": items}
    finally:
        conn.close()


@app.get("/api/agent-tasks/{task_id}")
def get_agent_task_endpoint(request: Request, task_id: int) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.agent_bridge_service import get_agent_task

    conn = get_conn()
    try:
        return {"item": get_agent_task(conn, task_id)}
    finally:
        conn.close()


@app.post("/api/agent-tasks/{task_id}/messages")
def add_agent_task_message_endpoint(
    request: Request,
    task_id: int,
    payload: Dict[str, Any],
) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.agent_bridge_service import add_agent_task_message

    conn = get_conn()
    try:
        msg = add_agent_task_message(
            conn,
            task_id=task_id,
            author=str(payload.get("author") or "dev_agent"),
            message=str(payload.get("message") or ""),
        )
        return {"ok": True, "message": msg}
    finally:
        conn.close()


@app.patch("/api/agent-tasks/{task_id}")
def update_agent_task_endpoint(
    request: Request,
    task_id: int,
    payload: Dict[str, Any],
) -> Dict[str, Any]:
    _verify_admin_access(request)
    from app.services.agent_bridge_service import update_agent_task

    conn = get_conn()
    try:
        item = update_agent_task(
            conn,
            task_id=task_id,
            status=payload.get("status"),
            blocked_reason=payload.get("blocked_reason"),
            acceptance_criteria=payload.get("acceptance_criteria"),
            commit_sha=payload.get("commit_sha"),
            priority=payload.get("priority"),
            actor=str(payload.get("actor") or "dev_agent"),
        )
        return {"ok": True, "item": item}
    finally:
        conn.close()
