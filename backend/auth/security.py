"""Database initialization and security models using Werkzeug password hashing."""

import sqlite3
from typing import Optional, Dict, Any
from werkzeug.security import generate_password_hash, check_password_hash

from backend.database.models import get_db_connection


def init_db():
    """Initializes local SQLite database with users and scan_history tables."""
    conn = get_db_connection()
    cursor = conn.cursor()

    # Users Table
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            full_name TEXT,
            password_hash TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    """)

    # Scan History Table
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS scan_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            crop_label TEXT,
            disease_label TEXT,
            ai_confidence REAL,
            affected_area_pct REAL,
            severity TEXT,
            spray_decision TEXT,
            spray_quantity_ml REAL,
            timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        );
    """)

    conn.commit()
    conn.close()


def register_user(username: str, full_name: Optional[str], password: str) -> Optional[Dict[str, Any]]:
    """Registers a new user with hashed password.

    Returns:
        dict: User dictionary without password_hash, or None if username already exists.
    """
    conn = get_db_connection()
    cursor = conn.cursor()

    # Check for existing username
    cursor.execute("SELECT id FROM users WHERE username = ?", (username,))
    if cursor.fetchone():
        conn.close()
        return None

    # Use secure PBKDF2:SHA256 / scrypt hashing via Werkzeug
    password_hash = generate_password_hash(password, method="pbkdf2:sha256")

    cursor.execute(
        "INSERT INTO users (username, full_name, password_hash) VALUES (?, ?, ?)",
        (username, full_name or "", password_hash)
    )
    conn.commit()
    user_id = cursor.lastrowid

    cursor.execute("SELECT id, username, full_name, created_at FROM users WHERE id = ?", (user_id,))
    row = cursor.fetchone()
    conn.close()

    return dict(row) if row else None


def authenticate_user(username: str, password: str) -> Optional[Dict[str, Any]]:
    """Authenticates username and password against stored hash.

    Returns:
        dict: User dictionary without password_hash if authenticated, else None.
    """
    conn = get_db_connection()
    cursor = conn.cursor()

    cursor.execute("SELECT id, username, full_name, password_hash, created_at FROM users WHERE username = ?", (username,))
    row = cursor.fetchone()
    conn.close()

    if not row:
        return None

    if not check_password_hash(row["password_hash"], password):
        return None

    return {
        "id": row["id"],
        "username": row["username"],
        "full_name": row["full_name"],
        "created_at": row["created_at"]
    }


def get_user_by_id(user_id: int) -> Optional[Dict[str, Any]]:
    """Retrieves user details by user_id."""
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id, username, full_name, created_at FROM users WHERE id = ?", (user_id,))
    row = cursor.fetchone()
    conn.close()

    return dict(row) if row else None
