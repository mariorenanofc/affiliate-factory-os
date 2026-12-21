import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ["DATABASE_URL"] = ""
os.environ["POSTGRES_URL"] = ""
os.environ["MCP_ACCESS_TOKEN"] = "test-admin-token"

import app.database as db_mod
import app.services.scheduler_service as sched_mod

_TMP_DIR = tempfile.TemporaryDirectory()
db_mod.DB_PATH = Path(_TMP_DIR.name) / "test_phase3.db"
db_mod._get_database_url = lambda: ""
db_mod.is_postgres = lambda: False
db_mod.init_db()

CURRENT_NOW = datetime(2026, 12, 20, 14, 0, 0, tzinfo=timezone.utc)
sched_mod.now_utc = lambda: CURRENT_NOW

from app.main import app

client = TestClient(app, headers={"X-MCP-Token": "test-admin-token"})


def test_phase3_worker_heartbeat_qr_and_stale_alert():
    os.environ["MEDIA_WORKER_SECRET"] = "wa-secret-321"
    try:
        # Heartbeat sem token -> 401
        r_unauth = TestClient(app).post("/api/whatsapp-worker/heartbeat", json={"state": "connected"})
        assert r_unauth.status_code == 401

        # Heartbeat com QR Code válido
        r_qr = client.post(
            "/api/whatsapp-worker/heartbeat",
            headers={"X-Worker-Token": "wa-secret-321"},
            json={
                "instance_id": "wa-server-worker",
                "state": "qr_ready",
                "qr_data_url": "data:image/png;base64,iVBORw0KGgo=",
            },
        )
        assert r_qr.status_code == 200
        st = client.get("/api/whatsapp-worker/status").json()
        assert st["state"] == "qr_ready"
        assert st["qr_data_url"].startswith("data:image/png")
        assert st["alert"] == ""

        # Simula heartbeat antigo (>15 min) -> alerta automático
        old_hb = (CURRENT_NOW - timedelta(minutes=20)).isoformat().replace("+00:00", "Z")
        db_mod.update_settings({"wa_worker_state": "connected", "wa_worker_last_heartbeat": old_hb})
        st_old = client.get("/api/whatsapp-worker/status").json()
        assert st_old["state"] == "disconnected"
        assert ">15 min" in st_old["alert"]
    finally:
        os.environ.pop("MEDIA_WORKER_SECRET", None)


def test_phase3_server_worker_and_extension_never_duplicate():
    conn = db_mod.get_conn()
    conn.execute("DELETE FROM scheduled_dispatches")
    conn.commit()
    conn.close()

    past_sp = (CURRENT_NOW - timedelta(minutes=5)).astimezone(sched_mod.SP_TZ).isoformat()
    item = client.post(
        "/api/scheduler",
        json={
            "channel": "whatsapp_queue",
            "payload_text": "Oferta Teste",
            "media_url": "https://cdn.example.com/foto.jpg",
            "target_group": "Achadinhos & Ofertas VIP",
            "scheduled_for": past_sp,
        },
    ).json()["item"]

    # Server worker faz claim primeiro
    c_srv = client.post(
        f"/api/scheduler/{item['id']}/claim",
        json={"instance_id": "wa-server-worker", "open_group_title": "Achadinhos & Ofertas VIP"},
    )
    assert c_srv.status_code == 200

    # Extensão tenta dar claim no mesmo item -> bloqueada (409)
    c_ext = client.post(
        f"/api/scheduler/{item['id']}/claim",
        json={"instance_id": "ext-chrome-1", "open_group_title": "Achadinhos & Ofertas VIP"},
    )
    assert c_ext.status_code == 409


if __name__ == "__main__":
    test_phase3_worker_heartbeat_qr_and_stale_alert()
    test_phase3_server_worker_and_extension_never_duplicate()
    print("ALL PHASE 3 TESTS PASSED!")
