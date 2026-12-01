"""Database connection and path configuration (PostgreSQL via DATABASE_URL or SQLite fallback)."""

import os
import sqlite3
from typing import Any
from urllib.parse import urlparse, parse_qsl, urlencode, urlunparse
from backend.config import DATABASE_PATH


def is_postgres() -> bool:
    """Return True when DATABASE_URL is configured for PostgreSQL (e.g. Neon/Supabase/Render)."""
    url = os.getenv("DATABASE_URL", "").strip()
    return url.startswith("postgres://") or url.startswith("postgresql://")


class _PgCursorWrapper:
    """Thin wrapper adapting psycopg2 RealDictCursor to accept SQLite '?' placeholders."""

    def __init__(self, cursor: Any):
        self._cur = cursor

    def execute(self, sql: str, params: Any = None):
        pg_sql = sql.replace("?", "%s")
        if params is None:
            return self._cur.execute(pg_sql)
        return self._cur.execute(pg_sql, params)

    def fetchone(self):
        return self._cur.fetchone()

    def fetchall(self):
        return self._cur.fetchall()

    @property
    def lastrowid(self):
        return getattr(self._cur, "lastrowid", None)


class _PgConnWrapper:
    """Thin wrapper around psycopg2 connection matching sqlite3.Connection API."""

    def __init__(self, conn: Any):
        self._conn = conn

    def cursor(self):
        import psycopg2.extras
        return _PgCursorWrapper(self._conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor))

    def execute(self, sql: str, params: Any = None):
        cur = self.cursor()
        cur.execute(sql, params)
        return cur

    def commit(self):
        self._conn.commit()

    def close(self):
        self._conn.close()


def get_db_connection():
    """Return an active PostgreSQL (if DATABASE_URL is set) or SQLite connection."""
    if is_postgres():
        import psycopg2

        db_url = os.getenv("DATABASE_URL", "").strip()
        if db_url.startswith("postgres://"):
            db_url = "postgresql://" + db_url[len("postgres://"):]
        # Strip channel_binding query param (Neon URLs) if present so libpq/psycopg2 accepts sslmode=require cleanly
        parsed = urlparse(db_url)
        filtered_qs = [(k, v) for k, v in parse_qsl(parsed.query) if k.lower() != "channel_binding"]
        db_url = urlunparse(parsed._replace(query=urlencode(filtered_qs)))
        conn = psycopg2.connect(db_url)
        return _PgConnWrapper(conn)

    DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DATABASE_PATH)
    conn.row_factory = sqlite3.Row
    return conn
