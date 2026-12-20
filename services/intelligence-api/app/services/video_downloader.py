from __future__ import annotations

import asyncio
import ipaddress
import re
import shutil
import socket
import subprocess
import tempfile
import uuid
from pathlib import Path
from typing import Any, Dict, Optional
from urllib.parse import urlparse

import httpx

from app.database import MEDIA_DIR
from app.services.gdrive_storage import is_gdrive_configured, upload_video_to_gdrive

MAX_INPUT_BYTES = 50 * 1024 * 1024  # 50 MB cap para manter segurança em instâncias leves
ALLOWED_VIDEO_HOST_SUFFIXES = (
    "tiktok.com",
    "tiktokv.com",
    "tiktokcdn.com",
    "instagram.com",
    "cdninstagram.com",
    "fbcdn.net",
    "youtube.com",
    "youtu.be",
    "googlevideo.com",
    "shopee.com.br",
    "shopee.com",
    "s.shopee.com.br",
    "sv.shopee.com.br",
    "shopeemobile.com",
    "mercadolivre.com.br",
    "mercadolivre.com",
    "mlstatic.com",
    "amazon.com.br",
    "amzn.to",
    "aliexpress.com",
)


def validate_safe_video_url(url: str) -> str:
    """Proteção anti-SSRF: permite apenas domínios de vídeo/loja confiáveis e bloqueia IPs privados."""
    clean_url = (url or "").strip()
    parsed = urlparse(clean_url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("Informe uma URL pública válida (http:// ou https://).")
    host = parsed.hostname.lower().rstrip(".")
    if host in ("localhost", "metadata.google.internal") or not any(
        host == sfx or host.endswith(f".{sfx}") for sfx in ALLOWED_VIDEO_HOST_SUFFIXES
    ):
        raise ValueError(
            "Domínio não permitido para download. Use links de TikTok, Instagram, YouTube, Shopee, Mercado Livre, Amazon ou AliExpress."
        )
    try:
        infos = socket.getaddrinfo(host, None)
        for info in infos:
            ip_str = info[4][0]
            ip_obj = ipaddress.ip_address(ip_str)
            if (
                ip_obj.is_private
                or ip_obj.is_loopback
                or ip_obj.is_link_local
                or ip_obj.is_multicast
                or ip_obj.is_reserved
                or ip_obj.is_unspecified
            ):
                raise ValueError("Endereço de destino bloqueado por segurança (IP interno/privado).")
    except ValueError:
        raise
    except Exception:
        raise ValueError("Não foi possível resolver o domínio informado.")
    return clean_url


def detect_video_platform(url: str) -> str:
    low = (url or "").lower()
    if "tiktok.com" in low:
        return "tiktok"
    if "instagram.com" in low:
        return "instagram"
    if "youtube.com" in low or "youtu.be" in low:
        return "youtube"
    if "shopee" in low:
        return "shopee"
    if "mercadolivre" in low or "mercadolibre" in low:
        return "mercadolivre"
    return "generic"


def _download_with_ytdlp_sync(url: str, out_dir: Path) -> Dict[str, Any]:
    import yt_dlp

    out_tpl = str(out_dir / "raw_%(id)s.%(ext)s")
    ydl_opts = {
        "outtmpl": out_tpl,
        "format": "bv*[height<=1280][ext=mp4]+ba[ext=m4a]/b[height<=1280][ext=mp4]/b[ext=mp4]/b",
        "merge_output_format": "mp4",
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "max_filesize": MAX_INPUT_BYTES,
        "http_headers": {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        },
        "extractor_args": {
            "tiktok": {"api_hostname": ["api22-normal-c-useast2a.tiktokv.com"]}
        },
    }
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=True)
        if isinstance(info, dict) and "entries" in info and info["entries"]:
            info = info["entries"][0]
        filename = Path(ydl.prepare_filename(info))
        if not filename.exists():
            mp4s = list(out_dir.glob("raw_*.mp4")) + list(out_dir.glob("raw_*.*"))
            if not mp4s:
                raise RuntimeError("yt-dlp não gerou arquivo de vídeo.")
            filename = mp4s[0]
        return {
            "path": filename,
            "title": str((info or {}).get("title") or "Vídeo importado")[:140],
            "duration_sec": int((info or {}).get("duration") or 0),
        }


async def _fallback_direct_or_og_download(url: str, out_dir: Path) -> Dict[str, Any]:
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    }
    target_mp4 = url
    title = "Vídeo capturado"
    async with httpx.AsyncClient(timeout=25.0, follow_redirects=True) as client:
        if ".mp4" not in url.lower():
            resp = await client.get(url, headers=headers)
            html = resp.text
            t_m = re.search(r"<title[^>]*>([^<]+)</title>", html, flags=re.IGNORECASE)
            if t_m:
                title = t_m.group(1).strip()[:140]
            vid_m = (
                re.search(r'<meta[^>]+property=["\']og:video(?::url)?["\'][^>]+content=["\']([^"\']+)["\']', html, flags=re.IGNORECASE)
                or re.search(r'<video[^>]+src=["\']([^"\']+)["\']', html, flags=re.IGNORECASE)
                or re.search(r'(https?://[^"\'\s\\]+\.mp4[^"\'\s\\]*)', html, flags=re.IGNORECASE)
            )
            if not vid_m:
                raise RuntimeError("Não foi possível extrair o fluxo de vídeo desse link.")
            target_mp4 = vid_m.group(1).replace("\\u002F", "/")

        vid_res = await client.get(target_mp4, headers=headers)
        if vid_res.status_code != 200 or len(vid_res.content) < 10_000:
            raise RuntimeError(f"Download direto falhou (HTTP {vid_res.status_code}).")
        if len(vid_res.content) > MAX_INPUT_BYTES:
            raise RuntimeError("Vídeo excede o limite de 50 MB para processamento seguro.")
        out_path = out_dir / "raw_direct.mp4"
        out_path.write_bytes(vid_res.content)
        return {"path": out_path, "title": title, "duration_sec": 0}


def _compress_and_remix_sync(
    src_path: Path,
    dst_path: Path,
    *,
    compress_9_16: bool = True,
    remix_mirror: bool = False,
    remix_mute_audio: bool = False,
) -> bool:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        shutil.copyfile(src_path, dst_path)
        return False

    filters = []
    if remix_mirror:
        filters.append("hflip")
    if compress_9_16:
        filters.append("scale=720:1280:force_original_aspect_ratio=decrease")
        filters.append("pad=720:1280:(ow-iw)/2:(oh-ih)/2:black")
    else:
        filters.append("scale='min(720,iw)':-2")

    vf = ",".join(filters)
    cmd = [
        ffmpeg_bin,
        "-y",
        "-i",
        str(src_path),
        "-vf",
        vf,
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "25",
        "-maxrate",
        "1500k",
        "-bufsize",
        "2000k",
        "-pix_fmt",
        "yuv420p",
        "-threads",
        "1",
    ]
    if remix_mute_audio:
        cmd.append("-an")
    else:
        cmd.extend(["-c:a", "aac", "-b:a", "96k"])
    cmd.extend(["-movflags", "+faststart", str(dst_path)])

    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    if proc.returncode != 0 or not dst_path.exists():
        raise RuntimeError(f"Erro ao comprimir vídeo no ffmpeg: {proc.stderr[-250:]}")
    return True


async def download_compress_and_store_video(
    url: str,
    cfg: Optional[Dict[str, str]] = None,
    *,
    product_id: Optional[int] = None,
    compress_9_16: bool = True,
    remix_mirror: bool = False,
    remix_mute_audio: bool = False,
) -> Dict[str, Any]:
    clean_url = validate_safe_video_url(url)

    platform = detect_video_platform(clean_url)
    with tempfile.TemporaryDirectory() as tmp_str:
        tmp_dir = Path(tmp_str)
        try:
            dl = await asyncio.to_thread(_download_with_ytdlp_sync, clean_url, tmp_dir)
        except Exception as ytdlp_err:
            try:
                dl = await _fallback_direct_or_og_download(clean_url, tmp_dir)
            except Exception as fb_err:
                raise RuntimeError(
                    f"Falha ao baixar vídeo ({platform}): {ytdlp_err} | fallback: {fb_err}"
                )

        raw_path: Path = dl["path"]
        original_size = raw_path.stat().st_size if raw_path.exists() else 0
        out_name = f"af_{platform}_{uuid.uuid4().hex[:8]}.mp4"
        compressed_path = tmp_dir / out_name

        await asyncio.to_thread(
            _compress_and_remix_sync,
            raw_path,
            compressed_path,
            compress_9_16=compress_9_16,
            remix_mirror=remix_mirror,
            remix_mute_audio=remix_mute_audio,
        )
        compressed_size = compressed_path.stat().st_size

        storage_provider = "local"
        gdrive_file_id = ""
        playback_url = ""

        if is_gdrive_configured(cfg):
            gd_res = await upload_video_to_gdrive(compressed_path, out_name, cfg)
            storage_provider = "gdrive"
            gdrive_file_id = gd_res["file_id"]
            playback_url = f"/api/media/gdrive/{gdrive_file_id}"
        else:
            local_dir = MEDIA_DIR / "remixed"
            local_dir.mkdir(parents=True, exist_ok=True)
            final_local = local_dir / out_name
            shutil.copyfile(compressed_path, final_local)
            playback_url = f"/media/remixed/{out_name}"

        return {
            "product_id": product_id,
            "source_url": clean_url,
            "platform": platform,
            "title": dl.get("title") or "Vídeo importado",
            "duration_sec": int(dl.get("duration_sec") or 0),
            "original_size_bytes": original_size,
            "compressed_size_bytes": compressed_size,
            "storage_provider": storage_provider,
            "gdrive_file_id": gdrive_file_id,
            "playback_url": playback_url,
        }
