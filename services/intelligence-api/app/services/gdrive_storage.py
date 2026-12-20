from __future__ import annotations

import json
import uuid
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

import httpx

DRIVE_FOLDER_DEFAULT = "AffiliateFactory_Videos"
OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token"
DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files"
DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,webViewLink"


def get_gdrive_config(cfg: Optional[Dict[str, str]] = None) -> Dict[str, str]:
    c = cfg or {}
    return {
        "client_id": str(c.get("google_drive_client_id") or "").strip(),
        "client_secret": str(c.get("google_drive_client_secret") or "").strip(),
        "refresh_token": str(c.get("google_drive_refresh_token") or "").strip(),
        "folder_id": str(c.get("google_drive_folder_id") or "").strip(),
    }


def is_gdrive_configured(cfg: Optional[Dict[str, str]] = None) -> bool:
    gd = get_gdrive_config(cfg)
    return bool(gd["client_id"] and gd["client_secret"] and gd["refresh_token"])


async def get_access_token(cfg: Optional[Dict[str, str]] = None) -> str:
    gd = get_gdrive_config(cfg)
    if not (gd["client_id"] and gd["client_secret"] and gd["refresh_token"]):
        raise RuntimeError("Credenciais OAuth2 do Google Drive não configuradas.")
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            OAUTH_TOKEN_URL,
            data={
                "client_id": gd["client_id"],
                "client_secret": gd["client_secret"],
                "refresh_token": gd["refresh_token"],
                "grant_type": "refresh_token",
            },
        )
    if resp.status_code != 200:
        raise RuntimeError(f"Falha ao renovar token do Google Drive ({resp.status_code}): {resp.text[:200]}")
    token = str(resp.json().get("access_token") or "").strip()
    if not token:
        raise RuntimeError("Google OAuth2 não retornou access_token.")
    return token


async def ensure_drive_folder(token: str, folder_id: str = "", folder_name: str = DRIVE_FOLDER_DEFAULT) -> str:
    if folder_id:
        return folder_id
    headers = {"Authorization": f"Bearer {token}"}
    q = f"name='{folder_name}' and mimeType='application/vnd.google-apps.folder' and trashed=false"
    async with httpx.AsyncClient(timeout=15.0) as client:
        search_res = await client.get(
            DRIVE_FILES_URL,
            params={"q": q, "fields": "files(id,name)", "pageSize": 1},
            headers=headers,
        )
        if search_res.status_code == 200:
            files = search_res.json().get("files") or []
            if files:
                return str(files[0]["id"])
        create_res = await client.post(
            DRIVE_FILES_URL,
            headers={**headers, "Content-Type": "application/json"},
            json={"name": folder_name, "mimeType": "application/vnd.google-apps.folder"},
        )
        if create_res.status_code not in (200, 201):
            raise RuntimeError(f"Falha ao criar pasta no Google Drive: {create_res.text[:200]}")
        return str(create_res.json()["id"])


async def upload_video_to_gdrive(
    local_path: Path,
    filename: str,
    cfg: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    token = await get_access_token(cfg)
    gd = get_gdrive_config(cfg)
    folder_id = await ensure_drive_folder(token, folder_id=gd["folder_id"])

    metadata = {"name": filename, "parents": [folder_id], "mimeType": "video/mp4"}
    boundary = f"----AFOsDriveBoundary{uuid.uuid4().hex}"
    meta_part = (
        f"--{boundary}\r\n"
        f"Content-Type: application/json; charset=UTF-8\r\n\r\n"
        f"{json.dumps(metadata, ensure_ascii=False)}\r\n"
    ).encode("utf-8")
    file_header = (
        f"--{boundary}\r\n"
        f"Content-Type: video/mp4\r\n\r\n"
    ).encode("utf-8")
    closing = f"\r\n--{boundary}--\r\n".encode("utf-8")
    body = meta_part + file_header + local_path.read_bytes() + closing

    async with httpx.AsyncClient(timeout=120.0) as client:
        resp = await client.post(
            DRIVE_UPLOAD_URL,
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": f"multipart/related; boundary={boundary}",
            },
            content=body,
        )
    if resp.status_code not in (200, 201):
        raise RuntimeError(f"Upload para Google Drive falhou ({resp.status_code}): {resp.text[:240]}")
    data = resp.json()
    return {
        "file_id": str(data.get("id") or ""),
        "web_view_link": str(data.get("webViewLink") or ""),
        "size_bytes": int(data.get("size") or local_path.stat().st_size),
        "folder_id": folder_id,
    }


async def download_gdrive_file_bytes(
    file_id: str,
    cfg: Optional[Dict[str, str]] = None,
    range_header: str = "",
) -> Tuple[bytes, str, int, Dict[str, str]]:
    token = await get_access_token(cfg)
    url = f"{DRIVE_FILES_URL}/{file_id}?alt=media"
    req_headers: Dict[str, str] = {"Authorization": f"Bearer {token}"}
    if range_header:
        req_headers["Range"] = range_header
    async with httpx.AsyncClient(timeout=60.0, follow_redirects=True) as client:
        resp = await client.get(url, headers=req_headers)
    if resp.status_code not in (200, 206):
        raise RuntimeError(f"Falha ao ler vídeo do Google Drive ({resp.status_code}).")
    ctype = resp.headers.get("content-type", "video/mp4").split(";")[0].strip()
    extra_headers: Dict[str, str] = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=3600",
    }
    if resp.headers.get("content-range"):
        extra_headers["Content-Range"] = resp.headers["content-range"]
    return resp.content, ctype, resp.status_code, extra_headers


async def delete_gdrive_file(file_id: str, cfg: Optional[Dict[str, str]] = None) -> bool:
    if not file_id:
        return False
    try:
        token = await get_access_token(cfg)
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.delete(
                f"{DRIVE_FILES_URL}/{file_id}",
                headers={"Authorization": f"Bearer {token}"},
            )
        return resp.status_code in (200, 204)
    except Exception:
        return False
