from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

try:
    from zoneinfo import ZoneInfo

    SP_TZ = ZoneInfo("America/Sao_Paulo")
except Exception:
    SP_TZ = timezone(timedelta(hours=-3))

DEFAULT_WHATSAPP_GROUP_NAME = "Achadinhos & Ofertas VIP"
ANTIBAN_MIN_INTERVAL_MINUTES = 45
LOCK_TTL_SECONDS = 180
MAX_RETRIES = 3


def build_dispatch_idempotency_key(
    channel: str,
    scheduled_for_utc: str,
    payload_text: str,
    explicit_key: str = "",
) -> str:
    clean_explicit = (explicit_key or "").strip()[:120]
    if clean_explicit:
        return clean_explicit
    raw = f"{channel}|{scheduled_for_utc}|{(payload_text or '').strip()[:240]}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def now_sp() -> datetime:
    return now_utc().astimezone(SP_TZ)


def parse_iso_utc(raw: str) -> datetime:
    """Converte qualquer timestamp ISO 8601 (com -03:00, Z ou naive) para UTC aware."""
    txt = (raw or "").strip()
    if not txt:
        return now_utc()
    try:
        if txt.endswith("Z"):
            txt = txt[:-1] + "+00:00"
        dt = datetime.fromisoformat(txt)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=SP_TZ)
        return dt.astimezone(timezone.utc)
    except Exception:
        return now_utc()


def format_sp_iso(dt_utc: datetime) -> str:
    return dt_utc.astimezone(SP_TZ).replace(microsecond=0).isoformat()


def format_utc_iso(dt_utc: datetime) -> str:
    return dt_utc.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def is_within_whatsapp_window(dt_utc: Optional[datetime] = None) -> bool:
    dt = (dt_utc or now_utc()).astimezone(SP_TZ)
    return 8 <= dt.hour < 22


def _append_audit_entry(
    raw_log: Any,
    from_status: str,
    to_status: str,
    origin: str = "system",
    reason: str = "",
) -> str:
    if isinstance(raw_log, list):
        entries = list(raw_log)
    else:
        try:
            entries = json.loads(str(raw_log or "[]"))
            if not isinstance(entries, list):
                entries = []
        except Exception:
            entries = []
    utc_dt = now_utc()
    entries.append(
        {
            "from": from_status,
            "to": to_status,
            "origin": origin,
            "reason": reason[:250],
            "at_utc": format_utc_iso(utc_dt),
            "at_sp": format_sp_iso(utc_dt),
        }
    )
    return json.dumps(entries[-30:], ensure_ascii=False)


def resolve_dispatch_assets(
    conn: Any,
    *,
    product_id: Optional[int] = None,
    payload_text: str = "",
    media_url: str = "",
    target_group: str = "",
    channel: str = "telegram",
) -> Tuple[Optional[int], str, str]:
    """
    Resolve product_id, media_url e target_group automaticamente a partir do banco
    (products, creative_jobs, catalog_offers, group_rotator_targets) para que itens
    criados via MCP nunca cheguem sem foto ou sem grupo de destino.
    """
    resolved_pid = product_id
    resolved_media = (media_url or "").strip()
    resolved_group = (target_group or "").strip()

    if channel == "whatsapp_queue" and not resolved_group:
        try:
            rot_row = conn.execute(
                "SELECT name FROM group_rotator_targets ORDER BY id ASC LIMIT 1"
            ).fetchone()
            if rot_row and rot_row["name"]:
                resolved_group = DEFAULT_WHATSAPP_GROUP_NAME
            else:
                resolved_group = DEFAULT_WHATSAPP_GROUP_NAME
        except Exception:
            resolved_group = DEFAULT_WHATSAPP_GROUP_NAME

    if resolved_pid and not resolved_media:
        row = conn.execute(
            "SELECT image_url FROM products WHERE id = ?", (resolved_pid,)
        ).fetchone()
        if row and row["image_url"]:
            resolved_media = str(row["image_url"]).strip()

    if not resolved_media and payload_text:
        urls = re.findall(r"https?://[^\s]+", payload_text)
        for u in urls:
            clean_u = u.rstrip(".,);!")
            p_row = conn.execute(
                "SELECT id, image_url FROM products WHERE affiliate_url = ? OR original_url = ? LIMIT 1",
                (clean_u, clean_u),
            ).fetchone()
            if p_row:
                if not resolved_pid:
                    resolved_pid = int(p_row["id"])
                if p_row["image_url"]:
                    resolved_media = str(p_row["image_url"]).strip()
                    break
            c_row = conn.execute(
                "SELECT image_url FROM catalog_offers WHERE product_url = ? LIMIT 1",
                (clean_u,),
            ).fetchone()
            if c_row and c_row["image_url"]:
                resolved_media = str(c_row["image_url"]).strip()
                break

    if not resolved_media and payload_text:
        # Tenta casar pelo primeiro trecho significativo do título na mensagem
        first_line = payload_text.splitlines()[0] if payload_text.splitlines() else payload_text
        clean_title = re.sub(r"[^\w\s]", " ", first_line).strip()
        words = [w for w in clean_title.split() if len(w) >= 4][:3]
        if words:
            like_pat = f"%{'%'.join(words)}%"
            p_row = conn.execute(
                "SELECT id, image_url FROM products WHERE title LIKE ? AND image_url != '' LIMIT 1",
                (like_pat,),
            ).fetchone()
            if p_row:
                if not resolved_pid:
                    resolved_pid = int(p_row["id"])
                resolved_media = str(p_row["image_url"]).strip()
            else:
                c_row = conn.execute(
                    "SELECT image_url FROM catalog_offers WHERE title LIKE ? AND image_url != '' LIMIT 1",
                    (like_pat,),
                ).fetchone()
                if c_row:
                    resolved_media = str(c_row["image_url"]).strip()

    return resolved_pid, resolved_media, resolved_group


def release_expired_locks(conn: Any) -> int:
    """Libera itens presos em 'sending' cujo lock expirou (ex: aba fechada)."""
    now_iso = format_utc_iso(now_utc())
    rows = conn.execute(
        "SELECT id, locked_until, retry_count, audit_log_json FROM scheduled_dispatches WHERE status = 'sending'"
    ).fetchall()
    released = 0
    for r in rows:
        lu = str(r["locked_until"] or "").strip()
        if lu and parse_iso_utc(lu) > now_utc():
            continue
        retries = int(r["retry_count"] or 0)
        next_status = "failed" if retries >= MAX_RETRIES else "pending"
        err = "Envio interrompido (lock expirado ou aba fechada)."
        new_log = _append_audit_entry(
            str(r["audit_log_json"] or "[]"),
            "sending",
            next_status,
            origin="lock_reaper",
            reason=err,
        )
        conn.execute(
            """
            UPDATE scheduled_dispatches
            SET status = ?, locked_by = '', locked_until = '', error_message = ?, audit_log_json = ?
            WHERE id = ?
            """,
            (next_status, err, new_log, r["id"]),
        )
        released += 1
    if released:
        conn.commit()
    return released


def get_whatsapp_antiban_status(
    conn: Any, min_interval_min: int = ANTIBAN_MIN_INTERVAL_MINUTES
) -> Dict[str, Any]:
    utc_now = now_utc()
    in_window = is_within_whatsapp_window(utc_now)
    row = conn.execute(
        """
        SELECT sent_at FROM scheduled_dispatches
        WHERE channel = 'whatsapp_queue' AND status = 'sent' AND sent_at != ''
        ORDER BY sent_at DESC LIMIT 1
        """
    ).fetchone()
    last_sent_iso = str(row["sent_at"] or "") if row else ""
    wait_seconds = 0
    next_allowed_utc = utc_now
    if last_sent_iso:
        last_dt = parse_iso_utc(last_sent_iso)
        next_allowed_utc = last_dt + timedelta(minutes=min_interval_min)
        if next_allowed_utc > utc_now:
            wait_seconds = int((next_allowed_utc - utc_now).total_seconds())

    cooldown_ok = wait_seconds == 0
    return {
        "in_window": in_window,
        "cooldown_ok": cooldown_ok,
        "can_send_now": in_window and cooldown_ok,
        "min_interval_minutes": min_interval_min,
        "wait_seconds": wait_seconds,
        "wait_minutes": (wait_seconds + 59) // 60 if wait_seconds > 0 else 0,
        "last_sent_at": last_sent_iso,
        "next_allowed_sp": format_sp_iso(next_allowed_utc),
        "now_sp": format_sp_iso(utc_now),
    }


def enrich_dispatch_item(item: Dict[str, Any]) -> Dict[str, Any]:
    sched_utc = parse_iso_utc(str(item.get("scheduled_for") or ""))
    utc_now = now_utc()
    item["scheduled_for_utc"] = format_utc_iso(sched_utc)
    item["scheduled_for_sp"] = format_sp_iso(sched_utc)
    item["is_due"] = sched_utc <= utc_now
    return item


def auto_heal_whatsapp_queue(conn: Any) -> int:
    """Preenche media_url/target_group/product_id faltantes em itens antigos da fila WhatsApp."""
    rows = conn.execute(
        """
        SELECT id, product_id, payload_text, media_url, target_group
        FROM scheduled_dispatches
        WHERE channel = 'whatsapp_queue' AND status IN ('pending', 'failed')
          AND (media_url = '' OR media_url LIKE '/media/%' OR target_group = '')
        LIMIT 25
        """
    ).fetchall()
    healed = 0
    for r in rows:
        cur_media = str(r["media_url"] or "").strip()
        cur_group = str(r["target_group"] or "").strip()
        cur_pid = int(r["product_id"]) if r["product_id"] else None
        # Se media_url atual é /media/... efêmero, tenta resolver URL externa permanente
        search_media = "" if cur_media.startswith("/media/") else cur_media
        new_pid, new_media, new_group = resolve_dispatch_assets(
            conn,
            product_id=cur_pid,
            payload_text=str(r["payload_text"] or ""),
            media_url=search_media,
            target_group=cur_group,
            channel="whatsapp_queue",
        )
        final_media = new_media or cur_media
        final_group = new_group or cur_group
        final_pid = new_pid or cur_pid
        if final_media != cur_media or final_group != cur_group or final_pid != cur_pid:
            conn.execute(
                """
                UPDATE scheduled_dispatches
                SET product_id = ?, media_url = ?, target_group = ?
                WHERE id = ?
                """,
                (final_pid, final_media, final_group, r["id"]),
            )
            healed += 1
    if healed:
        conn.commit()
    return healed


def register_published_dispatch(
    conn: Any,
    *,
    channel: str = "whatsapp_queue",
    target_group: str = "Achadinhos & Ofertas VIP",
    payload_text: str = "",
    media_url: str = "",
    product_url: str = "",
    published_at: str = "",
    source: str = "manual_direct",
    idempotency_key: str = "",
    profile_id: int = 1,
    note: str = "",
) -> Dict[str, Any]:
    clean_channel = "whatsapp_queue" if channel == "whatsapp_queue" else "telegram"
    clean_group = str(target_group or "Achadinhos & Ofertas VIP").strip()
    clean_text = str(payload_text or "").strip()
    clean_url = str(product_url or "").strip()
    if clean_url and clean_url not in clean_text:
        clean_text = f"{clean_text}\n👉 {clean_url}".strip() if clean_text else clean_url
    if not clean_text:
        raise ValueError("Informe payload_text ou product_url para registrar a publicação.")

    pub_utc = format_utc_iso(parse_iso_utc(published_at)) if published_at else format_utc_iso(now_utc())
    idem = build_dispatch_idempotency_key(clean_channel, pub_utc, clean_text, idempotency_key)

    existing = conn.execute(
        "SELECT id FROM scheduled_dispatches WHERE idempotency_key = ? LIMIT 1",
        (idem,),
    ).fetchone()
    if existing:
        return {"ok": True, "dispatch_id": int(existing["id"]), "deduplicated": True, "status": "sent"}

    resolved_pid, resolved_media, resolved_group = resolve_dispatch_assets(
        conn,
        product_id=None,
        payload_text=clean_text,
        media_url=str(media_url or "").strip(),
        target_group=clean_group,
        channel=clean_channel,
    )
    clean_source = str(source or "manual_direct").strip()[:40] or "manual_direct"
    store_key = "mercadolivre" if ("meli.la" in clean_text.lower() or "mercadolivre" in clean_text.lower()) else "shopee"
    audit_reason = note or f"Registrado como publicado fora da plataforma ({clean_source})"
    audit_json = _append_audit_entry("[]", "new", "sent", origin=clean_source, reason=audit_reason)
    now_iso = format_utc_iso(now_utc())

    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO scheduled_dispatches (
            profile_id, product_id, channel, target_group, origin, store_key,
            payload_text, media_url, scheduled_for, status, sent_at,
            idempotency_key, audit_log_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?, ?)
        """,
        (
            int(profile_id or 1),
            resolved_pid,
            clean_channel,
            resolved_group or clean_group,
            clean_source,
            store_key,
            clean_text[:2000],
            resolved_media,
            pub_utc,
            pub_utc,
            idem,
            audit_json,
            now_iso,
        ),
    )
    did = int(cur.lastrowid)
    conn.commit()
    return {"ok": True, "dispatch_id": did, "deduplicated": False, "status": "sent"}


INITIAL_MANUAL_PUBLICATIONS_2026_12_21 = [
    {
        "published_at": "2026-12-21T11:19:00-03:00",
        "payload_text": "Balança Digital 10KG R$ 45,90",
        "product_url": "https://s.shopee.com.br/6VQIrhkB07",
        "idempotency_key": "pub-2026-12-21-balanca",
        "note": "Importação inicial grupo #001 (21/12/2026)",
    },
    {
        "published_at": "2026-12-21T12:04:00-03:00",
        "payload_text": "Quadro safari a partir de R$ 18,00",
        "product_url": "https://s.shopee.com.br/50bZgt06lt",
        "idempotency_key": "pub-2026-12-21-quadro",
        "note": "Importação inicial grupo #001 (21/12/2026)",
    },
    {
        "published_at": "2026-12-21T13:39:00-03:00",
        "payload_text": "Fone Bluetooth Gamer Amby R$ 25,99",
        "product_url": "https://meli.la/2r249Ds",
        "idempotency_key": "pub-2026-12-21-fone-ml",
        "note": "Importação inicial grupo #001 (21/12/2026)",
    },
    {
        "published_at": "2026-12-21T14:00:00-03:00",
        "payload_text": "Tênis Fila Speed Lite R$ 199,99",
        "product_url": "https://meli.la/274iaAu",
        "idempotency_key": "pub-2026-12-21-tenis-ml",
        "note": "Importação inicial grupo #001 (horário a confirmar)",
    },
    {
        "published_at": "2026-12-21T14:01:00-03:00",
        "payload_text": "Kit Leite de Colônia 3un R$ 39,87",
        "product_url": "https://s.shopee.com.br/9AR8eV772s",
        "idempotency_key": "pub-2026-12-21-leite",
        "note": "Importação inicial grupo #001 (horário a confirmar)",
    },
    {
        "published_at": "2026-12-21T14:02:00-03:00",
        "payload_text": "Máscara Bio Extratus R$ 74,90",
        "product_url": "https://s.shopee.com.br/5frEtDnzM1",
        "idempotency_key": "pub-2026-12-21-mascara",
        "note": "Importação inicial grupo #001 (horário a confirmar)",
    },
    {
        "published_at": "2026-12-21T14:03:00-03:00",
        "payload_text": "Indicação de amigos (rotador)",
        "product_url": "https://affiliatefactory.vercel.app/g/ofertas-vip",
        "idempotency_key": "pub-2026-12-21-indicacao",
        "note": "Importação inicial grupo #001 (horário a confirmar)",
    },
]


def seed_initial_manual_publications(conn: Any) -> int:
    inserted = 0
    for item in INITIAL_MANUAL_PUBLICATIONS_2026_12_21:
        res = register_published_dispatch(
            conn,
            channel="whatsapp_queue",
            target_group="Achadinhos & Ofertas VIP",
            payload_text=item["payload_text"],
            product_url=item["product_url"],
            published_at=item["published_at"],
            source="manual_direct",
            idempotency_key=item["idempotency_key"],
            note=item["note"],
        )
        if not res.get("deduplicated"):
            inserted += 1
    return inserted


async def resolve_media_via_inspect(payload_text: str, cfg: Optional[Dict[str, str]] = None) -> str:
    """Fallback: extrai o link da oferta no texto e consulta inspect_product_url para obter image_url."""
    urls = re.findall(r"https?://[^\s]+", payload_text or "")
    if not urls:
        return ""
    target_url = urls[0].rstrip(".,);!")
    try:
        from app.services.trends_radar import inspect_product_url

        settings = cfg or {}
        info = await inspect_product_url(
            target_url,
            app_id=settings.get("shopee_app_id", ""),
            app_secret=settings.get("shopee_app_secret", ""),
            amazon_tag=settings.get("amazon_partner_tag", ""),
            meli_tag=settings.get("meli_affiliate_tag", ""),
        )
        return str(info.get("image_url") or "").strip()
    except Exception:
        return ""


async def auto_heal_whatsapp_queue_async(conn: Any, cfg: Optional[Dict[str, str]] = None) -> int:
    healed = auto_heal_whatsapp_queue(conn)
    rows = conn.execute(
        """
        SELECT id, payload_text
        FROM scheduled_dispatches
        WHERE channel = 'whatsapp_queue' AND status IN ('pending', 'failed')
          AND media_url = ''
        LIMIT 5
        """
    ).fetchall()
    for r in rows:
        img = await resolve_media_via_inspect(str(r["payload_text"] or ""), cfg)
        if img:
            conn.execute(
                "UPDATE scheduled_dispatches SET media_url = ? WHERE id = ?",
                (img, r["id"]),
            )
            healed += 1
    if healed:
        conn.commit()
    return healed


def register_published_dispatch(
    conn: Any,
    *,
    channel: str = "whatsapp_queue",
    target_group: str = "Achadinhos & Ofertas VIP",
    payload_text: str = "",
    media_url: str = "",
    product_url: str = "",
    published_at: str = "",
    source: str = "manual_direct",
    idempotency_key: str = "",
    profile_id: int = 1,
    note: str = "",
) -> Dict[str, Any]:
    clean_channel = "whatsapp_queue" if channel == "whatsapp_queue" else "telegram"
    clean_group = str(target_group or "Achadinhos & Ofertas VIP").strip()
    clean_text = str(payload_text or "").strip()
    clean_url = str(product_url or "").strip()
    if clean_url and clean_url not in clean_text:
        clean_text = f"{clean_text}\n👉 {clean_url}".strip() if clean_text else clean_url
    if not clean_text:
        raise ValueError("Informe payload_text ou product_url para registrar a publicação.")

    pub_utc = format_utc_iso(parse_iso_utc(published_at)) if published_at else format_utc_iso(now_utc())
    idem = build_dispatch_idempotency_key(clean_channel, pub_utc, clean_text, idempotency_key)

    existing = conn.execute(
        "SELECT id FROM scheduled_dispatches WHERE idempotency_key = ? LIMIT 1",
        (idem,),
    ).fetchone()
    if existing:
        return {"ok": True, "dispatch_id": int(existing["id"]), "deduplicated": True, "status": "sent"}

    resolved_pid, resolved_media, resolved_group = resolve_dispatch_assets(
        conn,
        product_id=None,
        payload_text=clean_text,
        media_url=str(media_url or "").strip(),
        target_group=clean_group,
        channel=clean_channel,
    )
    clean_source = str(source or "manual_direct").strip()[:40] or "manual_direct"
    store_key = "mercadolivre" if ("meli.la" in clean_text.lower() or "mercadolivre" in clean_text.lower()) else "shopee"
    audit_reason = note or f"Registrado como publicado fora da plataforma ({clean_source})"
    audit_json = _append_audit_entry("[]", "new", "sent", origin=clean_source, reason=audit_reason)
    now_iso = format_utc_iso(now_utc())

    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO scheduled_dispatches (
            profile_id, product_id, channel, target_group, origin, store_key,
            payload_text, media_url, scheduled_for, status, sent_at,
            idempotency_key, audit_log_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?, ?)
        """,
        (
            int(profile_id or 1),
            resolved_pid,
            clean_channel,
            resolved_group or clean_group,
            clean_source,
            store_key,
            clean_text[:2000],
            resolved_media,
            pub_utc,
            pub_utc,
            idem,
            audit_json,
            now_iso,
        ),
    )
    did = int(cur.lastrowid)
    conn.commit()
    return {"ok": True, "dispatch_id": did, "deduplicated": False, "status": "sent"}


INITIAL_MANUAL_PUBLICATIONS_2026_12_21 = [
    {
        "published_at": "2026-12-21T11:19:00-03:00",
        "payload_text": "Balança Digital 10KG R$ 45,90",
        "product_url": "https://s.shopee.com.br/6VQIrhkB07",
        "idempotency_key": "pub-2026-12-21-balanca",
        "note": "Importação inicial grupo #001 (21/12/2026)",
    },
    {
        "published_at": "2026-12-21T12:04:00-03:00",
        "payload_text": "Quadro safari a partir de R$ 18,00",
        "product_url": "https://s.shopee.com.br/50bZgt06lt",
        "idempotency_key": "pub-2026-12-21-quadro",
        "note": "Importação inicial grupo #001 (21/12/2026)",
    },
    {
        "published_at": "2026-12-21T13:39:00-03:00",
        "payload_text": "Fone Bluetooth Gamer Amby R$ 25,99",
        "product_url": "https://meli.la/2r249Ds",
        "idempotency_key": "pub-2026-12-21-fone-ml",
        "note": "Importação inicial grupo #001 (21/12/2026)",
    },
    {
        "published_at": "2026-12-21T14:00:00-03:00",
        "payload_text": "Tênis Fila Speed Lite R$ 199,99",
        "product_url": "https://meli.la/274iaAu",
        "idempotency_key": "pub-2026-12-21-tenis-ml",
        "note": "Importação inicial grupo #001 (horário a confirmar)",
    },
    {
        "published_at": "2026-12-21T14:01:00-03:00",
        "payload_text": "Kit Leite de Colônia 3un R$ 39,87",
        "product_url": "https://s.shopee.com.br/9AR8eV772s",
        "idempotency_key": "pub-2026-12-21-leite",
        "note": "Importação inicial grupo #001 (horário a confirmar)",
    },
    {
        "published_at": "2026-12-21T14:02:00-03:00",
        "payload_text": "Máscara Bio Extratus R$ 74,90",
        "product_url": "https://s.shopee.com.br/5frEtDnzM1",
        "idempotency_key": "pub-2026-12-21-mascara",
        "note": "Importação inicial grupo #001 (horário a confirmar)",
    },
    {
        "published_at": "2026-12-21T14:03:00-03:00",
        "payload_text": "Indicação de amigos (rotador)",
        "product_url": "https://affiliatefactory.vercel.app/g/ofertas-vip",
        "idempotency_key": "pub-2026-12-21-indicacao",
        "note": "Importação inicial grupo #001 (horário a confirmar)",
    },
]


def seed_initial_manual_publications(conn: Any) -> int:
    inserted = 0
    for item in INITIAL_MANUAL_PUBLICATIONS_2026_12_21:
        res = register_published_dispatch(
            conn,
            channel="whatsapp_queue",
            target_group="Achadinhos & Ofertas VIP",
            payload_text=item["payload_text"],
            product_url=item["product_url"],
            published_at=item["published_at"],
            source="manual_direct",
            idempotency_key=item["idempotency_key"],
            note=item["note"],
        )
        if not res.get("deduplicated"):
            inserted += 1
    return inserted
