"""Database connection and path configuration."""

import sqlite3
from pathlib import Path
from backend.config import DATABASE_PATH


def get_db_connection() -> sqlite3.Connection:
    """Returns an active SQLite database connection with row factory enabled."""
    DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DATABASE_PATH)
    conn.row_factory = sqlite3.Row
    return conn
