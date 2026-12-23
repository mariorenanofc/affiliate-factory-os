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
import app.services.dispatch_groups_service as dg_mod
import app.services.scheduler_service as sched_mod

_TMP_DIR = tempfile.TemporaryDirectory()
db_mod.DB_PATH = Path(_TMP_DIR.name) / "test_phase2.db"
db_mod._get_database_url = lambda: ""
db_mod.is_postgres = lambda: False
db_mod.init_db()

CURRENT_NOW = datetime(2026, 12, 20, 12, 0, 0, tzinfo=timezone.utc)  # 09:00 BRT
sched_mod.now_utc = lambda: CURRENT_NOW
dg_mod.now_utc = lambda: CURRENT_NOW

from app.main import app

client = TestClient(app, headers={"X-MCP-Token": "test-admin-token"})


def reset_db():
    conn = db_mod.get_conn()
    conn.execute("DELETE FROM scheduled_dispatches")
    conn.execute("DELETE FROM dispatch_groups")
    conn.execute("DELETE FROM products")
    conn.execute("DELETE FROM catalog_offers")
    conn.execute("DELETE FROM settings WHERE key LIKE 'automation_%'")
    # 2 ofertas Shopee + 2 ofertas Mercado Livre válidas
    for idx, (store, title, disc, url) in enumerate(
        [
            ("shopee", "Kit Organizador 6 Potes", 35.0, "https://s.shopee.com.br/o1"),
            ("shopee", "Balança Cozinha Inox", 30.0, "https://s.shopee.com.br/o2"),
            ("mercadolivre", "Air Fryer 4L Digital", 40.0, "https://mercadolivre.com.br/o3"),
            ("mercadolivre", "Cafeteira Expresso", 25.0, "https://mercadolivre.com.br/o4"),
        ],
        start=1,
    ):
        conn.execute(
            """
            INSERT INTO catalog_offers (
                external_id, seller, title, price, price_from, discount_pct, commission_rate,
                product_url, image_url, updated_at
            ) VALUES (?, ?, ?, 59.90, 99.90, ?, 12.0, ?, ?, ?)
            """,
            (f"ext-{idx}", store, title, disc, url, f"https://cdn.example.com/{idx}.jpg", CURRENT_NOW.isoformat()),
        )
    conn.commit()
    conn.close()


def test_phase2_manual_autofill_and_batch_approve():
    reset_db()
    grp = client.post(
        "/api/dispatch-groups",
        json={
            "preset_key": "vip_safe",
            "target_group_jid": "120363000000000001@g.us",
            "min_sales": 0,
            "daily_limit": 3,
            "approval_mode": "manual",
            "stores": ["shopee", "mercadolivre"],
        },
    ).json()["item"]

    res = client.post("/api/dispatch-groups/auto-fill", json={})
    assert res.status_code == 200, res.text
    assert res.json()["total_enqueued"] == 3

    up = client.get("/api/scheduler").json()["upcoming"]
    assert len(up) == 3
    assert all(i["status"] == "pending_approval" for i in up)

    # Espaçamento entre itens >= 45 min (menos jitter de até 5 min -> >= 40 min, ou com jitter 0)
    times = [sched_mod.parse_iso_utc(i["scheduled_for"]) for i in up]
    for a, b in zip(times, times[1:]):
        assert (b - a).total_seconds() >= 40 * 60

    # Rotação de loja (intercalado mercadolivre / shopee)
    stores = [i["store_key"] for i in up]
    assert stores[0] != stores[1], f"Esperava alternância de loja, veio {stores}"

    # Aprovação em lote
    ap = client.post("/api/scheduler/batch-action", json={"action": "approve", "ids": [i["id"] for i in up]})
    assert ap.json()["affected"] == 3
    up2 = client.get("/api/scheduler").json()["upcoming"]
    assert all(i["status"] == "pending" for i in up2)


def test_phase2_auto_mode_7d_dedupe_and_filter_warning():
    reset_db()
    # Marca 3 dos 4 links como já enviados há 2 dias no mesmo grupo -> sobra apenas 1 candidato
    conn = db_mod.get_conn()
    two_days_ago = (CURRENT_NOW - timedelta(days=2)).isoformat().replace("+00:00", "Z")
    for url in ("https://s.shopee.com.br/o1", "https://s.shopee.com.br/o2", "https://mercadolivre.com.br/o3"):
        conn.execute(
            """
            INSERT INTO scheduled_dispatches (
                profile_id, channel, target_group, payload_text, media_url,
                scheduled_for, status, sent_at, created_at
            ) VALUES (1, 'whatsapp_queue', 'Achadinhos & Ofertas VIP', ?, 'https://cdn.example.com/x.jpg', ?, 'sent', ?, ?)
            """,
            (f"Enviado antes 👉 {url}", two_days_ago, two_days_ago, two_days_ago),
        )
    conn.commit()
    conn.close()

    grp = client.post(
        "/api/dispatch-groups",
        json={
            "preset_key": "vip_safe",
            "target_group_jid": "120363000000000001@g.us",
            "min_sales": 0,
            "daily_limit": 4,
            "approval_mode": "auto",
            "dedupe_days": 7,
            "stores": ["shopee", "mercadolivre"],
        },
    ).json()["item"]

    res = client.post(f"/api/dispatch-groups/{grp['id']}/auto-fill")
    assert res.status_code == 200
    data = res.json()
    assert data["total_enqueued"] == 1
    assert len(data["warnings"]) == 1
    assert "apenas 1 oferta(s)" in data["warnings"][0]

    # Resumo diário reflete o aviso e o item pendente
    summary = client.get("/api/automation/daily-summary").json()
    assert summary["pending_count"] == 1
    assert len(summary["filter_warnings"]) == 1


if __name__ == "__main__":
    test_phase2_manual_autofill_and_batch_approve()
    test_phase2_auto_mode_7d_dedupe_and_filter_warning()
    print("ALL PHASE 2 TESTS PASSED!")
