from __future__ import annotations

import re
from typing import Any, Dict, List, Optional

from fastapi import HTTPException

from app.database import get_all_settings, row_to_dict, utc_now_iso

VALID_TASK_STATUSES = (
    "open",
    "questions",
    "building",
    "to_validate",
    "adjustments",
    "done",
    "blocked",
)
VALID_AUTHORS = ("muse", "dev_agent", "owner")
VALID_PRIORITIES = ("P0", "P1", "P2")

_SECRET_PATTERNS = (
    re.compile(r"AIza[0-9A-Za-z\-_]{20,}"),
    re.compile(r"GOCSPX-[0-9A-Za-z\-_]{10,}"),
    re.compile(r"sk-[0-9A-Za-z]{20,}"),
    re.compile(r"1//[0-9A-Za-z\-_]{20,}"),
)


def _assert_no_secrets(text: str) -> None:
    for pat in _SECRET_PATTERNS:
        if pat.search(text):
            raise HTTPException(
                status_code=400,
                detail="Segredos e tokens não podem trafegar na ponte Muse ↔ Agente.",
            )


def _check_bridge_kill_switch(actor: str) -> None:
    if actor == "owner":
        return
    if str(get_all_settings().get("automation_kill_switch") or "0") == "1":
        raise HTTPException(
            status_code=503,
            detail="Kill Switch do dono ativo: ponte pausada para agentes.",
        )


def create_agent_task(
    conn: Any,
    *,
    title: str,
    description: str = "",
    acceptance_criteria: str = "",
    priority: str = "P1",
    created_by: str = "muse",
) -> Dict[str, Any]:
    clean_title = str(title or "").strip()
    if not clean_title:
        raise HTTPException(status_code=400, detail="Informe o título da tarefa.")
    clean_desc = str(description or "").strip()
    clean_ac = str(acceptance_criteria or "").strip()
    _assert_no_secrets(f"{clean_title}\n{clean_desc}\n{clean_ac}")

    author = str(created_by or "muse").strip().lower()
    if author not in VALID_AUTHORS:
        raise HTTPException(status_code=400, detail=f"Autor inválido: {author}")
    _check_bridge_kill_switch(author)

    prio = str(priority or "P1").strip().upper()
    if prio not in VALID_PRIORITIES:
        prio = "P1"

    now = utc_now_iso()
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO agent_tasks (
            title, description, acceptance_criteria, status, priority,
            created_by, blocked_reason, commit_sha, created_at, updated_at
        ) VALUES (?, ?, ?, 'open', ?, ?, '', '', ?, ?)
        """,
        (clean_title, clean_desc, clean_ac, prio, author, now, now),
    )
    task_id = cur.lastrowid
    conn.commit()
    row = conn.execute("SELECT * FROM agent_tasks WHERE id = ?", (task_id,)).fetchone()
    task = row_to_dict(row) or {}
    task["messages"] = []
    return task


def list_agent_tasks(
    conn: Any,
    *,
    status: Optional[str] = None,
    summary: bool = False,
) -> List[Dict[str, Any]]:
    if status:
        statuses = [s.strip().lower() for s in str(status).split(",") if s.strip()]
        invalid = [s for s in statuses if s not in VALID_TASK_STATUSES]
        if invalid:
            raise HTTPException(status_code=400, detail=f"Status inválido: {', '.join(invalid)}")
        placeholders = ",".join("?" for _ in statuses)
        rows = conn.execute(
            f"SELECT * FROM agent_tasks WHERE status IN ({placeholders}) ORDER BY id DESC",
            tuple(statuses),
        ).fetchall()
    else:
        rows = conn.execute("SELECT * FROM agent_tasks ORDER BY id DESC").fetchall()

    tasks: List[Dict[str, Any]] = []
    for r in rows:
        d = row_to_dict(r)
        if not d:
            continue
        if summary:
            last_msg_row = conn.execute(
                "SELECT id, task_id, author, message, created_at FROM agent_task_messages WHERE task_id = ? ORDER BY id DESC LIMIT 1",
                (d["id"],),
            ).fetchone()
            last_msg = row_to_dict(last_msg_row) if last_msg_row else None
            if last_msg and len(str(last_msg.get("message") or "")) > 240:
                last_msg["message"] = str(last_msg["message"])[:240] + "..."
            tasks.append(
                {
                    "id": d["id"],
                    "title": d["title"],
                    "status": d["status"],
                    "priority": d["priority"],
                    "commit_sha": d.get("commit_sha", ""),
                    "created_at": d["created_at"],
                    "updated_at": d["updated_at"],
                    "messages": [last_msg] if last_msg else [],
                }
            )
            continue
        msgs = conn.execute(
            "SELECT * FROM agent_task_messages WHERE task_id = ? ORDER BY id ASC",
            (d["id"],),
        ).fetchall()
        d["messages"] = [row_to_dict(m) for m in msgs if m is not None]
        tasks.append(d)
    return tasks


def get_agent_task(conn: Any, task_id: int) -> Dict[str, Any]:
    row = conn.execute("SELECT * FROM agent_tasks WHERE id = ?", (task_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Tarefa não encontrada.")
    d = row_to_dict(row) or {}
    msgs = conn.execute(
        "SELECT * FROM agent_task_messages WHERE task_id = ? ORDER BY id ASC",
        (task_id,),
    ).fetchall()
    d["messages"] = [row_to_dict(m) for m in msgs if m is not None]
    return d


def add_agent_task_message(
    conn: Any,
    *,
    task_id: int,
    author: str,
    message: str,
) -> Dict[str, Any]:
    clean_author = str(author or "").strip().lower()
    if clean_author not in VALID_AUTHORS:
        raise HTTPException(status_code=400, detail="Autor inválido (use muse, dev_agent ou owner).")
    _check_bridge_kill_switch(clean_author)

    clean_msg = str(message or "").strip()
    if not clean_msg:
        raise HTTPException(status_code=400, detail="A mensagem não pode ficar vazia.")
    _assert_no_secrets(clean_msg)

    exists = conn.execute("SELECT id FROM agent_tasks WHERE id = ?", (task_id,)).fetchone()
    if not exists:
        raise HTTPException(status_code=404, detail="Tarefa não encontrada.")

    now = utc_now_iso()
    cur = conn.cursor()
    cur.execute(
        "INSERT INTO agent_task_messages (task_id, author, message, created_at) VALUES (?, ?, ?, ?)",
        (task_id, clean_author, clean_msg, now),
    )
    msg_id = cur.lastrowid
    conn.execute("UPDATE agent_tasks SET updated_at = ? WHERE id = ?", (now, task_id))
    conn.commit()
    row = conn.execute("SELECT * FROM agent_task_messages WHERE id = ?", (msg_id,)).fetchone()
    return row_to_dict(row) or {}


def update_agent_task(
    conn: Any,
    *,
    task_id: int,
    status: Optional[str] = None,
    blocked_reason: Optional[str] = None,
    acceptance_criteria: Optional[str] = None,
    commit_sha: Optional[str] = None,
    priority: Optional[str] = None,
    actor: str = "dev_agent",
) -> Dict[str, Any]:
    _check_bridge_kill_switch(str(actor or "dev_agent").strip().lower())
    row = conn.execute("SELECT * FROM agent_tasks WHERE id = ?", (task_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Tarefa não encontrada.")
    current = row_to_dict(row) or {}

    new_ac = str(acceptance_criteria).strip() if acceptance_criteria is not None else str(current.get("acceptance_criteria") or "").strip()
    new_status = str(status).strip().lower() if status is not None else str(current.get("status") or "open")
    new_blocked = str(blocked_reason).strip() if blocked_reason is not None else str(current.get("blocked_reason") or "").strip()
    new_commit = str(commit_sha).strip() if commit_sha is not None else str(current.get("commit_sha") or "").strip()
    new_prio = str(priority).strip().upper() if priority is not None else str(current.get("priority") or "P1")

    _assert_no_secrets(f"{new_ac}\n{new_blocked}")

    if new_status not in VALID_TASK_STATUSES:
        raise HTTPException(status_code=400, detail=f"Status inválido: {new_status}")
    if new_status == "building" and not new_ac:
        raise HTTPException(
            status_code=400,
            detail="Regra da ponte: tarefa sem critério de aceite não pode entrar em 'building'.",
        )
    if new_status == "blocked" and not new_blocked:
        raise HTTPException(
            status_code=400,
            detail="Regra da ponte: status 'blocked' exige blocked_reason preenchido.",
        )
    if new_prio not in VALID_PRIORITIES:
        new_prio = str(current.get("priority") or "P1")

    now = utc_now_iso()
    conn.execute(
        """
        UPDATE agent_tasks
        SET status = ?, blocked_reason = ?, acceptance_criteria = ?,
            commit_sha = ?, priority = ?, updated_at = ?
        WHERE id = ?
        """,
        (new_status, new_blocked, new_ac, new_commit, new_prio, now, task_id),
    )
    conn.commit()
    return get_agent_task(conn, task_id)
