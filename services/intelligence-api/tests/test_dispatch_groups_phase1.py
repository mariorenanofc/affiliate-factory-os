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
db_mod.DB_PATH = Path(_TMP_DIR.name) / "test_phase1.db"
db_mod._get_database_url = lambda: ""
db_mod.is_postgres = lambda: False
db_mod.init_db()

CURRENT_NOW = datetime(2026, 12, 20, 14, 0, 0, tzinfo=timezone.utc)  # 11:00 BRT
sched_mod.now_utc = lambda: CURRENT_NOW

from app.main import app
from app.services.dispatch_groups_service import offer_matches_group

client = TestClient(app, headers={"X-MCP-Token": "test-admin-token"})
unauth_client = TestClient(app)


def reset_db():
    conn = db_mod.get_conn()
    conn.execute("DELETE FROM scheduled_dispatches")
    conn.execute("DELETE FROM dispatch_groups")
    conn.execute("DELETE FROM products")
    conn.execute("DELETE FROM settings WHERE key = 'automation_kill_switch'")
    conn.execute(
        """
        INSERT INTO products (id, title, price, normal_price, platform, affiliate_url, image_url, created_at)
        VALUES (101, 'Kit Organizador Cozinha 6 Potes', 49.90, 79.90, 'shopee', 'https://s.shopee.com.br/potes101', 'https://cdn.example.com/potes.jpg', ?)
        """,
        (CURRENT_NOW.isoformat(),),
    )
    conn.commit()
    conn.close()


def test_phase1_preset_template_preview_and_validation():
    reset_db()
    # Sem token -> 401 em todas as rotas protegidas testadas pelo Muse
    assert unauth_client.post("/api/dispatch-groups", json={}).status_code == 401
    assert unauth_client.post("/api/automation/kill-switch", json={"enabled": True}).status_code == 401
    assert unauth_client.post("/api/scheduler/batch-action", json={}).status_code == 401
    assert unauth_client.delete("/api/dispatch-groups/999999").status_code == 401
    assert unauth_client.get("/api/videos/draft-queue").status_code == 401
    assert unauth_client.post("/api/videos/trend-draft", json={}).status_code == 401
    assert unauth_client.post("/api/scheduler", json={}).status_code == 401
    assert unauth_client.put("/api/settings", json={}).status_code == 401
    assert unauth_client.get("/api/whatsapp-worker/status").status_code == 401

    # Variável desconhecida -> 400
    bad = client.post(
        "/api/dispatch-groups",
        json={
            "preset_key": "vip_safe",
            "target_group_jid": "120363000000000001@g.us",
            "template": "Oi {desconhecida} 👉 {link}",
        },
    )
    assert bad.status_code == 400
    assert "desconhecida" in bad.json()["detail"]

    # Criação com preset seguro (força >= 30 min mesmo se passar 10)
    ok = client.post(
        "/api/dispatch-groups",
        json={
            "preset_key": "vip_safe",
            "target_group_jid": "120363000000000001@g.us",
            "min_interval_minutes": 10,
            "min_sales": 0,
        },
    )
    assert ok.status_code == 200, ok.text
    grp = ok.json()["item"]
    assert grp["min_interval_minutes"] == 30
    assert grp["approval_mode"] == "manual"

    # Prévia com produto real omite linhas condicionais vazias ({cupom}, {parcelamento})
    prev = client.post("/api/dispatch-groups/preview-template", json={"template": grp["template"]})
    assert prev.status_code == 200
    txt = prev.json()["preview"]
    assert "Kit Organizador" in txt
    assert "Cupom:" not in txt
    assert "{cupom}" not in txt


def test_phase1_filters():
    grp = {
        "stores": ["shopee"],
        "price_min": 15,
        "price_max": 120,
        "min_discount_pct": 15,
        "min_sales": 50,
        "keywords_required": [],
        "keywords_blocked": ["ebook", "digital", "curso"],
    }
    assert offer_matches_group(
        {"title": "Kit Potes", "price": 50, "normal_price": 80, "sales_count": 100, "platform": "shopee"},
        grp,
    )[0] is True
    assert offer_matches_group(
        {"title": "Ebook Receitas Fit", "price": 50, "normal_price": 80, "sales_count": 100, "platform": "shopee"},
        grp,
    )[0] is False
    assert offer_matches_group(
        {"title": "Produto Caro", "price": 250, "normal_price": 400, "sales_count": 100, "platform": "shopee"},
        grp,
    )[0] is False


def test_phase1_ttl_daily_limit_and_kill_switch():
    reset_db()
    grp = client.post(
        "/api/dispatch-groups",
        json={
            "preset_key": "vip_safe",
            "target_group_jid": "120363000000000001@g.us",
            "min_sales": 0,
            "daily_limit": 1,
            "approval_mode": "auto",
            "queue_ttl_hours": 2,
        },
    ).json()["item"]

    # Trigger cria item válido e enfileira
    t1 = client.post(f"/api/dispatch-groups/{grp['id']}/trigger-now")
    assert t1.status_code == 200, t1.text
    did = t1.json()["dispatch_id"]

    # Simula TTL expirado (expires_at no passado) -> não pode disparar
    conn = db_mod.get_conn()
    past = (CURRENT_NOW - timedelta(minutes=5)).isoformat().replace("+00:00", "Z")
    conn.execute("UPDATE scheduled_dispatches SET expires_at = ? WHERE id = ?", (past, did))
    conn.commit()
    conn.close()

    c_exp = client.post(
        f"/api/scheduler/{did}/claim",
        json={"instance_id": "ext-1", "open_group_title": "Achadinhos & Ofertas VIP"},
    )
    assert c_exp.status_code == 410

    # Marca 1 envio como 'sent' hoje -> daily_limit (1) atingido -> próximo trigger bloqueado (429)
    conn = db_mod.get_conn()
    conn.execute(
        "UPDATE scheduled_dispatches SET status = 'sent', sent_at = ? WHERE id = ?",
        (CURRENT_NOW.isoformat().replace("+00:00", "Z"), did),
    )
    conn.commit()
    conn.close()

    t2 = client.post(f"/api/dispatch-groups/{grp['id']}/trigger-now")
    assert t2.status_code == 429

    # Kill Switch bloqueia imediatamente
    ks = client.post("/api/automation/kill-switch", json={"enabled": True})
    assert ks.status_code == 200 and ks.json()["kill_switch"] is True
    t3 = client.post(f"/api/dispatch-groups/{grp['id']}/trigger-now")
    assert t3.status_code == 503


def test_phase1_batch_approve_and_remove():
    reset_db()
    grp = client.post(
        "/api/dispatch-groups",
        json={
            "preset_key": "vip_safe",
            "target_group_jid": "120363000000000001@g.us",
            "min_sales": 0,
            "approval_mode": "manual",
        },
    ).json()["item"]
    t = client.post(f"/api/dispatch-groups/{grp['id']}/trigger-now")
    assert t.status_code == 200
    assert t.json()["status"] == "pending_approval"
    did = t.json()["dispatch_id"]

    # Claim bloqueado enquanto pending_approval
    c = client.post(f"/api/scheduler/{did}/claim", json={"instance_id": "ext-1"})
    assert c.status_code == 409

    # Aprova em lote -> vira pending
    ap = client.post("/api/scheduler/batch-action", json={"action": "approve", "ids": [did]})
    assert ap.status_code == 200 and ap.json()["affected"] == 1
    up = client.get("/api/scheduler").json()["upcoming"]
    assert up[0]["status"] == "pending"

    # Remove em lote
    rm = client.post("/api/scheduler/batch-action", json={"action": "remove", "ids": [did]})
    assert rm.status_code == 200 and rm.json()["affected"] == 1


def test_parte_a_counts_failed_separation_retry_and_products_dedup():
    reset_db()
    conn = db_mod.get_conn()
    conn.execute("DELETE FROM products")
    # 1 item pending + 1 item failed no scheduler
    conn.execute(
        """
        INSERT INTO scheduled_dispatches (profile_id, channel, payload_text, scheduled_for, status, error_message, created_at)
        VALUES
          (1, 'whatsapp_queue', 'Oferta pendente', '2099-01-01T12:00:00+00:00', 'pending', '', '2026-12-20T10:00:00+00:00'),
          (1, 'telegram', 'Oferta falhou', '2026-12-18T12:00:00+00:00', 'failed', 'Erro de chat', '2026-12-18T10:00:00+00:00')
        """
    )
    # Produtos: 2 duplicados completos + 1 incompleto ("Produto Capturado")
    conn.execute(
        """
        INSERT INTO products (niche_profile_id, title, platform, category, original_url, affiliate_url, price, commission_rate, image_url, created_at)
        VALUES
          (1, 'Produto Capturado', 'shopee', 'Geral', 'https://shopee.com.br/incompleto', '', 0, 10, '', '2026-12-20T10:00:00+00:00'),
          (1, 'Cafeteira Inox', 'shopee', 'Casa', 'https://shopee.com.br/cafeteira', 'https://s.shopee.com.br/caf', 99.9, 12, 'https://img.com/c.jpg', '2026-12-20T10:01:00+00:00'),
          (1, 'Cafeteira Inox Dup', 'shopee', 'Casa', 'https://shopee.com.br/cafeteira', 'https://s.shopee.com.br/caf', 99.9, 12, 'https://img.com/c.jpg', '2026-12-20T10:02:00+00:00')
        """
    )
    conn.commit()
    conn.close()

    # A2 + A3: counts.pending_total == 1 (exclui failed) e failed separado de upcoming
    sched = client.get("/api/scheduler").json()
    assert len(sched["upcoming"]) == 1
    assert len(sched["failed"]) == 1
    assert sched["counts"]["pending_total"] == 1
    assert sched["counts"]["failed_total"] == 1
    summary = client.get("/api/automation/daily-summary").json()
    assert summary["pending_total"] == sched["counts"]["pending_total"]

    # A3: retry move failed de volta para upcoming
    failed_id = sched["failed"][0]["id"]
    rt = client.post("/api/scheduler/batch-action", json={"action": "retry", "ids": [failed_id]})
    assert rt.status_code == 200 and rt.json()["affected"] == 1
    sched2 = client.get("/api/scheduler").json()
    assert len(sched2["failed"]) == 0
    assert len(sched2["upcoming"]) == 2
    assert sched2["counts"]["pending_total"] == 2

    # A4: deduplicação e ordenação needs_review por último
    prods = client.get("/api/products").json()
    assert len(prods) == 2
    assert prods[0]["title"] == "Cafeteira Inox Dup"
    assert prods[0]["needs_review"] is False
    assert prods[1]["title"] == "Produto Capturado"
    assert prods[1]["needs_review"] is True


if __name__ == "__main__":
    test_phase1_preset_template_preview_and_validation()
    test_phase1_filters()
    test_phase1_ttl_daily_limit_and_kill_switch()
    test_phase1_batch_approve_and_remove()
    test_parte_a_counts_failed_separation_retry_and_products_dedup()
    print("ALL PHASE 1 TESTS PASSED!")
