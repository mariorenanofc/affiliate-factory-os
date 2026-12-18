import asyncio
import base64
import io
import json
import math
import os
import re
import shutil
import subprocess
import uuid

_LOW_MEM_CLOUD = bool(os.environ.get("RENDER") or os.environ.get("LOW_MEM_RENDER"))
TARGET_W, TARGET_H = (720, 1280) if _LOW_MEM_CLOUD else (1080, 1920)
from collections import deque
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import edge_tts
import httpx
from PIL import Image, ImageDraw, ImageFilter, ImageFont

from app.database import MEDIA_DIR
from app.services.gemini_brain import (
    analyze_viral_reference_video,
    detect_product_niche_marketing,
    generate_ai_scene_backdrop,
    generate_omni_ai_video,
    generate_omni_remix_video,
)
from app.services.sound_fx_engine import build_openverse_librosa_audio_mix

REMOTION_STUDIO_DIR = Path(__file__).resolve().parents[3] / "remotion-studio"


async def download_or_synthesize_product_image(
    image_url: str,
    product_title: str,
    accent_hex: str = "#f97316",
) -> Image.Image:
    """
    Baixa a foto oficial do anúncio; caso não exista URL (ex: item recém-criado sem foto),
    gera um card de produto limpo em alta resolução para nunca quebrar o pipeline.
    """
    if image_url and image_url.startswith("/media/"):
        local_file = MEDIA_DIR / image_url.removeprefix("/media/")
        if local_file.exists():
            try:
                return Image.open(local_file).convert("RGBA")
            except Exception:
                pass

    if image_url and image_url.startswith("http"):
        try:
            async with httpx.AsyncClient(
                timeout=10.0,
                follow_redirects=True,
                headers={"User-Agent": "Mozilla/5.0"},
            ) as client:
                resp = await client.get(image_url)
                if resp.status_code == 200 and len(resp.content) > 500:
                    return Image.open(io.BytesIO(resp.content)).convert("RGBA")
        except Exception:
            pass

    # Card visual elegante de demonstração quando o usuário testa sem imagem externa
    img = Image.new("RGBA", (900, 900), (255, 255, 255, 0))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle((70, 70, 830, 830), radius=64, fill=(24, 28, 38, 255), outline=accent_hex, width=10)
    draw.rounded_rectangle((115, 115, 785, 510), radius=40, fill=(36, 42, 58, 255))

    # Ícone estilizado de sacola/produto
    draw.rounded_rectangle((340, 210, 560, 440), radius=32, fill=accent_hex)
    draw.arc((385, 150, 515, 270), start=180, end=0, fill=(255, 255, 255, 240), width=12)

    try:
        font_big = ImageFont.truetype("arialbd.ttf", 40)
        font_sub = ImageFont.truetype("arial.ttf", 28)
    except Exception:
        font_big = ImageFont.load_default()
        font_sub = ImageFont.load_default()

    words = product_title.split()
    lines: List[str] = []
    cur_line = ""
    for w in words[:12]:
        if len(cur_line) + len(w) + 1 <= 24:
            cur_line = f"{cur_line} {w}".strip()
        else:
            lines.append(cur_line)
            cur_line = w
    if cur_line:
        lines.append(cur_line)

    y_text = 555
    for ln in lines[:3]:
        draw.text((130, y_text), ln, fill=(255, 255, 255, 255), font=font_big)
        y_text += 54

    draw.text((130, 750), "FOTO ORIGINAL DO ANUNCIO", fill=(180, 192, 215, 255), font=font_sub)
    return img


def isolate_faithful_product_cutout(src_img: Image.Image, job_slug: str) -> Path:
    """
    Preserva 100% dos pixels reais do produto (anti 'Produto Irrelevante' na Shopee!):
    1. Tenta usar `rembg` (danielgatis/rembg) se estiver instalado no ambiente.
    2. Caso contrário, executa Flood-Fill de borda com tolerância adaptativa em Pillow
       para remover fundos brancos/uniformes de catálogo sem alterar nenhum botão ou cor do produto!
    """
    cutouts_dir = MEDIA_DIR / "cutouts"
    cutouts_dir.mkdir(parents=True, exist_ok=True)
    out_path = cutouts_dir / f"{job_slug}_cutout.png"

    # Tentativa 1: rembg open-source (se instalado opcionalmente pelo usuário)
    try:
        from rembg import remove  # type: ignore

        buf = io.BytesIO()
        src_img.save(buf, format="PNG")
        res_bytes = remove(buf.getvalue())
        cut_img = Image.open(io.BytesIO(res_bytes)).convert("RGBA")
        cut_img.save(out_path, format="PNG")
        return out_path
    except Exception:
        pass

    # Tentativa 2: Algoritmo leve CPU Flood-Fill de borda (preserva 100% do interior do produto!)
    rgba = src_img.convert("RGBA")
    rgba.thumbnail((900, 900), Image.Resampling.LANCZOS)
    w, h = rgba.size
    px = rgba.load()

    # Amostra os 4 cantos para detectar se é fundo típico de e-commerce (branco/cinza claro/uniforme)
    corners = [px[0, 0], px[w - 1, 0], px[0, h - 1], px[w - 1, h - 1]]
    # Se já possui transparência real nas bordas, apenas salva com sombra limpa
    if any(c[3] < 40 for c in corners):
        rgba.save(out_path, format="PNG")
        return out_path

    bg_r = sum(c[0] for c in corners) // 4
    bg_g = sum(c[1] for c in corners) // 4
    bg_b = sum(c[2] for c in corners) // 4

    # Verifica se os cantos são parecidos entre si (fundo uniforme de estúdio)
    corner_variance = max(
        abs(c[0] - bg_r) + abs(c[1] - bg_g) + abs(c[2] - bg_b) for c in corners
    )

    if corner_variance <= 65:
        visited = bytearray(w * h)
        q: deque[Tuple[int, int]] = deque()
        for x in range(w):
            q.append((x, 0))
            q.append((x, h - 1))
        for y in range(h):
            q.append((0, y))
            q.append((w - 1, y))

        tol = 46
        while q:
            cx, cy = q.popleft()
            idx = cy * w + cx
            if visited[idx]:
                continue
            visited[idx] = 1
            r, g, b, a = px[cx, cy]
            dist = abs(r - bg_r) + abs(g - bg_g) + abs(b - bg_b)
            if dist <= tol:
                px[cx, cy] = (r, g, b, 0)
                if cx > 0:
                    q.append((cx - 1, cy))
                if cx < w - 1:
                    q.append((cx + 1, cy))
                if cy > 0:
                    q.append((cx, cy - 1))
                if cy < h - 1:
                    q.append((cx, cy + 1))
    else:
        # Foto lifestyle completa: aplica moldura arredondada elegante mantendo 100% do produto real
        mask = Image.new("L", (w, h), 0)
        mdraw = ImageDraw.Draw(mask)
        mdraw.rounded_rectangle((0, 0, w, h), radius=48, fill=255)
        rgba.putalpha(mask)

    rgba.save(out_path, format="PNG")
    return out_path


def create_studio_vertical_scene(
    cutout_path: Path,
    visual_style: str,
    visual_prompt: str,
    job_slug: str,
    gemini_api_key: str = "",
    use_ai_scene: bool = False,
) -> Path:
    """
    Compõe o produto real recortado (100% fiel) sobre um cenário vertical 9:16 (1080x1920),
    adicionando iluminação ambiente (IC-Light style glow) e sombra de contato realista.
    """
    scenes_dir = MEDIA_DIR / "scenes"
    scenes_dir.mkdir(parents=True, exist_ok=True)
    scene_out = scenes_dir / f"{job_slug}_scene.png"

    bg: Optional[Image.Image] = None
    if use_ai_scene and gemini_api_key:
        ai_bg_path = scenes_dir / f"{job_slug}_ai_backdrop.png"
        generated = generate_ai_scene_backdrop(visual_prompt, ai_bg_path, gemini_api_key)
        if generated and generated.exists():
            bg = Image.open(generated).convert("RGBA").resize((1080, 1920), Image.Resampling.LANCZOS)

    if bg is None:
        # Gera cenário luminoso de estúdio comercial 9:16 (estilo anúncio profissional)
        bg = Image.new("RGBA", (1080, 1920), (250, 244, 238, 255))
        draw = ImageDraw.Draw(bg)
        if visual_style == "dark_desk_glow":
            top_c, bot_c, glow_c = (18, 24, 42), (10, 14, 26), (56, 189, 248)
            table_c = (24, 30, 50, 255)
        elif visual_style == "product_only_flatlay":
            top_c, bot_c, glow_c = (250, 243, 235), (229, 214, 198), (255, 224, 185)
            table_c = (240, 228, 216, 255)
        else:
            top_c, bot_c, glow_c = (253, 247, 241), (235, 219, 206), (251, 146, 60)
            table_c = (244, 232, 222, 255)

        for y in range(1920):
            t = y / 1919.0
            r = int(top_c[0] * (1 - t) + bot_c[0] * t)
            g = int(top_c[1] * (1 - t) + bot_c[1] * t)
            b = int(top_c[2] * (1 - t) + bot_c[2] * t)
            draw.line([(0, y), (1080, y)], fill=(r, g, b, 255))

        # Superfície de mesa/bancada de estúdio com horizonte suave
        draw.rectangle([(0, 1110), (1080, 1920)], fill=table_c)
        draw.line([(0, 1110), (1080, 1110)], fill=(255, 255, 255, 110), width=4)

        # Halo de luz suave atrás do produto
        glow = Image.new("RGBA", (1080, 1920), (0, 0, 0, 0))
        gdraw = ImageDraw.Draw(glow)
        gdraw.ellipse((140, 380, 940, 1220), fill=(glow_c[0], glow_c[1], glow_c[2], 70))
        gdraw.ellipse((200, 1080, 880, 1260), fill=(255, 255, 255, 85))
        glow = glow.filter(ImageFilter.GaussianBlur(radius=90))
        bg = Image.alpha_composite(bg, glow)

    # Carrega o recorte 100% fiel do produto e posiciona na Zona Nobre (acima das legendas Safe-Zone!)
    prod = Image.open(cutout_path).convert("RGBA")
    prod.thumbnail((780, 780), Image.Resampling.LANCZOS)
    pw, ph = prod.size
    px = (1080 - pw) // 2
    py = 390 + (780 - ph) // 2

    # Sombra realista de estúdio
    shadow = Image.new("RGBA", (1080, 1920), (0, 0, 0, 0))
    sdraw = ImageDraw.Draw(shadow)
    sdraw.ellipse((px + 50, py + ph - 35, px + pw - 50, py + ph + 45), fill=(0, 0, 0, 135))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=28))
    bg = Image.alpha_composite(bg, shadow)
    bg.alpha_composite(prod, dest=(px, py))

    bg.convert("RGB").save(scene_out, format="PNG", quality=95)
    return scene_out


async def synthesize_voice_and_captions(
    narration_script: str,
    voice_id: str,
    job_slug: str,
    voice_rate: str = "+10%",
) -> Tuple[Path, List[Dict[str, Any]], float]:
    """
    Usa `edge-tts` (Open-Source, custo zero, CPU leve) para sintetizar locução neural PT-BR
    e extrai timestamps precisos para legendas dinâmicas sincronizadas!
    """
    audio_dir = MEDIA_DIR / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)
    audio_path = audio_dir / f"{job_slug}.mp3"

    selected_voice = voice_id or "pt-BR-FranciscaNeural"
    safe_rate = voice_rate if voice_rate in ("+0%", "+6%", "+10%", "+15%") else "+10%"
    word_events: List[Dict[str, Any]] = []

    try:
        communicate = edge_tts.Communicate(narration_script, selected_voice, rate=safe_rate)
        with open(audio_path, "wb") as audio_file:
            async for chunk in communicate.stream():
                if chunk["type"] == "audio":
                    audio_file.write(chunk["data"])
                elif chunk["type"] == "WordBoundary":
                    start_s = chunk["offset"] / 10_000_000.0
                    dur_s = chunk["duration"] / 10_000_000.0
                    word_events.append(
                        {
                            "text": chunk["text"],
                            "start": round(start_s, 3),
                            "end": round(start_s + max(0.12, dur_s), 3),
                        }
                    )
    except Exception:
        # Fallback silencioso WAV via FFmpeg caso a máquina esteja momentaneamente sem internet
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "anullsrc=r=44100:cl=mono",
                "-t",
                "12",
                "-q:a",
                "9",
                str(audio_path),
            ],
            capture_output=True,
            check=False,
        )

    duration_sec = probe_audio_duration(audio_path)
    # Shopee Vídeo e ML Clips exigem mínimo absoluto de 10 segundos -> garantimos >= 11.5s!
    final_duration = max(11.5, round(duration_sec + 0.8, 2))

    # Agrupa palavras em blocos curtos de alta retenção (3 a 5 palavras por tela)
    captions = group_words_into_phrases(word_events, narration_script, duration_sec)
    return audio_path, captions, final_duration


def probe_audio_duration(audio_path: Path) -> float:
    try:
        res = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(audio_path),
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        val = float(res.stdout.strip())
        if val > 0.5:
            return val
    except Exception:
        pass
    return 11.5


def group_words_into_phrases(
    word_events: List[Dict[str, Any]],
    full_script: str,
    audio_duration: float,
) -> List[Dict[str, Any]]:
    phrases: List[Dict[str, Any]] = []
    if word_events:
        chunk: List[Dict[str, Any]] = []
        for ev in word_events:
            chunk.append(ev)
            if len(chunk) >= 4 or ev["text"].endswith((".", "!", "?", ",")):
                phrases.append(
                    {
                        "text": " ".join(w["text"] for w in chunk),
                        "start": chunk[0]["start"],
                        "end": chunk[-1]["end"],
                    }
                )
                chunk = []
        if chunk:
            phrases.append(
                {
                    "text": " ".join(w["text"] for w in chunk),
                    "start": chunk[0]["start"],
                    "end": chunk[-1]["end"],
                }
            )
        return phrases

    # Se o stream não emitiu WordBoundary (ex: SentenceBoundary ou versão nova do endpoint),
    # distribui proporcionalmente pelo número de caracteres sobre a duração real do áudio!
    words = [w for w in re.split(r"\s+", full_script.strip()) if w]
    groups = [" ".join(words[i : i + 4]) for i in range(0, len(words), 4)]
    total_chars = max(1, sum(len(g) for g in groups))
    cursor = 0.15
    usable = max(8.0, audio_duration - 0.3)
    for g in groups:
        seg_dur = usable * (len(g) / total_chars)
        phrases.append(
            {
                "text": g,
                "start": round(cursor, 2),
                "end": round(cursor + seg_dur, 2),
            }
        )
        cursor += seg_dur
    return phrases


def _format_ass_time(seconds: float) -> str:
    h = int(seconds // 3600)
    m = int((seconds % 3600) // 60)
    s = seconds % 60
    return f"{h}:{m:02d}:{s:05.2f}"


def write_safezone_ass_subtitles(
    captions: List[Dict[str, Any]],
    hook: str,
    ass_path: Path,
) -> None:
    """
    Gera legendas ASS milimetricamente posicionadas na SAFE ZONE (centro-inferior acima dos títulos
    e longe dos botões laterais de Curtir/Compartilhar da Shopee Vídeo e Mercado Livre Clips!).
    """
    header = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: SafeCaption,Arial,66,&H0000D4FF,&H00FFFFFF,&H00101010,&H90000000,-1,0,0,0,100,100,0,0,1,5,2,2,120,160,460,1
Style: TopHook,Arial,48,&H0000D4FF,&H00FFFFFF,&H00101010,&HA8000000,-1,0,0,0,100,100,0,0,3,4,0,8,120,120,265,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    lines = [header]
    clean_hook = hook.replace("{", "").replace("}", "").replace("\n", " ")[:68]
    if clean_hook:
        lines.append(f"Dialogue: 0,0:00:00.00,0:00:03.60,TopHook,,0,0,0,,{{\\fad(90,180)}}{clean_hook}")

    for cap in captions:
        txt = cap["text"].upper().replace("{", "").replace("}", "").replace("\n", " ")
        start_s = float(cap["start"])
        end_s = float(cap["end"])
        st = _format_ass_time(start_s)
        en = _format_ass_time(end_s)
        words = txt.split()
        total_cs = max(10, int(round((end_s - start_s) * 100)))
        pop_tag = r"{\fscx108\fscy108\t(0,110,\fscx100\fscy100)\fad(50,50)}"
        if len(words) >= 2:
            per_word_cs = max(5, total_cs // len(words))
            karaoke_txt = " ".join(f"{{\\kf{per_word_cs}}}{w}" for w in words)
            lines.append(f"Dialogue: 1,{st},{en},SafeCaption,,0,0,0,,{pop_tag}{karaoke_txt}")
        else:
            lines.append(f"Dialogue: 1,{st},{en},SafeCaption,,0,0,0,,{pop_tag}{txt}")

    ass_path.write_text("\n".join(lines), encoding="utf-8")


def _build_pro_audio_mix(
    voice_path: Path,
    duration_sec: float,
    job_slug: str,
    niche_label: str = "",
) -> Path:
    """
    Camada de Áudio Pro 100% livre de direitos autorais:
    combina Openverse (trilha livre) + Librosa (batidas) + SFX (pop/whoosh) mantendo a voz PT-BR em destaque.
    """
    res = build_openverse_librosa_audio_mix(
        voice_path=voice_path,
        duration_sec=duration_sec,
        job_slug=job_slug,
        niche_label=niche_label,
    )
    return Path(res["audio_path"])


def render_remotion_ad(
    product: Dict[str, Any],
    cutout_path: Path,
    audio_mix_path: Path,
    cut_times: List[float],
    captions: List[Dict[str, Any]],
    hook: str,
    duration_sec: float,
    job_slug: str,
) -> Optional[Path]:
    """
    Renderiza anúncio vertical 9:16 com Motion Design (Remotion + React Spring + Safe-Zone + batidas Librosa).
    Retorna None em caso de falha para acionar o fallback FFmpeg automaticamente.
    """
    if not (REMOTION_STUDIO_DIR / "node_modules").exists():
        return None

    renders_dir = MEDIA_DIR / "renders"
    renders_dir.mkdir(parents=True, exist_ok=True)
    out_mp4 = renders_dir / f"{job_slug}_remotion.mp4"
    props_json = renders_dir / f"{job_slug}_props.json"

    try:
        img_b64 = ""
        if cutout_path.exists():
            mime = "image/png" if cutout_path.suffix.lower() == ".png" else "image/jpeg"
            img_b64 = f"data:{mime};base64,{base64.b64encode(cutout_path.read_bytes()).decode('ascii')}"

        audio_b64 = ""
        if audio_mix_path.exists():
            audio_mime = "audio/mpeg" if audio_mix_path.suffix.lower() == ".mp3" else "audio/mp4"
            audio_b64 = f"data:{audio_mime};base64,{base64.b64encode(audio_mix_path.read_bytes()).decode('ascii')}"

        niche_info = detect_product_niche_marketing(
            str(product.get("title") or ""),
            str(product.get("category") or ""),
        )
        price_val = float(product.get("price") or 0)
        price_label = f"A partir de R$ {price_val:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".") if price_val > 0 else "Oferta Ativa na Shopee"

        props_payload = {
            "productTitle": str(product.get("title") or "Produto Destaque")[:90],
            "nicheLabel": niche_info.get("label", "Utilidades"),
            "hook": hook,
            "priceLabel": price_label,
            "ratingLabel": "5.0 ★ Validado",
            "ctaLabel": "Toca na sacolinha laranja 👇",
            "imageDataUrl": img_b64,
            "audioUrl": audio_b64,
            "captions": captions,
            "cutTimesSec": cut_times or [2.8, 5.6, 8.4],
            "durationSec": round(float(duration_sec), 2),
            "accentColor": "#f97316",
        }
        props_json.write_text(json.dumps(props_payload, ensure_ascii=False), encoding="utf-8")

        remotion_bin = REMOTION_STUDIO_DIR / "node_modules" / ".bin" / "remotion.cmd"
        bundle_dir = REMOTION_STUDIO_DIR / "build"
        entry_target = str(bundle_dir.resolve()) if (bundle_dir / "index.html").exists() else "src/index.ts"
        cmd = [
            str(remotion_bin) if remotion_bin.exists() else "npx",
            *([] if remotion_bin.exists() else ["remotion"]),
            "render",
            entry_target,
            "ProductAd",
            str(out_mp4.resolve()),
            f"--props={props_json.resolve()}",
            "--concurrency=4",
            "--x264-preset=veryfast",
            "--crf=20",
            "--log=error",
        ]
        proc = subprocess.run(
            cmd,
            cwd=str(REMOTION_STUDIO_DIR),
            capture_output=True,
            text=True,
            timeout=240,
            check=False,
        )
        if proc.returncode == 0 and out_mp4.exists() and out_mp4.stat().st_size > 16384:
            return out_mp4
    except Exception:
        pass
    finally:
        try:
            if props_json.exists():
                props_json.unlink()
        except Exception:
            pass
    return None


def _extract_best_video_frame(video_mp4: Path, out_png: Path) -> Optional[Path]:
    """
    Extrai um frame real fotorrealista do vídeo gerado (em t=1.5s ou t=0.2s) para usar
    como base da Capa Oficial, evitando fotos quadradas coladas em fundo liso.
    """
    if not video_mp4.exists():
        return None
    out_png.parent.mkdir(parents=True, exist_ok=True)
    for seek_ts in ("1.5", "0.2"):
        res = subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-ss",
                seek_ts,
                "-i",
                str(video_mp4.resolve()),
                "-vframes",
                "1",
                "-vf",
                "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920",
                str(out_png.resolve()),
            ],
            capture_output=True,
            check=False,
        )
        if res.returncode == 0 and out_png.exists() and out_png.stat().st_size > 10_000:
            return out_png
    return None


def generate_publish_cover_image(scene_path: Path, hook: str, job_slug: str) -> Path:
    """
    Gera a Capa Oficial 1080x1920 (PNG) com o produto centralizado na área visível 3:4 do grid
    da Shopee e o gancho em 2 linhas dentro da zona segura (y=275), evitando cortes nas bordas.
    """
    import textwrap
    from PIL import ImageDraw, ImageFont

    covers_dir = MEDIA_DIR / "covers"
    covers_dir.mkdir(parents=True, exist_ok=True)
    cover_path = covers_dir / f"{job_slug}_cover.png"

    base = Image.open(scene_path).convert("RGBA").resize((1080, 1920), Image.Resampling.LANCZOS)
    overlay = Image.new("RGBA", (1080, 1920), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)

    clean_hook = (hook or "Achadinho incrível para o seu dia a dia!").strip()
    wrapped = textwrap.wrap(clean_hook[:76], width=28)[:2]

    font = None
    for font_candidate in (
        "C:/Windows/Fonts/arialbd.ttf",
        "C:/Windows/Fonts/segoeuib.ttf",
        "C:/Windows/Fonts/arial.ttf",
    ):
        try:
            font = ImageFont.truetype(font_candidate, 52)
            break
        except Exception:
            continue
    if font is None:
        font = ImageFont.load_default()

    box_top = 275
    box_h = 80 + len(wrapped) * 66
    draw.rounded_rectangle(
        [(80, box_top), (1000, box_top + box_h)],
        radius=28,
        fill=(15, 23, 42, 215),
        outline=(249, 115, 22, 235),
        width=4,
    )
    y_cursor = box_top + 34
    for line in wrapped:
        bbox = draw.textbbox((0, 0), line, font=font)
        tw = bbox[2] - bbox[0]
        draw.text(((1080 - tw) // 2, y_cursor), line, font=font, fill=(255, 255, 255, 255))
        y_cursor += 66

    composed = Image.alpha_composite(base, overlay).convert("RGB")
    composed.save(cover_path, format="PNG")
    return cover_path


def _prepend_cover_frame(video_mp4: Path, cover_png: Path) -> Path:
    """
    Insere a capa gerada nos primeiros 2 frames (~0.07s a 30fps) do MP4 final.
    Isso faz com que Shopee Vídeo, TikTok e Reels capturem automaticamente a Capa no Frame 0
    sem precisar ajustar manualmente na galeria, mantendo compatibilidade H.264 Main Level 4.0.
    """
    if not video_mp4.exists() or not cover_png.exists():
        return video_mp4

    tmp_out = video_mp4.with_name(f"{video_mp4.stem}_c0.mp4")
    cmd = [
        "ffmpeg",
        "-y",
        "-loop",
        "1",
        "-t",
        "0.07",
        "-i",
        str(cover_png.resolve()),
        "-f",
        "lavfi",
        "-t",
        "0.07",
        "-i",
        "anullsrc=channel_layout=stereo:sample_rate=44100",
        "-i",
        str(video_mp4.resolve()),
        "-filter_complex",
        f"[0:v]scale={TARGET_W}:{TARGET_H},fps=30,format=yuv420p,setsar=1[cv];"
        f"[2:v]scale={TARGET_W}:{TARGET_H},fps=30,format=yuv420p,setsar=1[mv];"
        "[cv][1:a][mv][2:a]concat=n=2:v=1:a=1[outv][outa]",
        "-map",
        "[outv]",
        "-map",
        "[outa]",
        "-threads",
        "1",
        "-r",
        "30",
        "-c:v",
        "libx264",
        "-profile:v",
        "main",
        "-level",
        "4.0",
        "-pix_fmt",
        "yuv420p",
        "-preset",
        "ultrafast",
        "-crf",
        "26",
        "-maxrate",
        "2000k",
        "-bufsize",
        "2000k",
        "-c:a",
        "aac",
        "-ar",
        "44100",
        "-ac",
        "2",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        str(tmp_out.resolve()),
    ]
    res = subprocess.run(cmd, capture_output=True, check=False)
    if res.returncode == 0 and tmp_out.exists() and tmp_out.stat().st_size > 10_000:
        tmp_out.replace(video_mp4)
    elif tmp_out.exists():
        tmp_out.unlink(missing_ok=True)
    return video_mp4


def render_vertical_mp4_ffmpeg(
    scene_path: Path,
    audio_path: Path,
    captions: List[Dict[str, Any]],
    hook: str,
    duration_sec: float,
    job_slug: str,
) -> Path:
    """
    Renderiza o MP4 final (1080x1920, 30fps, H.264 + AAC, >= 11.5s, Zero Marca D'Água)
    com movimento suave de câmera (Ken Burns dinâmico) + legendas Safe-Zone em poucos segundos na CPU!
    """
    renders_dir = MEDIA_DIR / "renders"
    renders_dir.mkdir(parents=True, exist_ok=True)
    out_mp4 = renders_dir / f"{job_slug}.mp4"
    ass_path = renders_dir / f"{job_slug}.ass"

    write_safezone_ass_subtitles(captions, hook, ass_path)
    pro_audio_3shot = _build_pro_audio_mix(audio_path, duration_sec, job_slug)

    fps = 30
    total_frames = int(math.ceil(duration_sec * fps))

    # No Windows, o filtro `ass=` do FFmpeg exige barras normais e dois-pontos escapados
    ass_escaped = str(ass_path.resolve()).replace("\\", "/").replace(":", "\\:")

    # 5 cortes dinâmicos de câmera (~2.3s a 2.8s por cena) com coreografia variada por job_slug
    f1 = max(15, int(total_frames * 0.18))
    f2 = max(f1 + 15, int(total_frames * 0.38))
    f3 = max(f2 + 15, int(total_frames * 0.60))
    f4 = max(f3 + 15, int(total_frames * 0.82))
    choreo_idx = sum(ord(c) for c in job_slug) % 3

    if choreo_idx == 0:
        # Punch zoom -> pan esquerda-direita -> close superior -> zoom-out revelação -> pulso CTA
        z_expr = (
            f"if(lt(on,{f1}),1.04+0.18*(on/{f1}),"
            f"if(lt(on,{f2}),1.26,"
            f"if(lt(on,{f3}),1.18+0.12*((on-{f2})/max(1,{f3}-{f2})),"
            f"if(lt(on,{f4}),max(1.04,1.24-0.18*((on-{f3})/max(1,{f4}-{f3}))),"
            f"1.04+0.10*((on-{f4})/max(1,{total_frames}-{f4}))))))"
        )
        x_expr = (
            f"if(lt(on,{f1}),iw/2-(iw/zoom/2),"
            f"if(lt(on,{f2}),(iw-iw/zoom)*(0.20+0.60*((on-{f1})/max(1,{f2}-{f1}))),"
            f"if(lt(on,{f3}),(iw-iw/zoom)*(0.75-0.45*((on-{f2})/max(1,{f3}-{f2}))),"
            f"iw/2-(iw/zoom/2))))"
        )
        y_expr = (
            f"if(lt(on,{f2}),ih/2-(ih/zoom/2),"
            f"if(lt(on,{f3}),(ih-ih/zoom)*0.34,"
            f"if(lt(on,{f4}),(ih-ih/zoom)*0.56,"
            f"ih/2-(ih/zoom/2))))"
        )
    elif choreo_idx == 1:
        # Abertura ampla -> close rápido -> sweep diagonal -> destaque central -> pull-back
        z_expr = (
            f"if(lt(on,{f1}),1.22-0.14*(on/{f1}),"
            f"if(lt(on,{f2}),1.12+0.18*((on-{f1})/max(1,{f2}-{f1})),"
            f"if(lt(on,{f3}),1.28,"
            f"if(lt(on,{f4}),1.08+0.14*((on-{f3})/max(1,{f4}-{f3})),"
            f"max(1.02,1.18-0.14*((on-{f4})/max(1,{total_frames}-{f4})))))))"
        )
        x_expr = (
            f"if(lt(on,{f2}),iw/2-(iw/zoom/2),"
            f"if(lt(on,{f3}),(iw-iw/zoom)*(0.80-0.60*((on-{f2})/max(1,{f3}-{f2}))),"
            f"iw/2-(iw/zoom/2)))"
        )
        y_expr = (
            f"if(lt(on,{f1}),(ih-ih/zoom)*0.35,"
            f"if(lt(on,{f3}),(ih-ih/zoom)*(0.35+0.30*((on-{f1})/max(1,{f3}-{f1}))),"
            f"ih/2-(ih/zoom/2)))"
        )
    else:
        # Ritmo alternado close/aberto em todos os cortes para maior retenção
        z_expr = (
            f"if(lt(on,{f1}),1.02+0.20*(on/{f1}),"
            f"if(lt(on,{f2}),1.10,"
            f"if(lt(on,{f3}),1.25-0.12*((on-{f2})/max(1,{f3}-{f2})),"
            f"if(lt(on,{f4}),1.30,"
            f"max(1.03,1.18-0.14*((on-{f4})/max(1,{total_frames}-{f4})))))))"
        )
        x_expr = (
            f"if(lt(on,{f2}),(iw-iw/zoom)*(0.35+0.30*(on/max(1,{f2}))),"
            f"if(lt(on,{f4}),(iw-iw/zoom)*(0.65-0.35*((on-{f2})/max(1,{f4}-{f2}))),"
            f"iw/2-(iw/zoom/2)))"
        )
        y_expr = (
            f"if(lt(on,{f3}),(ih-ih/zoom)*0.42,"
            f"if(lt(on,{f4}),(ih-ih/zoom)*0.58,"
            f"ih/2-(ih/zoom/2)))"
        )

    vf_chain = (
        f"scale=1220:2168,"
        f"zoompan=z='{z_expr}':x='{x_expr}':y='{y_expr}':d={total_frames}:s={TARGET_W}x{TARGET_H}:fps={fps},"
        f"eq=contrast=1.06:saturation=1.12,"
        f"drawbox=x=0:y=0:w='iw*min(1,t/{duration_sec:.2f})':h=12:color=#f97316:t=fill,"
        f"ass='{ass_escaped}',"
        f"format=yuv420p"
    )

    cmd = [
        "ffmpeg",
        "-y",
        "-loop",
        "1",
        "-i",
        str(scene_path.resolve()),
        "-i",
        str(pro_audio_3shot.resolve()),
        "-vf",
        vf_chain,
        "-t",
        f"{duration_sec:.2f}",
        "-threads",
        "1",
        "-r",
        "30",
        "-c:v",
        "libx264",
        "-profile:v",
        "main",
        "-level",
        "4.0",
        "-pix_fmt",
        "yuv420p",
        "-preset",
        "ultrafast",
        "-crf",
        "26",
        "-maxrate",
        "2000k",
        "-bufsize",
        "2000k",
        "-c:a",
        "aac",
        "-ar",
        "44100",
        "-ac",
        "2",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        str(out_mp4.resolve()),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0 or not out_mp4.exists():
        # Fallback ultra-seguro sem filtro ASS caso caminho contenha caracteres especiais
        fallback_vf = (
            f"scale=900:1600,"
            f"zoompan=z='min(zoom+0.00045,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={total_frames}:s={TARGET_W}x{TARGET_H}:fps={fps},"
            f"format=yuv420p"
        )
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-loop",
                "1",
                "-i",
                str(scene_path.resolve()),
                "-i",
                str(audio_path.resolve()),
                "-vf",
                fallback_vf,
                "-threads",
                "1",
                "-t",
                f"{duration_sec:.2f}",
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-c:a",
                "aac",
                str(out_mp4.resolve()),
            ],
            capture_output=True,
            check=False,
        )
    return out_mp4


def stitch_clips_sequence(clip_paths: List[Path], job_slug: str) -> Path:
    """
    Normaliza e costura 2+ clipes (ex.: Google Flow, YouTube Create, CapCut) em sequência 9:16 (1080x1920, 30fps)
    sem áudio, pronto para receber a narração neural PT-BR e legendas.
    """
    if len(clip_paths) == 1:
        return clip_paths[0]
    uploads_dir = MEDIA_DIR / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    stitched_out = uploads_dir / f"stitched_{job_slug}.mp4"

    cmd: List[str] = ["ffmpeg", "-y"]
    filter_parts: List[str] = []
    concat_inputs: List[str] = []
    for idx, cp in enumerate(clip_paths):
        cmd.extend(["-i", str(cp.resolve())])
        filter_parts.append(
            f"[{idx}:v]scale={TARGET_W}:{TARGET_H}:force_original_aspect_ratio=increase,"
            f"crop={TARGET_W}:{TARGET_H},fps=30,setsar=1,format=yuv420p[v{idx}]"
        )
        concat_inputs.append(f"[v{idx}]")

    filter_complex = ";".join(filter_parts) + f";{''.join(concat_inputs)}concat=n={len(clip_paths)}:v=1:a=0[vout]"
    cmd.extend([
        "-filter_complex", filter_complex,
        "-map", "[vout]",
        "-threads", "1",
        "-c:v", "libx264",
        "-preset", "ultrafast",
        "-crf", "23",
        "-maxrate", "2000k",
        "-bufsize", "2000k",
        "-pix_fmt", "yuv420p",
        str(stitched_out.resolve()),
    ])
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode == 0 and stitched_out.exists():
        return stitched_out
    return clip_paths[0]


def compose_base_video_with_narration(
    base_video_path: Path,
    audio_path: Path,
    captions: List[Dict[str, Any]],
    hook: str,
    duration_sec: float,
    job_slug: str,
    product_badge_path: Optional[Path] = None,
) -> Path:
    """
    Fluxo Híbrido (Google Flow / YouTube Create / CapCut):
    Recebe um clipe de vídeo real em movimento enviado pelo usuário, ajusta para 1080x1920 (9:16),
    repete suavemente se for mais curto que a locução, substitui o áudio pela nossa voz neural PT-BR
    e grava o gancho + legendas dinâmicas na Safe-Zone.
    """
    renders_dir = MEDIA_DIR / "renders"
    renders_dir.mkdir(parents=True, exist_ok=True)
    out_mp4 = renders_dir / f"{job_slug}_flow.mp4"
    ass_path = renders_dir / f"{job_slug}_flow.ass"

    write_safezone_ass_subtitles(captions, hook, ass_path)
    pro_audio_flow = _build_pro_audio_mix(audio_path, duration_sec, f"{job_slug}_flow")
    ass_escaped = str(ass_path.resolve()).replace("\\", "/").replace(":", "\\:")

    vf_chain = (
        f"scale={TARGET_W}:{TARGET_H}:force_original_aspect_ratio=increase,"
        f"crop={TARGET_W}:{TARGET_H},"
        "fps=30,"
        f"drawbox=x=0:y=0:w='iw*min(1,t/{duration_sec:.2f})':h=8:color=#f97316:t=fill,"
        f"ass='{ass_escaped}',"
        "format=yuv420p"
    )

    if product_badge_path and product_badge_path.exists():
        badge_sz = 150 if _LOW_MEM_CLOUD else 220
        badge_pad = badge_sz + 14
        badge_y = 970 if _LOW_MEM_CLOUD else 1460
        badge_x = 28 if _LOW_MEM_CLOUD else 44
        filter_complex = (
            f"[0:v]scale={TARGET_W}:{TARGET_H}:force_original_aspect_ratio=increase,"
            f"crop={TARGET_W}:{TARGET_H},fps=30[base];"
            f"[2:v]scale={badge_sz}:{badge_sz}:force_original_aspect_ratio=decrease,"
            f"pad={badge_pad}:{badge_pad}:(ow-iw)/2:(oh-ih)/2:color=white@0.95[badge];"
            f"[base][badge]overlay={badge_x}:{badge_y}[withbadge];"
            f"[withbadge]drawbox=x=0:y=0:w='iw*min(1,t/{duration_sec:.2f})':h=8:color=#f97316:t=fill,"
            f"ass='{ass_escaped}',format=yuv420p[vout]"
        )
        cmd = [
            "ffmpeg",
            "-y",
            "-stream_loop",
            "-1",
            "-i",
            str(base_video_path.resolve()),
            "-i",
            str(pro_audio_flow.resolve()),
            "-i",
            str(product_badge_path.resolve()),
            "-filter_complex",
            filter_complex,
            "-map",
            "[vout]",
            "-map",
            "1:a:0",
            "-threads",
            "1",
            "-t",
            f"{duration_sec:.2f}",
            "-r",
            "30",
            "-c:v",
            "libx264",
            "-profile:v",
            "main",
            "-level",
            "4.0",
            "-pix_fmt",
            "yuv420p",
            "-preset",
            "ultrafast",
            "-crf",
            "23",
            "-maxrate",
            "2000k",
            "-bufsize",
            "2000k",
            "-c:a",
            "aac",
            "-ar",
            "44100",
            "-ac",
            "2",
            "-b:a",
            "128k",
            "-movflags",
            "+faststart",
            str(out_mp4.resolve()),
        ]
    else:
        cmd = [
            "ffmpeg",
            "-y",
            "-stream_loop",
            "-1",
            "-i",
            str(base_video_path.resolve()),
            "-i",
            str(pro_audio_flow.resolve()),
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-vf",
            vf_chain,
            "-threads",
            "1",
            "-t",
            f"{duration_sec:.2f}",
            "-r",
            "30",
            "-c:v",
            "libx264",
            "-profile:v",
            "main",
            "-level",
            "4.0",
            "-pix_fmt",
            "yuv420p",
            "-preset",
            "ultrafast",
            "-crf",
            "23",
            "-maxrate",
            "2000k",
            "-bufsize",
            "2000k",
            "-c:a",
            "aac",
            "-ar",
            "44100",
            "-ac",
            "2",
            "-b:a",
            "128k",
            "-movflags",
            "+faststart",
            str(out_mp4.resolve()),
        ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0 or not out_mp4.exists():
        fallback_vf = (
            "scale=1080:1920:force_original_aspect_ratio=increase,"
            "crop=1080:1920,fps=30,format=yuv420p"
        )
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-stream_loop",
                "-1",
                "-i",
                str(base_video_path.resolve()),
                "-i",
                str(audio_path.resolve()),
                "-map",
                "0:v:0",
                "-map",
                "1:a:0",
                "-vf",
                fallback_vf,
                "-t",
                f"{duration_sec:.2f}",
                "-c:v",
                "libx264",
                "-preset",
                "fast",
                "-c:a",
                "aac",
                str(out_mp4.resolve()),
            ],
            capture_output=True,
            check=False,
        )
    return out_mp4


async def run_full_media_pipeline(
    product: Dict[str, Any],
    copy_data: Dict[str, Any],
    voice_id: str,
    gemini_api_key: str = "",
    use_ai_scene: bool = False,
    render_video: bool = True,
    voice_rate: str = "+10%",
) -> Dict[str, Any]:
    job_slug = f"prod_{product['id']}_{uuid.uuid4().hex[:6]}"

    # 1. Obtém imagem real e isola recorte 100% fiel
    raw_img = await download_or_synthesize_product_image(
        image_url=product.get("image_url", ""),
        product_title=product["title"],
    )
    cutout_path = isolate_faithful_product_cutout(raw_img, job_slug)

    # 2. Compõe cena vertical 9:16
    scene_path = create_studio_vertical_scene(
        cutout_path=cutout_path,
        visual_style=product.get("visual_style", "studio_lifestyle"),
        visual_prompt=copy_data.get("visual_prompt", ""),
        job_slug=job_slug,
        gemini_api_key=gemini_api_key,
        use_ai_scene=use_ai_scene,
    )

    # 3. Gera voz neural PT-BR (`edge-tts`) + legendas sincronizadas
    audio_path, captions, duration_sec = await synthesize_voice_and_captions(
        narration_script=copy_data["narration_script"],
        voice_id=voice_id,
        job_slug=job_slug,
        voice_rate=voice_rate,
    )

    # 4. Renderiza MP4 vertical (1080x1920, >= 11.5s, Safe Zone)
    video_rel = ""
    render_engine_used = "ffmpeg_3shot_studio"
    cover_source = scene_path
    if render_video:
        mp4_path: Optional[Path] = None
        if use_ai_scene and gemini_api_key:
            ai_raw_mp4 = MEDIA_DIR / "renders" / f"{job_slug}_omni_raw.mp4"
            omni_clip = await asyncio.to_thread(
                generate_omni_ai_video,
                cutout_path,
                copy_data.get("visual_prompt", ""),
                ai_raw_mp4,
                gemini_api_key,
                "10s",
            )
            if omni_clip and omni_clip.exists():
                extracted = await asyncio.to_thread(
                    _extract_best_video_frame,
                    omni_clip,
                    MEDIA_DIR / "covers" / f"{job_slug}_frame.png",
                )
                if extracted:
                    cover_source = extracted
                mp4_path = await asyncio.to_thread(
                    compose_base_video_with_narration,
                    omni_clip,
                    audio_path,
                    captions,
                    copy_data["hook"],
                    duration_sec,
                    job_slug,
                    cutout_path,
                )
                render_engine_used = "gemini_omni_1.2_flash"

        if mp4_path is None or not mp4_path.exists():
            niche_info = detect_product_niche_marketing(
                str(product.get("title") or ""),
                str(product.get("category") or ""),
            )
            audio_res = await asyncio.to_thread(
                build_openverse_librosa_audio_mix,
                audio_path,
                duration_sec,
                job_slug,
                niche_info.get("label", ""),
            )
            remotion_mp4 = await asyncio.to_thread(
                render_remotion_ad,
                product,
                cutout_path,
                Path(audio_res["audio_path"]),
                audio_res.get("cut_times") or [2.8, 5.6, 8.4],
                captions,
                copy_data["hook"],
                duration_sec,
                job_slug,
            )
            if remotion_mp4 and remotion_mp4.exists():
                mp4_path = remotion_mp4
                render_engine_used = "remotion_motion_openverse"
            else:
                mp4_path = await asyncio.to_thread(
                    render_vertical_mp4_ffmpeg,
                    scene_path,
                    audio_path,
                    captions,
                    copy_data["hook"],
                    duration_sec,
                    job_slug,
                )

        cover_path = generate_publish_cover_image(cover_source, copy_data["hook"], job_slug)
        if mp4_path.exists():
            mp4_path = await asyncio.to_thread(_prepend_cover_frame, mp4_path, cover_path)
            video_rel = f"/media/renders/{mp4_path.name}"
    else:
        cover_path = generate_publish_cover_image(cover_source, copy_data["hook"], job_slug)

    return {
        "cutout_url": f"/media/cutouts/{cutout_path.name}",
        "scene_url": f"/media/scenes/{scene_path.name}",
        "cover_url": f"/media/covers/{cover_path.name}",
        "audio_url": f"/media/audio/{audio_path.name}",
        "video_url": video_rel,
        "captions": captions,
        "duration_sec": duration_sec,
        "render_engine": render_engine_used,
    }


async def download_viral_video_from_url(video_url: str, dest_path: Path) -> Path:
    """
    Baixa automaticamente um vídeo viral a partir de um link (Instagram, TikTok, YouTube Shorts,
    link direto .mp4 ou página com og:video) usando yt-dlp + fallback HTTPX.
    """
    import ipaddress
    import re
    from urllib.parse import urlparse

    clean_url = (video_url or "").strip()
    parsed = urlparse(clean_url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Link inválido. Cole uma URL começando com http:// ou https://.")

    host = (parsed.hostname or "").lower()
    if host in ("localhost", "127.0.0.1", "0.0.0.0", "::1"):
        raise ValueError("URL local não permitida.")
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local:
            raise ValueError("Endereço privado não permitido.")
    except ValueError as ip_err:
        if "não permitido" in str(ip_err):
            raise

    dest_path.parent.mkdir(parents=True, exist_ok=True)

    def _try_ytdlp() -> Optional[Path]:
        try:
            import yt_dlp  # type: ignore

            out_tpl = str(dest_path.with_suffix(".%(ext)s"))
            ydl_opts: Dict[str, Any] = {
                "format": "best[ext=mp4][height<=1080]/best[ext=mp4]/best",
                "outtmpl": out_tpl,
                "noplaylist": True,
                "quiet": True,
                "no_warnings": True,
                "max_filesize": 60 * 1024 * 1024,
                "socket_timeout": 20,
            }
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                ydl.download([clean_url])
            if dest_path.exists() and dest_path.stat().st_size > 1024:
                return dest_path
            for candidate in dest_path.parent.glob(f"{dest_path.stem}.*"):
                if candidate.is_file() and candidate.stat().st_size > 1024:
                    return candidate
        except Exception:
            return None
        return None

    downloaded = await asyncio.to_thread(_try_ytdlp)
    if downloaded and downloaded.exists():
        return downloaded

    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Linux; Android 13; moto g54 5G) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36"
        )
    }
    async with httpx.AsyncClient(follow_redirects=True, timeout=25.0, headers=headers) as client:
        resp = await client.get(clean_url)
        if resp.status_code >= 400:
            raise ValueError(f"O site retornou erro {resp.status_code} ao acessar o link.")
        ctype = (resp.headers.get("content-type") or "").lower()
        if "video/" in ctype or "application/octet-stream" in ctype or clean_url.lower().split("?")[0].endswith(".mp4"):
            if 1024 <= len(resp.content) <= 60 * 1024 * 1024:
                dest_path.write_bytes(resp.content)
                return dest_path
        if "text/html" in ctype or b"<meta" in resp.content[:8192].lower():
            html = resp.text
            patterns = [
                r'<meta[^>]+property=["\']og:video(?::url|:secure_url)?["\'][^>]+content=["\']([^"\']+)["\']',
                r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:video(?::url|:secure_url)?["\']',
                r'"(?:video_url|playAddr|downloadAddr|url)"\s*:\s*"(https?:[^"\\]+?\.mp4[^"\\]*)"',
                r'<video[^>]+src=["\'](https?://[^"\']+)["\']',
            ]
            for pat in patterns:
                m = re.search(pat, html, re.IGNORECASE)
                if m:
                    media_link = m.group(1).replace("\\u002F", "/").replace("\\/", "/").replace("&amp;", "&")
                    vresp = await client.get(media_link)
                    if vresp.status_code < 400 and 1024 <= len(vresp.content) <= 60 * 1024 * 1024:
                        dest_path.write_bytes(vresp.content)
                        return dest_path

    raise ValueError(
        "Não consegui extrair o vídeo direto desse link (alguns links exigem login ou bloqueiam robôs). "
        "Tente outro link ou envie o arquivo .mp4 do seu computador."
    )


def prepare_viral_reference_clip(raw_video_path: Path, job_slug: str) -> Path:
    """
    Otimiza o vídeo viral de referência para a API: extrai os primeiros 6 segundos
    em 540x960 sem áudio (~1 MB) para upload rápido e geração guiada fiel no Omni 1.2 Flash.
    """
    uploads_dir = MEDIA_DIR / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    ref_out = uploads_dir / f"{job_slug}_viral_ref.mp4"
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(raw_video_path.resolve()),
            "-t",
            "6",
            "-an",
            "-vf",
            "scale=540:960:force_original_aspect_ratio=increase,crop=540:960,fps=24",
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-crf",
            "26",
            "-pix_fmt",
            "yuv420p",
            str(ref_out.resolve()),
        ],
        capture_output=True,
        check=False,
    )
    return ref_out if ref_out.exists() else raw_video_path


async def run_viral_remix_pipeline(
    product: Dict[str, Any],
    raw_viral_video_path: Path,
    voice_id: str,
    dm_keyword: str = "QUERO",
    gemini_api_key: str = "",
    on_progress: Optional[Any] = None,
) -> Dict[str, Any]:
    def _report(step: int, total: int, label: str) -> None:
        if on_progress:
            try:
                on_progress(step, total, label)
            except Exception:
                pass

    job_slug = f"remix_{product['id']}_{uuid.uuid4().hex[:6]}"

    # 1. Prepara a foto oficial do produto (100% fiel) + cena base
    _report(1, 5, "1/5 Preparando foto fiel do produto...")
    raw_img = await download_or_synthesize_product_image(
        image_url=product.get("image_url", ""),
        product_title=product["title"],
    )
    cutout_path = isolate_faithful_product_cutout(raw_img, job_slug)
    scene_path = create_studio_vertical_scene(
        cutout_path=cutout_path,
        visual_style=product.get("visual_style", "studio_lifestyle"),
        visual_prompt="",
        job_slug=job_slug,
        gemini_api_key="",
        use_ai_scene=False,
    )

    # 2. Prepara o clipe curto de referência (6s) sem áudio
    _report(2, 5, "2/5 Analisando ritmo e gancho do vídeo viral (IA)...")
    ref_clip = await asyncio.to_thread(prepare_viral_reference_clip, raw_viral_video_path, job_slug)

    # 3. Analisa o vídeo viral: tenta primeiro Open Source (faster-whisper + Ollama gemma4 = 0 tokens!)
    from app.services.open_remix_engine import (
        create_opensource_visual_remix,
        rewrite_viral_script_with_ollama,
        transcribe_reference_audio,
    )

    transcript = await asyncio.to_thread(transcribe_reference_audio, raw_viral_video_path, job_slug)
    copy_data = await asyncio.to_thread(
        rewrite_viral_script_with_ollama,
        transcript,
        product["title"],
        product.get("category", "Geral"),
        product.get("affiliate_url", ""),
    )
    if not copy_data:
        copy_data = await asyncio.to_thread(
            analyze_viral_reference_video,
            ref_clip,
            product["title"],
            product.get("category", "Geral"),
            product.get("visual_style", "studio_lifestyle"),
            dm_keyword,
            product.get("affiliate_url", ""),
            gemini_api_key,
        )

    # 4. Gera nova voz neural PT-BR (`edge-tts`) + timestamps
    _report(3, 5, "3/5 Gerando narração PT-BR e legendas Safe Zone...")
    audio_path, captions, duration_sec = await synthesize_voice_and_captions(
        narration_script=copy_data["narration_script"],
        voice_id=voice_id,
        job_slug=job_slug,
    )

    # 5. Gera vídeo inédito no `gemini-omni-1.2-flash` usando foto do produto + vídeo viral de referência
    mp4_path: Optional[Path] = None
    render_engine_used = "ffmpeg_3shot_studio"
    cover_source = scene_path
    if gemini_api_key:
        _report(4, 5, "4/5 Recriando nova cena 9:16 com Gemini Omni...")
        ai_raw_mp4 = MEDIA_DIR / "renders" / f"{job_slug}_omni_remix_raw.mp4"
        omni_clip = await asyncio.to_thread(
            generate_omni_remix_video,
            cutout_path,
            ref_clip,
            copy_data.get("visual_prompt", ""),
            ai_raw_mp4,
            gemini_api_key,
            "10s",
        )
        if omni_clip is None or not omni_clip.exists():
            _report(4, 5, "4/5 Gerando cena lifestyle 9:16 com Gemini Omni...")
            omni_clip = await asyncio.to_thread(
                generate_omni_ai_video,
                cutout_path,
                copy_data.get("visual_prompt", ""),
                ai_raw_mp4,
                gemini_api_key,
                "10s",
            )
        if omni_clip and omni_clip.exists():
            extracted = await asyncio.to_thread(
                _extract_best_video_frame,
                omni_clip,
                MEDIA_DIR / "covers" / f"{job_slug}_frame.png",
            )
            if extracted:
                cover_source = extracted
            _report(5, 5, "5/5 Finalizando MP4 com áudio e legendas...")
            mp4_path = await asyncio.to_thread(
                compose_base_video_with_narration,
                omni_clip,
                audio_path,
                captions,
                copy_data["hook"],
                duration_sec,
                job_slug,
                cutout_path,
            )
            render_engine_used = "omni_viral_remix"

    if mp4_path is None or not mp4_path.exists():
        _report(4, 5, "4/5 Montando remix multi-corte Open Source (PySceneDetect + FFmpeg)...")
        os_base = await asyncio.to_thread(
            create_opensource_visual_remix,
            raw_viral_video_path,
            job_slug,
        )
        if os_base and os_base.exists():
            extracted = await asyncio.to_thread(
                _extract_best_video_frame,
                os_base,
                MEDIA_DIR / "covers" / f"{job_slug}_os_frame.png",
            )
            if extracted:
                cover_source = extracted
            _report(5, 5, "5/5 Finalizando MP4 Open Source com voz PT-BR e selo do produto...")
            has_real_image = bool(str(product.get("image_url") or "").strip())
            orig_badge_path: Optional[Path] = None
            if has_real_image:
                orig_badge_path = MEDIA_DIR / "cutouts" / f"{job_slug}_orig_badge.jpg"
                orig_badge_path.parent.mkdir(parents=True, exist_ok=True)
                raw_img.convert("RGB").save(orig_badge_path, "JPEG", quality=92)
            mp4_path = await asyncio.to_thread(
                compose_base_video_with_narration,
                os_base,
                audio_path,
                captions,
                copy_data["hook"],
                duration_sec,
                job_slug,
                orig_badge_path,
            )
            render_engine_used = "opensource_whisper_ollama_remix"

    if mp4_path is None or not mp4_path.exists():
        _report(5, 5, "5/5 Finalizando MP4 em estúdio 3-shots...")
        mp4_path = await asyncio.to_thread(
            render_vertical_mp4_ffmpeg,
            scene_path,
            audio_path,
            captions,
            copy_data["hook"],
            duration_sec,
            job_slug,
        )

    cover_path = generate_publish_cover_image(cover_source, copy_data["hook"], job_slug)
    if mp4_path.exists():
        mp4_path = await asyncio.to_thread(_prepend_cover_frame, mp4_path, cover_path)

    video_rel = f"/media/renders/{mp4_path.name}" if mp4_path.exists() else ""

    return {
        "copy_data": copy_data,
        "cutout_url": f"/media/cutouts/{cutout_path.name}",
        "scene_url": f"/media/scenes/{scene_path.name}",
        "cover_url": f"/media/covers/{cover_path.name}",
        "audio_url": f"/media/audio/{audio_path.name}",
        "video_url": video_rel,
        "captions": captions,
        "duration_sec": duration_sec,
        "render_engine": render_engine_used,
    }
