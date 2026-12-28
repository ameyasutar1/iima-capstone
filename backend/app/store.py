"""The CORN terminal's data, read from the Postgres database (the golden data source).

JSON screens come from app.terminal_files (written by the corn pipeline), pictures from media.images.
Each file is cached in memory until its updated_at changes, so a pipeline rebuild is picked up without a restart.

Connection settings come from environment variables only (never logged, never committed):
  - POSTGRES_URL or DATABASE_URL: a full connection URL (Vercel's Supabase integration sets POSTGRES_URL), or
  - PG_HOST, PG_PORT, PG_USER, PG_PASSWORD, PG_DB (default database: corn).
For local runs these can sit in a .env file at the repo root (git-ignored).
"""
from __future__ import annotations

import json
import os
import threading
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import psycopg

ENV_PATH = Path(__file__).resolve().parents[2] / ".env"      # repo root .env (local only, git-ignored)
_lock = threading.Lock()
_conn: psycopg.Connection | None = None
_text: dict[str, tuple[Any, str]] = {}                          # path -> (updated_at, json text)
_obj: dict[str, tuple[Any, Any]] = {}                           # path -> (updated_at, parsed)

# libpq refuses unknown URL parameters; hosted providers sometimes append their own (e.g. "supa=...").
LIBPQ_PARAMS = {"sslmode", "sslrootcert", "sslcert", "sslkey", "connect_timeout", "application_name",
                "options", "target_session_attrs", "channel_binding", "gssencmode"}


def _env(name: str) -> str | None:
    v = os.environ.get(name.upper()) or os.environ.get(name.lower())
    if v:
        return v.strip()
    if ENV_PATH.exists():
        for line in ENV_PATH.read_text().splitlines():
            if "=" in line and line.split("=", 1)[0].strip().lower() == name.lower():
                return line.split("=", 1)[1].strip().strip('"').strip("'") or None
    return None


def _url() -> str | None:
    url = _env("postgres_url") or _env("database_url")
    if not url:
        return None
    u = urlsplit(url)
    q = [(k, v) for k, v in parse_qsl(u.query) if k in LIBPQ_PARAMS]
    return urlunsplit((u.scheme, u.netloc, u.path, urlencode(q), ""))


def configured() -> bool:
    return bool(_url() or _env("pg_host"))


def _connect() -> psycopg.Connection:
    if not configured():
        raise psycopg.OperationalError("database not configured")
    # prepare_threshold=None: no server-side prepared statements, so transaction poolers (Supabase :6543) work.
    url = _url()
    if url:
        return psycopg.connect(url, autocommit=True, connect_timeout=5, prepare_threshold=None)
    return psycopg.connect(host=_env("pg_host"), port=_env("pg_port"), user=_env("pg_user"),
                           password=_env("pg_password"), dbname=_env("pg_db") or "corn",
                           autocommit=True, connect_timeout=5, prepare_threshold=None)


def query(sql: str, params=None) -> list[tuple]:
    """Run one read query on the shared connection (reconnects once if the connection dropped)."""
    global _conn
    with _lock:
        for attempt in (0, 1):
            try:
                if _conn is None or _conn.closed:
                    _conn = _connect()
                return _conn.execute(sql, params).fetchall()
            except psycopg.OperationalError:
                _conn = None
                if attempt:
                    raise


def text(path: str) -> str | None:
    """JSON text of one terminal file, or None if it has not been built."""
    r = query("SELECT updated_at FROM app.terminal_files WHERE path = %s", (path,))
    if not r:
        return None
    ts = r[0][0]
    hit = _text.get(path)
    if hit is None or hit[0] != ts:
        body = query("SELECT content::text FROM app.terminal_files WHERE path = %s", (path,))[0][0]
        _text[path] = (ts, body)
    return _text[path][1]


def obj(path: str) -> Any:
    """Parsed JSON of one terminal file (for the AI analyst), or None."""
    r = query("SELECT updated_at FROM app.terminal_files WHERE path = %s", (path,))
    if not r:
        return None
    ts = r[0][0]
    hit = _obj.get(path)
    if hit is None or hit[0] != ts:
        _obj[path] = (ts, json.loads(text(path)))
    return _obj[path][1]


def paths(prefix: str) -> list[str]:
    return [p for (p,) in query("SELECT path FROM app.terminal_files WHERE path LIKE %s ORDER BY path", (prefix + "%",))]


def images() -> list[dict]:
    return [{"name": n, **(m or {})} for n, m in query("SELECT name, meta FROM media.images ORDER BY year, kind")]


def image(name: str) -> bytes | None:
    r = query("SELECT png FROM media.images WHERE name = %s", (name,))
    return bytes(r[0][0]) if r else None


def health() -> dict:
    r = query("SELECT (SELECT count(*) FROM app.terminal_files), (SELECT count(*) FROM media.images), "
              "(SELECT max(updated_at) FROM app.terminal_files), (SELECT run_id FROM model.runs WHERE is_current)")[0]
    return {"terminal_files": r[0], "images": r[1], "last_built": r[2].isoformat() if r[2] else None, "current_run": r[3]}
