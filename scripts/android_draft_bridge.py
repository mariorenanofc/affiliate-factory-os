#!/usr/bin/env python3
"""
Ponte Local Híbrida (PC + ADB/scrcpy -> Shopee Vídeo Rascunho).

Fluxo seguro:
1. Busca vídeos prontos ('ready') da API (Render ou local).
2. Baixa o MP4 e envia para /sdcard/Download/AffiliateFactory/ via `adb push` + MediaScanner.
3. Copia gancho + hashtags para a área de transferência (sincronizada pelo scrcpy).
4. Lê a árvore de UI real do Android via `uiautomator dump` e guia até "Salvar como Rascunho"
   (sem nunca clicar no botão público "Publicar" sem confirmação humana).
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import httpx

DEFAULT_API_BASE = "https://affiliate-factory-api.onrender.com"
REMOTE_MEDIA_DIR = "/sdcard/Download/AffiliateFactory"
SHOPEE_PKG = "com.shopee.br"


def find_adb() -> Optional[str]:
    env_adb = os.environ.get("ADB_PATH", "").strip()
    if env_adb and Path(env_adb).exists():
        return env_adb
    in_path = shutil.which("adb")
    if in_path:
        return in_path

    user_home = Path.home()
    candidates = [
        Path(os.environ.get("LOCALAPPDATA", "")) / "Android" / "Sdk" / "platform-tools" / "adb.exe",
        Path("C:/platform-tools/adb.exe"),
    ]
    for folder in (user_home / "Downloads", user_home / "Desktop"):
        if folder.exists():
            candidates.extend(folder.glob("**/adb.exe"))

    for c in candidates:
        if c.exists():
            return str(c)
    return None


def run_adb(adb_bin: str, args: List[str], timeout: int = 30) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [adb_bin, *args],
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
    )


def check_device(adb_bin: str) -> Tuple[bool, str]:
    res = run_adb(adb_bin, ["devices"])
    if res.returncode != 0:
        return False, res.stderr.strip() or "Falha ao executar adb devices."
    lines = [ln.strip() for ln in res.stdout.splitlines()[1:] if ln.strip()]
    if not lines:
        return False, "Nenhum celular conectado. Conecte o USB e ative a Depuração USB."
    for ln in lines:
        parts = ln.split()
        if len(parts) >= 2 and parts[1] == "device":
            return True, f"Dispositivo pronto: {parts[0]}"
        if len(parts) >= 2:
            return False, f"Dispositivo {parts[0]} está '{parts[1]}'. Autorize a depuração USB na tela do celular."
    return False, "Nenhum dispositivo autorizado encontrado."


def copy_to_windows_clipboard(text: str) -> None:
    try:
        subprocess.run(
            ["clip"],
            input=text.encode("utf-16-le"),
            check=False,
        )
    except Exception:
        pass


def dump_ui_nodes(adb_bin: str) -> List[Dict[str, str]]:
    """Lê a árvore de UI real da tela atual do Android via uiautomator."""
    run_adb(adb_bin, ["shell", "uiautomator", "dump", "/sdcard/window_dump.xml"], timeout=15)
    res = run_adb(adb_bin, ["shell", "cat", "/sdcard/window_dump.xml"], timeout=15)
    if res.returncode != 0 or "<hierarchy" not in res.stdout:
        return []
    nodes: List[Dict[str, str]] = []
    try:
        root = ET.fromstring(res.stdout)
        for el in root.iter("node"):
            nodes.append(
                {
                    "text": el.attrib.get("text", ""),
                    "desc": el.attrib.get("content-desc", ""),
                    "id": el.attrib.get("resource-id", ""),
                    "bounds": el.attrib.get("bounds", ""),
                    "clickable": el.attrib.get("clickable", "false"),
                }
            )
    except ET.ParseError:
        return []
    return nodes


def parse_bounds_center(bounds: str) -> Optional[Tuple[int, int]]:
    m = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", bounds)
    if not m:
        return None
    x1, y1, x2, y2 = map(int, m.groups())
    return ((x1 + x2) // 2, (y1 + y2) // 2)


def find_node_by_labels(nodes: List[Dict[str, str]], labels: List[str]) -> Optional[Dict[str, str]]:
    low_labels = [lb.lower() for lb in labels]
    for n in nodes:
        txt = (n.get("text") or "").strip().lower()
        desc = (n.get("desc") or "").strip().lower()
        for lb in low_labels:
            if lb == txt or lb == desc or (len(lb) >= 4 and (lb in txt or lb in desc)):
                if parse_bounds_center(n.get("bounds", "")):
                    return n
    return None


def main() -> int:
    parser = argparse.ArgumentParser(description="Ponte local ADB -> Rascunho Shopee Vídeo")
    parser.add_argument("--api", default=DEFAULT_API_BASE, help="URL da API (Render ou http://127.0.0.1:8000)")
    parser.add_argument("--job-id", type=int, default=0, help="ID específico do criativo (opcional)")
    parser.add_argument("--open-shopee", action="store_true", help="Abre o app da Shopee após enviar o vídeo")
    parser.add_argument("--inspect-ui", action="store_true", help="Lista botões clicáveis da tela atual do celular")
    args = parser.parse_args()

    adb_bin = find_adb()
    if not adb_bin:
        print("ERRO: adb.exe não encontrado. Informe ADB_PATH ou mantenha o scrcpy na pasta Downloads.")
        return 1
    print(f"ADB encontrado: {adb_bin}")

    ok_dev, dev_msg = check_device(adb_bin)
    print(dev_msg)
    if not ok_dev:
        return 1

    if args.inspect_ui:
        nodes = dump_ui_nodes(adb_bin)
        print(f"Elementos detectados na tela ({len(nodes)}):")
        for n in nodes:
            if n["text"] or n["desc"]:
                print(f"  - text='{n['text']}' desc='{n['desc']}' bounds={n['bounds']} click={n['clickable']}")
        return 0

    api_base = args.api.rstrip("/")
    print(f"Consultando vídeos prontos em {api_base}/api/creatives ...")
    with httpx.Client(timeout=30.0) as client:
        r = client.get(f"{api_base}/api/creatives")
        r.raise_for_status()
        creatives = r.json()

    ready_jobs = [c for c in creatives if c.get("video_url") and c.get("status") in ("ready", "published")]
    if args.job_id:
        ready_jobs = [c for c in ready_jobs if int(c["id"]) == args.job_id]

    if not ready_jobs:
        print("Nenhum vídeo pronto com MP4 encontrado.")
        return 1

    job = ready_jobs[0]
    video_rel = str(job["video_url"])
    video_url = video_rel if video_rel.startswith("http") else f"{api_base}{video_rel}"

    tmp_dir = Path.cwd() / "tmp_android_drafts"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    local_mp4 = tmp_dir / f"draft_job_{job['id']}.mp4"

    print(f"Baixando vídeo #{job['id']} ({job.get('product_title', '')[:45]})...")
    with httpx.Client(timeout=60.0) as client:
        rv = client.get(video_url)
        rv.raise_for_status()
        local_mp4.write_bytes(rv.content)

    run_adb(adb_bin, ["shell", "mkdir", "-p", REMOTE_MEDIA_DIR])
    remote_path = f"{REMOTE_MEDIA_DIR}/{local_mp4.name}"
    push_res = run_adb(adb_bin, ["push", str(local_mp4), remote_path], timeout=60)
    if push_res.returncode != 0:
        print(f"Falha no adb push: {push_res.stderr or push_res.stdout}")
        return 1

    run_adb(
        adb_bin,
        [
            "shell",
            "am",
            "broadcast",
            "-a",
            "android.intent.action.MEDIA_SCANNER_SCAN_FILE",
            "-d",
            f"file://{remote_path}",
        ],
    )

    caption_text = f"{job.get('hook', '').strip()}\n\n{job.get('hashtags_shopee', '').strip()}".strip()
    copy_to_windows_clipboard(caption_text)

    print("\n--- RASCUNHO PRONTO NO CELULAR ---")
    print(f"1. Vídeo enviado para Galeria: {remote_path}")
    print("2. Legenda + Hashtags copiadas para a área de transferência (cole no campo de descrição).")
    print(f"3. Produto p/ vincular: {job.get('product_title', '')}")

    if args.open_shopee:
        print("Abrindo app da Shopee no celular...")
        run_adb(adb_bin, ["shell", "monkey", "-p", SHOPEE_PKG, "-c", "android.intent.category.LAUNCHER", "1"])

    return 0


if __name__ == "__main__":
    sys.exit(main())
