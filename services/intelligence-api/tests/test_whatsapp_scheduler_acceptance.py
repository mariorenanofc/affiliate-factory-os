import asyncio
import json
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

# Garante isolamento total em SQLite temporário (nunca toca no Neon de produção)
os.environ["DATABASE_URL"] = ""
os.environ["POSTGRES_URL"] = ""
os.environ["MCP_ACCESS_TOKEN"] = "test-admin-token"

import app.database as db_mod
import app.services.scheduler_service as sched_mod

_TMP_DIR = tempfile.TemporaryDirectory()
db_mod.DB_PATH = Path(_TMP_DIR.name) / "test_scheduler.db"
db_mod._get_database_url = lambda: ""
db_mod.is_postgres = lambda: False
db_mod.init_db()

from app.main import app
from app.services.mcp_server import handle_mcp_jsonrpc

# Relógio controlado: 2026-12-19 10:00:00 -03:00 (13:00:00 UTC), dentro da janela 08h-22h
CURRENT_NOW = datetime(2026, 12, 19, 13, 0, 0, tzinfo=timezone.utc)
sched_mod.now_utc = lambda: CURRENT_NOW

client = TestClient(app, headers={"X-MCP-Token": "test-admin-token"})


def reset_db():
    conn = db_mod.get_conn()
    conn.execute("DELETE FROM scheduled_dispatches")
    conn.execute("DELETE FROM products")
    conn.execute("DELETE FROM catalog_offers")
    conn.execute(
        """
        INSERT INTO products (id, title, price, affiliate_url, image_url, platform, created_at)
        VALUES (40, 'Balança Digital Cozinha 10kg', 29.90, 'https://s.shopee.com.br/balanca40', 'https://cdn.example.com/balanca.jpg', 'shopee', ?)
        """,
        (CURRENT_NOW.isoformat(),),
    )
    conn.commit()
    conn.close()


def test_1_future_items_not_processed_early():
    reset_db()
    for hours in (1, 2, 3):
        sched_sp = (CURRENT_NOW + timedelta(hours=hours)).astimezone(sched_mod.SP_TZ).isoformat()
        r = client.post(
            "/api/scheduler",
            json={
                "channel": "whatsapp_queue",
                "product_id": 40,
                "payload_text": f"Oferta futura +{hours}h",
                "scheduled_for": sched_sp,
            },
        )
        assert r.status_code == 200, r.text

    due_res = client.get("/api/scheduler?due_only=true")
    assert due_res.status_code == 200
    assert due_res.json()["upcoming"] == [], "Nenhum item futuro deve vir em due_only=true"

    all_res = client.get("/api/scheduler")
    upcoming = all_res.json()["upcoming"]
    assert len(upcoming) == 3
    assert all(i["status"] == "pending" and i["is_due"] is False for i in upcoming)

    # Tentar dar claim sem force_early deve bloquear
    c_res = client.post(f"/api/scheduler/{upcoming[0]['id']}/claim", json={"instance_id": "ext-1"})
    assert c_res.status_code == 409


def test_2_antiban_blocks_second_send_within_45_min():
    reset_db()
    past_sp = (CURRENT_NOW - timedelta(minutes=10)).astimezone(sched_mod.SP_TZ).isoformat()
    r1 = client.post(
        "/api/scheduler",
        json={"channel": "whatsapp_queue", "product_id": 40, "payload_text": "Item 1", "scheduled_for": past_sp},
    ).json()["item"]
    r2 = client.post(
        "/api/scheduler",
        json={"channel": "whatsapp_queue", "product_id": 40, "payload_text": "Item 2", "scheduled_for": past_sp},
    ).json()["item"]

    c1 = client.post(
        f"/api/scheduler/{r1['id']}/claim",
        json={"instance_id": "ext-1", "open_group_title": "🔥 Achadinhos & Ofertas VIP | Shopee"},
    )
    assert c1.status_code == 200, c1.text
    m1 = client.post(f"/api/scheduler/{r1['id']}/mark-sent", json={"instance_id": "ext-1", "confirmed_dom": True})
    assert m1.status_code == 200

    # Segundo envio imediato deve ser bloqueado pelo Anti-Ban de 45 min
    c2 = client.post(
        f"/api/scheduler/{r2['id']}/claim",
        json={"instance_id": "ext-1", "open_group_title": "🔥 Achadinhos & Ofertas VIP | Shopee"},
    )
    assert c2.status_code == 429, c2.text
    assert "Anti-Ban" in c2.json()["detail"]


def test_3_mcp_resolves_media_and_missing_image_is_blocked():
    reset_db()
    past_sp = (CURRENT_NOW - timedelta(minutes=5)).astimezone(sched_mod.SP_TZ).isoformat()
    # MCP sem media_url e sem target_group deve resolver pelo produto/link
    mcp_resp = asyncio.run(
        handle_mcp_jsonrpc(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": "schedule_dispatch",
                    "arguments": {
                        "channel": "whatsapp_queue",
                        "payload_text": "🔥 Balança Digital\n👉 https://s.shopee.com.br/balanca40",
                        "scheduled_for": past_sp,
                    },
                },
            }
        )
    )
    assert not mcp_resp["result"].get("isError", False)
    items = client.get("/api/scheduler").json()["upcoming"]
    assert len(items) == 1
    assert items[0]["media_url"] == "https://cdn.example.com/balanca.jpg"
    assert items[0]["target_group"] != ""

    # Item sem imagem no banco não pode ser enviado sem allow_no_image=True
    r_no_img = client.post(
        "/api/scheduler",
        json={
            "channel": "whatsapp_queue",
            "payload_text": "Produto avulso sem imagem https://example.com/x",
            "scheduled_for": past_sp,
        },
    ).json()["item"]
    assert r_no_img["media_url"] == ""
    c_no_img = client.post(
        f"/api/scheduler/{r_no_img['id']}/claim",
        json={"instance_id": "ext-1", "open_group_title": "Achadinhos & Ofertas VIP"},
    )
    assert c_no_img.status_code == 422


def test_4_expired_lock_releases_and_retry_limit_marks_failed():
    reset_db()
    past_sp = (CURRENT_NOW - timedelta(minutes=5)).astimezone(sched_mod.SP_TZ).isoformat()
    item = client.post(
        "/api/scheduler",
        json={"channel": "whatsapp_queue", "product_id": 40, "payload_text": "Teste Lock", "scheduled_for": past_sp},
    ).json()["item"]

    c = client.post(
        f"/api/scheduler/{item['id']}/claim",
        json={"instance_id": "ext-crash", "open_group_title": "Achadinhos & Ofertas VIP"},
    )
    assert c.status_code == 200
    assert c.json()["item"]["status"] == "sending"

    # Simula expiração do lock (aba fechada no meio do envio)
    conn = db_mod.get_conn()
    expired = (CURRENT_NOW - timedelta(seconds=10)).isoformat().replace("+00:00", "Z")
    conn.execute("UPDATE scheduled_dispatches SET locked_until = ? WHERE id = ?", (expired, item["id"]))
    conn.commit()
    conn.close()

    listed = client.get("/api/scheduler").json()["upcoming"]
    assert listed[0]["status"] == "pending"
    assert "expirado" in listed[0]["error_message"].lower()

    # 3 falhas levam para failed
    for _ in range(3):
        f_res = client.post(f"/api/scheduler/{item['id']}/fail", json={"instance_id": "ext-1", "error_message": "Timeout preview"})
        assert f_res.status_code == 200
    assert f_res.json()["status"] == "failed"
    raw_audit = f_res.json()["item"]["audit_log_json"]
    audit = json.loads(raw_audit) if isinstance(raw_audit, str) else raw_audit
    assert len(audit) >= 4


def test_5_wrong_group_aborts_claim():
    reset_db()
    past_sp = (CURRENT_NOW - timedelta(minutes=5)).astimezone(sched_mod.SP_TZ).isoformat()
    item = client.post(
        "/api/scheduler",
        json={
            "channel": "whatsapp_queue",
            "product_id": 40,
            "target_group": "Achadinhos & Ofertas VIP",
            "payload_text": "Oferta grupo certo",
            "scheduled_for": past_sp,
        },
    ).json()["item"]

    c = client.post(
        f"/api/scheduler/{item['id']}/claim",
        json={"instance_id": "ext-1", "open_group_title": "Grupo da Família"},
    )
    assert c.status_code == 409
    assert "não corresponde" in c.json()["detail"]


def test_6_two_instances_atomic_lock():
    reset_db()
    past_sp = (CURRENT_NOW - timedelta(minutes=5)).astimezone(sched_mod.SP_TZ).isoformat()
    item = client.post(
        "/api/scheduler",
        json={"channel": "whatsapp_queue", "product_id": 40, "payload_text": "Concorrência", "scheduled_for": past_sp},
    ).json()["item"]

    c1 = client.post(
        f"/api/scheduler/{item['id']}/claim",
        json={"instance_id": "perfil-business", "open_group_title": "Achadinhos & Ofertas VIP"},
    )
    c2 = client.post(
        f"/api/scheduler/{item['id']}/claim",
        json={"instance_id": "perfil-pessoal", "open_group_title": "Achadinhos & Ofertas VIP"},
    )
    assert c1.status_code == 200
    assert c2.status_code == 409


def test_7_requeued_item_sorts_by_scheduled_for_not_id():
    reset_db()
    t_late = (CURRENT_NOW + timedelta(hours=3)).astimezone(sched_mod.SP_TZ).isoformat()
    t_early = (CURRENT_NOW + timedelta(hours=1)).astimezone(sched_mod.SP_TZ).isoformat()

    id_late = client.post(
        "/api/scheduler",
        json={"channel": "whatsapp_queue", "product_id": 40, "payload_text": "Mais tarde", "scheduled_for": t_late},
    ).json()["item"]["id"]
    id_early = client.post(
        "/api/scheduler",
        json={"channel": "whatsapp_queue", "product_id": 40, "payload_text": "Reenfileirado cedo", "scheduled_for": t_early},
    ).json()["item"]["id"]

    assert id_early > id_late
    upcoming = client.get("/api/scheduler").json()["upcoming"]
    assert [u["id"] for u in upcoming] == [id_early, id_late]


def test_8_mcp_schedule_dispatch_idempotency():
    reset_db()
    sched_sp = (CURRENT_NOW + timedelta(hours=2)).astimezone(sched_mod.SP_TZ).isoformat()
    args = {
        "channel": "whatsapp_queue",
        "product_id": 40,
        "payload_text": "Oferta Idempotente https://s.shopee.com.br/balanca40",
        "scheduled_for": sched_sp,
        "idempotency_key": "idem-balanca-001",
    }
    r1 = asyncio.run(
        handle_mcp_jsonrpc({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "schedule_dispatch", "arguments": args}})
    )
    r2 = asyncio.run(
        handle_mcp_jsonrpc({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "schedule_dispatch", "arguments": args}})
    )
    d1 = json.loads(r1["result"]["content"][0]["text"])
    d2 = json.loads(r2["result"]["content"][0]["text"])
    assert d1["dispatch_id"] == d2["dispatch_id"]
    assert d2.get("deduplicated") is True
    assert len(client.get("/api/scheduler").json()["upcoming"]) == 1


def test_9_mark_sent_rejects_wrong_lock_owner():
    reset_db()
    past_sp = (CURRENT_NOW - timedelta(minutes=5)).astimezone(sched_mod.SP_TZ).isoformat()
    item = client.post(
        "/api/scheduler",
        json={"channel": "whatsapp_queue", "product_id": 40, "payload_text": "Lock owner test", "scheduled_for": past_sp},
    ).json()["item"]
    c1 = client.post(
        f"/api/scheduler/{item['id']}/claim",
        json={"instance_id": "ext-owner-1", "open_group_title": "Achadinhos & Ofertas VIP"},
    )
    assert c1.status_code == 200
    m_wrong = client.post(
        f"/api/scheduler/{item['id']}/mark-sent",
        json={"instance_id": "ext-other-2", "confirmed_dom": True},
    )
    assert m_wrong.status_code == 409
    m_ok = client.post(
        f"/api/scheduler/{item['id']}/mark-sent",
        json={"instance_id": "ext-owner-1", "confirmed_dom": True},
    )
    assert m_ok.status_code == 200


def test_10_ssrf_guard_blocks_internal_and_unknown_hosts():
    from app.services.video_downloader import validate_safe_video_url

    for bad in ("http://169.254.169.254/latest/meta-data", "http://127.0.0.1:8000/x.mp4", "https://evil.example.com/a.mp4"):
        try:
            validate_safe_video_url(bad)
            raise AssertionError(f"Expected SSRF rejection for {bad}")
        except ValueError:
            pass
    assert validate_safe_video_url("https://www.tiktok.com/@user/video/123").startswith("https://www.tiktok.com")


def test_11_worker_auth_fail_closed_and_token_validation():
    os.environ["MEDIA_WORKER_SECRET"] = "test-secret-123"
    unauth = TestClient(app)
    try:
        # Sem token -> 401
        r_no_tok = unauth.get("/api/videos/assets")
        assert r_no_tok.status_code == 401
        r_dl_no_tok = unauth.post("/api/videos/download-url", json={})
        assert r_dl_no_tok.status_code == 401
        # Com X-Worker-Token válido -> 200 (assets) ou 400 (payload vazio)
        r_ok = unauth.get("/api/videos/assets", headers={"X-Worker-Token": "test-secret-123"})
        assert r_ok.status_code == 200
        r_dl_ok = unauth.post("/api/videos/download-url", json={}, headers={"X-Worker-Token": "test-secret-123"})
        assert r_dl_ok.status_code == 400
    finally:
        os.environ.pop("MEDIA_WORKER_SECRET", None)


def test_12_heartbeat_and_fail_backoff():
    reset_db()
    past_sp = (CURRENT_NOW - timedelta(minutes=5)).astimezone(sched_mod.SP_TZ).isoformat()
    item = client.post(
        "/api/scheduler",
        json={"channel": "whatsapp_queue", "product_id": 40, "payload_text": "Heartbeat test", "scheduled_for": past_sp},
    ).json()["item"]
    c = client.post(
        f"/api/scheduler/{item['id']}/claim",
        json={"instance_id": "ext-hb-1", "open_group_title": "Achadinhos & Ofertas VIP"},
    )
    assert c.status_code == 200
    hb = client.post(f"/api/scheduler/{item['id']}/heartbeat", json={"instance_id": "ext-hb-1"})
    assert hb.status_code == 200
    f_res = client.post(
        f"/api/scheduler/{item['id']}/fail",
        json={"instance_id": "ext-hb-1", "error_message": "Rede lenta"},
    )
    assert f_res.status_code == 200
    assert f_res.json()["status"] == "pending"
    # Backoff moveu scheduled_for para frente (> CURRENT_NOW)
    assert f_res.json()["item"]["is_due"] is False


if __name__ == "__main__":
    test_1_future_items_not_processed_early()
    test_2_antiban_blocks_second_send_within_45_min()
    test_3_mcp_resolves_media_and_missing_image_is_blocked()
    test_4_expired_lock_releases_and_retry_limit_marks_failed()
    test_5_wrong_group_aborts_claim()
    test_6_two_instances_atomic_lock()
    test_7_requeued_item_sorts_by_scheduled_for_not_id()
    test_8_mcp_schedule_dispatch_idempotency()
    test_9_mark_sent_rejects_wrong_lock_owner()
    test_10_ssrf_guard_blocks_internal_and_unknown_hosts()
    test_11_worker_auth_fail_closed_and_token_validation()
    test_12_heartbeat_and_fail_backoff()
    print("ALL 12 ACCEPTANCE & HARDENING TESTS PASSED!")
