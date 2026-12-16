import hashlib
import subprocess
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx

from app.database import MEDIA_DIR

SFX_CACHE_DIR = MEDIA_DIR / "sfx_cache"


def _ensure_local_sfx_fallbacks() -> Dict[str, Path]:
    """Garante efeitos sonoros locais (whoosh + pop) gerados via FFmpeg caso Openverse esteja offline."""
    SFX_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    whoosh_path = SFX_CACHE_DIR / "whoosh.wav"
    pop_path = SFX_CACHE_DIR / "pop.wav"

    if not whoosh_path.exists() or whoosh_path.stat().st_size < 1024:
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "anoisesrc=color=pink:duration=0.35",
                "-af",
                "bandpass=f=900:w=600,afade=t=in:st=0:d=0.14,afade=t=out:st=0.16:d=0.19,volume=0.55",
                str(whoosh_path.resolve()),
            ],
            capture_output=True,
            check=False,
        )

    if not pop_path.exists() or pop_path.stat().st_size < 1024:
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=960:duration=0.14",
                "-af",
                "afade=t=in:st=0:d=0.01,afade=t=out:st=0.03:d=0.11,volume=0.45",
                str(pop_path.resolve()),
            ],
            capture_output=True,
            check=False,
        )

    return {"whoosh": whoosh_path, "pop": pop_path}


def fetch_openverse_background_track(query: str = "upbeat corporate background") -> Optional[Path]:
    """
    Busca trilha sonora livre para uso comercial na API pública do Openverse (api.openverse.org/v1/audio/)
    e mantém em cache local para evitar downloads repetidos.
    """
    SFX_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    slug = hashlib.md5(query.encode("utf-8")).hexdigest()[:8]
    cached_track = SFX_CACHE_DIR / f"openverse_{slug}.mp3"
    if cached_track.exists() and cached_track.stat().st_size > 16384:
        return cached_track

    try:
        with httpx.Client(timeout=8.0, follow_redirects=True) as client:
            resp = client.get(
                "https://api.openverse.org/v1/audio/",
                params={
                    "q": query,
                    "license_type": "commercial",
                    "page_size": 5,
                },
            )
            if resp.status_code != 200:
                return None
            results = resp.json().get("results") or []
            for item in results:
                audio_url = str(item.get("url") or "").strip()
                if not audio_url.startswith("http"):
                    continue
                dl = client.get(audio_url, timeout=12.0)
                if dl.status_code == 200 and len(dl.content) > 16384:
                    cached_track.write_bytes(dl.content)
                    return cached_track
    except Exception:
        pass
    return None


def detect_beat_cut_times(
    music_path: Optional[Path],
    duration_sec: float,
    target_cuts: int = 4,
) -> List[float]:
    """
    Usa Librosa (beat_track) para detectar os tempos exatos de batida da trilha sonora
    e alinhar os cortes de cena/animações ao ritmo da música.
    """
    fallback_step = max(2.2, duration_sec / max(1, target_cuts))
    fallback = [round(i * fallback_step, 2) for i in range(1, target_cuts) if i * fallback_step < duration_sec - 1.2]

    if not music_path or not music_path.exists():
        return fallback

    try:
        import librosa  # type: ignore

        y, sr = librosa.load(str(music_path.resolve()), sr=22050, duration=min(35.0, max(12.0, duration_sec)))
        _, beat_frames = librosa.beat.beat_track(y=y, sr=sr)
        beat_times = librosa.frames_to_time(beat_frames, sr=sr)
        usable = [float(round(t, 2)) for t in beat_times if 1.6 <= t <= duration_sec - 1.4]
        if len(usable) < 2:
            return fallback

        # Seleciona até (target_cuts - 1) batidas bem espaçadas (~2.3s+ entre cortes)
        chosen: List[float] = []
        last_t = 0.0
        for bt in usable:
            if bt - last_t >= 2.3:
                chosen.append(bt)
                last_t = bt
                if len(chosen) >= target_cuts - 1:
                    break
        return chosen if chosen else fallback
    except Exception:
        return fallback


def build_openverse_librosa_audio_mix(
    voice_path: Path,
    duration_sec: float,
    job_slug: str,
    niche_label: str = "",
) -> Dict[str, Any]:
    """
    Constrói a trilha final sincronizada por batida:
    - Voz neural PT-BR comprimida em primeiro plano
    - Trilha Openverse (ou pad harmônico local) com ducking automático
    - SFX (pop no gancho + whoosh nas viradas de cena detectadas pelo Librosa)
    """
    audio_dir = MEDIA_DIR / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)
    mixed_path = audio_dir / f"{job_slug}_pro.m4a"

    sfx = _ensure_local_sfx_fallbacks()
    query = "soft acoustic background" if "pet" in niche_label.lower() or "casa" in niche_label.lower() else "upbeat modern ambient"
    music_path = fetch_openverse_background_track(query=query)
    cut_times = detect_beat_cut_times(music_path, duration_sec, target_cuts=4)

    try:
        inputs: List[str] = ["-i", str(voice_path.resolve())]
        filter_parts: List[str] = [
            "[0:a]acompressor=threshold=-18dB:ratio=3:attack=5:release=60,volume=1.20[voice]"
        ]
        mix_labels: List[str] = ["[voice]"]
        idx = 1

        if music_path and music_path.exists():
            inputs.extend(["-stream_loop", "-1", "-i", str(music_path.resolve())])
            filter_parts.append(f"[{idx}:a]atrim=0:{duration_sec:.2f},volume=0.075,lowpass=f=3200[bg]")
            mix_labels.append("[bg]")
            idx += 1
        else:
            filter_parts.extend([
                "sine=frequency=220:sample_rate=44100[s1]",
                "sine=frequency=330:sample_rate=44100[s2]",
                "[s1][s2]amix=inputs=2:duration=shortest,lowpass=f=480,volume=0.032[bg]",
            ])
            mix_labels.append("[bg]")

        if sfx["pop"].exists():
            inputs.extend(["-i", str(sfx["pop"].resolve())])
            filter_parts.append(f"[{idx}:a]adelay=60|60,volume=0.14[sfxpop]")
            mix_labels.append("[sfxpop]")
            idx += 1

        if sfx["whoosh"].exists() and cut_times:
            for c_idx, ct in enumerate(cut_times[:2]):
                ms = max(100, int(round(ct * 1000)))
                inputs.extend(["-i", str(sfx["whoosh"].resolve())])
                lbl = f"sfxw{c_idx}"
                filter_parts.append(f"[{idx}:a]adelay={ms}|{ms},volume=0.16[{lbl}]")
                mix_labels.append(f"[{lbl}]")
                idx += 1

        filter_parts.append(
            f"{''.join(mix_labels)}amix=inputs={len(mix_labels)}:duration=first:normalize=0[aout]"
        )
        cmd = [
            "ffmpeg",
            "-y",
            *inputs,
            "-filter_complex",
            ";".join(filter_parts),
            "-map",
            "[aout]",
            "-t",
            f"{duration_sec:.2f}",
            "-c:a",
            "aac",
            "-b:a",
            "160k",
            "-ar",
            "44100",
            str(mixed_path.resolve()),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
        if proc.returncode == 0 and mixed_path.exists() and mixed_path.stat().st_size > 4096:
            return {
                "audio_path": mixed_path,
                "cut_times": cut_times,
                "openverse_track": str(music_path) if music_path else "",
            }
    except Exception:
        pass

    return {"audio_path": voice_path, "cut_times": cut_times, "openverse_track": ""}
