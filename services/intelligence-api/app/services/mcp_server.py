from __future__ import annotations

import json
from typing import Any, Dict, List

from app.database import get_all_settings, get_conn, row_to_dict, utc_now_iso
from app.services.story_generator import generate_story_asset
from app.services.trends_radar import fetch_shopee_affiliate_offers, inspect_product_url

MCP_TOOLS: List[Dict[str, Any]] = [
    {
        "name": "generate_promotion",
        "description": "Lê um link da Shopee ou Mercado Livre, cadastra/atualiza o produto e gera Story 9:16 + Texto de Disparo pronto.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "url": {"type": "string", "description": "Link do produto ou afiliado (https://...)"},
                "profile_id": {"type": "integer", "default": 1},
            },
            "required": ["url"],
        },
    },
    {
        "name": "search_hot_offers",
        "description": "Busca ofertas em alta na Shopee Affiliate Open API filtrando por palavra-chave e preço máximo.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "keyword": {"type": "string", "description": "Ex: organizador, lavadora, air fryer"},
                "max_price": {"type": "number", "default": 100.0},
            },
            "required": ["keyword"],
        },
    },
    {
        "name": "schedule_dispatch",
        "description": "Agenda o envio de uma oferta ou texto para a fila do Telegram ou WhatsApp.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "payload_text": {"type": "string"},
                "channel": {"type": "string", "enum": ["telegram", "whatsapp_queue"], "default": "telegram"},
                "scheduled_for": {"type": "string", "description": "ISO datetime opcional"},
            },
            "required": ["payload_text"],
        },
    },
    {
        "name": "get_reports_summary",
        "description": "Retorna resumo de produtos cadastrados, vídeos gerados, publicados e visualizações totais.",
        "inputSchema": {"type": "object", "properties": {}},
    },
]


async def handle_mcp_jsonrpc(body: Dict[str, Any]) -> Dict[str, Any]:
    req_id = body.get("id")
    method = str(body.get("method") or "")
    params = body.get("params") if isinstance(body.get("params"), dict) else {}

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "AffiliateFactoryOS-MCP", "version": "1.0.0"},
            },
        }

    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": MCP_TOOLS}}

    if method == "tools/call":
        tool_name = str(params.get("name") or "")
        args = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
        cfg = get_all_settings()

        if tool_name == "generate_promotion":
            url = str(args.get("url") or "").strip()
            info = await inspect_product_url(
                url,
                app_id=cfg.get("shopee_app_id", ""),
                app_secret=cfg.get("shopee_app_secret", ""),
            )
            asset = await generate_story_asset(
                product_id=0,
                title=str(info.get("title") or "Produto"),
                price=float(info.get("price") or 0.0),
                platform=str(info.get("platform") or "shopee"),
                image_url=str(info.get("image_url") or ""),
                affiliate_url=str(info.get("affiliate_url") or url),
            )
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [
                        {
                            "type": "text",
                            "text": json.dumps(
                                {
                                    "title": info.get("title"),
                                    "price": info.get("price"),
                                    "commission_rate": info.get("commission_rate"),
                                    "story_url": asset["story_url"],
                                    "dispatch_text": asset["dispatch_text"],
                                },
                                ensure_ascii=False,
                            ),
                        }
                    ]
                },
            }

        if tool_name == "search_hot_offers":
            kw = str(args.get("keyword") or "organizador")
            max_p = float(args.get("max_price") or 100.0)
            offers = await fetch_shopee_affiliate_offers(
                cfg.get("shopee_app_id", ""),
                cfg.get("shopee_app_secret", ""),
                keyword=kw,
                limit=8,
            )
            filtered = [o for o in offers if float(o.get("price") or 0.0) <= max_p]
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(filtered, ensure_ascii=False)}]
                },
            }

        if tool_name == "schedule_dispatch":
            from app.services.scheduler_service import (
                _append_audit_entry,
                format_utc_iso,
                parse_iso_utc,
                resolve_dispatch_assets,
                resolve_media_via_inspect,
            )

            text = str(args.get("payload_text") or "").strip()
            channel = "whatsapp_queue" if args.get("channel") == "whatsapp_queue" else "telegram"
            raw_sched = str(args.get("scheduled_for") or utc_now_iso())
            sched_utc = format_utc_iso(parse_iso_utc(raw_sched))
            now = utc_now_iso()
            req_pid = int(args["product_id"]) if args.get("product_id") else None
            req_media = str(args.get("media_url") or "").strip()
            req_group = str(args.get("target_group") or "").strip()
            store_key = str(args.get("store_key") or "shopee").strip() or "shopee"

            conn = get_conn()
            resolved_pid, resolved_media, resolved_group = resolve_dispatch_assets(
                conn,
                product_id=req_pid,
                payload_text=text,
                media_url=req_media,
                target_group=req_group,
                channel=channel,
            )
            if not resolved_media:
                resolved_media = await resolve_media_via_inspect(text, cfg)
            audit_json = _append_audit_entry(
                "[]",
                "new",
                "pending",
                origin="mcp",
                reason=f"Agendado para {sched_utc} (grupo: {resolved_group or '-'})",
            )
            cur = conn.cursor()
            cur.execute(
                """
                INSERT INTO scheduled_dispatches (
                    profile_id, product_id, channel, target_group, origin, store_key,
                    payload_text, media_url, scheduled_for, status, audit_log_json, created_at
                ) VALUES (1, ?, ?, ?, 'mcp', ?, ?, ?, ?, 'pending', ?, ?)
                """,
                (
                    resolved_pid,
                    channel,
                    resolved_group,
                    store_key,
                    text,
                    resolved_media,
                    sched_utc,
                    audit_json,
                    now,
                ),
            )
            did = cur.lastrowid
            conn.commit()
            conn.close()
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps({"ok": True, "dispatch_id": did})}]
                },
            }

        if tool_name == "get_reports_summary":
            conn = get_conn()
            p_cnt = conn.execute("SELECT COUNT(*) as c FROM products").fetchone()["c"]
            j_cnt = conn.execute("SELECT COUNT(*) as c FROM creative_jobs").fetchone()["c"]
            pub_cnt = conn.execute("SELECT COUNT(*) as c FROM creative_jobs WHERE status='published'").fetchone()["c"]
            views_sum = conn.execute("SELECT COALESCE(SUM(views_count), 0) as v FROM creative_jobs").fetchone()["v"]
            conn.close()
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [
                        {
                            "type": "text",
                            "text": json.dumps(
                                {
                                    "total_products": p_cnt,
                                    "total_videos": j_cnt,
                                    "published_videos": pub_cnt,
                                    "total_views": views_sum,
                                }
                            ),
                        }
                    ]
                },
            }

    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"Método não suportado: {method}"},
    }
