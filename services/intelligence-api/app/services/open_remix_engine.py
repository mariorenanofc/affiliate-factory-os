import subprocess
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from app.database import MEDIA_DIR
from app.services.compliance_engine import (
    sanitize_script_for_multichannel,
    sanitize_shopee_hashtags,
)
from app.services.copilot_agent import _call_ollama_json

_WHISPER_MODEL: Any = None


def _get_whisper_model() -> Any:
    global _WHISPER_MODEL
    if _WHISPER_MODEL is not None:
        return _WHISPER_MODEL
    try:
        from faster_whisper import WhisperModel

        _WHISPER_MODEL = WhisperModel("tiny", device="cpu", compute_type="int8")
        return _WHISPER_MODEL
    except Exception:
        return None


def transcribe_reference_audio(video_path: Path, job_slug: str) -> str:
    """Extrai o áudio do vídeo de referência e transcreve localmente via faster-whisper (CPU, custo zero)."""
    if not video_path.exists():
        return ""
    model = _get_whisper_model()
    if not model:
        return ""

    tmp_wav = MEDIA_DIR / "uploads" / f"{job_slug}_ref.wav"
    tmp_wav.parent.mkdir(parents=True, exist_ok=True)
    try:
        proc = subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(video_path.resolve()),
                "-t",
                "30",
                "-vn",
                "-ac",
                "1",
                "-ar",
                "16000",
                str(tmp_wav.resolve()),
            ],
            capture_output=True,
            check=False,
        )
        if proc.returncode != 0 or not tmp_wav.exists() or tmp_wav.stat().st_size < 1024:
            return ""

        segments, _ = model.transcribe(str(tmp_wav.resolve()), beam_size=1)
        text = " ".join(seg.text.strip() for seg in segments if seg.text).strip()
        return text[:600]
    except Exception:
        return ""
    finally:
        try:
            if tmp_wav.exists():
                tmp_wav.unlink()
        except Exception:
            pass


def rewrite_viral_script_with_ollama(
    transcript: str,
    product_title: str,
    category: str,
    affiliate_url: str = "",
    angle: str = "pain_solution",
    avoid_hook: str = "",
) -> Optional[Dict[str, Any]]:
    """Usa o Ollama local (gemma4 / qwen) para criar roteiro inédito PT-BR baseado no produto e ângulo."""
    ref_ctx = (
        f"Transcrição/ideia do vídeo de referência: '{transcript}'.\n"
        if transcript
        else "Crie uma abordagem original focada na demonstração prática do produto.\n"
    )
    angle_hint = {
        "pain_solution": "Ângulo Dor & Solução: comece pelo incômodo prático do dia a dia.",
        "curiosity": "Ângulo Curiosidade: comece destacando um detalhe surpreendente de uso.",
        "direct_review": "Ângulo Review Sincero: vá direto ao ponto sobre durabilidade e utilidade.",
    }.get(angle, "Ângulo Dor & Solução")
    from app.services.gemini_brain import detect_product_niche_marketing

    niche_info = detect_product_niche_marketing(product_title, category)
    avoid_ctx = f"NÃO use o gancho: '{avoid_hook}'.\n" if avoid_hook else ""
    prompt = (
        f"Produto: {product_title}\nNicho identificado: {niche_info['label']}\n"
        f"Marketing ideal do nicho: {niche_info['marketing_focus']}\n"
        f"{angle_hint}\n{avoid_ctx}{ref_ctx}\n"
        "REGRA ESSENCIAL DE COERÊNCIA: Fale EXCLUSIVAMENTE da função prática real deste produto (ex.: se for cortador de biscoito, fale de moldar massa/doces para receitas e festas; se for ralador, de preparar alimentos; se for organizador, de arrumar espaço). NUNCA use frases genéricas que não combinem com o uso real.\n"
        "Crie um roteiro curto INÉDITO de 11 a 14 segundos (~34 a 42 palavras) em português brasileiro.\n"
        "REGRAS:\n"
        "1. Gancho curto nos 3 primeiros segundos focado no uso prático real do produto (sem gírias juvenis e sem clichês repetidos).\n"
        "2. PROIBIDO citar preços em Reais, desconto, cupom, 'só hoje', ou promessas milagrosas.\n"
        "3. Termine com: 'Toca na sacolinha laranja aqui embaixo para conferir as opções enquanto ainda tem estoque!'\n"
        "4. Gere 3 hashtags específicas do produto (sem #achadinhos nem #shopee).\n"
        "Responda APENAS JSON: "
        '{"hook":"...","narration_script":"...","specific_hashtags":["#tag1","#tag2","#tag3"]}'
    )
    sys_msg = "Você é um roteirista sênior de Shopee Vídeo Brasil. Responda sempre em JSON válido e português natural."

    data = _call_ollama_json(prompt, sys_msg, timeout_s=45.0)
    if not data or not data.get("narration_script"):
        return None

    narration = str(data.get("narration_script", "")).strip()
    hook = str(data.get("hook", "")).strip() or "Olha a praticidade desse item para o seu dia a dia!"
    raw_tags = data.get("specific_hashtags") or []

    cleaned_script, compliance_warnings = sanitize_script_for_multichannel(narration)
    shopee_tags, social_tags = sanitize_shopee_hashtags(
        [str(t) for t in raw_tags], product_title
    )
    dm_reply = (
        f"Oi! Aqui está o link direto com segurança para conferir *{product_title[:55]}*: "
        f"{affiliate_url or '[SEU_LINK_AFILIADO]'} ✨"
    )
    return {
        "hook": hook,
        "narration_script": cleaned_script,
        "hashtags_shopee": shopee_tags,
        "hashtags_social": social_tags,
        "dm_reply_text": dm_reply,
        "visual_prompt": "",
        "compliance_warnings": compliance_warnings,
        "engine_used": str(data.get("_engine") or "ollama_opensource"),
    }


def _probe_duration_sec(video_path: Path) -> float:
    try:
        proc = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(video_path.resolve()),
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        return float((proc.stdout or "0").strip() or 0)
    except Exception:
        return 0.0


def _is_dark_frame(video_path: Path, timestamp_sec: float) -> bool:
    """Detecta se o frame em timestamp_sec é uma tela preta/outro (ex: logo TikTok/Kwai)."""
    try:
        from PIL import Image, ImageStat
        import io

        proc = subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-ss",
                f"{timestamp_sec:.2f}",
                "-i",
                str(video_path.resolve()),
                "-frames:v",
                "1",
                "-f",
                "image2pipe",
                "-vcodec",
                "mjpeg",
                "pipe:1",
            ],
            capture_output=True,
            check=False,
        )
        if proc.returncode == 0 and proc.stdout:
            img = Image.open(io.BytesIO(proc.stdout)).convert("L")
            mean_luma = ImageStat.Stat(img).mean[0]
            return mean_luma < 24.0
    except Exception:
        pass
    return False


def _detect_scene_segments(video_path: Path, max_segments: int = 5) -> List[Tuple[float, float]]:
    """
    Detecta cortes de cena via PySceneDetect, remove os 4.5s finais (outro TikTok/Kwai),
    filtra telas pretas e fatia tomadas longas contínuas em destaques dinâmicos.
    """
    total_dur = _probe_duration_sec(video_path)
    safe_end = (total_dur - 4.5) if total_dur >= 9.5 else max(0.0, total_dur - 1.5)

    segments: List[Tuple[float, float]] = []
    try:
        from scenedetect import SceneManager, open_video
        from scenedetect.detectors import ContentDetector

        video = open_video(str(video_path.resolve()))
        sm = SceneManager()
        sm.add_detector(ContentDetector(threshold=24.0))
        sm.detect_scenes(video)
        scene_list = sm.get_scene_list()
        for start, end in scene_list:
            s_sec = float(start.get_seconds())
            e_sec = min(float(end.get_seconds()), safe_end) if safe_end > 0 else float(end.get_seconds())
            if e_sec - s_sec >= 1.2 and not _is_dark_frame(video_path, s_sec + 0.5):
                segments.append((s_sec, min(e_sec, s_sec + 3.4)))
            if len(segments) >= max_segments:
                break
    except Exception:
        pass

    # Se o vídeo for uma tomada contínua longa (apenas 0 ou 1 corte), fatia em 4 trechos reais ao longo do vídeo
    if len(segments) <= 1 and safe_end >= 6.0:
        sliced: List[Tuple[float, float]] = []
        for ratio in (0.02, 0.22, 0.48, 0.72):
            s = round(safe_end * ratio, 2)
            e = min(safe_end, s + 3.2)
            if e - s >= 1.2 and not _is_dark_frame(video_path, s + 0.5):
                sliced.append((s, e))
        if sliced:
            return sliced

    if segments:
        return segments

    end_cap = safe_end if safe_end > 3.5 else 9.0
    return [(0.0, min(3.2, end_cap)), (min(3.2, end_cap * 0.5), end_cap)]


def create_opensource_visual_remix(
    raw_video_path: Path,
    job_slug: str,
) -> Optional[Path]:
    """
    Cria remix visual 9:16 100% real (sem alucinação de dedos/objetos e custo zero):
    remove topo/base com marca d'água (@usuario / TikTok), corta a tela final (outro),
    detecta cenas via PySceneDetect e aplica polimento de cor sem áudio original.
    """
    if not raw_video_path.exists():
        return None

    renders_dir = MEDIA_DIR / "renders"
    renders_dir.mkdir(parents=True, exist_ok=True)
    out_mp4 = renders_dir / f"{job_slug}_os_base.mp4"

    segments = _detect_scene_segments(raw_video_path, max_segments=5)
    # Mantém a 1ª cena de abertura e embaralha levemente apenas a partir da 2ª cena se houver >= 3
    if len(segments) >= 3:
        ordered = [segments[0], segments[2], segments[1], *segments[3:]]
    else:
        ordered = segments

    tmp_parts: List[Path] = []
    try:
        for idx, (start_s, end_s) in enumerate(ordered):
            dur = max(1.2, min(3.4, end_s - start_s))
            part_path = renders_dir / f"{job_slug}_part_{idx}.mp4"
            # Crop leve (~14% topo, ~10% base) preservando 76% da resolução original + escala Lanczos e nitidez
            vf = (
                "crop=iw*0.90:ih*0.76:iw*0.05:ih*0.14,"
                "scale=1080:1920:flags=lanczos:force_original_aspect_ratio=increase,"
                "crop=1080:1920:(iw-1080)/2:(ih-1920)/2,"
                "unsharp=5:5:0.45:5:5:0.0,"
                "eq=contrast=1.04:saturation=1.06,"
                "fps=30,format=yuv420p"
            )
            proc = subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-ss",
                    f"{start_s:.2f}",
                    "-t",
                    f"{dur:.2f}",
                    "-i",
                    str(raw_video_path.resolve()),
                    "-an",
                    "-vf",
                    vf,
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-crf",
                    "14",
                    str(part_path.resolve()),
                ],
                capture_output=True,
                check=False,
            )
            if proc.returncode == 0 and part_path.exists() and part_path.stat().st_size > 2048:
                tmp_parts.append(part_path)

        if not tmp_parts:
            return None

        if len(tmp_parts) == 1:
            tmp_parts[0].replace(out_mp4)
            return out_mp4

        concat_txt = renders_dir / f"{job_slug}_concat.txt"
        concat_txt.write_text(
            "\n".join(f"file '{p.resolve().as_posix()}'" for p in tmp_parts),
            encoding="utf-8",
        )
        c_proc = subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                str(concat_txt.resolve()),
                "-c",
                "copy",
                str(out_mp4.resolve()),
            ],
            capture_output=True,
            check=False,
        )
        try:
            concat_txt.unlink()
        except Exception:
            pass
        if c_proc.returncode == 0 and out_mp4.exists():
            return out_mp4
    except Exception:
        return None
    finally:
        for p in tmp_parts:
            try:
                if p.exists():
                    p.unlink()
            except Exception:
                pass
    return None
