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
import time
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
    """Lê a árvore de UI real da tela atual do Android via uiautomator (--compressed)."""
    run_adb(adb_bin, ["shell", "rm", "-f", "/sdcard/window_dump.xml"], timeout=10)
    run_adb(adb_bin, ["shell", "uiautomator", "dump", "--compressed", "/sdcard/window_dump.xml"], timeout=15)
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
                    "enabled": el.attrib.get("enabled", "true"),
                }
            )
    except ET.ParseError:
        return []
    return nodes


def capture_screenshot(adb_bin: str, out_path: Path) -> bool:
    """Captura a tela atual do Android e remove o arquivo temporário do celular."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    remote_tmp = "/sdcard/af_screen_tmp.png"
    r1 = run_adb(adb_bin, ["shell", "screencap", "-p", remote_tmp], timeout=15)
    r2 = run_adb(adb_bin, ["pull", remote_tmp, str(out_path)], timeout=20)
    run_adb(adb_bin, ["shell", "rm", "-f", remote_tmp], timeout=10)
    return r1.returncode == 0 and r2.returncode == 0 and out_path.exists()


def get_screen_size(adb_bin: str) -> Tuple[int, int]:
    """Retorna (largura, altura) física da tela via `wm size`."""
    res = run_adb(adb_bin, ["shell", "wm", "size"], timeout=10)
    m = re.search(r"(\d+)x(\d+)", res.stdout or "")
    if m:
        return int(m.group(1)), int(m.group(2))
    return (1080, 2400)


def tap_xy(adb_bin: str, x: int, y: int) -> None:
    run_adb(adb_bin, ["shell", "input", "tap", str(x), str(y)], timeout=10)


def tap_ratio(adb_bin: str, rx: float, ry: float, width: int, height: int) -> None:
    tap_xy(adb_bin, int(width * rx), int(height * ry))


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


def find_node(
    nodes: List[Dict[str, str]],
    *,
    ids: Optional[List[str]] = None,
    labels: Optional[List[str]] = None,
) -> Optional[Dict[str, str]]:
    if ids:
        for n in nodes:
            nid = n.get("id") or ""
            if nid in ids and parse_bounds_center(n.get("bounds", "")):
                return n
    if labels:
        return find_node_by_labels(nodes, labels)
    return None


def tap_node_or_ratio(
    adb_bin: str,
    *,
    ids: Optional[List[str]] = None,
    labels: Optional[List[str]] = None,
    fallback_ratio: Tuple[float, float],
    width: int,
    height: int,
) -> str:
    """Tenta clicar via uiautomator (resource-id/texto); se a tela animar, usa coordenada proporcional."""
    nodes = dump_ui_nodes(adb_bin)
    node = find_node(nodes, ids=ids, labels=labels)
    if node:
        center = parse_bounds_center(node["bounds"])
        if center:
            tap_xy(adb_bin, center[0], center[1])
            return f"ui:{node.get('id') or node.get('text') or node.get('desc')}@{center}"
    rx, ry = fallback_ratio
    tap_ratio(adb_bin, rx, ry, width, height)
    return f"ratio@{int(width * rx)},{int(height * ry)}"


def run_shopee_draft_flow(
    adb_bin: str,
    caption_text: str,
    save_draft: bool = False,
) -> None:
    """Automatiza Shopee Vídeo: Início/Live e Vídeo -> + -> Biblioteca -> Vídeo -> Próximo -> Legenda -> Rascunho."""
    w, h = get_screen_size(adb_bin)
    print(f"Resolução detectada: {w}x{h}")

    print("1/6 Abrindo Shopee e indo para Live e Vídeo...")
    run_adb(adb_bin, ["shell", "monkey", "-p", SHOPEE_PKG, "-c", "android.intent.category.LAUNCHER", "1"])
    time.sleep(3.0)
    step = tap_node_or_ratio(
        adb_bin,
        labels=["Live e Vídeo"],
        fallback_ratio=(0.50, 0.942),
        width=w,
        height=h,
    )
    print(f"    -> Aba Vídeo ({step})")
    time.sleep(2.0)

    print("2/6 Abrindo câmera / envio de vídeo (+)...")
    tap_ratio(adb_bin, 0.94, 0.066, w, h)
    time.sleep(2.0)

    print("3/6 Abrindo Biblioteca (Galeria)...")
    step = tap_node_or_ratio(
        adb_bin,
        ids=["com.shopee.br:id/ll_gallery_entrance", "com.shopee.br:id/tv_gallery_entrance"],
        labels=["Biblioteca"],
        fallback_ratio=(0.798, 0.783),
        width=w,
        height=h,
    )
    print(f"    -> Biblioteca ({step})")
    time.sleep(2.0)

    print("4/6 Filtrando aba Vídeo e selecionando o vídeo mais recente...")
    tap_node_or_ratio(
        adb_bin,
        labels=["Vídeo"],
        fallback_ratio=(0.50, 0.131),
        width=w,
        height=h,
    )
    time.sleep(1.5)
    # Primeiro item do grid 4xN abaixo das abas
    tap_ratio(adb_bin, 0.125, 0.205, w, h)
    time.sleep(2.0)

    print("5/6 Avançando prévia e editor (Próximo -> Próximo)...")
    tap_ratio(adb_bin, 0.856, 0.929, w, h)
    time.sleep(3.0)
    step = tap_node_or_ratio(
        adb_bin,
        ids=["com.shopee.br:id/tv_compress"],
        labels=["Próximo"],
        fallback_ratio=(0.865, 0.912),
        width=w,
        height=h,
    )
    print(f"    -> Editor Próximo ({step})")
    time.sleep(3.0)

    print("6/6 Preenchendo legenda (máx. 150 caracteres) na tela Adicionar legenda...")
    tap_ratio(adb_bin, 0.46, 0.068, w, h)
    time.sleep(0.8)
    trimmed_caption = caption_text[:150].strip()
    if trimmed_caption:
        copy_to_windows_clipboard(trimmed_caption)
        # KEYCODE_PASTE = 279 (funciona quando o scrcpy sincroniza a área de transferência)
        run_adb(adb_bin, ["shell", "input", "keyevent", "279"], timeout=10)
        time.sleep(0.8)

    if save_draft:
        print("Salvando em Rascunhos (sem nunca clicar em Postar)...")
        tap_ratio(adb_bin, 0.079, 0.938, w, h)
        print("Rascunho salvo! Abra 'Rascunhos' na Shopee para vincular o produto e publicar.")
    else:
        print("Pausado na tela 'Adicionar legenda' para você conferir/colar (Ctrl+V), vincular o produto e tocar em 'Rascunhos' ou 'Postar'.")


def main() -> int:
    parser = argparse.ArgumentParser(description="Ponte local ADB -> Rascunho Shopee Vídeo")
    parser.add_argument("--api", default=DEFAULT_API_BASE, help="URL da API (Render ou http://127.0.0.1:8000)")
    parser.add_argument("--job-id", type=int, default=0, help="ID específico do criativo (opcional)")
    parser.add_argument("--local-mp4", default="", help="Caminho local de um .mp4 para enviar sem consultar a API")
    parser.add_argument("--caption", default="", help="Legenda customizada (usada com --local-mp4 ou para sobrescrever)")
    parser.add_argument("--open-shopee", action="store_true", help="Abre o app da Shopee após enviar o vídeo")
    parser.add_argument("--draft-flow", action="store_true", help="Navega automaticamente na Shopee Vídeo até 'Adicionar legenda'")
    parser.add_argument("--save-draft", action="store_true", help="Com --draft-flow, toca em 'Rascunhos' ao final (nunca em Postar)")
    parser.add_argument("--inspect-ui", action="store_true", help="Lista botões clicáveis da tela atual do celular")
    parser.add_argument("--screenshot", default="", help="Salva screenshot da tela atual do celular no caminho informado")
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

    if args.screenshot:
        out_png = Path(args.screenshot)
        if capture_screenshot(adb_bin, out_png):
            print(f"Screenshot salva em: {out_png}")
            return 0
        print("ERRO: não foi possível capturar a tela do dispositivo.")
        return 1

    if args.inspect_ui:
        nodes = dump_ui_nodes(adb_bin)
        print(f"Elementos detectados na tela ({len(nodes)}):")
        for n in nodes:
            if n["text"] or n["desc"] or n["id"]:
                print(f"  - id='{n['id']}' text='{n['text']}' desc='{n['desc']}' bounds={n['bounds']} click={n['clickable']}")
        return 0

    tmp_dir = Path.cwd() / "tmp_android_drafts"
    tmp_dir.mkdir(parents=True, exist_ok=True)

    if args.local_mp4:
        local_mp4 = Path(args.local_mp4)
        if not local_mp4.exists():
            print(f"ERRO: arquivo não encontrado: {local_mp4}")
            return 1
        job: Dict[str, object] = {
            "id": 0,
            "product_title": local_mp4.stem,
            "hook": args.caption or "Achadinho Shopee! Link no carrinho",
            "hashtags_shopee": "#shopee #achadinhos #oferta",
        }
    else:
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
            print("Nenhum vídeo pronto com MP4 encontrado na API.")
            return 1

        job = ready_jobs[0]
        video_rel = str(job["video_url"])
        video_url = video_rel if video_rel.startswith("http") else f"{api_base}{video_rel}"
        local_mp4 = tmp_dir / f"draft_job_{job['id']}.mp4"

        print(f"Baixando vídeo #{job['id']} ({str(job.get('product_title', ''))[:45]})...")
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

    caption_text = (
        args.caption.strip()
        if args.caption.strip()
        else f"{str(job.get('hook', '')).strip()}\n\n{str(job.get('hashtags_shopee', '')).strip()}".strip()
    )
    copy_to_windows_clipboard(caption_text)

    print("\n--- RASCUNHO PRONTO NO CELULAR ---")
    print(f"1. Vídeo enviado para Galeria: {remote_path}")
    print("2. Legenda + Hashtags copiadas para a área de transferência (máx. 150 chars na Shopee).")
    print(f"3. Produto p/ vincular: {job.get('product_title', '')}")

    if args.draft_flow:
        run_shopee_draft_flow(adb_bin, caption_text=caption_text, save_draft=args.save_draft)
    elif args.open_shopee:
        print("Abrindo app da Shopee no celular...")
        run_adb(adb_bin, ["shell", "monkey", "-p", SHOPEE_PKG, "-c", "android.intent.category.LAUNCHER", "1"])

    return 0


if __name__ == "__main__":
    sys.exit(main())
