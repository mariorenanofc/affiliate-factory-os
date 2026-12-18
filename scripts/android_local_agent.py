#!/usr/bin/env python3
"""
Conector Android Local (HTTP 127.0.0.1:8765) para o Affiliate Factory.

Permite que tanto a versão na Vercel (https://affiliatefactory.vercel.app) quanto
a versão local (http://localhost:3000) acionem o scrcpy + ADB no Windows,
enviem o vídeo MP4 para o celular, colem a legenda e salvem como Rascunho na Shopee Vídeo.
"""

from __future__ import annotations

import base64
import json
import sys
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import android_draft_bridge as bridge  # noqa: E402

HOST = "127.0.0.1"
PORT = 8765


def download_video(video_url: str, dest: Path) -> None:
    req = urllib.request.Request(video_url, headers={"User-Agent": "AffiliateFactory-AndroidBridge/1.0"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        dest.write_bytes(resp.read())


def get_health_payload() -> Dict[str, Any]:
    adb_bin = bridge.find_adb()
    scrcpy_bin = bridge.find_scrcpy(adb_bin)
    scrcpy_running = bridge.is_scrcpy_running()
    if not adb_bin:
        return {
            "ok": False,
            "adb_found": False,
            "scrcpy_found": bool(scrcpy_bin),
            "scrcpy_running": scrcpy_running,
            "device": {
                "ok": False,
                "code": "adb_missing",
                "serial": "",
                "message": "adb.exe não encontrado no PC. Mantenha o scrcpy na pasta Downloads.",
            },
        }
    dev = bridge.check_device_detailed(adb_bin)
    locked = bridge.is_screen_locked(adb_bin) if dev.get("ok") else False
    shopee_ok = bridge.is_shopee_installed(adb_bin) if dev.get("ok") else False
    return {
        "ok": True,
        "adb_found": True,
        "scrcpy_found": bool(scrcpy_bin),
        "scrcpy_running": scrcpy_running,
        "screen_locked": locked,
        "shopee_installed": shopee_ok,
        "device": dev,
    }


def process_draft_request(payload: Dict[str, Any]) -> Dict[str, Any]:
    adb_bin = bridge.find_adb()
    if not adb_bin:
        return {
            "ok": False,
            "code": "adb_missing",
            "step": "adb_check",
            "message": "adb.exe não encontrado no PC. Verifique a pasta do scrcpy.",
        }

    dev = bridge.check_device_detailed(adb_bin)
    if not dev.get("ok"):
        return {
            "ok": False,
            "code": dev.get("code", "no_device"),
            "step": "device_check",
            "message": dev.get("message", "Celular não conectado."),
        }

    scrcpy_ok, scrcpy_msg = bridge.ensure_scrcpy_running(adb_bin)

    video_url = str(payload.get("video_url") or "").strip()
    video_b64 = str(payload.get("video_base64") or "").strip()
    caption = str(payload.get("caption") or "").strip()
    creative_id = payload.get("creative_id") or 0
    save_draft = bool(payload.get("save_draft", True))

    if not video_url and not video_b64:
        return {
            "ok": False,
            "code": "missing_video",
            "step": "input_check",
            "message": "Nenhum vídeo MP4 informado para enviar ao celular.",
        }

    tmp_dir = SCRIPT_DIR.parent / "tmp_android_drafts"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    local_mp4 = tmp_dir / f"draft_creative_{creative_id}.mp4"

    if video_b64:
        try:
            raw_b64 = video_b64.split(",", 1)[1] if "," in video_b64 else video_b64
            local_mp4.write_bytes(base64.b64decode(raw_b64))
        except Exception as exc:
            return {
                "ok": False,
                "code": "decode_failed",
                "step": "decode",
                "message": f"Falha ao ler o arquivo MP4 enviado do PC: {exc}",
            }
    else:
        try:
            download_video(video_url, local_mp4)
        except Exception as exc:
            return {
                "ok": False,
                "code": "download_failed",
                "step": "download",
                "message": f"Falha ao baixar o vídeo para o PC: {exc}",
            }

    bridge.run_adb(adb_bin, ["shell", "mkdir", "-p", bridge.REMOTE_MEDIA_DIR])
    remote_path = f"{bridge.REMOTE_MEDIA_DIR}/{local_mp4.name}"
    push_res = bridge.run_adb(adb_bin, ["push", str(local_mp4), remote_path], timeout=60)
    if push_res.returncode != 0:
        return {
            "ok": False,
            "code": "push_failed",
            "step": "adb_push",
            "message": f"Falha ao enviar vídeo para o celular: {push_res.stderr or push_res.stdout}",
        }

    bridge.run_adb(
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

    flow_res = bridge.run_shopee_draft_flow(adb_bin, caption_text=caption, save_draft=save_draft)
    flow_res["scrcpy_started"] = scrcpy_ok
    flow_res["scrcpy_message"] = scrcpy_msg
    flow_res["remote_path"] = remote_path
    return flow_res


class AgentHandler(BaseHTTPRequestHandler):
    def _send_cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Accept")
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def _send_json(self, status: int, data: Dict[str, Any]) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        if self.path.rstrip("/") in ("", "/health"):
            self._send_json(200, get_health_payload())
            return
        self._send_json(404, {"ok": False, "message": "Rota não encontrada."})

    def do_POST(self) -> None:  # noqa: N802
        if self.path.rstrip("/") != "/draft":
            self._send_json(404, {"ok": False, "message": "Rota não encontrada."})
            return
        length = int(self.headers.get("Content-Length", "0") or 0)
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            payload = json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(400, {"ok": False, "code": "invalid_json", "message": "JSON inválido."})
            return
        result = process_draft_request(payload)
        self._send_json(200 if result.get("ok") else 422, result)

    def log_message(self, format: str, *args: Any) -> None:
        print(f"[AndroidAgent] {format % args}")


def main() -> int:
    server = ThreadingHTTPServer((HOST, PORT), AgentHandler)
    print(f"Conector Android Local ativo em http://{HOST}:{PORT}")
    print("Pronto para receber comandos da Vercel (affiliatefactory.vercel.app) ou localhost.")
    print("Pressione Ctrl+C para encerrar.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nEncerrando Conector Android Local...")
    return 0


if __name__ == "__main__":
    sys.exit(main())
