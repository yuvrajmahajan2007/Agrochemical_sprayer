"""Authentication Blueprint routes for SprayBot using Flask server-side sessions."""

from flask import Blueprint, request, jsonify, session
from .security import register_user, authenticate_user, get_user_by_id

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")


@auth_bp.route("/register", methods=["POST"])
def register():
    """Registers a new user account.

    Validates presence of username & password, requires password >= 6 characters.
    Returns 201 on success, 400 on validation error, or 409 if username exists.
    """
    data = request.get_json(silent=True) or {}

    username = (data.get("username") or "").strip()
    full_name = (data.get("full_name") or "").strip()
    password = data.get("password") or ""

    if not username or not password:
        return jsonify({"error": "Username and password are required"}), 400

    if len(password) < 6:
        return jsonify({"error": "Password must be at least 6 characters long"}), 400

    user = register_user(username=username, full_name=full_name, password=password)
    if not user:
        return jsonify({"error": f"Username '{username}' already exists"}), 409

    return jsonify({
        "message": "User registered successfully",
        "user": user
    }), 201


@auth_bp.route("/login", methods=["POST"])
def login():
    """Authenticates credentials and establishes server-side session.

    Returns user object on success, or 401 on failure.
    """
    data = request.get_json(silent=True) or {}

    username = (data.get("username") or "").strip()
    password = data.get("password") or ""

    if not username or not password:
        return jsonify({"error": "Username and password are required"}), 400

    user = authenticate_user(username=username, password=password)
    if not user:
        return jsonify({"error": "Invalid username or password"}), 401

    # Store user in server-side session
    session["user_id"] = user["id"]
    session["username"] = user["username"]

    return jsonify({
        "message": "Login successful",
        "user": user
    }), 200


@auth_bp.route("/logout", methods=["POST"])
def logout():
    """Clears the server-side session."""
    session.clear()
    return jsonify({"message": "Logged out successfully"}), 200


@auth_bp.route("/me", methods=["GET"])
def get_me():
    """Returns active session user details, or 401 if unauthenticated."""
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"error": "Unauthorized: No active session"}), 401

    user = get_user_by_id(user_id)
    if not user:
        session.clear()
        return jsonify({"error": "User not found"}), 401

    return jsonify({"user": user}), 200
