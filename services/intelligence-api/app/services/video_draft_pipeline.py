from __future__ import annotations

import json
import re
from typing import Any, Dict, List, Optional

from app.database import row_to_dict, utc_now_iso

def pick_original_hook(conn: Any, product_title: str) -> str:
    rows = conn.execute(
        "SELECT hook FROM creative_jobs ORDER BY id DESC LIMIT 6"
    ).fetchall()
    recent_hooks = {str(r["hook"] or "").strip().lower() for r in rows}
    short = re.sub(r"\s+", " ", (product_title or "este produto").strip())[:42].rstrip(".,;:- ")
    candidates = (
        f"Olha como {short} funciona na prática no dia a dia:",
        f"Se você precisa organizar melhor usando {short}, repara nesse detalhe:",
        f"Mostrando de perto o acabamento e o uso real de {short}:",
        f"O que ninguém te conta antes de comprar {short}:",
        f"Veja em 15 segundos por que {short} facilita tanto a rotina:",
    )
    for cand in candidates:
        if cand.lower() not in recent_hooks:
            return cand
    return f"Demonstração real de {short} em uso:"


def build_shopee_safe_caption(title: str) -> str:
    clean_title = re.sub(r"R\$\s*[\d.,]+", "", title or "").strip()
    words = [re.sub(r"[^\w]", "", w.lower()) for w in clean_title.split() if len(w) >= 4][:3]
    tags = " ".join(f"#{w}" for w in words if w) or "#achadinhos #utilidades"
    caption = f"{clean_title[:105]} {tags}".strip()
    return caption[:150]


def evaluate_pre_draft_checklist(
    conn: Any,
    product: Dict[str, Any],
    *,
    hook: str,
    narration_script: str,
    caption: str,
    is_third_party: bool = False,
    has_transformation: bool = True,
) -> Dict[str, Any]:
    recent_hooks = {
        str(r["hook"] or "").strip().lower()
        for r in conn.execute("SELECT hook FROM creative_jobs ORDER BY id DESC LIMIT 5").fetchall()
    }
    combined_script = f"{hook} {narration_script}".lower()
    has_price_or_shipping = bool(
        re.search(r"r\$\s*\d|frete\s*gr[aá]tis|envio\s*gr[aá]tis", combined_script)
    )
    checks = {
        "product_linked": bool(
            product.get("id")
            and product.get("affiliate_url")
            and product.get("compliance_status") != "blocked"
        ),
        "no_third_party_repost": (not is_third_party) or bool(has_transformation),
        "caption_within_150_chars": 0 < len(caption or "") <= 150,
        "no_price_or_shipping_in_video": not has_price_or_shipping,
        "original_script": (hook or "").strip().lower() not in recent_hooks,
    }
    passed = all(checks.values())
    reasons: List[str] = []
    if not checks["product_linked"]:
        reasons.append("Produto inválido, sem link oficial ou bloqueado por compliance.")
    if not checks["no_third_party_repost"]:
        reasons.append("Asset de terceiro exige transformação registrada (narração própria + edição) antes do rascunho.")
    if not checks["caption_within_150_chars"]:
        reasons.append("Legenda deve ter até 150 caracteres.")
    if not checks["no_price_or_shipping_in_video"]:
        reasons.append("Roteiro/vídeo não pode citar preço (R$) ou frete grátis (risco de impropriedade na Shopee).")
    if not checks["original_script"]:
        reasons.append("Gancho idêntico aos últimos vídeos gerados; varie a abertura.")
    return {
        "passed": passed,
        "checks": checks,
        "reasons": reasons,
        "draft_only": True,
    }


def create_trend_draft_job(
    conn: Any,
    *,
    product_id: Optional[int] = None,
    is_third_party: bool = False,
    has_transformation: bool = True,
    video_url: str = "",
) -> Dict[str, Any]:
    if product_id:
        prod_row = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    else:
        # Escolhe produto elegível que ainda não tem rascunho/vídeo recente
        prod_row = conn.execute(
            """
            SELECT p.* FROM products p
            WHERE p.affiliate_url != '' AND p.compliance_status != 'blocked'
              AND p.id NOT IN (
                SELECT product_id FROM creative_jobs
                WHERE product_id IS NOT NULL AND status IN ('draft_review', 'ready', 'published')
              )
            ORDER BY p.blue_ocean_score DESC, p.id DESC LIMIT 1
            """
        ).fetchone()
        if not prod_row:
            prod_row = conn.execute(
                "SELECT * FROM products WHERE affiliate_url != '' AND compliance_status != 'blocked' ORDER BY id DESC LIMIT 1"
            ).fetchone()

    if not prod_row:
        raise ValueError("Nenhum produto elegível encontrado no catálogo.")

    product = row_to_dict(prod_row) or {}
    title = str(product.get("title") or "Produto selecionado").strip()
    hook = pick_original_hook(conn, title)
    narration = (
        f"{hook} Confira os detalhes reais de {title[:70]}. "
        "Construção prática para o dia a dia. Toque na sacolinha para ver na loja oficial."
    )
    caption = build_shopee_safe_caption(title)

    checklist = evaluate_pre_draft_checklist(
        conn,
        product,
        hook=hook,
        narration_script=narration,
        caption=caption,
        is_third_party=is_third_party,
        has_transformation=has_transformation,
    )
    if not checklist["passed"]:
        raise ValueError("Checklist anti-impropriedade reprovado: " + " | ".join(checklist["reasons"]))

    now = utc_now_iso()
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO creative_jobs (
            product_id, hook, narration_script, captions_json, hashtags_shopee, hashtags_social,
            dm_keyword, dm_reply_text, visual_prompt, voice_id, audio_url, cutout_url,
            scene_url, video_url, duration_sec, render_engine, compliance_audit_json,
            channels_json, draft_checklist_json, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'QUERO', '', '', 'pt-BR-FranciscaNeural', '', ?, '', ?, 15, 'trend_draft_pipeline', '{}', ?, ?, 'draft_review', ?)
        """,
        (
            product["id"],
            hook,
            narration,
            json.dumps([hook, title[:60], "Confira na sacolinha"], ensure_ascii=False),
            caption,
            "#achadinhos #ofertas",
            str(product.get("image_url") or ""),
            video_url,
            json.dumps(["shopee_video_draft_only"], ensure_ascii=False),
            json.dumps(checklist, ensure_ascii=False),
            now,
        ),
    )
    jid = cur.lastrowid
    conn.commit()
    row = conn.execute(
        """
        SELECT c.*, p.title as product_title, p.platform as product_platform,
               p.affiliate_url as product_affiliate_url, p.image_url as product_image_url
        FROM creative_jobs c
        LEFT JOIN products p ON c.product_id = p.id
        WHERE c.id = ?
        """,
        (jid,),
    ).fetchone()
    return row_to_dict(row) or {}
