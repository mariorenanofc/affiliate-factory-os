import io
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
os.environ["MEDIA_WORKER_SECRET"] = "test-worker-secret"

import app.database as db_mod

_TMP_DIR = tempfile.TemporaryDirectory()
db_mod.DB_PATH = Path(_TMP_DIR.name) / "test_fidelity.db"
db_mod._get_database_url = lambda: ""
db_mod.is_postgres = lambda: False
db_mod.init_db()

from app.main import app

client = TestClient(app, headers={"X-MCP-Token": "test-admin-token"})


def reset_db():
    conn = db_mod.get_conn()
    conn.execute("DELETE FROM creative_fidelity_audits")
    conn.execute("DELETE FROM product_identity_profiles")
    conn.execute("DELETE FROM creative_jobs")
    conn.execute("DELETE FROM products")
    now = datetime.now(timezone.utc).isoformat()
    products = [
        (301, "Dispenser Porta Detergente Inox Preto", "Casa e Cozinha", "https://s.shopee.com.br/d301", "https://img.com/d301.jpg"),
        (302, "Balança Digital Cozinha 10KG", "Casa e Cozinha", "https://s.shopee.com.br/b302", "https://img.com/b302.jpg"),
        (303, "Lavadora Alta Pressão Portátil", "Ferramentas", "https://s.shopee.com.br/l303", "https://img.com/l303.jpg"),
        (304, "Cera Spray Líquida Automotiva 500ml", "Automotivo", "https://s.shopee.com.br/s304", "https://img.com/s304.jpg"),
        (305, "Parafusadeira Bateria 12V", "Ferramentas", "https://s.shopee.com.br/f305", "https://img.com/f305.jpg"),
        (306, "Organizador Tecido 6 Divisórias Cinza", "Organização", "https://s.shopee.com.br/o306", "https://img.com/o306.jpg"),
        (307, "Garrafa Térmica Cor: Azul 500ml", "Casa e Cozinha", "https://s.shopee.com.br/g307", "https://img.com/g307.jpg"),
    ]
    for pid, title, cat, url, img in products:
        conn.execute(
            "INSERT INTO products (id, title, category, price, platform, affiliate_url, image_url, created_at) VALUES (?, ?, ?, 49.9, 'shopee', ?, ?, ?)",
            (pid, title, cat, url, img, now),
        )
        conn.execute(
            "INSERT INTO creative_jobs (id, product_id, hook, narration_script, status, fidelity_state, created_at) VALUES (?, ?, 'Gancho', 'Roteiro', 'draft_review', 'ficha_pendente', ?)",
            (pid, pid, now),
        )
    conn.commit()
    conn.close()


def _valid_profile(pid: int, ptype: str, shape: str, mat: str, colors: dict, parts: list, forb: list, **extra):
    payload = {
        "product_type": ptype,
        "overall_shape": shape,
        "proportions": "proporção vertical 2:1",
        "material_finish": mat,
        "colors_by_part": colors,
        "visible_units_count": extra.get("units", 1),
        "visible_parts": parts,
        "visible_text_markings": extra.get("text", "sem texto visível"),
        "forbidden_substitutions": forb,
        "allowed_movements": ["câmera lenta frontal; mão interagindo sem cobrir partes críticas"],
        "unknown_details": ["parte traseira e interior não visíveis: desconhecido"],
        "confidence": "high",
    }
    payload.update(extra)
    return client.post(f"/api/products/{pid}/identity-profile", json=payload)


def test_generic_and_conflicting_profiles_block_prompt():
    reset_db()
    # Ficha genérica com termo vago e lista de proibições vazia -> bloqueada
    r_bad = client.post(
        "/api/products/301/identity-profile",
        json={
            "product_type": "utensilio pratico",
            "overall_shape": "design moderno",
            "material_finish": "plastico",
            "colors_by_part": {},
            "visible_parts": [],
            "forbidden_substitutions": [],
            "confidence": "low",
        },
    )
    assert r_bad.status_code == 200
    assert r_bad.json()["ok"] is False
    assert r_bad.json()["profile"]["validation_status"] == "blocked"
    assert len(r_bad.json()["profile"]["validation_block_reasons"]) >= 4

    comp_bad = client.post("/api/products/301/compile-prompt", json={"creative_job_id": 301})
    assert comp_bad.status_code == 409

    # Conflito de variação (produto Cor: Azul vs ficha Rosa) -> bloqueia
    r_var = _valid_profile(
        307,
        "garrafa termica",
        "cilindro vertical com tampa rosqueavel",
        "aco inox pintado",
        {"corpo": "rosa"},
        [{"name": "tampa", "position": "topo", "shape": "cilíndrica", "relative_size": "pequena", "function": "vedar", "critical": True}],
        ["não transformar tampa rosqueável em canudo retrátil"],
        variant_label="Rosa",
    )
    assert r_var.json()["ok"] is False
    assert any("diverge" in msg.lower() for msg in r_var.json()["profile"]["validation_block_reasons"])


def test_regression_matrix_all_categories_and_contradiction_blocks():
    reset_db()
    matrix = [
        (
            301,
            "dispenser porta-detergente de bancada",
            "corpo retangular inox com bomba preta larga e achatada",
            "aço inox escovado e plástico preto fosco",
            {"corpo": "inox", "bomba": "preto fosco"},
            [
                {"name": "bomba larga achatada", "position": "topo esquerdo", "shape": "pescoço curto e tampa larga achatada", "relative_size": "1/3 superior", "function": "dosar detergente", "critical": True},
                {"name": "compartimento de esponja", "position": "frente", "shape": "grade cromada", "relative_size": "frontal", "function": "apoiar esponja", "critical": True},
            ],
            ["não transformar a bomba larga achatada em bico redondo saliente nem em caixinha quadrada"],
        ),
        (
            302,
            "balança digital de cozinha",
            "plataforma retangular fina com visor frontal",
            "plástico ABS branco",
            {"plataforma": "branco", "visor": "cinza escuro"},
            [
                {"name": "visor digital", "position": "frente inferior", "shape": "retangular horizontal", "relative_size": "pequeno", "function": "mostrar peso", "critical": True},
                {"name": "plataforma de pesagem", "position": "topo", "shape": "plana retangular", "relative_size": "80%", "function": "apoiar alimentos", "critical": True},
            ],
            ["não remover visor digital nem transformar em balança analógica de ponteiro"],
        ),
        (
            303,
            "lavadora de alta pressão portátil",
            "pistola com corpo alongado, gatilho, lança e bico frontal",
            "plástico ABS preto e amarelo",
            {"corpo": "preto e amarelo", "lança": "preto"},
            [
                {"name": "gatilho e lança", "position": "centro e frente", "shape": "empunhadura com tubo frontal", "relative_size": "integral", "function": "direcionar jato", "critical": True},
            ],
            ["não inventar mangueira extra acoplada no bico nem remover a lança"],
        ),
        (
            304,
            "frasco spray cera líquida automotiva",
            "frasco cilíndrico com válvula spray de gatilho",
            "plástico PET preto e rótulo impresso",
            {"frasco": "preto", "válvula": "preta"},
            [
                {"name": "válvula gatilho spray", "position": "topo", "shape": "borrifador com gatilho", "relative_size": "topo", "function": "borrifar cera", "critical": True},
            ],
            ["não inventar texto no rótulo nem trocar válvula spray por tampa flip-top"],
        ),
        (
            305,
            "parafusadeira sem fio com bateria acoplada",
            "corpo em L com mandril frontal e bateria na base",
            "plástico emborrachado verde e preto",
            {"corpo": "verde e preto", "bateria": "preta"},
            [
                {"name": "mandril frontal", "position": "frente", "shape": "cilíndrico", "relative_size": "ponta", "function": "prender broca", "critical": True},
                {"name": "bateria acoplada", "position": "base", "shape": "retangular", "relative_size": "base", "function": "alimentar motor", "critical": True},
            ],
            ["não adicionar cabo de tomada nem remover bateria da base"],
        ),
        (
            306,
            "organizador dobrável com 6 divisórias",
            "caixa retangular em tecido com 6 divisórias internas",
            "TNT cinza estruturado",
            {"tecido": "cinza"},
            [
                {"name": "6 divisórias internas", "position": "interior visível de cima", "shape": "nichos paralelos", "relative_size": "6 compartimentos", "function": "separar roupas", "critical": True},
            ],
            ["não mudar quantidade de divisórias nem transformar tecido em plástico rígido"],
        ),
    ]

    for pid, ptype, shape, mat, colors, parts, forb in matrix:
        r_prof = _valid_profile(pid, ptype, shape, mat, colors, parts, forb)
        assert r_prof.status_code == 200 and r_prof.json()["ok"] is True, f"Falhou ficha {pid}: {r_prof.json()}"

        comp = client.post(
            f"/api/products/{pid}/compile-prompt",
            json={"creative_job_id": pid, "narration_text": f"Mostrando o uso real de {ptype}."},
        )
        assert comp.status_code == 200, f"Falhou prompt {pid}: {comp.text}"
        prompt = comp.json()["prompt"]
        assert "STRICT REFERENCE FIDELITY" in prompt
        assert forb[0] in prompt

    # Narração de outra categoria ou com preço no vídeo Shopee -> bloqueado (409)
    bad_narr = client.post(
        "/api/products/301/compile-prompt",
        json={"creative_job_id": 301, "narration_text": "Essa lavadora tem visor lcd por apenas R$ 49,90 com frete grátis!"},
    )
    assert bad_narr.status_code == 409

    # Cena pedindo para abrir/mostrar parte traseira desconhecida -> bloqueado (409)
    bad_scene = client.post(
        "/api/products/301/compile-prompt",
        json={"creative_job_id": 301, "scene_action": "girar 360 graus e abrir a parte de trás"},
    )
    assert bad_scene.status_code == 409


def test_audit_gate_blocks_unapproved_and_learns_from_rejection():
    reset_db()
    _valid_profile(
        301,
        "dispenser porta-detergente",
        "corpo retangular inox com bomba preta larga achatada",
        "aço inox e plástico preto",
        {"corpo": "inox", "bomba": "preta"},
        [{"name": "bomba larga achatada", "position": "topo esquerdo", "shape": "tampa larga achatada", "relative_size": "1/3", "function": "dosar", "critical": True}],
        ["não transformar bomba larga em bico redondo"],
    )
    client.post("/api/products/301/compile-prompt", json={"creative_job_id": 301})
    client.post("/api/creatives/301/fidelity-audit/mark-generated")

    # Criativo aguardando auditoria -> attach-video e draft approve bloqueados (409)
    att_blk = client.post(
        "/api/creatives/301/attach-video",
        files={"file": ("clip.mp4", io.BytesIO(b"0" * 2048), "video/mp4")},
    )
    assert att_blk.status_code == 409
    rev_blk = client.post("/api/videos/draft-queue/301/review", json={"action": "approve"})
    assert rev_blk.status_code == 409

    # Auditoria com item crítico 'nao_da_para_ver' ou morphing -> reprova automaticamente e aprende proibição
    rej = client.post(
        "/api/creatives/301/fidelity-audit/submit",
        json={
            "checklist": [{"key": "overall_shape", "label": "Formato", "critical": True, "status": "diverge"}],
            "failure_types": ["morphing"],
            "reviewer": "Mário",
            "notes": "bomba virou caixinha no meio",
        },
    )
    assert rej.status_code == 200 and rej.json()["fidelity_state"] == "reprovado_fidelidade"
    prof_after = client.get("/api/products/301/identity-profile").json()["profile"]
    assert any("morphing" in f for f in prof_after["forbidden_substitutions"])

    # Ainda bloqueado após reprovação
    assert client.post("/api/videos/draft-queue/301/review", json={"action": "approve"}).status_code == 409

    # Auditoria aprovada (todos críticos confere) -> libera rascunho!
    apr = client.post(
        "/api/creatives/301/fidelity-audit/submit",
        json={
            "checklist": [{"key": "overall_shape", "label": "Formato", "critical": True, "status": "confere"}],
            "failure_types": [],
            "reviewer": "Mário",
            "notes": "100% fiel do primeiro ao último frame",
        },
    )
    assert apr.status_code == 200 and apr.json()["fidelity_state"] == "aprovado_para_rascunho"
    rev_ok = client.post("/api/videos/draft-queue/301/review", json={"action": "approve"})
    assert rev_ok.status_code == 200 and rev_ok.json()["status"] == "ready"


if __name__ == "__main__":
    test_generic_and_conflicting_profiles_block_prompt()
    test_regression_matrix_all_categories_and_contradiction_blocks()
    test_audit_gate_blocks_unapproved_and_learns_from_rejection()
    print("ALL PRODUCT FIDELITY REGRESSION TESTS PASSED!")
