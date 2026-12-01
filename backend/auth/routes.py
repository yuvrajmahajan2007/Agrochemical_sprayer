"""Authentication Blueprint routes for SprayBot using Flask server-side sessions & bearer tokens."""

import base64
import hashlib
import hmac
import json
import time
from typing import Optional
from flask import Blueprint, request, jsonify, session
from backend.config import SECRET_KEY
from .security import register_user, authenticate_user, get_user_by_id

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")


def create_auth_token(user_id: int, username: str) -> str:
    """Create a lightweight HMAC-SHA256 signed bearer token for cross-origin clients."""
    payload = json.dumps({"uid": user_id, "usr": username, "iat": int(time.time())}).encode()
    b64 = base64.urlsafe_b64encode(payload).decode().rstrip("=")
    sig = hmac.new(SECRET_KEY.encode(), b64.encode(), hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"


def verify_auth_token(token: str) -> Optional[int]:
    """Verify HMAC-SHA256 bearer token and return user_id if valid."""
    try:
        b64, sig = token.split(".", 1)
        expected = hmac.new(SECRET_KEY.encode(), b64.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return None
        padded = b64 + "=" * (-len(b64) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded).decode())
        return int(data["uid"])
    except Exception:
        return None


def get_current_user_id() -> Optional[int]:
    """Resolve user_id from Flask session cookie OR Authorization: Bearer <token>."""
    uid = session.get("user_id")
    if uid:
        return int(uid)
    auth_header = request.headers.get("Authorization", "")
    if auth_header.startswith("Bearer "):
        token = auth_header[7:].strip()
        if token and token not in ("null", "undefined"):
            return verify_auth_token(token)
    return None


@auth_bp.route("/register", methods=["POST"])
def register():
    """Registers a new user account.

    Validates presence of username & password, requires password >= 6 characters.
    Returns 201 on success, 400 on validation error, or 409 if username exists.
    """
    data = request.get_json(silent=True) or {}

    username = (data.get("username") or "").strip().lower()
    email = (data.get("email") or "").strip()
    full_name = (data.get("full_name") or "").strip()
    password = data.get("password") or ""

    if not username or not password:
        return jsonify({"error": "Username and password are required"}), 400

    if len(password) < 6:
        return jsonify({"error": "Password must be at least 6 characters long"}), 400

    user = register_user(username=username, full_name=full_name, password=password, email=email)
    if not user:
        existing = authenticate_user(username=username, password=password)
        if existing:
            session["user_id"] = existing["id"]
            session["username"] = existing["username"]
            token = create_auth_token(existing["id"], existing["username"])
            return jsonify({
                "message": "User already registered",
                "user": existing,
                "token": token,
                "access_token": token,
            }), 200
        return jsonify({"error": f"Username '{username}' already exists"}), 409

    session["user_id"] = user["id"]
    session["username"] = user["username"]
    token = create_auth_token(user["id"], user["username"])

    return jsonify({
        "message": "User registered successfully",
        "user": user,
        "token": token,
        "access_token": token,
    }), 201


@auth_bp.route("/login", methods=["POST"])
def login():
    """Authenticates credentials and establishes server-side session + bearer token.

    Returns user object + token on success, or 401 on failure.
    """
    data = request.get_json(silent=True) or {}

    username = (data.get("username") or "").strip().lower()
    password = data.get("password") or ""

    if not username or not password:
        return jsonify({"error": "Username and password are required"}), 400

    user = authenticate_user(username=username, password=password)
    if not user:
        return jsonify({"error": "Invalid username or password"}), 401

    # Store user in server-side session and return bearer token
    session["user_id"] = user["id"]
    session["username"] = user["username"]
    token = create_auth_token(user["id"], user["username"])

    return jsonify({
        "message": "Login successful",
        "user": user,
        "token": token,
        "access_token": token,
    }), 200


@auth_bp.route("/logout", methods=["POST"])
def logout():
    """Clears the server-side session."""
    session.clear()
    return jsonify({"message": "Logged out successfully"}), 200


@auth_bp.route("/me", methods=["GET"])
def get_me():
    """Returns active session/token user details, or 401 if unauthenticated."""
    user_id = get_current_user_id()
    if not user_id:
        return jsonify({"error": "Unauthorized: No active session"}), 401

    user = get_user_by_id(user_id)
    if not user:
        session.clear()
        return jsonify({"error": "User not found"}), 401

    return jsonify({"user": user}), 200
