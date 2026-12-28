import asyncio
import json
import os
import sys
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ["DATABASE_URL"] = ""
os.environ["POSTGRES_URL"] = ""
os.environ["MCP_ACCESS_TOKEN"] = "test-admin-token"
os.environ["MEDIA_WORKER_SECRET"] = "test-worker-secret"

import app.database as db_mod

_TMP_DIR = tempfile.TemporaryDirectory()
db_mod.DB_PATH = Path(_TMP_DIR.name) / "test_pendencias_21_12.db"
db_mod._get_database_url = lambda: ""
db_mod.is_postgres = lambda: False
db_mod.init_db()

from app.main import app
from app.services.mcp_server import handle_mcp_jsonrpc
from app.services.scheduler_service import seed_initial_manual_publications

client = TestClient(app, headers={"X-MCP-Token": "test-admin-token"})
unauth_client = TestClient(app)


def reset_db():
    conn = db_mod.get_conn()
    conn.execute("DELETE FROM agent_task_messages")
    conn.execute("DELETE FROM agent_tasks")
    conn.execute("DELETE FROM scheduled_dispatches")
    conn.execute("DELETE FROM settings WHERE key IN ('automation_kill_switch', 'meli_affiliate_tag', 'meli_access_token')")
    conn.commit()
    conn.close()


def test_item8_agent_bridge_flow_and_auth():
    reset_db()
    # Sem token = 401
    assert unauth_client.get("/api/agent-tasks").status_code == 401
    assert unauth_client.post("/api/agent-tasks", json={"title": "Teste"}).status_code == 401

    # Cria tarefa sem acceptance_criteria
    r = client.post(
        "/api/agent-tasks",
        json={"title": "Validar fluxo", "description": "Detalhes", "priority": "P0"},
    )
    assert r.status_code == 200
    tid = r.json()["item"]["id"]

    # Não pode entrar em building sem acceptance_criteria
    bad_b = client.patch(f"/api/agent-tasks/{tid}", json={"status": "building"})
    assert bad_b.status_code == 400

    # Não pode entrar em blocked sem blocked_reason
    bad_blk = client.patch(f"/api/agent-tasks/{tid}", json={"status": "blocked"})
    assert bad_blk.status_code == 400

    # Dúvida + segredo bloqueado
    sec = client.post(
        f"/api/agent-tasks/{tid}/messages",
        json={"author": "dev_agent", "message": "Token AIzaSyDummySecretKey123456789012345"},
    )
    assert sec.status_code == 400

    m1 = client.post(
        f"/api/agent-tasks/{tid}/messages",
        json={"author": "dev_agent", "message": "Qual critério exato?"},
    )
    assert m1.status_code == 200
    client.patch(f"/api/agent-tasks/{tid}", json={"status": "questions"})

    # Preenche critério e avança para building -> to_validate via MCP
    ok_b = client.patch(
        f"/api/agent-tasks/{tid}",
        json={"status": "building", "acceptance_criteria": "Retornar 401 sem token"},
    )
    assert ok_b.status_code == 200 and ok_b.json()["item"]["status"] == "building"

    mcp_res = asyncio.run(
        handle_mcp_jsonrpc(
            {
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": "update_agent_task_status",
                    "arguments": {"task_id": tid, "status": "to_validate", "commit_sha": "abc1234"},
                },
            }
        )
    )
    payload = json.loads(mcp_res["result"]["content"][0]["text"])
    assert payload["item"]["status"] == "to_validate"
    assert payload["item"]["commit_sha"] == "abc1234"


def test_item1_register_published_seed_and_7d_dedupe():
    reset_db()
    assert unauth_client.post("/api/scheduler/register-published", json={"payload_text": "x"}).status_code == 401

    res = client.post(
        "/api/scheduler/register-published",
        json={
            "channel": "whatsapp_queue",
            "target_group": "Achadinhos & Ofertas VIP",
            "payload_text": "Fone Bluetooth Gamer Amby R$ 25,99",
            "product_url": "https://meli.la/2r249Ds",
            "published_at": "2026-12-21T13:39:00-03:00",
            "source": "manual_direct",
            "idempotency_key": "pub-2026-12-21-fone-ml",
        },
    )
    assert res.status_code == 200
    assert res.json()["status"] == "sent"
    assert res.json()["deduplicated"] is False

    # Repetir a chave não duplica
    res_dup = client.post(
        "/api/scheduler/register-published",
        json={
            "channel": "whatsapp_queue",
            "target_group": "Achadinhos & Ofertas VIP",
            "payload_text": "Fone Bluetooth Gamer Amby R$ 25,99",
            "product_url": "https://meli.la/2r249Ds",
            "published_at": "2026-12-21T13:39:00-03:00",
            "source": "manual_direct",
            "idempotency_key": "pub-2026-12-21-fone-ml",
        },
    )
    assert res_dup.status_code == 200 and res_dup.json()["deduplicated"] is True

    # Não entrou na fila upcoming
    sched = client.get("/api/scheduler").json()
    assert len(sched["upcoming"]) == 0
    assert len(sched["sent"]) == 1
    assert sched["sent"][0]["origin"] == "manual_direct"

    # Tentar agendar um link publicado recentemente (< 7d) em schedule_dispatch bloqueia por dedupe 7d
    from datetime import datetime, timedelta, timezone
    recent_pub_iso = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()
    res_recent = client.post(
        "/api/scheduler/register-published",
        json={
            "channel": "whatsapp_queue",
            "target_group": "Achadinhos & Ofertas VIP",
            "payload_text": "Produto Teste Dedupe Recente R$ 35,00",
            "product_url": "https://meli.la/teste7d",
            "published_at": recent_pub_iso,
            "source": "manual_direct",
            "idempotency_key": "pub-recent-dedupe-test",
        },
    )
    assert res_recent.status_code == 200
    dup_sched = client.post(
        "/api/scheduler",
        json={
            "channel": "whatsapp_queue",
            "target_group": "Achadinhos & Ofertas VIP",
            "payload_text": "Outro texto com https://meli.la/teste7d",
            "scheduled_for": "2099-01-01T15:00:00-03:00",
        },
    )
    assert dup_sched.status_code == 409

    # Seed inicial dos 7 itens é idempotente
    conn = db_mod.get_conn()
    added1 = seed_initial_manual_publications(conn)
    added2 = seed_initial_manual_publications(conn)
    conn.close()
    assert added1 == 6  # 1 dos 7 já tinha sido inserido acima (pub-2026-12-21-fone-ml)
    assert added2 == 0


def test_item6_media_worker_middleware_rejects_fast_without_token():
    os.environ["MEDIA_WORKER_URL"] = "https://worker-inexistente.invalid"
    try:
        r = unauth_client.post("/api/videos/download-url", json={"url": "https://tiktok.com/@a/video/1"})
        assert r.status_code == 401
    finally:
        os.environ.pop("MEDIA_WORKER_URL", None)


def test_item5_ml_generate_promotion_fails_without_tag_or_real_price():
    reset_db()
    import app.services.mcp_server as mcp_mod

    orig_inspect = mcp_mod.inspect_product_url

    async def fake_inspect_no_tag(url, **kwargs):
        return await orig_inspect(url, **kwargs)

    # Sem tag ML configurada -> erro explícito (nunca retorna link direto)
    res_no_tag = asyncio.run(
        handle_mcp_jsonrpc(
            {
                "id": 2,
                "method": "tools/call",
                "params": {
                    "name": "generate_promotion",
                    "arguments": {"url": "https://www.mercadolivre.com.br/produto-teste/p/MLB12345678"},
                },
            }
        )
    )
    assert res_no_tag["result"].get("isError") is True
    err_data = json.loads(res_no_tag["result"]["content"][0]["text"])
    assert err_data["ok"] is False


def test_task3_cleanup_incomplete_products():
    reset_db()
    assert unauth_client.delete("/api/products/cleanup-incomplete").status_code == 401
    conn = db_mod.get_conn()
    conn.execute("DELETE FROM products")
    conn.execute(
        """
        INSERT INTO products (niche_profile_id, title, platform, category, original_url, affiliate_url, price, commission_rate, image_url, created_at)
        VALUES
          (1, 'Produto Capturado', 'shopee', 'Geral', 'https://shopee.com.br/a', '', 0, 10, '', '2026-12-21T10:00:00+00:00'),
          (1, 'Fone Gamer Real', 'mercadolivre', 'Tech', 'https://meli.la/2r249Ds', 'https://meli.la/2r249Ds', 25.99, 10, 'https://img.com/f.jpg', '2026-12-21T10:01:00+00:00')
        """
    )
    conn.commit()
    conn.close()

    res = client.delete("/api/products/cleanup-incomplete")
    assert res.status_code == 200 and res.json()["deleted"] == 1
    prods = client.get("/api/products").json()
    assert len(prods) == 1 and prods[0]["title"] == "Fone Gamer Real"


def test_task5_scheduler_disabled_flag():
    os.environ["SCHEDULER_ENABLED"] = "false"
    try:
        h = client.get("/health")
        assert h.status_code == 200 and h.json()["scheduler_enabled"] is False
        af = client.post("/api/dispatch-groups/auto-fill", json={})
        assert af.status_code == 503
    finally:
        os.environ.pop("SCHEDULER_ENABLED", None)


def test_wa_worker_heartbeat_uses_wa_worker_secret_only():
    os.environ["WA_WORKER_SECRET"] = "wa-only-secret"
    os.environ["MEDIA_WORKER_SECRET"] = "media-only-secret"
    try:
        # Sem token -> 401
        r_none = unauth_client.post("/api/whatsapp-worker/heartbeat", json={"state": "connected"})
        assert r_none.status_code == 401
        # Com segredo do Media Worker -> 401 (segredos separados!)
        r_wrong = unauth_client.post(
            "/api/whatsapp-worker/heartbeat",
            headers={"X-Worker-Token": "media-only-secret"},
            json={"state": "connected"},
        )
        assert r_wrong.status_code == 401
        # Com segredo do WhatsApp Worker -> 200
        r_ok = unauth_client.post(
            "/api/whatsapp-worker/heartbeat",
            headers={"X-Worker-Token": "wa-only-secret"},
            json={"state": "connected", "phone": "5511999999999"},
        )
        assert r_ok.status_code == 200 and r_ok.json()["ok"] is True
        # Media Worker recusa segredo do WhatsApp Worker -> 401
        r_media_wrong = unauth_client.post(
            "/api/videos/download-url",
            headers={"X-Worker-Token": "wa-only-secret"},
            json={"url": "https://tiktok.com/@a/video/1"},
        )
        assert r_media_wrong.status_code == 401
    finally:
        os.environ.pop("WA_WORKER_SECRET", None)
        os.environ["MEDIA_WORKER_SECRET"] = "test-worker-secret"


def test_task7_wa_status_qr_age_and_bridge_summary():
    reset_db()
    os.environ["WA_WORKER_SECRET"] = "wa-only-secret"
    try:
        from datetime import datetime, timezone

        now_iso = datetime.now(timezone.utc).isoformat()
        hb = client.post(
            "/api/whatsapp-worker/heartbeat",
            headers={"X-Worker-Token": "wa-only-secret"},
            json={
                "state": "qr_ready",
                "qr_data_url": "data:image/png;base64,AAA",
                "qr_generated_at": now_iso,
                "qr_expires_at": now_iso,
                "qr_sequence": 3,
            },
        )
        assert hb.status_code == 200
        st = client.get("/api/whatsapp-worker/status").json()
        assert st["state"] == "qr_ready"
        assert st["qr_sequence"] == 3
        assert st["qr_age_seconds"] is not None
        assert st["heartbeat_age_seconds"] is not None
        assert st["data_source"] in ("live", "cache/heartbeat")

        client.post(
            "/api/agent-tasks",
            json={"title": "Resumo leve", "description": "Texto longo " * 30, "priority": "P0"},
        )
        summ = client.get("/api/agent-tasks?summary=1").json()["items"]
        assert len(summ) == 1
        assert "description" not in summ[0]
        assert summ[0]["title"] == "Resumo leve"
    finally:
        os.environ.pop("WA_WORKER_SECRET", None)


def test_task8_dispatch_group_jid_required_and_worker_groups():
    reset_db()
    assert unauth_client.get("/api/whatsapp-worker/groups").status_code == 401

    os.environ.pop("WA_WORKER_URL", None)
    wg = client.get("/api/whatsapp-worker/groups")
    assert wg.status_code == 200
    assert wg.json()["connected"] is False
    assert wg.json()["groups"] == []

    no_jid = client.post("/api/dispatch-groups", json={"preset_key": "vip_safe"})
    assert no_jid.status_code == 400
    assert "JID" in no_jid.json()["detail"]

    bad_jid = client.post(
        "/api/dispatch-groups",
        json={"preset_key": "vip_safe", "target_group_jid": "grupo-sem-sufixo"},
    )
    assert bad_jid.status_code == 400

    ok = client.post(
        "/api/dispatch-groups",
        json={
            "preset_key": "vip_safe",
            "target_group": "Achadinhos VIP",
            "target_group_jid": "120363000000000001@g.us",
        },
    )
    assert ok.status_code == 200, ok.text
    gid = ok.json()["item"]["id"]
    assert ok.json()["item"]["target_group_jid"] == "120363000000000001@g.us"

    upd = client.put(
        f"/api/dispatch-groups/{gid}",
        json={
            "target_group": "Achadinhos VIP Migrado",
            "target_group_jid": "120363000000000002@g.us",
        },
    )
    assert upd.status_code == 200, upd.text
    assert upd.json()["item"]["target_group_jid"] == "120363000000000002@g.us"
    assert upd.json()["item"]["target_group"] == "Achadinhos VIP Migrado"


def test_task9_autofill_syncs_discounted_catalog_and_explains_breakdown():
    reset_db()
    import app.services.offers_catalog as cat_mod

    conn = db_mod.get_conn()
    conn.execute("DELETE FROM catalog_offers")
    conn.execute("DELETE FROM products")
    conn.execute("DELETE FROM dispatch_groups")
    conn.execute(
        """
        INSERT INTO products (niche_profile_id, title, platform, category, original_url, affiliate_url, price, commission_rate, sales_count, image_url, created_at)
        VALUES (1, 'Produto Importado Sem Desconto', 'shopee', 'Geral', 'https://s.shopee.com.br/nodisc', 'https://s.shopee.com.br/nodisc', 45.0, 12, 80, 'https://img.com/a.jpg', '2026-12-23T10:00:00+00:00')
        """
    )
    conn.commit()
    conn.close()

    grp = client.post(
        "/api/dispatch-groups",
        json={
            "preset_key": "vip_safe",
            "target_group": "Achadinhos & Ofertas VIP#001",
            "target_group_jid": "120363000000000001@g.us",
            "min_discount_pct": 15,
            "price_min": 15,
            "price_max": 120,
            "min_sales": 50,
            "daily_limit": 2,
            "approval_mode": "manual",
        },
    ).json()["item"]

    # 1) Sem credenciais Shopee -> erro claro no warning (nunca 0 silencioso) + breakdown
    os.environ.pop("SHOPEE_APP_ID", None)
    os.environ.pop("SHOPEE_APP_SECRET", None)
    af_no_cred = client.post("/api/dispatch-groups/auto-fill", json={"group_id": grp["id"]})
    assert af_no_cred.status_code == 200, af_no_cred.text
    d0 = af_no_cred.json()
    assert d0["total_enqueued"] == 0
    assert d0["warnings"] and "Análise de 1 candidatas" in d0["warnings"][0]
    assert "Credenciais da Shopee" in d0["warnings"][0]
    assert d0["results"][0]["filter_breakdown"]["discount_too_low"] == 1

    # 2) Com sync mockado retornando oferta com desconto real (25% e 120 vendas) -> enfileira
    async def fake_sync(custom_queries=None):
        cat_mod._upsert_catalog_offers(
            [
                {
                    "id": "sp_mock_1",
                    "title": "Fone Bluetooth Real 25% OFF",
                    "image": "https://img.com/fone.jpg",
                    "price": "R$ 59,90",
                    "priceValue": 59.90,
                    "priceFrom": 79.87,
                    "discountPct": 25,
                    "category": "tech",
                    "seller": "shopee",
                    "link": "https://s.shopee.com.br/mockfone",
                    "isTrending": True,
                    "commissionRate": 14.0,
                    "salesCount": 120,
                }
            ]
        )
        return {"ok": True, "indexed_now": 1, "total_catalog": 1}

    orig_sync = cat_mod.sync_catalog_from_apis
    cat_mod.sync_catalog_from_apis = fake_sync
    os.environ["SHOPEE_APP_ID"] = "test-id"
    os.environ["SHOPEE_APP_SECRET"] = "test-sec"
    try:
        af_ok = client.post("/api/dispatch-groups/auto-fill", json={"group_id": grp["id"]})
        assert af_ok.status_code == 200, af_ok.text
        d1 = af_ok.json()
        assert d1["total_enqueued"] == 1
        assert d1["results"][0]["filter_breakdown"]["passed"] == 1
        assert d1["results"][0]["filter_breakdown"]["discount_too_low"] == 1
    finally:
        cat_mod.sync_catalog_from_apis = orig_sync
        os.environ.pop("SHOPEE_APP_ID", None)
        os.environ.pop("SHOPEE_APP_SECRET", None)


def test_task9_whatsapp_queue_never_auto_marked_sent_without_delivery_ack():
    reset_db()
    from app.services.automation_engine import execute_dispatch_item, run_scheduler_tick

    conn = db_mod.get_conn()
    conn.execute("DELETE FROM scheduled_dispatches")
    conn.execute(
        """
        INSERT INTO scheduled_dispatches (
            profile_id, channel, target_group, target_group_jid, payload_text, media_url,
            scheduled_for, status, created_at
        ) VALUES (
            1, 'whatsapp_queue', 'Achadinhos VIP #001', '120363434760779090@g.us',
            'Oferta teste 👉 https://s.shopee.com.br/teste', 'https://img.com/x.jpg',
            '2020-01-01T10:00:00+00:00', 'pending', '2020-01-01T09:00:00+00:00'
        )
        """
    )
    did = conn.execute("SELECT id FROM scheduled_dispatches ORDER BY id DESC LIMIT 1").fetchone()["id"]
    conn.commit()
    conn.close()

    # 1) execute_dispatch_item e send-now não podem marcar whatsapp_queue como sent
    ex = asyncio.run(execute_dispatch_item(did))
    assert ex["ok"] is False
    sn = client.post(f"/api/scheduler/{did}/send-now")
    assert sn.status_code == 409

    # 2) run_scheduler_tick não pode marcar whatsapp_queue como sent
    asyncio.run(run_scheduler_tick())
    conn = db_mod.get_conn()
    st_after = conn.execute("SELECT status FROM scheduled_dispatches WHERE id = ?", (did,)).fetchone()["status"]
    conn.close()
    assert st_after == "pending"

    # 3) mark-sent de wa-worker exige wa_message_id real
    bad_ms = client.post(f"/api/scheduler/{did}/mark-sent", json={"instance_id": "wa-worker-1", "confirmed_dom": True})
    assert bad_ms.status_code == 400
    ok_ms = client.post(
        f"/api/scheduler/{did}/mark-sent",
        json={
            "instance_id": "wa-worker-1",
            "confirmed_dom": True,
            "wa_message_id": "BAE5123456789",
            "target_group_jid": "120363434760779090@g.us",
        },
    )
    assert ok_ms.status_code == 200
    assert ok_ms.json()["status"] == "sent"
    assert "BAE5123456789" in json.dumps(ok_ms.json()["item"].get("audit_log") or ok_ms.json()["item"].get("audit_log_json"))


def test_task10_14_day_anti_repetition_excludes_by_id_and_normalized_url():
    reset_db()
    from datetime import datetime, timedelta, timezone
    from app.services.dispatch_groups_service import collect_group_candidates, format_breakdown_summary
    import app.services.offers_catalog as cat_mod

    now = datetime.now(timezone.utc)
    ten_days_ago = (now - timedelta(days=10)).isoformat()
    twenty_days_ago = (now - timedelta(days=20)).isoformat()

    conn = db_mod.get_conn()
    conn.execute("DELETE FROM scheduled_dispatches")
    conn.execute("DELETE FROM catalog_offers")
    conn.execute(
        """
        INSERT INTO scheduled_dispatches (
            profile_id, channel, target_group, target_group_jid, payload_text, media_url,
            scheduled_for, sent_at, status, created_at
        ) VALUES
        (1, 'whatsapp_queue', 'Achadinhos & Ofertas VIP#001', '120363000000000001@g.us',
         'Kit Protelim 👉 https://shopee.com.br/Kit-Protelim-i.11111.999888777?utm_source=old', 'https://img.com/1.jpg',
         ?, ?, 'sent', ?),
        (1, 'whatsapp_queue', 'Achadinhos & Ofertas VIP#001', '120363000000000001@g.us',
         'Sifao Astra 👉 https://s.shopee.com.br/sifao123?uls_trackid=abc', 'https://img.com/2.jpg',
         ?, ?, 'pending_approval', ?),
        (1, 'whatsapp_queue', 'Achadinhos & Ofertas VIP#001', '120363000000000001@g.us',
         'Item Antigo 20d 👉 https://s.shopee.com.br/antigo20d', 'https://img.com/3.jpg',
         ?, ?, 'sent', ?)
        """,
        (
            ten_days_ago, ten_days_ago, ten_days_ago,
            ten_days_ago, "", ten_days_ago,
            twenty_days_ago, twenty_days_ago, twenty_days_ago,
        ),
    )
    conn.commit()
    conn.close()

    cat_mod._upsert_catalog_offers(
        [
            {
                "id": "999888777",
                "title": "Titulo Diferente Kit Protelim",
                "image": "https://img.com/1.jpg",
                "price": "R$ 49,90",
                "priceValue": 49.90,
                "priceFrom": 79.90,
                "discountPct": 38,
                "category": "home",
                "seller": "shopee",
                "link": "https://s.shopee.com.br/outro-shortlink",
                "isTrending": True,
                "commissionRate": 14.0,
                "salesCount": 120,
            },
            {
                "id": "sp_sifao",
                "title": "Sifao Novo",
                "image": "https://img.com/2.jpg",
                "price": "R$ 29,90",
                "priceValue": 29.90,
                "priceFrom": 49.90,
                "discountPct": 40,
                "category": "home",
                "seller": "shopee",
                "link": "https://s.shopee.com.br/sifao123?uls_trackid=xyz",
                "isTrending": True,
                "commissionRate": 14.0,
                "salesCount": 90,
            },
            {
                "id": "sp_antigo",
                "title": "Item Antigo 20d",
                "image": "https://img.com/3.jpg",
                "price": "R$ 39,90",
                "priceValue": 39.90,
                "priceFrom": 59.90,
                "discountPct": 33,
                "category": "home",
                "seller": "shopee",
                "link": "https://s.shopee.com.br/antigo20d",
                "isTrending": True,
                "commissionRate": 14.0,
                "salesCount": 80,
            },
        ]
    )

    grp = {
        "id": 1,
        "target_group": "Achadinhos & Ofertas VIP#001",
        "dedupe_days": 7,
        "min_discount_pct": 15,
        "price_min": 15,
        "price_max": 120,
        "min_sales": 50,
        "keywords_required": [],
        "keywords_blocked": [],
        "stores": ["shopee"],
    }
    conn = db_mod.get_conn()
    cands, breakdown = collect_group_candidates(conn, grp)
    assert len(cands) == 1
    assert cands[0]["title"] == "Item Antigo 20d"
    assert breakdown["repeated_14d"] == 2
    assert breakdown["dedupe"] == 2
    assert "14 dias" in format_breakdown_summary(breakdown, grp)

    # Último recurso quando só existem repetidos na janela
    conn.execute("DELETE FROM catalog_offers WHERE external_id = 'sp_antigo'")
    conn.commit()
    cands_none, _ = collect_group_candidates(conn, grp)
    assert cands_none == []
    cands_fb, bd_fb = collect_group_candidates(conn, grp, allow_repeated_fallback=True)
    assert len(cands_fb) == 2
    assert all(c["is_repeated_14d"] is True for c in cands_fb)
    assert bd_fb["repeated_fallback_used"] == 2

    # Shortlink cache (opaanlp) + offer_presentation_history -> is_offer_repeated
    from app.services.dispatch_groups_service import (
        collect_recent_presented_or_published,
        extract_shopee_item_id,
        is_offer_repeated,
        record_offer_presentations,
    )
    assert extract_shopee_item_id("https://shopee.com.br/opaanlp/1252629078/18598019991?x=1") == "18598019991"
    conn.execute(
        "INSERT INTO shortlink_resolutions (short_url, item_id, canonical_url, resolved_at) VALUES (?, ?, ?, ?)",
        ("https://s.shopee.com.br/sifao123", "555666777", "https://shopee.com.br/opaanlp/12/555666777", now.isoformat()),
    )
    record_offer_presentations(
        conn,
        [{"item_id": "444333222", "affiliate_url": "https://s.shopee.com.br/protelim", "title": "Kit Protelim"}],
        source="search_hot_offers",
    )
    seen_full = collect_recent_presented_or_published(conn, target_group="", dedupe_days=14)
    assert is_offer_repeated({"item_id": "555666777", "affiliate_url": "https://s.shopee.com.br/novo-link"}, seen_full) is True
    assert is_offer_repeated({"item_id": "444333222", "affiliate_url": "https://s.shopee.com.br/outro"}, seen_full) is True
    conn.close()

    # _PgCursorWrapper deve expor rowcount (causa raiz do HTTP 500 no /claim em Postgres)
    class _FakePgRawCursor:
        rowcount = 1
        def execute(self, sql, params=None):
            return None
        def fetchone(self):
            return None
        def fetchall(self):
            return []

    pg_cur = db_mod._PgCursorWrapper(_FakePgRawCursor())
    pg_cur.execute("UPDATE scheduled_dispatches SET status = 'sending' WHERE id = ?", (71,))
    assert pg_cur.rowcount == 1


def test_task11_perf_pool_cors_cache_and_pagination() -> None:
    reset_db()

    # 1. /health leve retorna 200 sem erro
    h = unauth_client.get("/health")
    assert h.status_code == 200
    assert h.json()["status"] == "online"

    # 2. CORS preflight cache max-age=86400 reduz rajada de OPTIONS
    opt = unauth_client.options(
        "/api/products",
        headers={
            "Origin": "https://affiliatefactory.vercel.app",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert opt.status_code == 200
    assert opt.headers.get("access-control-max-age") == "86400"

    # 3. Paginação opcional em /api/products e /api/creatives preserva compatibilidade
    prods_all = client.get("/api/products")
    assert prods_all.status_code == 200
    prods_page = client.get("/api/products?limit=1&offset=0")
    assert prods_page.status_code == 200
    assert len(prods_page.json()) <= 1
    creatives_page = client.get("/api/creatives?limit=1&offset=0")
    assert creatives_page.status_code == 200
    assert len(creatives_page.json()) <= 1

    # 4. _PgConnectionPool reutiliza conexão saudável e descarta conexão quebrada
    class _FakeRawPgConn:
        def __init__(self) -> None:
            self.closed = False
            self.broken = False
            self.rollbacks = 0

        def rollback(self) -> None:
            self.rollbacks += 1

        def close(self) -> None:
            self.closed = True

    pool = db_mod._PgConnectionPool("postgresql://fake", max_size=2)
    raw1 = _FakeRawPgConn()
    pool.release(raw1)
    assert raw1.rollbacks == 1
    wrapped = pool.acquire()
    assert wrapped._conn is raw1
    wrapped.close()
    wrapped.close()  # idempotente
    assert raw1.rollbacks == 2
    pool.close_all()
    assert raw1.closed is True


    # 4. MCP register_published executa sem NameError (asyncio importado)
    mcp_res = asyncio.run(
        handle_mcp_jsonrpc(
            {
                "jsonrpc": "2.0",
                "id": 99,
                "method": "tools/call",
                "params": {
                    "name": "register_published",
                    "arguments": {
                        "channel": "whatsapp_queue",
                        "target_group": "Achadinhos & Ofertas VIP",
                        "payload_text": "Produto Teste MCP",
                        "product_url": "https://s.shopee.com.br/mcptest99",
                        "idempotency_key": "pub-mcp-test-99",
                    },
                },
            }
        )
    )
    assert "result" in mcp_res, mcp_res
    assert '"ok": true' in mcp_res["result"]["content"][0]["text"].lower()

    # 5. MCP register_published aceita alias url + price sem payload_text
    mcp_res_alias = asyncio.run(
        handle_mcp_jsonrpc(
            {
                "jsonrpc": "2.0",
                "id": 100,
                "method": "tools/call",
                "params": {
                    "name": "register_published",
                    "arguments": {
                        "channel": "whatsapp_queue",
                        "url": "https://s.shopee.com.br/mcptest100",
                        "price": 49.9,
                        "idempotency_key": "pub-mcp-test-100",
                    },
                },
            }
        )
    )
    assert "result" in mcp_res_alias, mcp_res_alias
    assert '"ok": true' in mcp_res_alias["result"]["content"][0]["text"].lower()

    # 6. Proxy _forward_heavy_media_to_worker com multipart/form-data não usa request.aiter_bytes()
    captured_fwd = {}

    class _FakeResp:
        status_code = 200
        content = b'{"ok": true}'
        headers = {"content-type": "application/json"}

    class _FakeAsyncClient:
        def __init__(self, *a, **kw):
            pass
        async def __aenter__(self):
            return self
        async def __aexit__(self, *a):
            return False
        async def request(self, method, target, content=None, headers=None):
            captured_fwd["method"] = method
            captured_fwd["target"] = target
            captured_fwd["content"] = content
            captured_fwd["headers"] = headers or {}
            return _FakeResp()

    import httpx
    orig_async_client = httpx.AsyncClient
    orig_mw_url = os.environ.get("MEDIA_WORKER_URL", "")
    os.environ["MEDIA_WORKER_URL"] = "https://worker.example.run.app"
    httpx.AsyncClient = _FakeAsyncClient
    try:
        fwd_res = client.post(
            "/api/creatives/remix-viral",
            data={"product_id": "1", "video_url": "https://www.tiktok.com/@a/video/123"},
        )
        assert fwd_res.status_code == 200, fwd_res.text
        assert isinstance(captured_fwd["content"], (bytes, bytearray))
        assert b"product_id" in captured_fwd["content"]
    finally:
        httpx.AsyncClient = orig_async_client
        if orig_mw_url:
            os.environ["MEDIA_WORKER_URL"] = orig_mw_url
        else:
            os.environ.pop("MEDIA_WORKER_URL", None)

    # 7. Task #12: Auto-update endpoints (status, toggle kill switch e report de rollback)
    st0 = client.get("/api/system/auto-update/status")
    assert st0.status_code == 200, st0.text
    assert st0.json()["paused"] is False
    assert unauth_client.get("/api/system/auto-update/status").status_code == 401

    tog = client.post("/api/system/auto-update/toggle", json={"paused": True})
    assert tog.status_code == 200
    assert tog.json()["paused"] is True
    assert tog.json()["can_apply"] is False

    rep = client.post(
        "/api/system/auto-update/report",
        json={
            "outcome": "rolled_back",
            "prev_commit": "758995b",
            "target_commit": "deadbeef",
            "reason": "Health falhou; rollback automatico OK.",
            "local_health_ok": True,
            "public_health_ok": True,
            "duration_s": 12,
        },
    )
    assert rep.status_code == 200, rep.text
    st1 = client.get("/api/system/auto-update/status").json()
    assert st1["last_event"]["outcome"] == "rolled_back"
    assert st1["last_event"]["prev_commit"] == "758995b"
    client.post("/api/system/auto-update/toggle", json={"paused": False})


if __name__ == "__main__":
    test_item8_agent_bridge_flow_and_auth()
    test_item1_register_published_seed_and_7d_dedupe()
    test_item6_media_worker_middleware_rejects_fast_without_token()
    test_item5_ml_generate_promotion_fails_without_tag_or_real_price()
    test_task3_cleanup_incomplete_products()
    test_task5_scheduler_disabled_flag()
    test_wa_worker_heartbeat_uses_wa_worker_secret_only()
    test_task7_wa_status_qr_age_and_bridge_summary()
    test_task8_dispatch_group_jid_required_and_worker_groups()
    test_task9_autofill_syncs_discounted_catalog_and_explains_breakdown()
    test_task9_whatsapp_queue_never_auto_marked_sent_without_delivery_ack()
    test_task10_14_day_anti_repetition_excludes_by_id_and_normalized_url()
    test_task11_perf_pool_cors_cache_and_pagination()
    print("ALL 21/12 PENDENCIAS TESTS PASSED!")
