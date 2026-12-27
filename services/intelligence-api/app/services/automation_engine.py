from __future__ import annotations

import asyncio
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

import httpx

BRASILIA_TZ = ZoneInfo("America/Sao_Paulo")
QUIET_WINDOW_START_HOUR = 8   # 08:00 BRT
QUIET_WINDOW_END_HOUR = 22    # 22:00 BRT


def is_within_business_window(dt_brt: Optional[datetime] = None) -> bool:
    """Garante disparos automáticos apenas entre 08:00 e 22:00 (horário de Brasília)."""
    now_brt = dt_brt or datetime.now(BRASILIA_TZ)
    return QUIET_WINDOW_START_HOUR <= now_brt.hour < QUIET_WINDOW_END_HOUR


def cleanup_old_media_files(max_keep_videos: int = 25, max_keep_stories: int = 40) -> int:
    """Remove mídias antigas do disco para evitar estouro de armazenamento no plano gratuito."""
    removed = 0
    if not MEDIA_DIR.exists():
        return 0
    for ext, limit in ((".mp4", max_keep_videos), (".png", max_keep_stories), (".mp3", max_keep_videos)):
        files = sorted(
            [p for p in MEDIA_DIR.glob(f"*{ext}") if p.is_file()],
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        for old_file in files[limit:]:
            try:
                old_file.unlink()
                removed += 1
            except Exception:
                pass
    return removed

from app.database import MEDIA_DIR, get_all_settings, get_conn, row_to_dict, utc_now_iso
from app.services.story_generator import generate_story_asset
from app.services.template_renderer import render_dispatch_message
from app.services.trends_radar import fetch_shopee_affiliate_offers, inspect_product_url


async def telegram_get_me(bot_token: str) -> Dict[str, Any]:
    if not bot_token:
        return {"ok": False, "error": "Token do bot não configurado."}
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            r = await client.get(f"https://api.telegram.org/bot{bot_token}/getMe")
            return r.json()
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


async def send_telegram_message(
    bot_token: str,
    chat_id: str,
    text: str,
    photo_url: str = "",
) -> Dict[str, Any]:
    """Envia foto + legenda (ou texto) via Telegram Bot API oficial."""
    if not bot_token or not chat_id:
        return {"ok": False, "error": "Token ou Chat ID do Telegram ausente."}

    api_base = f"https://api.telegram.org/bot{bot_token}"
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            if photo_url and photo_url.startswith("/media/"):
                local_file = (MEDIA_DIR / photo_url.removeprefix("/media/")).resolve()
                if local_file.exists():
                    with open(local_file, "rb") as fh:
                        resp = await client.post(
                            f"{api_base}/sendPhoto",
                            data={"chat_id": chat_id, "caption": text[:1024]},
                            files={"photo": (local_file.name, fh, "image/png")},
                        )
                        return resp.json()
            if photo_url and photo_url.startswith("http"):
                resp = await client.post(
                    f"{api_base}/sendPhoto",
                    json={"chat_id": chat_id, "photo": photo_url, "caption": text[:1024]},
                )
                return resp.json()

            resp = await client.post(
                f"{api_base}/sendMessage",
                json={"chat_id": chat_id, "text": text[:4096], "disable_web_page_preview": False},
            )
            return resp.json()
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


async def execute_dispatch_item(dispatch_id: int) -> Dict[str, Any]:
    """Executa imediatamente um item de scheduled_dispatches."""
    conn = get_conn()
    row = conn.execute("SELECT * FROM scheduled_dispatches WHERE id = ?", (dispatch_id,)).fetchone()
    item = row_to_dict(row)
    if not item:
        conn.close()
        return {"ok": False, "error": "Agendamento não encontrado."}

    cfg = get_all_settings()
    channel = str(item.get("channel") or "telegram")
    now = utc_now_iso()

    if channel == "telegram":
        bot_token = cfg.get("telegram_bot_token", "")
        chat_id = str(item.get("target_group") or cfg.get("telegram_channel_id") or cfg.get("telegram_admin_chat_id") or "").strip()
        res = await send_telegram_message(
            bot_token=bot_token,
            chat_id=chat_id,
            text=str(item.get("payload_text") or ""),
            photo_url=str(item.get("media_url") or ""),
        )
        ok = bool(res.get("ok"))
        err = "" if ok else str(res.get("description") or res.get("error") or "Falha no envio Telegram")
        conn.execute(
            "UPDATE scheduled_dispatches SET status = ?, sent_at = ?, error_message = ? WHERE id = ?",
            ("sent" if ok else "failed", now if ok else "", err[:250], dispatch_id),
        )
        conn.commit()
        conn.close()
        return {"ok": ok, "error": err}

    # WhatsApp queue: NUNCA marcar como enviado no backend sem entrega real do Worker/Extensão
    conn.close()
    return {
        "ok": False,
        "error": "Itens da fila WhatsApp só podem ser marcados como enviados pelo Worker Baileys (com ID da mensagem) ou pela Extensão Chrome após confirmação no grupo.",
    }


async def run_autopilot_routine(routine_id: int) -> Dict[str, Any]:
    """
    Executa uma rotina do Piloto Automático (ex: todo dia às 07:00h):
    garimpa Shopee Open API dentro do nicho + teto de preço, gera Story + Texto e agenda/dispara.
    """
    conn = get_conn()
    row = conn.execute("SELECT * FROM autopilot_routines WHERE id = ?", (routine_id,)).fetchone()
    routine = row_to_dict(row)
    if not routine:
        conn.close()
        return {"ok": False, "error": "Rotina não encontrada."}

    cfg = get_all_settings()
    app_id = cfg.get("shopee_app_id", "")
    app_secret = cfg.get("shopee_app_secret", "")
    keywords = [k.strip() for k in str(routine.get("niche_keywords") or "organizador").split(",") if k.strip()]
    max_price = float(routine.get("max_price_brl") or 100.0)
    min_comm = float(routine.get("min_commission_pct") or 10.0)
    profile_id = int(routine.get("profile_id") or 1)
    target_channel = str(routine.get("target_channel") or "telegram")

    candidates: List[Dict[str, Any]] = []
    if app_id and app_secret:
        for kw in keywords[:3]:
            offers = await fetch_shopee_affiliate_offers(app_id, app_secret, keyword=kw, limit=6)
            for off in offers:
                if float(off.get("price") or 0.0) <= max_price and float(off.get("commission_rate") or 0.0) >= min_comm:
                    candidates.append(off)

    if not candidates:
        # Fallback: pega o produto aprovado mais recente do perfil dentro do teto
        rows = conn.execute(
            "SELECT * FROM products WHERE compliance_status != 'blocked' AND price <= ? ORDER BY id DESC LIMIT 2",
            (max_price,),
        ).fetchall()
        candidates = [row_to_dict(r) or {} for r in rows]

    created_dispatches: List[int] = []
    now = utc_now_iso()
    dt_row = conn.execute(
        "SELECT * FROM dispatch_templates WHERE profile_id = ? AND store_key = 'DEFAULT'",
        (profile_id,),
    ).fetchone()
    dt_cfg = row_to_dict(dt_row) if dt_row else None

    for cand in candidates[:2]:
        prod_id = int(cand.get("id") or 0)
        if prod_id == 0:
            cur = conn.cursor()
            cur.execute(
                """
                INSERT INTO products (
                    niche_profile_id, title, platform, category, original_url, affiliate_url,
                    price, commission_rate, estimated_commission, image_url, in_vitrine,
                    compliance_status, source_tag, created_at
                ) VALUES (?, ?, 'shopee', ?, ?, ?, ?, ?, ?, ?, 1, 'approved', 'autopilot_routine', ?)
                """,
                (
                    profile_id,
                    str(cand.get("title") or "Oferta do Dia")[:160],
                    keywords[0] if keywords else "Casa & Cozinha",
                    str(cand.get("original_url") or ""),
                    str(cand.get("affiliate_url") or cand.get("original_url") or ""),
                    float(cand.get("price") or 0.0),
                    float(cand.get("commission_rate") or 10.0),
                    float(cand.get("estimated_commission") or 0.0),
                    str(cand.get("image_url") or ""),
                    now,
                ),
            )
            prod_id = int(cur.lastrowid or 0)

        asset = await generate_story_asset(
            product_id=prod_id,
            title=str(cand.get("title") or "Oferta"),
            price=float(cand.get("price") or 0.0),
            platform="shopee",
            image_url=str(cand.get("image_url") or ""),
            affiliate_url=str(cand.get("affiliate_url") or cand.get("original_url") or ""),
            dispatch_cfg=dt_cfg,
        )
        cur2 = conn.cursor()
        cur2.execute(
            """
            INSERT INTO scheduled_dispatches (
                profile_id, product_id, channel, target_group, origin, store_key,
                payload_text, media_url, scheduled_for, status, created_at
            ) VALUES (?, ?, ?, '', 'autopilot', 'shopee', ?, ?, ?, 'pending', ?)
            """,
            (profile_id, prod_id, target_channel, asset["dispatch_text"], asset["story_url"], now, now),
        )
        created_dispatches.append(int(cur2.lastrowid or 0))

    conn.execute(
        "UPDATE autopilot_routines SET last_run_at = ? WHERE id = ?",
        (now, routine_id),
    )
    conn.commit()
    conn.close()

    for did in created_dispatches:
        if did > 0:
            await execute_dispatch_item(did)

    return {"ok": True, "dispatches_created": len(created_dispatches)}


async def poll_telegram_links_once() -> Dict[str, Any]:
    """Lê mensagens novas enviadas ao Bot do Telegram; se houver link Shopee/ML, gera Story + Texto na hora."""
    cfg = get_all_settings()
    bot_token = cfg.get("telegram_bot_token", "")
    if not bot_token:
        return {"ok": False, "processed": 0, "reason": "Bot não configurado"}

    last_update_id = int(cfg.get("telegram_last_update_id") or 0)
    url_re = re.compile(r"https?://[^\s]+")
    processed = 0

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                f"https://api.telegram.org/bot{bot_token}/getUpdates",
                params={"offset": last_update_id + 1, "limit": 10},
            )
            data = resp.json()
            if not data.get("ok"):
                return {"ok": False, "processed": 0}
            updates = data.get("result") or []
            max_id = last_update_id
            for upd in updates:
                uid = int(upd.get("update_id") or 0)
                if uid > max_id:
                    max_id = uid
                msg = upd.get("message") or {}
                chat_id = str((msg.get("chat") or {}).get("id") or "")
                text = str(msg.get("text") or "")
                links = url_re.findall(text)
                if not chat_id or not links:
                    continue
                target_url = links[0]
                if not any(d in target_url.lower() for d in ("shopee", "shp.ee", "mercadolivre", "meli.la")):
                    continue

                info = await inspect_product_url(
                    target_url,
                    app_id=cfg.get("shopee_app_id", ""),
                    app_secret=cfg.get("shopee_app_secret", ""),
                )
                asset = await generate_story_asset(
                    product_id=0,
                    title=info.get("title") or "Achadinho",
                    price=float(info.get("price") or 0.0),
                    platform=str(info.get("platform") or "shopee"),
                    image_url=str(info.get("image_url") or ""),
                    affiliate_url=str(info.get("affiliate_url") or target_url),
                )
                await send_telegram_message(
                    bot_token=bot_token,
                    chat_id=chat_id,
                    text=asset["dispatch_text"],
                    photo_url=asset["story_url"],
                )
                processed += 1

            if max_id > last_update_id:
                from app.database import update_settings

                update_settings({"telegram_last_update_id": str(max_id)})
    except Exception as exc:
        return {"ok": False, "processed": processed, "error": str(exc)}

    return {"ok": True, "processed": processed}


def _scheduler_housekeeping_sync(now_iso: str, cutoff_7d: str, cutoff_8d: str, in_business_window: bool) -> Tuple[List[int], List[Dict[str, Any]]]:
    conn = get_conn()
    try:
        due_rows = (
            conn.execute(
                "SELECT id FROM scheduled_dispatches WHERE channel != 'whatsapp_queue' AND status = 'pending' AND scheduled_for <= ? LIMIT 10",
                (now_iso,),
            ).fetchall()
            if in_business_window
            else []
        )
        routines = conn.execute(
            "SELECT id, cron_time, last_run_at FROM autopilot_routines WHERE is_active = 1"
        ).fetchall()
        conn.execute(
            "DELETE FROM coupons WHERE is_featured = 0 AND expires_at = '' AND created_at < ?",
            (cutoff_7d,),
        )
        conn.execute(
            "DELETE FROM scheduled_dispatches WHERE status IN ('sent', 'failed', 'cancelled', 'expired') AND created_at < ?",
            (cutoff_8d,),
        )
        conn.commit()
        return [int(r["id"]) for r in due_rows], [dict(rt) for rt in routines]
    finally:
        conn.close()


def _scheduler_daily_summary_sync(cfg_auto: Dict[str, str], today_date: str) -> None:
    from app.database import update_settings
    from app.services.dispatch_groups_service import build_daily_automation_summary

    c_sum = get_conn()
    try:
        raw_w = str(cfg_auto.get("automation_last_autofill_warnings") or "[]")
        try:
            w_list = json.loads(raw_w)
        except Exception:
            w_list = []
        summary = build_daily_automation_summary(c_sum, filter_warnings=w_list if isinstance(w_list, list) else [])
    finally:
        c_sum.close()
    update_settings(
        {
            "automation_daily_summary_json": json.dumps(summary, ensure_ascii=False),
            "automation_daily_summary_date": today_date,
        }
    )


async def run_scheduler_tick() -> None:
    """Ciclo leve executado a cada 60s no lifespan do FastAPI sem bloquear o event loop."""
    now_dt = datetime.now(timezone.utc)
    now_brt = datetime.now(BRASILIA_TZ)
    now_iso = now_dt.isoformat()
    today_date = now_brt.strftime("%Y-%m-%d")
    hhmm = now_brt.strftime("%H:%M")
    in_business_window = is_within_business_window(now_brt)

    cutoff_7d = (now_dt - timedelta(days=7)).isoformat()
    cutoff_8d = (now_dt - timedelta(days=8)).isoformat()
    due_ids, routines = await asyncio.to_thread(
        _scheduler_housekeeping_sync, now_iso, cutoff_7d, cutoff_8d, in_business_window
    )

    # Fase 2: Auto-preenchimento da grade a cada 15 min + Resumo Diário às 22h30 BRT
    try:
        from app.database import get_all_settings, update_settings
        from app.services.dispatch_groups_service import (
            NICHE_EXPAND_KEYWORDS,
            auto_fill_all_dispatch_groups,
        )
        from app.services.offers_catalog import ensure_fresh_catalog_offers

        cfg_auto = await asyncio.to_thread(get_all_settings)
        if str(cfg_auto.get("automation_kill_switch") or "0") != "1" and (now_brt.minute % 15 == 0):
            def _run_autofill_sync(sync_err: str) -> Dict[str, Any]:
                c_fill = get_conn()
                try:
                    return auto_fill_all_dispatch_groups(c_fill, sync_error=sync_err)
                finally:
                    c_fill.close()

            c_sync = await asyncio.to_thread(get_conn)
            try:
                sync_info = await ensure_fresh_catalog_offers(c_sync)
            finally:
                await asyncio.to_thread(c_sync.close)

            fill_res = await asyncio.to_thread(_run_autofill_sync, str(sync_info.get("error") or ""))
            if fill_res.get("warnings") and int(fill_res.get("total_enqueued") or 0) == 0:
                c_sync2 = await asyncio.to_thread(get_conn)
                try:
                    sync_info = await ensure_fresh_catalog_offers(
                        c_sync2, niche_keywords=list(NICHE_EXPAND_KEYWORDS)
                    )
                finally:
                    await asyncio.to_thread(c_sync2.close)
                fill_res = await asyncio.to_thread(_run_autofill_sync, str(sync_info.get("error") or ""))
            if fill_res.get("warnings"):
                await asyncio.to_thread(
                    update_settings,
                    {"automation_last_autofill_warnings": json.dumps(fill_res["warnings"], ensure_ascii=False)},
                )
        if hhmm == "22:30" and str(cfg_auto.get("automation_daily_summary_date") or "") != today_date:
            await asyncio.to_thread(_scheduler_daily_summary_sync, cfg_auto, today_date)
    except Exception:
        pass

    await asyncio.to_thread(cleanup_old_media_files)

    for did in due_ids:
        await execute_dispatch_item(did)

    if in_business_window:
        for rt in routines:
            last_run = str(rt.get("last_run_at") or "")
            if str(rt.get("cron_time") or "") == hhmm and not last_run.startswith(today_date):
                await run_autopilot_routine(int(rt["id"]))
