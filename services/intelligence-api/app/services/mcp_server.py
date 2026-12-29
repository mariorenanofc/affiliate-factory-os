from __future__ import annotations

import asyncio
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
        "description": "Agenda o envio de uma oferta ou texto para a fila do Telegram ou WhatsApp com idempotência, dedupe de 7 dias e resolução automática de mídia/grupo.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "payload_text": {"type": "string"},
                "channel": {"type": "string", "enum": ["telegram", "whatsapp_queue"], "default": "telegram"},
                "scheduled_for": {"type": "string", "description": "ISO 8601 com fuso (ex: 2026-12-20T09:30:00-03:00)"},
                "product_id": {"type": "integer", "description": "ID do produto no catálogo"},
                "media_url": {"type": "string", "description": "URL da foto do produto (obrigatória no WhatsApp)"},
                "target_group": {"type": "string", "description": "Nome do grupo alvo (ex: Achadinhos & Ofertas VIP)"},
                "target_group_jid": {"type": "string", "description": "JID exato do grupo WhatsApp (ex: 120363...@g.us). Se omitido, resolve automaticamente."},
                "store_key": {"type": "string", "default": "shopee"},
                "idempotency_key": {"type": "string", "description": "Chave opcional para evitar duplicação em retries"},
            },
            "required": ["payload_text"],
        },
    },
    {
        "name": "register_published",
        "description": "Registra uma publicação já feita fora da plataforma direto no histórico (status sent) e ativa dedupe de 7 dias, sem entrar na fila de envio.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "channel": {"type": "string", "enum": ["telegram", "whatsapp_queue"], "default": "whatsapp_queue"},
                "target_group": {"type": "string", "default": "Achadinhos & Ofertas VIP"},
                "payload_text": {"type": "string", "description": "Texto exato publicado (opcional se informar product_url/url)"},
                "media_url": {"type": "string"},
                "product_url": {"type": "string", "description": "Link de afiliado publicado (aceita alias url)"},
                "url": {"type": "string", "description": "Alias de product_url"},
                "title": {"type": "string"},
                "price": {"type": "number"},
                "published_at": {"type": "string", "description": "ISO 8601 com fuso (ex: 2026-12-21T13:39:00-03:00)"},
                "source": {"type": "string", "default": "manual_direct"},
                "idempotency_key": {"type": "string"},
            },
        },
    },
    {
        "name": "get_reports_summary",
        "description": "Retorna resumo de produtos cadastrados, vídeos gerados, publicados e visualizações totais.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "create_agent_task",
        "description": "Cria uma tarefa na ponte Muse ↔ Agente Desenvolvedor.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "title": {"type": "string"},
                "description": {"type": "string"},
                "acceptance_criteria": {"type": "string"},
                "priority": {"type": "string", "enum": ["P0", "P1", "P2"], "default": "P1"},
                "created_by": {"type": "string", "enum": ["muse", "dev_agent", "owner"], "default": "muse"},
            },
            "required": ["title"],
        },
    },
    {
        "name": "list_agent_tasks",
        "description": "Lista tarefas da ponte Muse ↔ Agente Desenvolvedor (opcionalmente filtradas por status).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "status": {"type": "string", "description": "Ex: open,questions,building,to_validate,adjustments,done,blocked"},
            },
        },
    },
    {
        "name": "comment_agent_task",
        "description": "Adiciona mensagem imutável (muse, dev_agent ou owner) em uma tarefa da ponte.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "integer"},
                "author": {"type": "string", "enum": ["muse", "dev_agent", "owner"], "default": "muse"},
                "message": {"type": "string"},
            },
            "required": ["task_id", "message"],
        },
    },
    {
        "name": "update_agent_task_status",
        "description": "Atualiza o status da tarefa na ponte (open → questions → building → to_validate → adjustments → done | blocked).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "integer"},
                "status": {"type": "string", "enum": ["open", "questions", "building", "to_validate", "adjustments", "done", "blocked"]},
                "blocked_reason": {"type": "string"},
                "acceptance_criteria": {"type": "string"},
                "commit_sha": {"type": "string"},
                "actor": {"type": "string", "enum": ["muse", "dev_agent", "owner"], "default": "muse"},
            },
            "required": ["task_id", "status"],
        },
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
                amazon_tag=cfg.get("amazon_tag", ""),
                meli_tag=cfg.get("meli_affiliate_tag", ""),
                meli_access_token=cfg.get("meli_access_token", ""),
            )
            if info.get("affiliate_conversion_error") or (info.get("platform") == "mercadolivre" and not info.get("affiliate_url")):
                err_msg = str(
                    info.get("affiliate_conversion_error")
                    or "Não foi possível converter a URL do Mercado Livre em link de afiliado."
                )
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [{"type": "text", "text": json.dumps({"ok": False, "error": err_msg}, ensure_ascii=False)}],
                        "isError": True,
                    },
                }
            if info.get("platform") == "mercadolivre" and not info.get("price_found"):
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [
                            {
                                "type": "text",
                                "text": json.dumps(
                                    {
                                        "ok": False,
                                        "error": "Não foi possível confirmar o preço real do Mercado Livre (configure MELI_ACCESS_TOKEN ou informe link com MLB ID válido).",
                                    },
                                    ensure_ascii=False,
                                ),
                            }
                        ],
                        "isError": True,
                    },
                }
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
                                    "ok": True,
                                    "title": info.get("title"),
                                    "price": info.get("price"),
                                    "affiliate_url": info.get("affiliate_url"),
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
            from app.services.dispatch_groups_service import (
                DEFAULT_DEDUPE_DAYS,
                NICHE_EXPAND_KEYWORDS,
                collect_recent_presented_or_published,
                is_offer_repeated,
                record_offer_presentations,
                resolve_and_cache_shortlinks,
            )

            kw = str(args.get("keyword") or "organizador")
            max_p = float(args.get("max_price") or 100.0)
            conn_hot = get_conn()
            seen_14d = collect_recent_presented_or_published(conn_hot, target_group="", dedupe_days=DEFAULT_DEDUPE_DAYS)
            if await resolve_and_cache_shortlinks(conn_hot, seen_14d["raw_urls"]) > 0:
                seen_14d = collect_recent_presented_or_published(conn_hot, target_group="", dedupe_days=DEFAULT_DEDUPE_DAYS)

            offers = await fetch_shopee_affiliate_offers(
                cfg.get("shopee_app_id", ""),
                cfg.get("shopee_app_secret", ""),
                keyword=kw,
                limit=12,
            )
            fresh_offers: List[Dict[str, Any]] = []
            repeated_offers: List[Dict[str, Any]] = []
            seen_batch: set[str] = set()

            def _collect_hot(batch: List[Dict[str, Any]]) -> None:
                for o in batch:
                    if float(o.get("price") or 0.0) > max_p:
                        continue
                    url_k = str(o.get("item_id") or o.get("affiliate_url") or o.get("product_url") or o.get("title") or "").strip().lower()
                    if url_k in seen_batch:
                        continue
                    seen_batch.add(url_k)
                    item = dict(o)
                    if is_offer_repeated(item, seen_14d):
                        item["is_repeated_14d"] = True
                        repeated_offers.append(item)
                    else:
                        item["is_repeated_14d"] = False
                        fresh_offers.append(item)

            _collect_hot(offers)
            if len(fresh_offers) < 4 and NICHE_EXPAND_KEYWORDS:
                from datetime import datetime, timezone

                day_off = datetime.now(timezone.utc).timetuple().tm_yday % len(NICHE_EXPAND_KEYWORDS)
                rotated_kws = NICHE_EXPAND_KEYWORDS[day_off:] + NICHE_EXPAND_KEYWORDS[:day_off]
                for exp_kw in rotated_kws:
                    if exp_kw.lower() == kw.strip().lower():
                        continue
                    extra = await fetch_shopee_affiliate_offers(
                        cfg.get("shopee_app_id", ""),
                        cfg.get("shopee_app_secret", ""),
                        keyword=exp_kw,
                        limit=10,
                    )
                    _collect_hot(extra)
                    if len(fresh_offers) >= 8:
                        break

            # Regra #5 (29/12): nunca sugerir oferta repetida de 14d quando nao houver inedita
            result_offers = fresh_offers[:10]
            if result_offers:
                record_offer_presentations(conn_hot, result_offers, source="search_hot_offers")
            conn_hot.close()
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(result_offers, ensure_ascii=False)}]
                },
            }

        if tool_name == "schedule_dispatch":
            from app.services.scheduler_service import (
                _append_audit_entry,
                build_dispatch_idempotency_key,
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
            req_jid = str(args.get("target_group_jid") or "").strip()
            store_key = str(args.get("store_key") or "shopee").strip() or "shopee"
            idem_key = build_dispatch_idempotency_key(
                channel, sched_utc, text, str(args.get("idempotency_key") or "")
            )

            conn = get_conn()
            existing = conn.execute(
                "SELECT id FROM scheduled_dispatches WHERE idempotency_key = ? AND status != 'failed' LIMIT 1",
                (idem_key,),
            ).fetchone()
            if existing:
                conn.close()
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [
                            {
                                "type": "text",
                                "text": json.dumps(
                                    {"ok": True, "dispatch_id": existing["id"], "deduplicated": True}
                                ),
                            }
                        ]
                    },
                }

            resolved_pid, resolved_media, resolved_group = resolve_dispatch_assets(
                conn,
                product_id=req_pid,
                payload_text=text,
                media_url=req_media,
                target_group=req_group,
                channel=channel,
            )
            if channel == "whatsapp_queue" and not args.get("skip_dedupe"):
                import re as _re
                from app.services.dispatch_groups_service import _collect_group_dedupe

                _, seen_urls = _collect_group_dedupe(conn, resolved_group or "Achadinhos & Ofertas VIP", 7)
                for u in _re.findall(r"https?://[^\s]+", text):
                    if u.rstrip(".,);!").lower() in seen_urls:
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
                                                "ok": False,
                                                "deduplicated_7d": True,
                                                "detail": "Link já publicado ou agendado neste grupo nos últimos 7 dias.",
                                            }
                                        ),
                                    }
                                ]
                            },
                        }
            media_source = "explicit" if req_media else ("catalog_or_product" if resolved_media else "none")
            if not resolved_media:
                resolved_media = await resolve_media_via_inspect(text, cfg)
                if resolved_media:
                    media_source = "inspect_product_url"
            resolved_jid = req_jid
            if channel == "whatsapp_queue" and not resolved_jid:
                grp_rows = conn.execute(
                    "SELECT target_group, target_group_jid FROM dispatch_groups WHERE profile_id = 1 AND target_group_jid != '' ORDER BY enabled DESC, id ASC"
                ).fetchall()
                tg_low = (resolved_group or "").strip().lower()
                for gr in grp_rows:
                    g_name = str(gr["target_group"] or "").strip().lower()
                    g_jid = str(gr["target_group_jid"] or "").strip()
                    if not g_jid:
                        continue
                    if not tg_low or g_name == tg_low or tg_low in g_name or g_name in tg_low:
                        resolved_jid = g_jid
                        break
                if not resolved_jid and str(cfg.get("whatsapp_worker_groups_json") or "").strip():
                    try:
                        for wg in json.loads(str(cfg.get("whatsapp_worker_groups_json") or "[]")):
                            w_name = str(wg.get("name") or wg.get("subject") or "").strip().lower()
                            w_jid = str(wg.get("jid") or wg.get("id") or "").strip()
                            if w_jid and (not tg_low or w_name == tg_low or tg_low in w_name or w_name in tg_low):
                                resolved_jid = w_jid
                                break
                    except Exception:
                        pass

            audit_json = _append_audit_entry(
                "[]",
                "new",
                "pending",
                origin="mcp",
                reason=f"Agendado para {sched_utc} (grupo: {resolved_group or '-'}, jid: {resolved_jid or '-'}, media: {media_source})",
            )
            cur = conn.cursor()
            cur.execute(
                """
                INSERT INTO scheduled_dispatches (
                    profile_id, product_id, channel, target_group, target_group_jid, origin, store_key,
                    payload_text, media_url, scheduled_for, status, idempotency_key, audit_log_json, created_at
                ) VALUES (1, ?, ?, ?, ?, 'mcp', ?, ?, ?, ?, 'pending', ?, ?, ?)
                """,
                (
                    resolved_pid,
                    channel,
                    resolved_group,
                    resolved_jid,
                    store_key,
                    text,
                    resolved_media,
                    sched_utc,
                    idem_key,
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

        if tool_name == "register_published":
            from app.services.scheduler_service import register_published_dispatch

            def _run_register_sync() -> Dict[str, Any]:
                conn = get_conn()
                try:
                    raw_text = str(args.get("payload_text") or "").strip()
                    raw_url = str(args.get("product_url") or args.get("url") or "").strip()
                    if not raw_text:
                        parts = [str(args.get("title") or "").strip()]
                        if args.get("price") not in (None, ""):
                            parts.append(f"R$ {args.get('price')}")
                        raw_text = " — ".join(p for p in parts if p)
                    return register_published_dispatch(
                        conn,
                        channel=str(args.get("channel") or "whatsapp_queue"),
                        target_group=str(args.get("target_group") or "Achadinhos & Ofertas VIP"),
                        payload_text=raw_text,
                        media_url=str(args.get("media_url") or ""),
                        product_url=raw_url,
                        published_at=str(args.get("published_at") or ""),
                        source=str(args.get("source") or "manual_direct"),
                        idempotency_key=str(args.get("idempotency_key") or ""),
                    )
                finally:
                    conn.close()

            try:
                res_pub = await asyncio.to_thread(_run_register_sync)
            except ValueError as err:
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32602, "message": str(err)},
                }
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {"content": [{"type": "text", "text": json.dumps(res_pub, ensure_ascii=False)}]},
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

        if tool_name in ("create_agent_task", "list_agent_tasks", "comment_agent_task", "update_agent_task_status"):
            from app.services.agent_bridge_service import (
                add_agent_task_message,
                create_agent_task,
                list_agent_tasks,
                update_agent_task,
            )

            conn = get_conn()
            try:
                if tool_name == "create_agent_task":
                    res_data: Any = {
                        "ok": True,
                        "item": create_agent_task(
                            conn,
                            title=str(args.get("title") or ""),
                            description=str(args.get("description") or ""),
                            acceptance_criteria=str(args.get("acceptance_criteria") or ""),
                            priority=str(args.get("priority") or "P1"),
                            created_by=str(args.get("created_by") or "muse"),
                        ),
                    }
                elif tool_name == "list_agent_tasks":
                    res_data = {
                        "items": list_agent_tasks(
                            conn, status=str(args.get("status") or "").strip() or None
                        )
                    }
                elif tool_name == "comment_agent_task":
                    res_data = {
                        "ok": True,
                        "message": add_agent_task_message(
                            conn,
                            task_id=int(args["task_id"]),
                            author=str(args.get("author") or "muse"),
                            message=str(args.get("message") or ""),
                        ),
                    }
                else:
                    res_data = {
                        "ok": True,
                        "item": update_agent_task(
                            conn,
                            task_id=int(args["task_id"]),
                            status=args.get("status"),
                            blocked_reason=args.get("blocked_reason"),
                            acceptance_criteria=args.get("acceptance_criteria"),
                            commit_sha=args.get("commit_sha"),
                            actor=str(args.get("actor") or "muse"),
                        ),
                    }
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {"content": [{"type": "text", "text": json.dumps(res_data, ensure_ascii=False)}]},
                }
            finally:
                conn.close()

    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"Método não suportado: {method}"},
    }
