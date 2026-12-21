#!/usr/bin/env python3
"""CLI local da Ponte Muse <-> Agente Desenvolvedor.

Requer variaveis de ambiente:
  AFFILIATE_API_URL (default: https://affiliate-factory-api.onrender.com)
  MCP_ACCESS_TOKEN  (token admin do painel/API)
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, Optional


def _request(method: str, path: str, body: Optional[Dict[str, Any]] = None) -> Any:
    base = os.environ.get("AFFILIATE_API_URL", "https://affiliate-factory-api.onrender.com").rstrip("/")
    token = os.environ.get("MCP_ACCESS_TOKEN", "").strip()
    if not token:
        print("ERRO: defina MCP_ACCESS_TOKEN no ambiente antes de usar a ponte.", file=sys.stderr)
        sys.exit(1)

    url = f"{base}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"X-MCP-Token": token, "Content-Type": "application/json"}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=75) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", errors="ignore")
        print(f"HTTP {err.code}: {detail}", file=sys.stderr)
        sys.exit(1)


def main() -> None:
    parser = argparse.ArgumentParser(description="Ponte Muse <-> Agente Desenvolvedor")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_list = sub.add_parser("list", help="Lista tarefas da ponte")
    p_list.add_argument("--status", default="", help="Filtro de status separado por virgula")

    p_show = sub.add_parser("show", help="Exibe detalhes e historico de uma tarefa")
    p_show.add_argument("task_id", type=int)

    p_comment = sub.add_parser("comment", help="Posta mensagem imutavel na tarefa")
    p_comment.add_argument("task_id", type=int)
    p_comment.add_argument("message")
    p_comment.add_argument("--author", default="dev_agent", choices=["muse", "dev_agent", "owner"])

    p_status = sub.add_parser("status", help="Atualiza status da tarefa")
    p_status.add_argument("task_id", type=int)
    p_status.add_argument(
        "new_status",
        choices=["open", "questions", "building", "to_validate", "adjustments", "done", "blocked"],
    )
    p_status.add_argument("--commit", default=None)
    p_status.add_argument("--reason", default=None)

    args = parser.parse_args()
    if args.cmd == "list":
        qs = f"?status={urllib.parse.quote(args.status)}" if args.status else ""
        res = _request("GET", f"/api/agent-tasks{qs}")
        print(json.dumps(res, indent=2, ensure_ascii=False))
    elif args.cmd == "show":
        res = _request("GET", f"/api/agent-tasks/{args.task_id}")
        print(json.dumps(res, indent=2, ensure_ascii=False))
    elif args.cmd == "comment":
        res = _request(
            "POST",
            f"/api/agent-tasks/{args.task_id}/messages",
            {"author": args.author, "message": args.message},
        )
        print(json.dumps(res, indent=2, ensure_ascii=False))
    elif args.cmd == "status":
        payload: Dict[str, Any] = {"status": args.new_status, "actor": "dev_agent"}
        if args.commit is not None:
            payload["commit_sha"] = args.commit
        if args.reason is not None:
            payload["blocked_reason"] = args.reason
        res = _request("PATCH", f"/api/agent-tasks/{args.task_id}", payload)
        print(json.dumps(res, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
