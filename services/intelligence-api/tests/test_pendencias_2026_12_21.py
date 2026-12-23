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

    # Tentar agendar o mesmo link em schedule_dispatch bloqueia por dedupe 7d
    dup_sched = client.post(
        "/api/scheduler",
        json={
            "channel": "whatsapp_queue",
            "target_group": "Achadinhos & Ofertas VIP",
            "payload_text": "Outro texto com https://meli.la/2r249Ds",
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
    print("ALL 21/12 PENDENCIAS TESTS PASSED!")
