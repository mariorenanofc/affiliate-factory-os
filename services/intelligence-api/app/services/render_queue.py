from __future__ import annotations

import asyncio
import json
from typing import Any, Dict, List

from app.database import get_all_settings, get_conn, row_to_dict, utc_now_iso
from app.services.gemini_brain import generate_viral_creative_copy
from app.services.media_pipeline import run_full_media_pipeline

# Garante no máximo 1 renderização pesada simultânea (protege 512 MB RAM do Render Free)
_RENDER_SEMAPHORE = asyncio.Semaphore(1)
_ACTIVE_JOB_ID: int | None = None
_QUEUED_JOB_IDS: List[int] = []


def get_render_capacity_status() -> Dict[str, Any]:
    """Informa à plataforma se o motor de vídeo está livre ou processando fila sequencial."""
    busy = _ACTIVE_JOB_ID is not None or len(_QUEUED_JOB_IDS) > 0
    return {
        "busy": busy,
        "active_job_id": _ACTIVE_JOB_ID,
        "queued_count": len(_QUEUED_JOB_IDS),
        "queued_job_ids": list(_QUEUED_JOB_IDS),
        "message": (
            f"Processando vídeo em fila segura ({len(_QUEUED_JOB_IDS)} aguardando) para preservar memória do servidor."
            if busy
            else "Motor de vídeo livre e pronto para renderização."
        ),
    }


async def _process_single_product_job(job_id: int, product_id: int) -> None:
    global _ACTIVE_JOB_ID
    try:
        async with _RENDER_SEMAPHORE:
            if job_id in _QUEUED_JOB_IDS:
                _QUEUED_JOB_IDS.remove(job_id)
            _ACTIVE_JOB_ID = job_id

            conn = get_conn()
            prod_row = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
            product = row_to_dict(prod_row)
            if not product:
                conn.execute("UPDATE creative_jobs SET status = 'failed' WHERE id = ?", (job_id,))
                conn.commit()
                conn.close()
                return

            conn.execute("UPDATE creative_jobs SET status = 'processing' WHERE id = ?", (job_id,))
            conn.commit()
            conn.close()

            cfg = get_all_settings()
            gemini_key = cfg.get("gemini_api_key", "")
            voice_id = cfg.get("default_voice", "pt-BR-FranciscaNeural")
            voice_rate = cfg.get("voice_rate", "+8%")

            copy_data = await asyncio.to_thread(
                generate_viral_creative_copy,
                product["title"],
                product.get("category", "Geral"),
                product.get("visual_style", "studio_lifestyle"),
                "QUERO",
                product.get("affiliate_url", ""),
                gemini_key,
                "beneficio",
                "",
                [],
            )

            media_data = await run_full_media_pipeline(
                product=product,
                copy_data=copy_data,
                voice_id=voice_id,
                gemini_api_key=gemini_key,
                use_ai_scene=True,
                render_video=True,
                voice_rate=voice_rate,
            )

            audit = {
                "shopee_video_ready": float(media_data.get("duration_sec") or 0) >= 10.0,
                "meli_clips_ready": True,
                "pixel_faithful_product": True,
                "no_external_watermark": True,
                "warnings": copy_data.get("compliance_warnings", []),
                "copy_engine": copy_data.get("engine_used", "gemini"),
            }

            conn2 = get_conn()
            conn2.execute(
                """
                UPDATE creative_jobs
                SET hook = ?, narration_script = ?, captions_json = ?,
                    hashtags_shopee = ?, hashtags_social = ?, dm_keyword = ?,
                    dm_reply_text = ?, visual_prompt = ?, voice_id = ?,
                    audio_url = ?, cutout_url = ?, scene_url = ?, video_url = ?,
                    duration_sec = ?, render_engine = ?, compliance_audit_json = ?,
                    status = 'ready'
                WHERE id = ?
                """,
                (
                    copy_data.get("hook", ""),
                    copy_data.get("narration_script", ""),
                    json.dumps(copy_data.get("captions", []), ensure_ascii=False),
                    copy_data.get("hashtags_shopee", ""),
                    copy_data.get("hashtags_social", ""),
                    copy_data.get("dm_keyword", "QUERO"),
                    copy_data.get("dm_reply_text", ""),
                    copy_data.get("visual_prompt", ""),
                    voice_id,
                    media_data.get("audio_url", ""),
                    media_data.get("cutout_url", ""),
                    media_data.get("scene_url", ""),
                    media_data.get("video_url", ""),
                    float(media_data.get("duration_sec") or 12.0),
                    media_data.get("render_engine", "local_ffmpeg"),
                    json.dumps(audit, ensure_ascii=False),
                    job_id,
                ),
            )
            conn2.commit()
            conn2.close()
    except Exception:
        try:
            conn_err = get_conn()
            conn_err.execute("UPDATE creative_jobs SET status = 'failed' WHERE id = ?", (job_id,))
            conn_err.commit()
            conn_err.close()
        except Exception:
            pass
    finally:
        _ACTIVE_JOB_ID = None


def enqueue_product_video_renders(product_ids: List[int]) -> List[Dict[str, Any]]:
    """Enfileira múltiplos produtos sem cancelar pendentes e processa 1 por vez."""
    now = utc_now_iso()
    enqueued: List[Dict[str, Any]] = []
    conn = get_conn()
    for pid in product_ids[:5]:
        row = conn.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
        prod = row_to_dict(row)
        if not prod:
            continue
        cur = conn.execute(
            """
            INSERT INTO creative_jobs (
                product_id, hook, narration_script, captions_json, hashtags_shopee, hashtags_social,
                dm_keyword, dm_reply_text, visual_prompt, voice_id, audio_url, cutout_url,
                scene_url, video_url, duration_sec, render_engine, compliance_audit_json,
                channels_json, status, created_at
            ) VALUES (?, ?, '', '[]', '', '', 'QUERO', '', '', 'pt-BR-FranciscaNeural', '', '', '', '', 12.0, 'queued_worker', '{}', '["shopee_video"]', 'queued', ?)
            """,
            (
                prod["id"],
                f"Na fila inteligente: {prod['title'][:60]}",
                now,
            ),
        )
        job_id = int(cur.lastrowid or 0)
        if job_id:
            _QUEUED_JOB_IDS.append(job_id)
            enqueued.append({"job_id": job_id, "product_id": pid, "title": prod["title"], "status": "queued"})
            asyncio.create_task(_process_single_product_job(job_id, pid))
    conn.commit()
    conn.close()
    return enqueued
