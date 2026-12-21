import json
import os
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ["DATABASE_URL"] = ""
os.environ["POSTGRES_URL"] = ""
os.environ["MCP_ACCESS_TOKEN"] = "test-admin-token"

import app.database as db_mod

_TMP_DIR = tempfile.TemporaryDirectory()
db_mod.DB_PATH = Path(_TMP_DIR.name) / "test_phase4.db"
db_mod._get_database_url = lambda: ""
db_mod.is_postgres = lambda: False
db_mod.init_db()

from app.main import app

client = TestClient(app, headers={"X-MCP-Token": "test-admin-token"})


def reset_db():
    conn = db_mod.get_conn()
    conn.execute("DELETE FROM creative_jobs")
    conn.execute("DELETE FROM products")
    conn.execute(
        """
        INSERT INTO products (id, title, price, platform, affiliate_url, image_url, blue_ocean_score, created_at)
        VALUES (201, 'Dispenser Porta Detergente Inox 3 em 1', 39.90, 'shopee', 'https://s.shopee.com.br/disp201', 'https://cdn.example.com/disp.jpg', 92, ?)
        """,
        (datetime.now(timezone.utc).isoformat(),),
    )
    conn.commit()
    conn.close()


def test_phase4_trend_draft_checklist_and_no_auto_publish():
    reset_db()
    # 1. Terceiro sem transformação deve ser bloqueado (400)
    bad = client.post(
        "/api/videos/trend-draft",
        json={"product_id": 201, "is_third_party": True, "has_transformation": False},
    )
    assert bad.status_code == 400
    assert "transformação" in bad.json()["detail"]

    # 2. Geração válida cria rascunho em revisão (nunca 'published')
    ok = client.post("/api/videos/trend-draft", json={"product_id": 201})
    assert ok.status_code == 200, ok.text
    job = ok.json()["job"]
    assert job["status"] == "draft_review"
    assert len(job["hashtags_shopee"]) <= 150
    checklist = (
        json.loads(job["draft_checklist_json"])
        if isinstance(job["draft_checklist_json"], str)
        else job["draft_checklist_json"]
    )
    assert checklist["passed"] is True
    assert checklist["draft_only"] is True
    assert all(checklist["checks"].values())

    # 3. Fila de rascunhos confirma auto_publish_supported == False
    q = client.get("/api/videos/draft-queue").json()
    assert q["draft_only"] is True
    assert q["auto_publish_supported"] is False
    assert len(q["items"]) == 1

    # 4. Aprovação move para 'ready' (somente rascunho, nunca 'published')
    rev = client.post(f"/api/videos/draft-queue/{job['id']}/review", json={"action": "approve"})
    assert rev.status_code == 200
    assert rev.json()["status"] == "ready"


def test_phase4_reject_draft():
    reset_db()
    job = client.post("/api/videos/trend-draft", json={"product_id": 201}).json()["job"]
    rej = client.post(f"/api/videos/draft-queue/{job['id']}/review", json={"action": "reject"})
    assert rej.status_code == 200
    assert rej.json()["status"] == "rejected"


if __name__ == "__main__":
    test_phase4_trend_draft_checklist_and_no_auto_publish()
    test_phase4_reject_draft()
    print("ALL PHASE 4 TESTS PASSED!")
