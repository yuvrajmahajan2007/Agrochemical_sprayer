"""Database initialization and security models using Werkzeug password hashing."""

import sqlite3
from typing import Optional, Dict, Any
from werkzeug.security import generate_password_hash, check_password_hash

from backend.database.models import get_db_connection, is_postgres


def init_db():
    """Initializes PostgreSQL or SQLite database with users and scan_history tables."""
    conn = get_db_connection()
    cursor = conn.cursor()

    if is_postgres():
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                username TEXT UNIQUE NOT NULL,
                email TEXT DEFAULT '',
                full_name TEXT DEFAULT '',
                password_hash TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        """)
        cursor.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT DEFAULT '';")
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS scan_history (
                id SERIAL PRIMARY KEY,
                user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                username TEXT DEFAULT '',
                crop_label TEXT,
                disease_label TEXT,
                ai_confidence REAL,
                affected_area_pct REAL,
                severity TEXT,
                spray_decision TEXT,
                spray_quantity_ml REAL,
                chemical TEXT DEFAULT '',
                timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        """)
        cursor.execute("ALTER TABLE scan_history ADD COLUMN IF NOT EXISTS username TEXT DEFAULT '';")
        cursor.execute("ALTER TABLE scan_history ADD COLUMN IF NOT EXISTS chemical TEXT DEFAULT '';")
    else:
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                email TEXT DEFAULT '',
                full_name TEXT,
                password_hash TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        """)
        try:
            cursor.execute("ALTER TABLE users ADD COLUMN email TEXT DEFAULT '';")
        except Exception:
            pass
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS scan_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER,
                username TEXT DEFAULT '',
                crop_label TEXT,
                disease_label TEXT,
                ai_confidence REAL,
                affected_area_pct REAL,
                severity TEXT,
                spray_decision TEXT,
                spray_quantity_ml REAL,
                chemical TEXT DEFAULT '',
                timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            );
        """)
        for col_sql in (
            "ALTER TABLE scan_history ADD COLUMN username TEXT DEFAULT '';",
            "ALTER TABLE scan_history ADD COLUMN chemical TEXT DEFAULT '';",
        ):
            try:
                cursor.execute(col_sql)
            except Exception:
                pass

    conn.commit()
    conn.close()


def register_user(
    username: str,
    full_name: Optional[str],
    password: str,
    email: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Registers a new user with hashed password.

    Returns:
        dict: User dictionary without password_hash, or None if username already exists.
    """
    clean_username = username.strip().lower()
    clean_email = (email or "").strip()
    conn = get_db_connection()
    cursor = conn.cursor()

    # Check for existing username
    cursor.execute("SELECT id FROM users WHERE LOWER(username) = ?", (clean_username,))
    if cursor.fetchone():
        conn.close()
        return None

    # Use secure PBKDF2:SHA256 hashing via Werkzeug
    password_hash = generate_password_hash(password, method="pbkdf2:sha256")

    if is_postgres():
        cursor.execute(
            "INSERT INTO users (username, email, full_name, password_hash) VALUES (?, ?, ?, ?) RETURNING id",
            (clean_username, clean_email, full_name or "", password_hash),
        )
        user_id = cursor.fetchone()["id"]
    else:
        cursor.execute(
            "INSERT INTO users (username, email, full_name, password_hash) VALUES (?, ?, ?, ?)",
            (clean_username, clean_email, full_name or "", password_hash),
        )
        user_id = cursor.lastrowid

    conn.commit()

    cursor.execute(
        "SELECT id, username, email, full_name, created_at FROM users WHERE id = ?",
        (user_id,),
    )
    row = cursor.fetchone()
    conn.close()

    return dict(row) if row else None


def authenticate_user(username: str, password: str) -> Optional[Dict[str, Any]]:
    """Authenticates username and password against stored hash.

    Returns:
        dict: User dictionary without password_hash if authenticated, else None.
    """
    clean_username = username.strip().lower()
    conn = get_db_connection()
    cursor = conn.cursor()

    cursor.execute(
        "SELECT id, username, email, full_name, password_hash, created_at FROM users WHERE LOWER(username) = ?",
        (clean_username,),
    )
    row = cursor.fetchone()
    conn.close()

    if not row:
        return None

    if not check_password_hash(row["password_hash"], password):
        return None

    return {
        "id": row["id"],
        "username": row["username"],
        "email": row["email"] or "",
        "full_name": row["full_name"],
        "created_at": str(row["created_at"]) if row["created_at"] else None,
    }


def get_user_by_id(user_id: int) -> Optional[Dict[str, Any]]:
    """Retrieves user details by user_id."""
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute(
        "SELECT id, username, email, full_name, created_at FROM users WHERE id = ?",
        (user_id,),
    )
    row = cursor.fetchone()
    conn.close()

    return dict(row) if row else None
