#!/usr/bin/env python3
"""
Affiliate Factory — Central Única (.exe)

Reúne em um único aplicativo Windows:
1. Conector Android Local (127.0.0.1:8765) rodando automaticamente em segundo plano.
2. Verificação de ADB, scrcpy e celular USB em tempo real.
3. Botão 1-clique para abrir a plataforma na Vercel (https://affiliatefactory.vercel.app).
4. Botão 1-clique para iniciar/encerrar o Modo Completo Local (API :8000 + Web :3000 + Ollama).
"""

from __future__ import annotations

import os
import subprocess
import sys
import threading
import tkinter as tk
import webbrowser
from http.server import ThreadingHTTPServer
from pathlib import Path
from tkinter import messagebox
from typing import List, Optional

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import android_draft_bridge as bridge  # noqa: E402
import android_local_agent as agent  # noqa: E402

VERCEL_URL = "https://affiliatefactory.vercel.app"
LOCAL_WEB_URL = "http://localhost:3000"


def resolve_project_root() -> Path:
    candidates: List[Path] = []
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        candidates.extend([exe_dir, exe_dir.parent])
    candidates.extend(
        [
            SCRIPT_DIR.parent,
            Path.cwd(),
            Path.home() / ".gemini" / "antigravity" / "scratch" / "affiliate-factory-os",
        ]
    )
    for c in candidates:
        if (c / "apps" / "web-cockpit").exists() and (c / "services" / "intelligence-api").exists():
            return c
    return candidates[0]


class AffiliateLauncherApp:
    def __init__(self, root: tk.Tk) -> None:
        self.root = root
        self.project_root = resolve_project_root()
        self.http_server: Optional[ThreadingHTTPServer] = None
        self.local_procs: List[subprocess.Popen[bytes]] = []
        self.closing = False
        self._poll_in_flight = False

        self.root.title("Affiliate Factory — Central Única")
        self.root.geometry("560x520")
        self.root.resizable(False, False)
        self.root.configure(bg="#0B1120")

        self._build_ui()
        self._start_android_agent()
        self._poll_status()
        self.root.protocol("WM_DELETE_WINDOW", self.on_close)

    def _build_ui(self) -> None:
        header = tk.Frame(self.root, bg="#0F172A", padx=20, pady=16)
        header.pack(fill="x")
        tk.Label(
            header,
            text="Affiliate Factory OS",
            font=("Segoe UI", 16, "bold"),
            fg="#F8FAFC",
            bg="#0F172A",
        ).pack(anchor="w")
        tk.Label(
            header,
            text="Central única: Conector Android (USB + scrcpy), Vercel e Modo Local",
            font=("Segoe UI", 9),
            fg="#94A3B8",
            bg="#0F172A",
        ).pack(anchor="w", pady=(2, 0))

        # Status Card
        status_card = tk.Frame(self.root, bg="#111827", highlightbackground="#1E293B", highlightthickness=1, padx=16, pady=14)
        status_card.pack(fill="x", padx=18, pady=(16, 10))

        tk.Label(
            status_card,
            text="STATUS EM TEMPO REAL",
            font=("Segoe UI", 8, "bold"),
            fg="#38BDF8",
            bg="#111827",
        ).pack(anchor="w", pady=(0, 8))

        self.lbl_agent = self._make_status_row(status_card, "Conector Android (127.0.0.1:8765): iniciando...")
        self.lbl_adb = self._make_status_row(status_card, "ADB / scrcpy: verificando...")
        self.lbl_device = self._make_status_row(status_card, "Celular USB: aguardando...")
        self.lbl_root = self._make_status_row(status_card, f"Projeto: {self.project_root}")

        # Actions
        actions = tk.Frame(self.root, bg="#0B1120", padx=18)
        actions.pack(fill="x", pady=6)

        self._make_button(
            actions,
            "Abrir Plataforma na Vercel + Celular (Recomendado)",
            "#EA580C",
            "#FFFFFF",
            self.open_vercel,
        ).pack(fill="x", pady=(0, 8))

        self._make_button(
            actions,
            "Iniciar Modo Completo Local (API :8000 + Web :3000)",
            "#0284C7",
            "#FFFFFF",
            self.start_local_stack,
        ).pack(fill="x", pady=(0, 8))

        row = tk.Frame(actions, bg="#0B1120")
        row.pack(fill="x", pady=(0, 8))
        self._make_button(
            row,
            "Abrir Tela do Celular (scrcpy)",
            "#1E293B",
            "#E2E8F0",
            self.open_scrcpy,
        ).pack(side="left", fill="x", expand=True, padx=(0, 6))
        self._make_button(
            row,
            "Encerrar Tudo",
            "#7F1D1D",
            "#FEE2E2",
            self.on_close,
        ).pack(side="right", fill="x", expand=True, padx=(6, 0))

        # Log Box
        log_frame = tk.Frame(self.root, bg="#0B1120", padx=18)
        log_frame.pack(fill="both", expand=True, pady=(4, 14))
        tk.Label(
            log_frame,
            text="REGISTRO DE ATIVIDADE",
            font=("Segoe UI", 8, "bold"),
            fg="#64748B",
            bg="#0B1120",
        ).pack(anchor="w", pady=(0, 4))
        self.log_box = tk.Text(
            log_frame,
            height=6,
            bg="#020617",
            fg="#CBD5E1",
            font=("Consolas", 8),
            relief="flat",
            padx=8,
            pady=6,
            state="disabled",
        )
        self.log_box.pack(fill="both", expand=True)
        self._log("Central iniciada. Conector Android rodando automaticamente na porta 8765.")

    def _make_status_row(self, parent: tk.Frame, text: str) -> tk.Label:
        lbl = tk.Label(parent, text=text, font=("Segoe UI", 9), fg="#E2E8F0", bg="#111827", anchor="w")
        lbl.pack(fill="x", pady=2)
        return lbl

    def _make_button(
        self,
        parent: tk.Frame,
        text: str,
        bg: str,
        fg: str,
        cmd,
    ) -> tk.Button:
        return tk.Button(
            parent,
            text=text,
            command=cmd,
            bg=bg,
            fg=fg,
            activebackground=bg,
            activeforeground=fg,
            font=("Segoe UI", 9, "bold"),
            relief="flat",
            cursor="hand2",
            pady=9,
        )

    def _log(self, msg: str) -> None:
        def _append() -> None:
            self.log_box.configure(state="normal")
            self.log_box.insert("end", f"> {msg}\n")
            self.log_box.see("end")
            self.log_box.configure(state="disabled")

        self.root.after(0, _append)

    def _start_android_agent(self) -> None:
        def _serve() -> None:
            try:
                self.http_server = ThreadingHTTPServer((agent.HOST, agent.PORT), agent.AgentHandler)
                self.root.after(
                    0,
                    lambda: self.lbl_agent.configure(
                        text=f"Conector Android ({agent.HOST}:{agent.PORT}): ONLINE ✓",
                        fg="#34D399",
                    ),
                )
                self.http_server.serve_forever()
            except OSError as exc:
                self.root.after(
                    0,
                    lambda: self.lbl_agent.configure(
                        text=f"Conector Android (porta 8765 já em uso): ATIVO",
                        fg="#FBBF24",
                    ),
                )
                self._log(f"Aviso porta 8765: {exc}")

        threading.Thread(target=_serve, daemon=True).start()

    def _poll_status(self) -> None:
        if self.closing:
            return
        if self._poll_in_flight:
            self.root.after(5000, self._poll_status)
            return
        self._poll_in_flight = True

        def _check() -> None:
            try:
                health = agent.get_health_payload()
                adb_ok = bool(health.get("adb_found"))
                scrcpy_ok = bool(health.get("scrcpy_found"))
                dev = health.get("device") or {}
                dev_ok = bool(dev.get("ok"))
                dev_msg = str(dev.get("message") or "Aguardando celular...")

                def _apply() -> None:
                    self.lbl_adb.configure(
                        text=f"ADB: {'OK ✓' if adb_ok else 'Não encontrado'}  |  scrcpy: {'OK ✓' if scrcpy_ok else 'Não encontrado'}",
                        fg="#34D399" if (adb_ok and scrcpy_ok) else "#FBBF24",
                    )
                    self.lbl_device.configure(
                        text=f"Celular USB: {dev_msg}",
                        fg="#34D399" if dev_ok else "#F87171",
                    )

                self.root.after(0, _apply)
            finally:
                self._poll_in_flight = False

        threading.Thread(target=_check, daemon=True).start()
        self.root.after(5000, self._poll_status)

    def open_vercel(self) -> None:
        self._log(f"Abrindo plataforma na Vercel: {VERCEL_URL}")
        webbrowser.open(VERCEL_URL)

    def open_scrcpy(self) -> None:
        def _run() -> None:
            adb_bin = bridge.find_adb()
            if not adb_bin:
                self._log("ERRO: adb.exe não encontrado.")
                return
            ok, msg = bridge.ensure_scrcpy_running(adb_bin)
            self._log(msg if ok else f"Aviso: {msg}")

        threading.Thread(target=_run, daemon=True).start()

    def start_local_stack(self) -> None:
        api_dir = self.project_root / "services" / "intelligence-api"
        web_dir = self.project_root / "apps" / "web-cockpit"
        uvicorn_exe = api_dir / ".venv" / "Scripts" / "uvicorn.exe"

        if not uvicorn_exe.exists() or not web_dir.exists():
            messagebox.showerror(
                "Pasta do projeto não encontrada",
                f"Não encontrei .venv/uvicorn.exe ou apps/web-cockpit em:\n{self.project_root}",
            )
            return

        creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            self._log("Iniciando Motor Python local (127.0.0.1:8000)...")
            p_api = subprocess.Popen(
                [str(uvicorn_exe), "app.main:app", "--host", "127.0.0.1", "--port", "8000"],
                cwd=str(api_dir),
                creationflags=creation_flags,
            )
            self.local_procs.append(p_api)

            self._log("Iniciando Painel Web local (localhost:3000)...")
            p_web = subprocess.Popen(
                ["cmd", "/c", "npm", "run", "dev"],
                cwd=str(web_dir),
                creationflags=creation_flags,
            )
            self.local_procs.append(p_web)

            self.root.after(4500, lambda: webbrowser.open(LOCAL_WEB_URL))
            self._log(f"Modo completo local iniciado! Abrindo {LOCAL_WEB_URL}...")
        except Exception as exc:
            self._log(f"Erro ao iniciar modo local: {exc}")

    def on_close(self) -> None:
        self.closing = True
        if self.http_server:
            try:
                self.http_server.shutdown()
            except Exception:
                pass
        creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        for p in self.local_procs:
            try:
                subprocess.run(
                    ["taskkill", "/F", "/T", "/PID", str(p.pid)],
                    capture_output=True,
                    check=False,
                    creationflags=creation_flags,
                )
            except Exception:
                pass
        self.root.destroy()


def main() -> int:
    root = tk.Tk()
    AffiliateLauncherApp(root)
    root.mainloop()
    return 0


if __name__ == "__main__":
    sys.exit(main())
