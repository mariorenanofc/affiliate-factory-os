import json
import os
import queue
import re
import secrets
import sqlite3
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

try:
    import psycopg
    from psycopg.rows import dict_row
except ImportError:  # local dev without psycopg installed falls back to sqlite3
    psycopg = None  # type: ignore[assignment]
    dict_row = None  # type: ignore[assignment]

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
MEDIA_DIR = BASE_DIR / "media"
DB_PATH = DATA_DIR / "affiliate_os.db"


def _load_env_file_var(path: Path, key: str) -> str:
    if not path.exists():
        return ""
    try:
        for line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#") or "=" not in stripped:
                continue
            k, v = stripped.split("=", 1)
            if k.strip() == key:
                return v.strip().strip('"').strip("'")
    except Exception:
        return ""
    return ""


def _get_database_url() -> str:
    url = str(os.environ.get("DATABASE_URL") or "").strip()
    if not url:
        for env_path in (BASE_DIR / ".env", BASE_DIR.parent.parent / ".env.local", BASE_DIR.parent.parent / ".env"):
            url = _load_env_file_var(env_path, "DATABASE_URL")
            if url:
                os.environ["DATABASE_URL"] = url
                break
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://") :]
    return url


def is_postgres() -> bool:
    return bool(_get_database_url()) and psycopg is not None


def _replace_qmarks_outside_quotes(sql: str) -> str:
    """Converte placeholders '?' do SQLite para '%s' do psycopg sem alterar strings literais."""
    out: List[str] = []
    in_single = False
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]
        if ch == "'":
            if in_single and i + 1 < n and sql[i + 1] == "'":
                out.append("''")
                i += 2
                continue
            in_single = not in_single
            out.append(ch)
        elif ch == "?" and not in_single:
            out.append("%s")
        else:
            out.append(ch)
        i += 1
    return "".join(out)


def _adapt_sql_for_pg(sql: str, for_single_insert_returning: bool = True) -> Tuple[str, bool]:
    """Adapta SQL escrito para SQLite para rodar com segurança em PostgreSQL."""
    cleaned = sql.strip()
    if not cleaned:
        return "", False

    # Ignora PRAGMAs específicos de SQLite
    if re.match(r"^PRAGMA\b", cleaned, flags=re.IGNORECASE):
        return "", False

    # DDL: AUTOINCREMENT -> SERIAL PRIMARY KEY, REAL -> DOUBLE PRECISION
    cleaned = re.sub(
        r"\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b",
        "SERIAL PRIMARY KEY",
        cleaned,
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(r"\bREAL\b", "DOUBLE PRECISION", cleaned, flags=re.IGNORECASE)

    # ALTER TABLE ADD COLUMN -> ADD COLUMN IF NOT EXISTS (evita abortar transação PG)
    cleaned = re.sub(
        r"\bADD\s+COLUMN\s+(?!IF\s+NOT\s+EXISTS\b)",
        "ADD COLUMN IF NOT EXISTS ",
        cleaned,
        flags=re.IGNORECASE,
    )

    # INSERT OR IGNORE INTO ... -> INSERT INTO ... ON CONFLICT DO NOTHING
    is_insert_or_ignore = bool(
        re.match(r"^INSERT\s+OR\s+IGNORE\s+INTO\b", cleaned, flags=re.IGNORECASE)
    )
    if is_insert_or_ignore:
        cleaned = re.sub(
            r"^INSERT\s+OR\s+IGNORE\s+INTO\b",
            "INSERT INTO",
            cleaned,
            flags=re.IGNORECASE,
        )
        if not re.search(r"\bON\s+CONFLICT\b", cleaned, flags=re.IGNORECASE):
            cleaned = cleaned.rstrip(";") + " ON CONFLICT DO NOTHING"

    cleaned = _replace_qmarks_outside_quotes(cleaned)

    wants_returning_id = False
    if (
        for_single_insert_returning
        and re.match(r"^INSERT\s+INTO\b", cleaned, flags=re.IGNORECASE)
        and not re.search(r"\bON\s+CONFLICT\b", cleaned, flags=re.IGNORECASE)
        and not re.search(r"\bRETURNING\b", cleaned, flags=re.IGNORECASE)
        and not re.match(r"^INSERT\s+INTO\s+settings\b", cleaned, flags=re.IGNORECASE)
    ):
        cleaned = cleaned.rstrip(";") + " RETURNING id"
        wants_returning_id = True

    return cleaned, wants_returning_id


class _PgCursorWrapper:
    """Wrapper compatível com sqlite3.Cursor para consultas no PostgreSQL (Neon)."""

    def __init__(self, cur: Any) -> None:
        self._cur = cur
        self.lastrowid: int = 0
        self._pending_row: Optional[Dict[str, Any]] = None

    def execute(self, sql: str, params: Tuple[Any, ...] | List[Any] = ()) -> "_PgCursorWrapper":
        pg_sql, wants_returning_id = _adapt_sql_for_pg(sql, for_single_insert_returning=True)
        self._pending_row = None
        self.lastrowid = 0
        if not pg_sql:
            return self
        self._cur.execute(pg_sql, tuple(params) if params else None)
        if wants_returning_id:
            row = self._cur.fetchone()
            if row and "id" in row:
                self.lastrowid = int(row["id"])
            self._pending_row = row
        return self

    def executemany(self, sql: str, seq_of_params: Iterable[Any]) -> "_PgCursorWrapper":
        pg_sql, _ = _adapt_sql_for_pg(sql, for_single_insert_returning=False)
        self._pending_row = None
        self.lastrowid = 0
        if pg_sql:
            self._cur.executemany(pg_sql, list(seq_of_params))
        return self

    def executescript(self, script: str) -> "_PgCursorWrapper":
        # Divide o script DDL por ';' respeitando strings entre aspas simples
        statements: List[str] = []
        buf: List[str] = []
        in_single = False
        i = 0
        n = len(script)
        while i < n:
            ch = script[i]
            if ch == "'":
                if in_single and i + 1 < n and script[i + 1] == "'":
                    buf.append("''")
                    i += 2
                    continue
                in_single = not in_single
                buf.append(ch)
            elif ch == ";" and not in_single:
                stmt = "".join(buf).strip()
                if stmt:
                    statements.append(stmt)
                buf = []
            else:
                buf.append(ch)
            i += 1
        tail = "".join(buf).strip()
        if tail:
            statements.append(tail)

        for stmt in statements:
            self.execute(stmt)
        return self

    def fetchone(self) -> Optional[Dict[str, Any]]:
        if self._pending_row is not None:
            row = self._pending_row
            self._pending_row = None
            return row
        return self._cur.fetchone()

    def fetchall(self) -> List[Dict[str, Any]]:
        return list(self._cur.fetchall())

    @property
    def rowcount(self) -> int:
        return int(getattr(self._cur, "rowcount", 0) or 0)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._cur, name)


class _PgConnWrapper:
    """Wrapper compatível com sqlite3.Connection para PostgreSQL (Neon)."""

    def __init__(self, conn: Any, pool: Optional["_PgConnectionPool"] = None) -> None:
        self._conn = conn
        self._pool = pool
        self._released = False

    def cursor(self) -> _PgCursorWrapper:
        return _PgCursorWrapper(self._conn.cursor(row_factory=dict_row))

    def execute(self, sql: str, params: Tuple[Any, ...] | List[Any] = ()) -> _PgCursorWrapper:
        cur = self.cursor()
        return cur.execute(sql, params)

    def commit(self) -> None:
        self._conn.commit()

    def rollback(self) -> None:
        self._conn.rollback()

    def close(self) -> None:
        if self._released:
            return
        self._released = True
        if self._pool is not None:
            self._pool.release(self._conn)
        else:
            self._conn.close()


class _PgConnectionPool:
    """Pool thread-safe leve para conexões Neon Postgres com fail-fast e reutilização."""

    def __init__(self, db_url: str, max_size: int = 12) -> None:
        self.db_url = db_url
        self.max_size = max_size
        self._idle: queue.LifoQueue[Tuple[Any, float]] = queue.LifoQueue(maxsize=max_size)
        self._connect_timeout = max(2, int(os.environ.get("DB_CONNECT_TIMEOUT", "5") or 5))
        self._stmt_timeout_ms = max(2000, int(os.environ.get("DB_STATEMENT_TIMEOUT_MS", "15000") or 15000))
        self._max_idle_sec = max(30.0, float(os.environ.get("DB_POOL_MAX_IDLE_SEC", "90") or 90))

    def _open_raw(self) -> Any:
        try:
            raw = psycopg.connect(
                self.db_url,
                row_factory=dict_row,
                connect_timeout=self._connect_timeout,
                keepalives=1,
                keepalives_idle=30,
                keepalives_interval=10,
                keepalives_count=3,
                tcp_user_timeout=8000,
            )
        except TypeError:
            raw = psycopg.connect(
                self.db_url,
                row_factory=dict_row,
                connect_timeout=self._connect_timeout,
            )
        try:
            raw.execute(f"SET statement_timeout = {int(self._stmt_timeout_ms)}")
            raw.commit()
        except Exception:
            try:
                raw.rollback()
            except Exception:
                pass
        return raw

    def acquire(self) -> _PgConnWrapper:
        now_m = time.monotonic()
        while True:
            try:
                raw, last_used_m = self._idle.get_nowait()
            except queue.Empty:
                return _PgConnWrapper(self._open_raw(), pool=self)
            try:
                if (now_m - last_used_m) > self._max_idle_sec:
                    try:
                        raw.close()
                    except Exception:
                        pass
                    continue
                if getattr(raw, "closed", False) or getattr(raw, "broken", False):
                    try:
                        raw.close()
                    except Exception:
                        pass
                    continue
                return _PgConnWrapper(raw, pool=self)
            except Exception:
                continue

    def release(self, raw: Any) -> None:
        try:
            if getattr(raw, "closed", False) or getattr(raw, "broken", False):
                raw.close()
                return
            try:
                raw.rollback()
            except Exception:
                try:
                    raw.close()
                except Exception:
                    pass
                return
            try:
                self._idle.put_nowait((raw, time.monotonic()))
            except queue.Full:
                raw.close()
        except Exception:
            pass

    def close_all(self) -> None:
        while True:
            try:
                raw, _ = self._idle.get_nowait()
            except queue.Empty:
                break
            try:
                raw.close()
            except Exception:
                pass


_PG_POOL_LOCK = threading.Lock()
_PG_POOL: Optional[_PgConnectionPool] = None


def _get_pg_pool(db_url: str) -> _PgConnectionPool:
    global _PG_POOL
    if _PG_POOL is not None and _PG_POOL.db_url == db_url:
        return _PG_POOL
    with _PG_POOL_LOCK:
        if _PG_POOL is not None and _PG_POOL.db_url != db_url:
            _PG_POOL.close_all()
            _PG_POOL = None
        if _PG_POOL is None:
            pool_size = max(4, min(20, int(os.environ.get("DB_POOL_SIZE", "12") or 12)))
            _PG_POOL = _PgConnectionPool(db_url, max_size=pool_size)
        return _PG_POOL


def close_pg_pool() -> None:
    global _PG_POOL
    with _PG_POOL_LOCK:
        if _PG_POOL is not None:
            _PG_POOL.close_all()
            _PG_POOL = None


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_conn() -> Any:
    db_url = _get_database_url()
    if db_url and psycopg is not None:
        return _get_pg_pool(db_url).acquire()
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False, timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def row_to_dict(row: Any) -> Optional[Dict[str, Any]]:
    if row is None:
        return None
    d = dict(row)
    for key in list(d.keys()):
        if key.endswith("_json") and isinstance(d[key], str):
            try:
                d[key] = json.loads(d[key])
            except Exception:
                pass
    return d


def init_db() -> None:
    conn = get_conn()
    cur = conn.cursor()

    cur.executescript(
        """
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS niche_profiles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            slug TEXT NOT NULL UNIQUE,
            description TEXT NOT NULL,
            account_label TEXT NOT NULL DEFAULT 'Conta Principal (CPF 1)',
            vitrine_rule TEXT NOT NULL DEFAULT 'niche_80',
            target_commission_min REAL NOT NULL DEFAULT 12.0,
            default_voice TEXT NOT NULL DEFAULT 'pt-BR-FranciscaNeural',
            accent_color TEXT NOT NULL DEFAULT '#f97316',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS products (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            niche_profile_id INTEGER,
            title TEXT NOT NULL,
            platform TEXT NOT NULL DEFAULT 'shopee',
            category TEXT NOT NULL DEFAULT 'Casa & Cozinha',
            original_url TEXT NOT NULL DEFAULT '',
            affiliate_url TEXT NOT NULL DEFAULT '',
            sub_id TEXT NOT NULL DEFAULT '',
            price REAL NOT NULL DEFAULT 0.0,
            commission_rate REAL NOT NULL DEFAULT 15.0,
            estimated_commission REAL NOT NULL DEFAULT 0.0,
            sales_count INTEGER NOT NULL DEFAULT 85,
            affiliate_competition INTEGER NOT NULL DEFAULT 45,
            has_ranking_video INTEGER NOT NULL DEFAULT 0,
            blue_ocean_score INTEGER NOT NULL DEFAULT 80,
            image_url TEXT NOT NULL DEFAULT '',
            cutout_path TEXT NOT NULL DEFAULT '',
            in_vitrine INTEGER NOT NULL DEFAULT 1,
            visual_style TEXT NOT NULL DEFAULT 'studio_lifestyle',
            compliance_status TEXT NOT NULL DEFAULT 'approved',
            compliance_notes_json TEXT NOT NULL DEFAULT '[]',
            source_tag TEXT NOT NULL DEFAULT 'curated_radar',
            created_at TEXT NOT NULL,
            FOREIGN KEY (niche_profile_id) REFERENCES niche_profiles(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS creative_jobs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            product_id INTEGER NOT NULL,
            hook TEXT NOT NULL,
            narration_script TEXT NOT NULL,
            captions_json TEXT NOT NULL DEFAULT '[]',
            hashtags_shopee TEXT NOT NULL DEFAULT '',
            hashtags_social TEXT NOT NULL DEFAULT '',
            dm_keyword TEXT NOT NULL DEFAULT 'QUERO',
            dm_reply_text TEXT NOT NULL DEFAULT '',
            visual_prompt TEXT NOT NULL DEFAULT '',
            voice_id TEXT NOT NULL DEFAULT 'pt-BR-FranciscaNeural',
            audio_url TEXT NOT NULL DEFAULT '',
            cutout_url TEXT NOT NULL DEFAULT '',
            scene_url TEXT NOT NULL DEFAULT '',
            video_url TEXT NOT NULL DEFAULT '',
            duration_sec REAL NOT NULL DEFAULT 12.0,
            render_engine TEXT NOT NULL DEFAULT 'remotion_or_ffmpeg',
            compliance_audit_json TEXT NOT NULL DEFAULT '{}',
            channels_json TEXT NOT NULL DEFAULT '["shopee_video","meli_clips","instagram_reels"]',
            status TEXT NOT NULL DEFAULT 'ready',
            created_at TEXT NOT NULL,
            FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS copilot_threads (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS copilot_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            thread_id INTEGER NOT NULL DEFAULT 1,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            candidates_json TEXT NOT NULL DEFAULT '[]',
            missing_inputs_json TEXT NOT NULL DEFAULT '[]',
            executed_actions_json TEXT NOT NULL DEFAULT '[]',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS creative_metric_snapshots (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            creative_job_id INTEGER NOT NULL,
            views_count INTEGER NOT NULL DEFAULT 0,
            sales_count INTEGER NOT NULL DEFAULT 0,
            delta_views INTEGER NOT NULL DEFAULT 0,
            delta_sales INTEGER NOT NULL DEFAULT 0,
            recorded_at TEXT NOT NULL,
            FOREIGN KEY (creative_job_id) REFERENCES creative_jobs(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS dispatch_templates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            profile_id INTEGER NOT NULL DEFAULT 1,
            store_key TEXT NOT NULL DEFAULT 'DEFAULT',
            mode TEXT NOT NULL DEFAULT 'simple',
            title_emoji TEXT NOT NULL DEFAULT '🛍️',
            cta_text TEXT NOT NULL DEFAULT '👉Link p/ comprar:',
            price_before_emoji TEXT NOT NULL DEFAULT '💸',
            price_after_emoji TEXT NOT NULL DEFAULT '🚨',
            footer_text TEXT NOT NULL DEFAULT 'Promoção sujeita a alteração de preço e estoque.',
            raw_template TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,
            UNIQUE(profile_id, store_key)
        );

        CREATE TABLE IF NOT EXISTS story_templates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            profile_id INTEGER NOT NULL DEFAULT 1,
            variant TEXT NOT NULL DEFAULT 'default',
            layout TEXT NOT NULL DEFAULT 'padrao',
            colors_json TEXT NOT NULL DEFAULT '{}',
            background_image_url TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,
            UNIQUE(profile_id, variant)
        );

        CREATE TABLE IF NOT EXISTS coupons (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            profile_id INTEGER NOT NULL DEFAULT 1,
            store_key TEXT NOT NULL DEFAULT 'shopee',
            code TEXT NOT NULL,
            discount_value TEXT NOT NULL DEFAULT '',
            discount_type TEXT NOT NULL DEFAULT 'percent',
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            coupon_url TEXT NOT NULL DEFAULT '',
            expires_at TEXT NOT NULL DEFAULT '',
            is_featured INTEGER NOT NULL DEFAULT 0,
            last_used_at TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS bio_links (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            profile_id INTEGER NOT NULL DEFAULT 1,
            label TEXT NOT NULL,
            url TEXT NOT NULL,
            icon_key TEXT NOT NULL DEFAULT 'link',
            accent_color TEXT NOT NULL DEFAULT '#ea580c',
            sort_order INTEGER NOT NULL DEFAULT 0,
            clicks_count INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS group_rotators (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            profile_id INTEGER NOT NULL DEFAULT 1,
            slug TEXT NOT NULL UNIQUE,
            title TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS group_rotator_targets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            rotator_id INTEGER NOT NULL,
            name TEXT NOT NULL,
            invite_url TEXT NOT NULL,
            current_members INTEGER NOT NULL DEFAULT 1,
            max_members INTEGER NOT NULL DEFAULT 1024,
            clicks_count INTEGER NOT NULL DEFAULT 0,
            is_active INTEGER NOT NULL DEFAULT 1,
            sort_order INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (rotator_id) REFERENCES group_rotators(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS catalog_offers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            external_id TEXT NOT NULL UNIQUE,
            seller TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'home',
            title TEXT NOT NULL,
            image_url TEXT NOT NULL DEFAULT '',
            price REAL NOT NULL DEFAULT 0.0,
            price_from REAL,
            discount_pct INTEGER NOT NULL DEFAULT 0,
            product_url TEXT NOT NULL,
            is_trending INTEGER NOT NULL DEFAULT 0,
            commission_rate REAL NOT NULL DEFAULT 12.0,
            sales_count INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS scheduled_dispatches (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            profile_id INTEGER NOT NULL DEFAULT 1,
            product_id INTEGER,
            channel TEXT NOT NULL DEFAULT 'telegram',
            target_group TEXT NOT NULL DEFAULT '',
            origin TEXT NOT NULL DEFAULT 'manual',
            store_key TEXT NOT NULL DEFAULT 'shopee',
            payload_text TEXT NOT NULL DEFAULT '',
            media_url TEXT NOT NULL DEFAULT '',
            scheduled_for TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            sent_at TEXT NOT NULL DEFAULT '',
            error_message TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS dispatch_groups (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            profile_id INTEGER NOT NULL DEFAULT 1,
            name TEXT NOT NULL,
            preset_key TEXT NOT NULL DEFAULT 'vip_safe',
            target_group TEXT NOT NULL DEFAULT 'Achadinhos & Ofertas VIP',
            channel TEXT NOT NULL DEFAULT 'whatsapp_queue',
            enabled INTEGER NOT NULL DEFAULT 1,
            min_discount_pct REAL NOT NULL DEFAULT 15.0,
            price_min REAL NOT NULL DEFAULT 0.0,
            price_max REAL NOT NULL DEFAULT 150.0,
            min_sales INTEGER NOT NULL DEFAULT 0,
            keywords_required_json TEXT NOT NULL DEFAULT '[]',
            keywords_blocked_json TEXT NOT NULL DEFAULT '["ebook","digital","curso"]',
            stores_json TEXT NOT NULL DEFAULT '["shopee"]',
            daily_limit INTEGER NOT NULL DEFAULT 6,
            window_start TEXT NOT NULL DEFAULT '08:00',
            window_end TEXT NOT NULL DEFAULT '22:00',
            min_interval_minutes INTEGER NOT NULL DEFAULT 45,
            template TEXT NOT NULL DEFAULT '',
            approval_mode TEXT NOT NULL DEFAULT 'manual',
            queue_ttl_hours INTEGER NOT NULL DEFAULT 12,
            dedupe_days INTEGER NOT NULL DEFAULT 7,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS autopilot_routines (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            profile_id INTEGER NOT NULL DEFAULT 1,
            title TEXT NOT NULL,
            cron_time TEXT NOT NULL DEFAULT '07:00',
            days_of_week TEXT NOT NULL DEFAULT 'mon,tue,wed,thu,fri,sat,sun',
            niche_keywords TEXT NOT NULL DEFAULT '',
            max_price_brl REAL NOT NULL DEFAULT 100.0,
            min_commission_pct REAL NOT NULL DEFAULT 10.0,
            target_channel TEXT NOT NULL DEFAULT 'telegram',
            is_active INTEGER NOT NULL DEFAULT 1,
            last_run_at TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS group_monitoring_rules (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            profile_id INTEGER NOT NULL DEFAULT 1,
            source_group_name TEXT NOT NULL,
            target_channel TEXT NOT NULL DEFAULT 'telegram',
            target_group TEXT NOT NULL DEFAULT '',
            active_start_hour TEXT NOT NULL DEFAULT '08:00',
            active_end_hour TEXT NOT NULL DEFAULT '22:00',
            is_active INTEGER NOT NULL DEFAULT 1,
            captured_count INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS site_banners (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            profile_id INTEGER NOT NULL DEFAULT 1,
            banner_type TEXT NOT NULL DEFAULT 'hero',
            title TEXT NOT NULL,
            image_url TEXT NOT NULL,
            target_url TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS site_posts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            profile_id INTEGER NOT NULL DEFAULT 1,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            content TEXT NOT NULL DEFAULT '',
            cover_url TEXT NOT NULL DEFAULT '',
            category TEXT NOT NULL DEFAULT 'Resenha',
            status TEXT NOT NULL DEFAULT 'published',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS video_assets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            profile_id INTEGER NOT NULL DEFAULT 1,
            product_id INTEGER,
            source_url TEXT NOT NULL,
            platform TEXT NOT NULL DEFAULT 'generic',
            title TEXT NOT NULL DEFAULT '',
            duration_sec INTEGER NOT NULL DEFAULT 0,
            original_size_bytes INTEGER NOT NULL DEFAULT 0,
            compressed_size_bytes INTEGER NOT NULL DEFAULT 0,
            storage_provider TEXT NOT NULL DEFAULT 'local',
            gdrive_file_id TEXT NOT NULL DEFAULT '',
            playback_url TEXT NOT NULL DEFAULT '',
            remix_options_json TEXT NOT NULL DEFAULT '{}',
            status TEXT NOT NULL DEFAULT 'ready',
            error_message TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS agent_tasks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            acceptance_criteria TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'open',
            priority TEXT NOT NULL DEFAULT 'P1',
            created_by TEXT NOT NULL DEFAULT 'muse',
            blocked_reason TEXT NOT NULL DEFAULT '',
            commit_sha TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS agent_task_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            task_id INTEGER NOT NULL,
            author TEXT NOT NULL,
            message TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS product_identity_profiles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            product_id INTEGER NOT NULL,
            variant_label TEXT NOT NULL DEFAULT '',
            platform TEXT NOT NULL DEFAULT 'shopee',
            product_url TEXT NOT NULL DEFAULT '',
            category TEXT NOT NULL DEFAULT '',
            product_type TEXT NOT NULL DEFAULT '',
            overall_shape TEXT NOT NULL DEFAULT '',
            proportions TEXT NOT NULL DEFAULT '',
            colors_by_part_json TEXT NOT NULL DEFAULT '{}',
            material_finish TEXT NOT NULL DEFAULT '',
            visible_units_count INTEGER NOT NULL DEFAULT 1,
            visible_parts_json TEXT NOT NULL DEFAULT '[]',
            controls_and_accessories_json TEXT NOT NULL DEFAULT '[]',
            visible_text_markings TEXT NOT NULL DEFAULT '',
            non_product_scene_items_json TEXT NOT NULL DEFAULT '[]',
            promised_accessories_json TEXT NOT NULL DEFAULT '[]',
            excluded_accessories_json TEXT NOT NULL DEFAULT '[]',
            forbidden_substitutions_json TEXT NOT NULL DEFAULT '[]',
            allowed_movements_json TEXT NOT NULL DEFAULT '[]',
            unknown_details_json TEXT NOT NULL DEFAULT '[]',
            reference_images_json TEXT NOT NULL DEFAULT '[]',
            primary_image_url TEXT NOT NULL DEFAULT '',
            confidence TEXT NOT NULL DEFAULT 'low',
            human_review_pending_json TEXT NOT NULL DEFAULT '[]',
            conflict_flags_json TEXT NOT NULL DEFAULT '[]',
            validation_status TEXT NOT NULL DEFAULT 'pending',
            validation_block_reasons_json TEXT NOT NULL DEFAULT '[]',
            version INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS creative_fidelity_audits (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            creative_job_id INTEGER NOT NULL,
            product_id INTEGER NOT NULL,
            identity_profile_id INTEGER NOT NULL,
            identity_version INTEGER NOT NULL DEFAULT 1,
            compiled_prompt TEXT NOT NULL DEFAULT '',
            reference_images_json TEXT NOT NULL DEFAULT '[]',
            extracted_frames_json TEXT NOT NULL DEFAULT '[]',
            checklist_json TEXT NOT NULL DEFAULT '[]',
            failure_types_json TEXT NOT NULL DEFAULT '[]',
            result TEXT NOT NULL DEFAULT 'pending',
            reviewer TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            audited_at TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS offer_presentation_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            item_id TEXT NOT NULL DEFAULT '',
            normalized_url TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL DEFAULT '',
            source TEXT NOT NULL DEFAULT 'search_hot_offers',
            presented_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS shortlink_resolutions (
            short_url TEXT PRIMARY KEY,
            item_id TEXT NOT NULL DEFAULT '',
            canonical_url TEXT NOT NULL DEFAULT '',
            resolved_at TEXT NOT NULL
        );
        """
    )

    # Safe migrations for metrics and publish timestamp columns on creative_jobs
    for col_def in (
        "views_count INTEGER DEFAULT 0",
        "sales_count INTEGER DEFAULT 0",
        "published_at TEXT NOT NULL DEFAULT ''",
        "draft_checklist_json TEXT NOT NULL DEFAULT '{}'",
        "fidelity_state TEXT NOT NULL DEFAULT 'ficha_pendente'",
        "identity_profile_id INTEGER",
        "compiled_prompt_json TEXT NOT NULL DEFAULT '{}'",
        "fidelity_audit_required INTEGER NOT NULL DEFAULT 0",
    ):
        try:
            cur.execute(f"ALTER TABLE creative_jobs ADD COLUMN {col_def}")
        except Exception:
            pass

    for tbl_col in (
        ("video_assets", "is_third_party INTEGER NOT NULL DEFAULT 1"),
        ("scheduled_dispatches", "idempotency_key TEXT NOT NULL DEFAULT ''"),
        ("scheduled_dispatches", "dispatch_group_id INTEGER"),
        ("scheduled_dispatches", "expires_at TEXT NOT NULL DEFAULT ''"),
        ("scheduled_dispatches", "target_group_jid TEXT NOT NULL DEFAULT ''"),
        ("dispatch_groups", "target_group_jid TEXT NOT NULL DEFAULT ''"),
        ("catalog_offers", "sales_count INTEGER NOT NULL DEFAULT 0"),
    ):
        try:
            cur.execute(f"ALTER TABLE {tbl_col[0]} ADD COLUMN {tbl_col[1]}")
        except Exception:
            pass

    # Safe migrations on niche_profiles (Perfis, Bio & Site Config)
    for col_def in (
        "avatar_url TEXT NOT NULL DEFAULT ''",
        "bio_title TEXT NOT NULL DEFAULT ''",
        "bio_description TEXT NOT NULL DEFAULT ''",
        "site_theme_json TEXT NOT NULL DEFAULT '{}'",
        "publish_delay_minutes INTEGER NOT NULL DEFAULT 0",
        "show_coupon_interstitial INTEGER NOT NULL DEFAULT 0",
    ):
        try:
            cur.execute(f"ALTER TABLE niche_profiles ADD COLUMN {col_def}")
        except Exception:
            pass

    # Safe migrations on products (Oferta, Cupom, Gatilho, Atraso Anti-Concorrente)
    for col_def in (
        "old_price REAL NOT NULL DEFAULT 0.0",
        "coupon_code TEXT NOT NULL DEFAULT ''",
        "sales_trigger TEXT NOT NULL DEFAULT ''",
        "extra_info TEXT NOT NULL DEFAULT ''",
        "public_after TEXT NOT NULL DEFAULT ''",
        "price_alert_state TEXT NOT NULL DEFAULT ''",
        "normal_price REAL",
        "flash_sale_ends_at TEXT NOT NULL DEFAULT ''",
        "is_flash_sale INTEGER NOT NULL DEFAULT 0",
    ):
        try:
            cur.execute(f"ALTER TABLE products ADD COLUMN {col_def}")
            if is_postgres():
                conn.commit()
        except Exception:
            if is_postgres():
                conn.rollback()

    # Performance indexes for high-scale CRM queries (hundreds/thousands of products & jobs)
    for idx_sql in (
        "CREATE INDEX IF NOT EXISTS idx_products_created ON products(created_at DESC)",
        "CREATE INDEX IF NOT EXISTS idx_products_category ON products(category)",
        "CREATE INDEX IF NOT EXISTS idx_products_profile ON products(niche_profile_id)",
        "CREATE INDEX IF NOT EXISTS idx_creatives_product ON creative_jobs(product_id)",
        "CREATE INDEX IF NOT EXISTS idx_creatives_status_created ON creative_jobs(status, created_at DESC)",
        "CREATE INDEX IF NOT EXISTS idx_snapshots_job_date ON creative_metric_snapshots(creative_job_id, recorded_at DESC)",
    ):
        try:
            cur.execute(idx_sql)
            if is_postgres():
                conn.commit()
        except Exception:
            if is_postgres():
                conn.rollback()

    # Safe migration for thread_id on existing copilot_messages
    try:
        cur.execute("ALTER TABLE copilot_messages ADD COLUMN thread_id INTEGER NOT NULL DEFAULT 1")
        if is_postgres():
            conn.commit()
    except Exception:
        if is_postgres():
            conn.rollback()

    # Safe migrations for scheduled_dispatches (lock atômico, retries e auditoria)
    for col_def in (
        "locked_by TEXT NOT NULL DEFAULT ''",
        "locked_until TEXT NOT NULL DEFAULT ''",
        "retry_count INTEGER NOT NULL DEFAULT 0",
        "last_attempt_at TEXT NOT NULL DEFAULT ''",
        "audit_log_json TEXT NOT NULL DEFAULT '[]'",
    ):
        try:
            cur.execute(f"ALTER TABLE scheduled_dispatches ADD COLUMN {col_def}")
            if is_postgres():
                conn.commit()
        except Exception:
            if is_postgres():
                conn.rollback()

    cur.execute("SELECT COUNT(*) as cnt FROM copilot_threads")
    if cur.fetchone()["cnt"] == 0:
        now_seed = utc_now_iso()
        cur.execute(
            "INSERT INTO copilot_threads (id, title, created_at, updated_at) VALUES (1, 'Conversa Principal', ?, ?)",
            (now_seed, now_seed),
        )

    # Seed default settings if missing
    default_settings = {
        "gemini_api_key": os.environ.get("GEMINI_API_KEY", ""),
        "shopee_app_id": os.environ.get("SHOPEE_APP_ID", ""),
        "shopee_app_secret": os.environ.get("SHOPEE_APP_SECRET", ""),
        "meli_access_token": os.environ.get("MELI_ACCESS_TOKEN", ""),
        "meli_affiliate_tag": os.environ.get("MELI_AFFILIATE_TAG", ""),
        "youtube_api_key": os.environ.get("YOUTUBE_API_KEY", ""),
        "default_voice": "pt-BR-FranciscaNeural",
        "video_engine_mode": "hybrid_smart",
        "daily_goal_target": "3",
        "telegram_bot_token": os.environ.get("TELEGRAM_BOT_TOKEN", ""),
        "telegram_admin_chat_id": "",
        "telegram_channel_id": "",
        "shopee_video_extra_info": "",
        "mcp_access_token": os.environ.get("MCP_ACCESS_TOKEN", secrets.token_urlsafe(24)),
        "bot_behavior_json": json.dumps(
            {
                "auto_coupon_flow": True,
                "always_show_edit_dialog": False,
                "disable_auto_coupon_apply": False,
                "disable_post_group": False,
                "use_raw_product_image": False,
                "disable_unit_price": False,
                "no_reuse_sales_trigger": False,
                "no_reuse_extra_info": False,
                "no_reuse_cached_title": False,
                "auto_sales_trigger_ai": True,
            },
            ensure_ascii=False,
        ),
        "copilot_memory": json.dumps(
            {
                "preferred_niches": [
                    "Casa & Cozinha",
                    "Ferramentas & Utilidades",
                    "Limpeza Prática",
                ],
                "avoid_niches": ["Brinquedos sem Comissão Extra"],
                "min_commission_pct": 10.0,
                "target_audience": "35-55+ prático",
                "preferred_voice_rate": "+6%",
                "require_extra_commission": True,
                "notes": "Priorizar produtos com Comissão Extra (>=10%) e utilidade direta para casa, cozinha e ferramentas.",
            },
            ensure_ascii=False,
        ),
    }
    now = utc_now_iso()
    for k, v in default_settings.items():
        cur.execute(
            "INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)",
            (k, v, now),
        )

    # Seed default dispatch template & story template for profile 1
    cur.execute(
        """
        INSERT OR IGNORE INTO dispatch_templates (
            profile_id, store_key, mode, title_emoji, cta_text,
            price_before_emoji, price_after_emoji, footer_text, raw_template, updated_at
        ) VALUES (
            1, 'DEFAULT', 'simple', '🛍️', '👉Link p/ comprar:',
            '💸', '🚨', 'Promoção sujeita a alteração de preço e estoque.',
            '{{#gatilho_de_venda}}🔥 {{gatilho_de_venda}}\n\n{{/gatilho_de_venda}}🛍️ *{{titulo}}*\n{{#preco_de}}~{{preco_de}}~ {{/preco_de}}💸 *{{preco_por}}* 🚨\n{{#cupom}}🎟️ Use o cupom: *{{cupom}}*\n{{/cupom}}{{#informacao_extra}}ℹ️ {{informacao_extra}}\n{{/informacao_extra}}\n👉 *Compre aqui:* {{link_comissionado}}',
            ?
        )
        """,
        (now,),
    )
    cur.execute(
        """
        INSERT OR IGNORE INTO story_templates (
            profile_id, variant, layout, colors_json, background_image_url, updated_at
        ) VALUES (
            1, 'default', 'padrao', ?, '', ?
        )
        """,
        (
            json.dumps(
                {
                    "product_name": "#0f172a",
                    "old_price": "#64748b",
                    "new_price": "#ea580c",
                    "price_bg": "#fff7ed",
                    "installment": "#1e293b",
                }
            ),
            now,
        ),
    )

    # Seed multi-niche profiles (Bruna's 80/20 & Multi-Account strategy)
    cur.execute("SELECT COUNT(*) as cnt FROM niche_profiles")
    if cur.fetchone()["cnt"] == 0:
        profiles = [
            (
                "Casa & Cozinha Inteligente (80% Vitrine)",
                "casa-cozinha",
                "Utensílios práticos, organização e limpeza rápida. Altíssimo CTR para plantar o cookie de 7 dias na Shopee e aprovação fácil no ML Clips.",
                "Conta Principal (CPF 1)",
                "niche_80",
                14.0,
                "pt-BR-FranciscaNeural",
                "#f97316",
                now,
            ),
            (
                "Gadgets, Mesa & Tech Útil (80% Vitrine)",
                "gadgets-tech",
                "Suportes articulados, iluminação LED, cabos magnéticos e acessórios de home office com apelo visual imediato.",
                "Conta Secundária / Parceiro (CPF 2)",
                "niche_80",
                12.0,
                "pt-BR-AntonioNeural",
                "#06b6d4",
                now,
            ),
            (
                "Oportunidades Virais & Sazonais (20% Fora da Vitrine)",
                "oportunidades-20",
                "Produtos sazonais (Verão, Volta às Aulas, Presentes) postados apenas no feed de vídeos sem bagunçar a vitrine nichada do Instagram.",
                "Conta Principal (CPF 1)",
                "random_20_no_vitrine",
                15.0,
                "pt-BR-FranciscaNeural",
                "#8b5cf6",
                now,
            ),
        ]
        cur.executemany(
            """
            INSERT INTO niche_profiles
            (name, slug, description, account_label, vitrine_rule, target_commission_min, default_voice, accent_color, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            profiles,
        )

    # Seed initial high-potential Blue Ocean products ONLY ONCE (never resurrect after user deletes them)
    cur.execute("SELECT value FROM settings WHERE key = ?", ("demo_products_seeded",))
    seed_flag_row = cur.fetchone()
    already_seeded_demo = bool(seed_flag_row and str(seed_flag_row["value"]) == "yes")
    cur.execute("SELECT COUNT(*) as cnt FROM products")
    prod_cnt = int(cur.fetchone()["cnt"])
    if prod_cnt == 0 and not already_seeded_demo:
        seed_products = [
            (
                1,
                "Mini Seladora Portátil Recarregável USB 2 em 1 Corta e Fecha Embalagens",
                "shopee",
                "Casa & Cozinha",
                "https://shopee.com.br/search?keyword=mini+seladora+portatil+usb",
                "https://s.shopee.com.br/demo-seladora?sub_id1=shopee_video",
                "casa_cozinha_v1",
                29.90,
                18.0,
                5.38,
                94,
                38,
                0,
                94,
                "",
                "",
                1,
                "studio_lifestyle",
                "approved",
                json.dumps([
                    "Comissão excelente (18%) acima da meta de 12%.",
                    "Demanda validada (94 vendas) sem saturação de afiliados (38 promovendo).",
                    "Zero vídeos no ranking do anúncio — janela Oceano Azul aberta.",
                    "Produto 'isca' perfeito para ativar o Cookie de 7 dias da Shopee."
                ], ensure_ascii=False),
                "blue_ocean_seed",
                now,
            ),
            (
                1,
                "Dispenser Automático de Sabão Líquido Sensor Infravermelho Espuma USB",
                "mercadolivre",
                "Casa & Cozinha",
                "https://lista.mercadolivre.com.br/dispenser-automatico-sabao-espuma-sensor",
                "https://mercadolivre.com/sec/demo-dispenser",
                "meli_clips_v1",
                64.90,
                14.5,
                9.41,
                132,
                51,
                0,
                89,
                "",
                "",
                1,
                "studio_lifestyle",
                "approved",
                json.dumps([
                    "Forte apelo visual em vídeo vertical (espuma automática sem toque).",
                    "Apto para Shopee Vídeo, ML Clips e Instagram Dark simultaneamente."
                ], ensure_ascii=False),
                "blue_ocean_seed",
                now,
            ),
            (
                3,
                "Bolsa Térmica Impermeável Grande Lancheira Fitness Praia e Volta às Aulas",
                "shopee",
                "Sazonal Verão & Aulas",
                "https://shopee.com.br/search?keyword=bolsa+termica+impermeavel+lancheira",
                "https://s.shopee.com.br/demo-bolsa-termica?sub_id1=sazonal_20",
                "sazonal_verao_v1",
                47.50,
                19.0,
                9.03,
                76,
                29,
                0,
                96,
                "",
                "",
                0,
                "studio_lifestyle",
                "approved",
                json.dumps([
                    "Janela Sazonal T-35 dias: Pico duplo (Verão/Praia + Volta às Aulas).",
                    "Regra 80/20 aplicada: Marcado para NÃO ir à vitrine principal para manter coerência do perfil."
                ], ensure_ascii=False),
                "seasonal_forecast",
                now,
            ),
            (
                2,
                "Luminária de Monitor Barra LED Assimétrica USB Leitura Sem Reflexo",
                "mercadolivre",
                "Gadgets & Setup",
                "https://lista.mercadolivre.com.br/barra-led-monitor-assimetrica",
                "https://mercadolivre.com/sec/demo-lightbar",
                "tech_setup_v1",
                89.90,
                13.0,
                11.69,
                118,
                62,
                0,
                87,
                "",
                "",
                1,
                "dark_desk_glow",
                "approved",
                json.dumps([
                    "Ticket médio maior (R$ 89,90) com ótima comissão unitária (R$ 11,69).",
                    "Demonstração antes/depois de iluminação retém audiência nos primeiros 3 segundos."
                ], ensure_ascii=False),
                "viral_gringa_radar",
                now,
            ),
        ]
        cur.executemany(
            """
            INSERT INTO products (
                niche_profile_id, title, platform, category, original_url, affiliate_url, sub_id,
                price, commission_rate, estimated_commission, sales_count, affiliate_competition,
                has_ranking_video, blue_ocean_score, image_url, cutout_path, in_vitrine,
                visual_style, compliance_status, compliance_notes_json, source_tag, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            seed_products,
        )
        already_seeded_demo = True

    if prod_cnt > 0 or already_seeded_demo:
        cur.execute(
            """
            INSERT INTO settings (key, value, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at
            """,
            ("demo_products_seeded", "yes", utc_now_iso()),
        )

    if is_postgres():
        for tbl in ("copilot_threads", "niche_profiles", "products", "creative_jobs"):
            try:
                conn.execute(
                    f"SELECT setval(pg_get_serial_sequence('{tbl}', 'id'), COALESCE((SELECT MAX(id) FROM {tbl}), 1))"
                )
            except Exception:
                pass

    conn.commit()
    conn.close()


_SETTINGS_CACHE_LOCK = threading.Lock()
_SETTINGS_CACHE: Dict[str, Any] = {"ts": 0.0, "db_url": "", "data": None}
_SETTINGS_CACHE_TTL = 20.0


def invalidate_settings_cache() -> None:
    with _SETTINGS_CACHE_LOCK:
        _SETTINGS_CACHE["ts"] = 0.0
        _SETTINGS_CACHE["data"] = None


def get_all_settings(use_cache: bool = True) -> Dict[str, str]:
    db_url = _get_database_url()
    use_pg_cache = use_cache and bool(db_url and psycopg is not None)
    if use_pg_cache:
        now_ts = time.monotonic()
        with _SETTINGS_CACHE_LOCK:
            cached = _SETTINGS_CACHE.get("data")
            if (
                cached is not None
                and _SETTINGS_CACHE.get("db_url") == db_url
                and (now_ts - float(_SETTINGS_CACHE.get("ts") or 0.0)) < _SETTINGS_CACHE_TTL
            ):
                return dict(cached)

    conn = get_conn()
    rows = conn.execute("SELECT key, value FROM settings").fetchall()
    conn.close()
    result = {r["key"]: r["value"] for r in rows}
    env_fallbacks = {
        "gemini_api_key": "GEMINI_API_KEY",
        "groq_api_key": "GROQ_API_KEY",
        "shopee_app_id": "SHOPEE_APP_ID",
        "shopee_app_secret": "SHOPEE_APP_SECRET",
        "meli_access_token": "MELI_ACCESS_TOKEN",
        "youtube_api_key": "YOUTUBE_API_KEY",
        "telegram_bot_token": "TELEGRAM_BOT_TOKEN",
        "mcp_access_token": "MCP_ACCESS_TOKEN",
        "google_drive_client_id": "GOOGLE_DRIVE_CLIENT_ID",
        "google_drive_client_secret": "GOOGLE_DRIVE_CLIENT_SECRET",
        "google_drive_refresh_token": "GOOGLE_DRIVE_REFRESH_TOKEN",
        "google_drive_folder_id": "GOOGLE_DRIVE_FOLDER_ID",
    }
    for cfg_key, env_name in env_fallbacks.items():
        if not str(result.get(cfg_key) or "").strip():
            env_val = str(os.environ.get(env_name) or "").strip()
            if env_val:
                result[cfg_key] = env_val
    if use_pg_cache:
        with _SETTINGS_CACHE_LOCK:
            _SETTINGS_CACHE["ts"] = time.monotonic()
            _SETTINGS_CACHE["db_url"] = db_url
            _SETTINGS_CACHE["data"] = dict(result)
    return result


def get_cached_settings_fast() -> Dict[str, str]:
    """Retorna configurações em cache para /health sem abrir conexão com o banco."""
    db_url = _get_database_url()
    with _SETTINGS_CACHE_LOCK:
        cached = _SETTINGS_CACHE.get("data")
        if cached is not None and _SETTINGS_CACHE.get("db_url") == db_url:
            return dict(cached)
    return {}


def update_settings(updates: Dict[str, str]) -> Dict[str, str]:
    conn = get_conn()
    now = utc_now_iso()
    for k, v in updates.items():
        if v is not None:
            conn.execute(
                """
                INSERT INTO settings (key, value, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at
                """,
                (k, str(v).strip(), now),
            )
    if is_postgres():
        for tbl in ("copilot_threads", "niche_profiles", "products", "creative_jobs"):
            try:
                conn.execute(
                    f"SELECT setval(pg_get_serial_sequence('{tbl}', 'id'), COALESCE((SELECT MAX(id) FROM {tbl}), 1))"
                )
            except Exception:
                pass

    conn.commit()
    conn.close()
    invalidate_settings_cache()
    return get_all_settings(use_cache=False)
