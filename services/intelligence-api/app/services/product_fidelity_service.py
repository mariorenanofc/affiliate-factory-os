from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from app.database import MEDIA_DIR, row_to_dict, utc_now_iso

VALID_FIDELITY_STATES = (
    "ficha_pendente",
    "ficha_bloqueada",
    "prompt_validado",
    "gerado_aguardando_auditoria",
    "reprovado_fidelidade",
    "aprovado_para_rascunho",
)

VALID_FAILURE_TYPES = (
    "formato",
    "cor",
    "material",
    "peca_inventada",
    "peca_removida",
    "quantidade",
    "texto_marca",
    "morphing",
    "variacao_errada",
    "produto_vinculado_errado",
)

VAGUE_TERMS = (
    "utensilio pratico",
    "utensílio prático",
    "design moderno",
    "pegada firme",
    "alta qualidade",
    "produto incrivel",
    "produto incrível",
    "super pratico",
    "super prático",
    "todo",
    "tbd",
    "preencher",
    "generico",
    "genérico",
)

PLACEHOLDER_PATTERNS = (
    re.compile(r"\[[^\]]+\]"),
    re.compile(r"\{[^}]+\}"),
    re.compile(r"\.\.\."),
)

CATEGORY_CONTRADICTION_GROUPS: Dict[str, Tuple[str, ...]] = {
    "dispenser": ("gatilho de lavadora", "mangueira", "visor lcd", "bateria 48v", "mandril"),
    "balanca": ("bomba de detergente", "esponja", "mangueira", "gatilho", "mandril", "valvula spray"),
    "lavadora": ("bomba de detergente", "esponja", "visor de peso", "plataforma de vidro"),
    "spray": ("visor lcd", "bateria", "mandril", "esponja", "mangueira de alta pressao"),
    "ferramenta": ("esponja", "porta detergente", "visor de peso", "frasco spray"),
    "organizador": ("bateria", "mandril", "gatilho", "visor lcd", "bomba de sabao"),
}

VIDEO_FORBIDDEN_PRICE_FREIGHT_RE = re.compile(
    r"(\br\$\s*\d|\b\d+,\d{2}\b|\bfrete\s*gr[aá]tis\b|\bpor\s+apenas\b|\bpromo[çc][aã]o\s+rel[aâ]mpago\b)",
    re.IGNORECASE,
)

DISALLOW_ACTION_ON_UNKNOWN_RE = re.compile(
    r"\b(abrir|abra|desmontar|desmonte|girar\s+360|costas|traseira|interior|parte\s+de\s+tras|parte\s+de\s+trás|lateral\s+oculta|transformar)\b",
    re.IGNORECASE,
)


def _loads_json(raw: Any, default: Any) -> Any:
    if isinstance(raw, type(default)):
        return raw
    if not raw:
        return default
    try:
        val = json.loads(str(raw))
        return val if isinstance(val, type(default)) else default
    except Exception:
        return default


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", str(text or "").strip().lower())


def _has_vague_or_placeholder(text: str) -> Optional[str]:
    low = _norm(text)
    if not low:
        return "Texto vazio."
    for term in VAGUE_TERMS:
        if term in low:
            return f"Contém termo genérico ou vago não verificável ('{term}')."
    for pat in PLACEHOLDER_PATTERNS:
        m = pat.search(text)
        if m:
            return f"Contém placeholder não preenchido ('{m.group(0)}')."
    return None


def serialize_identity_profile(row: Any) -> Dict[str, Any]:
    d = row_to_dict(row) or {}
    if not d:
        return {}
    return {
        "id": d["id"],
        "product_id": d["product_id"],
        "variant_label": d.get("variant_label", ""),
        "platform": d.get("platform", "shopee"),
        "product_url": d.get("product_url", ""),
        "category": d.get("category", ""),
        "product_type": d.get("product_type", ""),
        "overall_shape": d.get("overall_shape", ""),
        "proportions": d.get("proportions", ""),
        "colors_by_part": _loads_json(d.get("colors_by_part_json"), {}),
        "material_finish": d.get("material_finish", ""),
        "visible_units_count": int(d.get("visible_units_count") or 1),
        "visible_parts": _loads_json(d.get("visible_parts_json"), []),
        "controls_and_accessories": _loads_json(d.get("controls_and_accessories_json"), []),
        "visible_text_markings": d.get("visible_text_markings", ""),
        "non_product_scene_items": _loads_json(d.get("non_product_scene_items_json"), []),
        "promised_accessories": _loads_json(d.get("promised_accessories_json"), []),
        "excluded_accessories": _loads_json(d.get("excluded_accessories_json"), []),
        "forbidden_substitutions": _loads_json(d.get("forbidden_substitutions_json"), []),
        "allowed_movements": _loads_json(d.get("allowed_movements_json"), []),
        "unknown_details": _loads_json(d.get("unknown_details_json"), []),
        "reference_images": _loads_json(d.get("reference_images_json"), []),
        "primary_image_url": d.get("primary_image_url", ""),
        "confidence": d.get("confidence", "low"),
        "human_review_pending": _loads_json(d.get("human_review_pending_json"), []),
        "conflict_flags": _loads_json(d.get("conflict_flags_json"), []),
        "validation_status": d.get("validation_status", "pending"),
        "validation_block_reasons": _loads_json(d.get("validation_block_reasons_json"), []),
        "version": int(d.get("version") or 1),
        "created_at": d.get("created_at", ""),
        "updated_at": d.get("updated_at", ""),
    }


def validate_identity_profile(
    profile: Dict[str, Any],
    product: Optional[Dict[str, Any]] = None,
) -> Tuple[bool, List[str]]:
    reasons: List[str] = []

    if not str(profile.get("product_type") or "").strip():
        reasons.append("Falta identificar o tipo físico do produto (ex.: dispenser porta-detergente, balança digital).")
    else:
        v = _has_vague_or_placeholder(str(profile.get("product_type")))
        if v:
            reasons.append(f"Tipo físico inválido: {v}")

    if not str(profile.get("overall_shape") or "").strip():
        reasons.append("Falta descrever o formato geral/silhueta e proporções do produto.")
    else:
        v = _has_vague_or_placeholder(str(profile.get("overall_shape")))
        if v:
            reasons.append(f"Formato geral inválido: {v}")

    if not str(profile.get("material_finish") or "").strip():
        reasons.append("Falta informar o material e acabamento aparentes (ex.: aço inox escovado e plástico preto fosco).")
    else:
        v = _has_vague_or_placeholder(str(profile.get("material_finish")))
        if v:
            reasons.append(f"Material/acabamento inválido: {v}")

    colors = profile.get("colors_by_part") or {}
    if not isinstance(colors, dict) or not colors:
        reasons.append("Faltam as cores exatas por parte do produto.")

    parts = profile.get("visible_parts") or []
    if not isinstance(parts, list) or len(parts) == 0:
        reasons.append("Falta listar as partes visíveis do produto com posição, formato e tamanho relativo.")
    else:
        has_critical = False
        for idx, p in enumerate(parts):
            if not isinstance(p, dict):
                continue
            name = str(p.get("name") or "").strip()
            pos = str(p.get("position") or "").strip()
            shp = str(p.get("shape") or "").strip()
            if not name or not pos or not shp:
                reasons.append(f"Parte #{idx + 1} incompleta: informe nome, posição e formato físico.")
            for fld in (name, pos, shp):
                v = _has_vague_or_placeholder(fld)
                if v:
                    reasons.append(f"Parte '{name or idx + 1}' inválida: {v}")
            if p.get("critical", True):
                has_critical = True
        if not has_critical:
            reasons.append("Marque pelo menos uma parte visível como crítica para auditoria.")

    forbidden = profile.get("forbidden_substitutions") or []
    if not isinstance(forbidden, list) or len([f for f in forbidden if str(f).strip()]) == 0:
        reasons.append("A lista de substituições proibidas não pode ficar vazia (ex.: não transformar bomba larga em bico redondo).")

    if not str(profile.get("primary_image_url") or "").strip():
        reasons.append("Falta a imagem de referência principal do produto.")

    conf = str(profile.get("confidence") or "low").strip().lower()
    if conf not in ("high", "medium"):
        reasons.append("Confiança da identificação está baixa: revise a ficha com base na foto real antes de liberar.")

    conflicts = profile.get("conflict_flags") or []
    if isinstance(conflicts, list) and len([c for c in conflicts if str(c).strip()]) > 0:
        reasons.append(f"Conflito detectado entre foto, título ou variação: {'; '.join(str(c) for c in conflicts)}")

    if product:
        prod_img = str(product.get("image_url") or "").strip()
        prof_img = str(profile.get("primary_image_url") or "").strip()
        if prod_img and prof_img and prod_img != prof_img:
            refs = [str(u).strip() for u in (profile.get("reference_images") or [])]
            if prod_img not in refs:
                reasons.append("A foto principal da ficha não corresponde à imagem do produto vinculado.")
        prod_url = str(product.get("affiliate_url") or product.get("original_url") or "").strip()
        prof_url = str(profile.get("product_url") or "").strip()
        if prod_url and prof_url and prod_url != prof_url:
            reasons.append("O link vinculado na ficha diverge do link do produto selecionado.")
        prof_var = _norm(str(profile.get("variant_label") or ""))
        prod_title = _norm(str(product.get("title") or ""))
        if prof_var and "cor:" in prod_title and prof_var not in prod_title:
            reasons.append(f"Variação da ficha ('{profile.get('variant_label')}') diverge do produto vinculado.")

    return (len(reasons) == 0), reasons


def save_identity_profile(
    conn: Any,
    product_id: int,
    payload: Dict[str, Any],
) -> Dict[str, Any]:
    prod_row = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    product = row_to_dict(prod_row) if prod_row else None

    existing_row = conn.execute(
        "SELECT * FROM product_identity_profiles WHERE product_id = ? ORDER BY version DESC, id DESC LIMIT 1",
        (product_id,),
    ).fetchone()
    existing = serialize_identity_profile(existing_row) if existing_row else {}
    next_version = int(existing.get("version") or 0) + 1 if existing else 1

    profile_data = {
        "product_id": product_id,
        "variant_label": str(payload.get("variant_label") or existing.get("variant_label") or "").strip(),
        "platform": str(payload.get("platform") or (product or {}).get("platform") or "shopee").strip(),
        "product_url": str(
            payload.get("product_url")
            or (product or {}).get("affiliate_url")
            or (product or {}).get("original_url")
            or existing.get("product_url")
            or ""
        ).strip(),
        "category": str(payload.get("category") or (product or {}).get("category") or existing.get("category") or "").strip(),
        "product_type": str(payload.get("product_type") or "").strip(),
        "overall_shape": str(payload.get("overall_shape") or "").strip(),
        "proportions": str(payload.get("proportions") or "").strip(),
        "colors_by_part": payload.get("colors_by_part") if isinstance(payload.get("colors_by_part"), dict) else {},
        "material_finish": str(payload.get("material_finish") or "").strip(),
        "visible_units_count": max(1, int(payload.get("visible_units_count") or 1)),
        "visible_parts": payload.get("visible_parts") if isinstance(payload.get("visible_parts"), list) else [],
        "controls_and_accessories": payload.get("controls_and_accessories") if isinstance(payload.get("controls_and_accessories"), list) else [],
        "visible_text_markings": str(payload.get("visible_text_markings") or "desconhecido").strip(),
        "non_product_scene_items": payload.get("non_product_scene_items") if isinstance(payload.get("non_product_scene_items"), list) else [],
        "promised_accessories": payload.get("promised_accessories") if isinstance(payload.get("promised_accessories"), list) else [],
        "excluded_accessories": payload.get("excluded_accessories") if isinstance(payload.get("excluded_accessories"), list) else [],
        "forbidden_substitutions": payload.get("forbidden_substitutions") if isinstance(payload.get("forbidden_substitutions"), list) else [],
        "allowed_movements": payload.get("allowed_movements") if isinstance(payload.get("allowed_movements"), list) else ["câmera lenta frontal", "mão interagindo sem cobrir partes críticas"],
        "unknown_details": payload.get("unknown_details") if isinstance(payload.get("unknown_details"), list) else ["parte traseira e interior não visíveis: desconhecido"],
        "reference_images": payload.get("reference_images") if isinstance(payload.get("reference_images"), list) else ([str((product or {}).get("image_url") or "").strip()] if (product or {}).get("image_url") else []),
        "primary_image_url": str(payload.get("primary_image_url") or (product or {}).get("image_url") or "").strip(),
        "confidence": str(payload.get("confidence") or "medium").strip().lower(),
        "human_review_pending": payload.get("human_review_pending") if isinstance(payload.get("human_review_pending"), list) else [],
        "conflict_flags": payload.get("conflict_flags") if isinstance(payload.get("conflict_flags"), list) else [],
    }

    ok, reasons = validate_identity_profile(profile_data, product=product)
    val_status = "approved" if ok else "blocked"
    now = utc_now_iso()

    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO product_identity_profiles (
            product_id, variant_label, platform, product_url, category, product_type,
            overall_shape, proportions, colors_by_part_json, material_finish,
            visible_units_count, visible_parts_json, controls_and_accessories_json,
            visible_text_markings, non_product_scene_items_json, promised_accessories_json,
            excluded_accessories_json, forbidden_substitutions_json, allowed_movements_json,
            unknown_details_json, reference_images_json, primary_image_url, confidence,
            human_review_pending_json, conflict_flags_json, validation_status,
            validation_block_reasons_json, version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            product_id,
            profile_data["variant_label"],
            profile_data["platform"],
            profile_data["product_url"],
            profile_data["category"],
            profile_data["product_type"],
            profile_data["overall_shape"],
            profile_data["proportions"],
            json.dumps(profile_data["colors_by_part"], ensure_ascii=False),
            profile_data["material_finish"],
            profile_data["visible_units_count"],
            json.dumps(profile_data["visible_parts"], ensure_ascii=False),
            json.dumps(profile_data["controls_and_accessories"], ensure_ascii=False),
            profile_data["visible_text_markings"],
            json.dumps(profile_data["non_product_scene_items"], ensure_ascii=False),
            json.dumps(profile_data["promised_accessories"], ensure_ascii=False),
            json.dumps(profile_data["excluded_accessories"], ensure_ascii=False),
            json.dumps(profile_data["forbidden_substitutions"], ensure_ascii=False),
            json.dumps(profile_data["allowed_movements"], ensure_ascii=False),
            json.dumps(profile_data["unknown_details"], ensure_ascii=False),
            json.dumps(profile_data["reference_images"], ensure_ascii=False),
            profile_data["primary_image_url"],
            profile_data["confidence"],
            json.dumps(profile_data["human_review_pending"], ensure_ascii=False),
            json.dumps(profile_data["conflict_flags"], ensure_ascii=False),
            val_status,
            json.dumps(reasons, ensure_ascii=False),
            next_version,
            now,
            now,
        ),
    )
    pid = int(cur.lastrowid)
    conn.commit()
    row = conn.execute("SELECT * FROM product_identity_profiles WHERE id = ?", (pid,)).fetchone()
    return serialize_identity_profile(row)


def _build_item_by_item_description(profile: Dict[str, Any]) -> str:
    parts_txt: List[str] = []
    if profile.get("overall_shape"):
        parts_txt.append(f"overall shape: {profile['overall_shape']}")
    if profile.get("proportions"):
        parts_txt.append(f"proportions: {profile['proportions']}")
    if profile.get("material_finish"):
        parts_txt.append(f"material and finish: {profile['material_finish']}")
    colors = profile.get("colors_by_part") or {}
    if isinstance(colors, dict) and colors:
        c_str = ", ".join(f"{k}: {v}" for k, v in colors.items())
        parts_txt.append(f"exact colors by part ({c_str})")
    for p in profile.get("visible_parts") or []:
        if not isinstance(p, dict):
            continue
        desc = f"{p.get('position', '')}, {p.get('name', '')} ({p.get('shape', '')}"
        if p.get("relative_size"):
            desc += f", {p['relative_size']}"
        if p.get("function"):
            desc += f", function: {p['function']}"
        desc += ")"
        parts_txt.append(desc.strip(" ,"))
    return "; ".join(parts_txt)


def compile_controlled_prompt(
    profile: Dict[str, Any],
    *,
    scene_action: str = "",
    scene_environment: str = "natural home light on clean countertop",
    camera_motion: str = "static or slow gentle push-in, frontal angle matching reference",
    narration_text: str = "",
    caption_text: str = "",
    product: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    ok_profile, profile_reasons = validate_identity_profile(profile, product=product)
    if not ok_profile:
        return {
            "ok": False,
            "blocked": True,
            "fidelity_state": "ficha_bloqueada",
            "reasons": profile_reasons,
            "blocks": {},
            "prompt": "",
        }

    item_desc = _build_item_by_item_description(profile)
    variant = f" ({profile['variant_label']})" if profile.get("variant_label") else ""
    forbidden_list = [str(f).strip() for f in (profile.get("forbidden_substitutions") or []) if str(f).strip()]
    forbidden_joined = "; ".join(forbidden_list)
    visible_text = str(profile.get("visible_text_markings") or "desconhecido").strip()

    identity_block = (
        f"STRICT REFERENCE FIDELITY: Use the attached photo as the exact physical reference for "
        f"{profile['product_type']}{variant}. Keep the product 100% unchanged in every frame: "
        f"same overall shape and proportions; same colors and materials; same number of pieces "
        f"({profile.get('visible_units_count', 1)} unit(s)); and every visible part in the same position "
        f"and form: {item_desc}. Visible text/markings ({visible_text}) must remain exactly as in the "
        f"reference, with no invented, mirrored or redesigned lettering. Do NOT redesign, reinterpret, "
        f"improve, replace or substitute the product or any part. Do NOT add or remove parts."
    )

    chosen_action = str(scene_action or "").strip()
    if not chosen_action:
        allowed = profile.get("allowed_movements") or []
        chosen_action = str(allowed[0]) if allowed else "gentle static showcase without covering critical parts"

    scene_block = (
        f"SCENE & ACTION (cannot alter the product): Environment: {scene_environment}. "
        f"Single simple action: {chosen_action}. Camera: {camera_motion}. "
        f"Hand must NEVER cover critical product parts."
    )
    forbidden_block = (
        f"Specifically forbidden: {forbidden_joined}. Unknown or hidden details must not be revealed or invented. "
        f"No morphing: the product must look identical from the first to the last frame; "
        f"only the camera, hand and environment may move."
    )
    technical_block = (
        "Photorealistic, vertical 9:16, natural light, no added text, no added logo, no watermark."
    )

    full_prompt = f"{identity_block}\n\n{scene_block}\n\n{forbidden_block}\n\n{technical_block}"

    # Validação automática pós-compilação
    post_errors: List[str] = []
    full_low = _norm(full_prompt)

    for p in profile.get("visible_parts") or []:
        if isinstance(p, dict) and p.get("critical", True):
            pname = _norm(str(p.get("name") or ""))
            if pname and pname not in full_low:
                post_errors.append(f"Parte crítica '{p.get('name')}' ausente do prompt compilado.")

    for forb in forbidden_list:
        if _norm(forb) not in full_low:
            post_errors.append(f"Proibição específica '{forb}' ausente do prompt.")

    if DISALLOW_ACTION_ON_UNKNOWN_RE.search(chosen_action):
        unknowns = " ".join(str(u).lower() for u in (profile.get("unknown_details") or []))
        if "desconhecido" in unknowns or not unknowns:
            post_errors.append(
                f"A cena '{chosen_action}' tenta mostrar/abrir/girar parte marcada como desconhecida na ficha."
            )

    cat_low = _norm(f"{profile.get('category', '')} {profile.get('product_type', '')}")
    combined_copy = _norm(f"{scene_action} {narration_text} {caption_text}")
    for cat_key, bad_terms in CATEGORY_CONTRADICTION_GROUPS.items():
        if cat_key in cat_low:
            for bt in bad_terms:
                if bt in combined_copy:
                    post_errors.append(
                        f"Termo contraditório de outra categoria detectado ('{bt}') na cena ou narração."
                    )

    for excluded in (profile.get("excluded_accessories") or []) + (profile.get("non_product_scene_items") or []):
        ex_low = _norm(str(excluded))
        if ex_low and len(ex_low) >= 4 and ex_low in _norm(f"{narration_text} {caption_text}"):
            post_errors.append(
                f"Narração/legenda menciona '{excluded}', que é item de cenário ou não acompanha o produto."
            )

    if narration_text and VIDEO_FORBIDDEN_PRICE_FREIGHT_RE.search(narration_text):
        post_errors.append(
            "A narração do vídeo cita preço ou frete grátis (proibido nas diretrizes do Shopee Vídeo)."
        )

    for txt_check in (chosen_action, scene_environment, narration_text):
        if txt_check:
            v = _has_vague_or_placeholder(txt_check)
            if v:
                post_errors.append(f"Cena/narração rejeitada: {v}")

    if post_errors:
        return {
            "ok": False,
            "blocked": True,
            "fidelity_state": "ficha_bloqueada",
            "reasons": post_errors,
            "blocks": {
                "identity_block": identity_block,
                "scene_block": scene_block,
                "forbidden_block": forbidden_block,
                "technical_block": technical_block,
            },
            "prompt": "",
        }

    return {
        "ok": True,
        "blocked": False,
        "fidelity_state": "prompt_validado",
        "reasons": [],
        "blocks": {
            "identity_block": identity_block,
            "scene_block": scene_block,
            "forbidden_block": forbidden_block,
            "technical_block": technical_block,
        },
        "prompt": full_prompt,
    }


def extract_audit_frames_from_video(video_path: Path, job_id: int) -> List[Dict[str, Any]]:
    out_dir = MEDIA_DIR / "audit_frames" / str(job_id)
    out_dir.mkdir(parents=True, exist_ok=True)
    frames: List[Dict[str, Any]] = []
    if not video_path.exists():
        return frames

    duration = 6.0
    try:
        probe = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(video_path),
            ],
            capture_output=True,
            text=True,
            timeout=10,
        )
        if probe.returncode == 0 and probe.stdout.strip():
            duration = max(1.0, float(probe.stdout.strip()))
    except Exception:
        pass

    timestamps = [
        ("inicio", 0.3),
        ("meio", round(duration * 0.5, 2)),
        ("fim", max(0.5, round(duration - 0.4, 2))),
    ]
    for label, ts in timestamps:
        dest = out_dir / f"frame_{label}.jpg"
        try:
            res = subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-ss",
                    str(ts),
                    "-i",
                    str(video_path),
                    "-frames:v",
                    "1",
                    "-q:v",
                    "3",
                    str(dest),
                ],
                capture_output=True,
                timeout=15,
            )
            if res.returncode == 0 and dest.exists():
                frames.append(
                    {
                        "label": label,
                        "timestamp_sec": ts,
                        "url": f"/media/audit_frames/{job_id}/frame_{label}.jpg",
                    }
                )
        except Exception:
            pass
    return frames


def build_audit_checklist(profile: Dict[str, Any]) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = [
        {
            "key": "overall_shape",
            "label": f"Formato geral e proporções iguais à foto ({profile.get('overall_shape', '-')})",
            "critical": True,
            "status": "nao_da_para_ver",
        },
        {
            "key": "colors_material",
            "label": f"Cores e material preservados ({profile.get('material_finish', '-')})",
            "critical": True,
            "status": "nao_da_para_ver",
        },
        {
            "key": "units_count",
            "label": f"Quantidade de peças idêntica ({profile.get('visible_units_count', 1)} un.)",
            "critical": True,
            "status": "nao_da_para_ver",
        },
        {
            "key": "no_morphing",
            "label": "Produto idêntico do primeiro ao último frame (sem morphing nem peças inventadas)",
            "critical": True,
            "status": "nao_da_para_ver",
        },
    ]
    for idx, part in enumerate(profile.get("visible_parts") or []):
        if not isinstance(part, dict):
            continue
        items.append(
            {
                "key": f"part_{idx}",
                "label": f"{part.get('name', 'Parte')} ({part.get('position', '-')}, {part.get('shape', '-')})",
                "critical": bool(part.get("critical", True)),
                "status": "nao_da_para_ver",
            }
        )
    return items


def evaluate_fidelity_audit_submission(
    conn: Any,
    *,
    job_id: int,
    checklist: List[Dict[str, Any]],
    failure_types: List[str],
    reviewer: str,
    notes: str = "",
) -> Dict[str, Any]:
    clean_reviewer = str(reviewer or "").strip()
    if not clean_reviewer:
        raise ValueError("Informe o nome do revisor humano para registrar a auditoria.")

    clean_failures = [f for f in failure_types if f in VALID_FAILURE_TYPES]
    has_divergence = any(str(item.get("status") or "") == "diverge" for item in checklist)
    has_unverifiable_critical = any(
        bool(item.get("critical", True)) and str(item.get("status") or "") != "confere"
        for item in checklist
    )

    rejected = has_divergence or has_unverifiable_critical or len(clean_failures) > 0
    result = "rejected" if rejected else "approved"
    new_fidelity_state = "reprovado_fidelidade" if rejected else "aprovado_para_rascunho"

    job_row = conn.execute("SELECT * FROM creative_jobs WHERE id = ?", (job_id,)).fetchone()
    if not job_row:
        raise ValueError("Criativo não encontrado.")
    job = row_to_dict(job_row) or {}
    product_id = int(job.get("product_id") or 0)
    profile_id = int(job.get("identity_profile_id") or 0)

    prof_row = None
    if profile_id:
        prof_row = conn.execute("SELECT * FROM product_identity_profiles WHERE id = ?", (profile_id,)).fetchone()
    if not prof_row and product_id:
        prof_row = conn.execute(
            "SELECT * FROM product_identity_profiles WHERE product_id = ? ORDER BY version DESC, id DESC LIMIT 1",
            (product_id,),
        ).fetchone()
    profile = serialize_identity_profile(prof_row) if prof_row else {}

    now = utc_now_iso()
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO creative_fidelity_audits (
            creative_job_id, product_id, identity_profile_id, identity_version,
            compiled_prompt, reference_images_json, extracted_frames_json,
            checklist_json, failure_types_json, result, reviewer, notes, audited_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            job_id,
            product_id,
            int(profile.get("id") or 0),
            int(profile.get("version") or 1),
            str(job.get("compiled_prompt_json") or ""),
            json.dumps(profile.get("reference_images") or [], ensure_ascii=False),
            "[]",
            json.dumps(checklist, ensure_ascii=False),
            json.dumps(clean_failures, ensure_ascii=False),
            result,
            clean_reviewer,
            str(notes or "").strip(),
            now,
            now,
        ),
    )
    audit_id = int(cur.lastrowid)

    conn.execute(
        "UPDATE creative_jobs SET fidelity_state = ?, identity_profile_id = ? WHERE id = ?",
        (new_fidelity_state, int(profile.get("id") or 0) or None, job_id),
    )

    # Aprendizado: reprovação alimenta automaticamente a lista de proibições da ficha
    if rejected and profile.get("id") and (clean_failures or notes):
        learned = list(profile.get("forbidden_substitutions") or [])
        addition = f"Evitar falha ({', '.join(clean_failures) or 'divergência'}): {notes}".strip(": ")
        if addition and addition not in learned:
            learned.append(addition)
            conn.execute(
                "UPDATE product_identity_profiles SET forbidden_substitutions_json = ?, updated_at = ? WHERE id = ?",
                (json.dumps(learned, ensure_ascii=False), now, profile["id"]),
            )

    conn.commit()
    return {
        "ok": True,
        "audit_id": audit_id,
        "result": result,
        "fidelity_state": new_fidelity_state,
        "failure_types": clean_failures,
        "reviewer": clean_reviewer,
        "audited_at": now,
    }
