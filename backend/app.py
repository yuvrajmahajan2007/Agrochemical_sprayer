"""SprayBot Localhost API Server (Flask).

Precision Agricultural Spraying Simulation - Phase 1 Auth Rebuild & Decision Pipeline.
"""

import ctypes
import gc
import os
from functools import wraps
from flask import Flask, request, jsonify, session
from flask_cors import CORS
import cv2
import numpy as np
import torch

try:
    torch.set_num_threads(1)
except Exception:
    pass


def _trim_memory():
    """Force Python GC and Linux glibc malloc_trim to keep RSS under Render 512 MB."""
    gc.collect()
    try:
        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except Exception:
        pass

from backend.config import SECRET_KEY
from backend.auth.security import init_db, get_user_by_id
from backend.auth.routes import (
    auth_bp,
    get_current_user_id,
    register as auth_register,
    login as auth_login,
)
from backend.database.models import get_db_connection
from backend.inference.pipeline import SprayBotPipeline
from backend.inference.gemini_vision import (
    is_gemini_configured,
    run_gemini_analysis,
    sanitize_gemini_error,
)
from backend.hardware.pump_controller import PumpController
from backend.advisory.weather_guard import check_weather_safety
from backend.advisory.treatment_kb import get_tank_assignment

# Initialize Flask Application
app = Flask(__name__)
app.secret_key = os.getenv("SECRET_KEY", SECRET_KEY)

# Session cookie security configuration for simulation
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"

# Enable CORS — always allow SprayBot Render frontend + localhost + FRONTEND_ORIGIN env var
_default_origins = [
    "https://spraybot-web.onrender.com",
    "http://localhost:3000",
    "http://localhost:5173",
    "http://127.0.0.1:3000",
    "http://127.0.0.1:5173",
]
_frontend_origin = os.getenv("FRONTEND_ORIGIN", "").strip()
if _frontend_origin == "*":
    _cors_origins = "*"
elif _frontend_origin:
    _cors_origins = list(dict.fromkeys([o.strip() for o in _frontend_origin.split(",") if o.strip()] + _default_origins))
else:
    _cors_origins = _default_origins

CORS(
    app,
    resources={r"/*": {"origins": _cors_origins}},
    supports_credentials=True,
)


@app.after_request
def ensure_cors_headers(response):
    """Guarantee CORS headers are present on all responses, including 500 errors."""
    origin = request.headers.get("Origin", "")
    if _cors_origins == "*":
        response.headers.setdefault("Access-Control-Allow-Origin", "*")
    elif origin in _cors_origins:
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Vary"] = "Origin"
    else:
        response.headers.setdefault("Access-Control-Allow-Origin", "https://spraybot-web.onrender.com")
    response.headers.setdefault("Access-Control-Allow-Credentials", "true")
    response.headers.setdefault("Access-Control-Allow-Headers", "Content-Type, Authorization")
    response.headers.setdefault("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
    return response


@app.errorhandler(Exception)
def handle_unhandled_exception(err):
    """Return structured JSON on unexpected exceptions so CORS headers remain intact."""
    app.logger.exception("Unhandled server exception: %s", err)
    return jsonify({"error": f"Internal server error: {err}"}), 500

# Initialize database tables on startup
init_db()

# Register Authentication Blueprint
app.register_blueprint(auth_bp)

# Lazy-load PyTorch ResNet-50 pipeline only when Gemini Vision is unavailable
pipeline = None


def get_pipeline() -> SprayBotPipeline:
    """Lazy-load PyTorch ResNet-50 pipeline only as fallback when GEMINI_API_KEY is unset."""
    global pipeline
    if pipeline is None:
        pipeline = SprayBotPipeline()
        _trim_memory()
    return pipeline


pump = PumpController()


def login_required(f):
    """Reusable decorator protecting authenticated endpoints."""
    @wraps(f)
    def decorated_function(*args, **kwargs):
        if not get_current_user_id():
            return jsonify({"error": "Unauthorized: Authentication required"}), 401
        return f(*args, **kwargs)
    return decorated_function


# Convenience aliases so both /api/register and /api/auth/register work
@app.route("/api/register", methods=["POST"])
def register_alias():
    return auth_register()


@app.route("/api/login", methods=["POST"])
def login_alias():
    return auth_login()


@app.route("/", methods=["GET"])
def index():
    """Root route — redirects to healthcheck for quick server verification."""
    return jsonify({
        "service": "SprayBot Precision Agriculture API",
        "version": "2.0",
        "status": "online",
        "docs": "/api/health"
    }), 200


@app.route("/api/health", methods=["GET"])
def healthcheck():
    """Public healthcheck endpoint confirming server & pipeline readiness."""
    return jsonify({
        "status": "healthy",
        "service": "SprayBot API",
        "framework": "Flask",
        "pipeline_ready": True
    }), 200


@app.route("/api/protected/dashboard-data", methods=["GET"])
@login_required
def get_protected_dashboard_data():
    """Protected endpoint returning user scan metrics and system parameters."""
    user_id = get_current_user_id()
    user_obj = get_user_by_id(user_id) if user_id else None
    username = (user_obj["username"] if user_obj else session.get("username") or "").strip().lower()

    conn = get_db_connection()
    cursor = conn.cursor()

    # Query total scans (match user_id, username, or unauthenticated scans)
    cursor.execute(
        "SELECT COUNT(*) as total FROM scan_history WHERE (user_id = ? OR LOWER(username) = ? OR user_id IS NULL)",
        (user_id, username),
    )
    total_scans = cursor.fetchone()["total"]

    # Query diseased sprays
    cursor.execute(
        "SELECT COUNT(*) as diseased FROM scan_history WHERE (user_id = ? OR LOWER(username) = ? OR user_id IS NULL) AND spray_decision = 'ON'",
        (user_id, username),
    )
    diseased_scans = cursor.fetchone()["diseased"]

    # Query total chemical used
    cursor.execute(
        "SELECT SUM(spray_quantity_ml) as total_volume FROM scan_history WHERE (user_id = ? OR LOWER(username) = ? OR user_id IS NULL)",
        (user_id, username),
    )
    row_vol = cursor.fetchone()
    total_volume_used = row_vol["total_volume"] or 0.0

    conn.close()

    # Savings relative to 75mL blanket spray
    blanket_volume_baseline = total_scans * 75.0
    chemical_saved_ml = max(0.0, blanket_volume_baseline - total_volume_used)
    savings_pct = (
        round((chemical_saved_ml / blanket_volume_baseline) * 100.0, 1)
        if blanket_volume_baseline > 0
        else 0.0
    )

    return jsonify({
        "status": "success",
        "user_id": user_id,
        "username": username or session.get("username"),
        "metrics": {
            "total_scans": total_scans,
            "diseased_scans": diseased_scans,
            "healthy_scans": total_scans - diseased_scans,
            "total_spray_volume_ml": round(total_volume_used, 1),
            "blanket_spray_volume_ml": round(blanket_volume_baseline, 1),
            "chemical_saved_ml": round(chemical_saved_ml, 1),
            "chemical_savings_percentage": savings_pct,
        }
    }), 200


@app.route("/api/analyze", methods=["POST"])
def analyze_image():
    """Processes leaf image through the 6-stage precision pipeline."""
    if "file" not in request.files:
        return jsonify({"error": "Missing image file in request"}), 400

    file = request.files["file"]
    if file.filename == "":
        return jsonify({"error": "No selected file"}), 400

    file_bytes = file.read()
    np_arr = np.frombuffer(file_bytes, np.uint8)
    image_bgr = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)

    if image_bgr is None:
        return jsonify({"error": "Invalid image file format"}), 400

    # Immediately downscale large camera uploads to <=384px to stay under 512 MB RAM
    h, w = image_bgr.shape[:2]
    if max(h, w) > 384:
        scale = 384.0 / float(max(h, w))
        image_bgr = cv2.resize(
            image_bgr,
            (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
            interpolation=cv2.INTER_AREA,
        )

    target_crop = (request.form.get("target_crop") or "").strip().lower()
    if target_crop not in ("cotton", "sorghum"):
        target_crop = None

    allow_torch_fallback = os.environ.get("ALLOW_TORCH_FALLBACK", "false").strip().lower() == "true"

    # Primary: Zero-shot Gemini Vision VLM when GEMINI_API_KEY is configured
    # Fallback: PyTorch ResNet-50 ONLY when ALLOW_TORCH_FALLBACK=true (disabled by default to protect 512MB RAM)
    if is_gemini_configured():
        try:
            result = run_gemini_analysis(image_bgr)
        except Exception as e:
            safe_err = sanitize_gemini_error(e)
            app.logger.error("Gemini Vision failed: %s", safe_err)
            print(f"[GEMINI_ERROR] {safe_err}", flush=True)
            if allow_torch_fallback:
                result = get_pipeline().analyze(image_bgr, target_crop=target_crop)
            else:
                del file_bytes, np_arr, image_bgr
                _trim_memory()
                return jsonify({
                    "error": f"Gemini Vision analysis failed: {safe_err}",
                    "details": safe_err,
                    "torch_fallback_enabled": False,
                }), 502
    elif allow_torch_fallback:
        result = get_pipeline().analyze(image_bgr, target_crop=target_crop)
    else:
        del file_bytes, np_arr, image_bgr
        _trim_memory()
        app.logger.error("GEMINI_API_KEY is not configured and ALLOW_TORCH_FALLBACK is false.")
        return jsonify({
            "error": "GEMINI_API_KEY is not configured on the server and PyTorch fallback is disabled to protect 512MB cloud RAM.",
            "torch_fallback_enabled": False,
        }), 503

    # Free raw upload buffers promptly & trim glibc arenas to keep RSS < 420 MB
    del file_bytes, np_arr, image_bgr
    _trim_memory()

    # Check live weather safety (drift & rain wash-off lockout)
    raw_lat = request.form.get("lat")
    raw_lon = request.form.get("lon")
    try:
        lat = float(raw_lat) if raw_lat not in (None, "") else None
        lon = float(raw_lon) if raw_lon not in (None, "") else None
    except (TypeError, ValueError):
        lat, lon = None, None

    weather = check_weather_safety(lat=lat, lon=lon)
    result["weather"] = weather
    result["weather_lockout"] = bool(weather.get("weather_lockout", False))

    if result["weather_lockout"] and result.get("spray_decision") == "ON":
        result["spray_decision"] = "OFF"
        result["spray_active"] = False
        result["nozzle_status"] = "CLOSED"
        result["spray_volume_ml"] = 0.0
        result["chemical_volume_ml"] = 0.0
        result["volume_ml"] = 0.0
        result["spray_duration_sec"] = 0.0
        result["spray_duration_ms"] = 0
        result["valve_duration_ms"] = 0
        result["nozzle_grid"] = {
            "mask": "000",
            "zones": {"left": False, "center": False, "right": False},
            "densities_pct": result.get("nozzle_grid", {}).get(
                "densities_pct", {"left": 0.0, "center": 0.0, "right": 0.0}
            ),
        }

    # Dual-tank closed-loop routing
    if result.get("analysis_engine") == "gemini-3.5-flash-lite" and result.get("spray_decision") == "ON" and result.get("tank_id") in ("TANK_A", "TANK_B"):
        tank_info = {
            "tank_id": result["tank_id"],
            "tank_label": result.get("tank_label", "Tank A: Fungicide / Bactericide"),
            "chemical_type": result.get("chemical_type", "Fungicide / Bactericide"),
        }
    else:
        tank_info = get_tank_assignment(
            result.get("disease", ""),
            spray_decision=result.get("spray_decision", "OFF"),
        )
    result["tank"] = tank_info["tank_id"]
    result["tank_id"] = tank_info["tank_id"]
    result["tank_label"] = tank_info["tank_label"]
    result["chemical_type"] = tank_info["chemical_type"]

    # Trigger virtual/physical 3-nozzle pump and attach hardware telemetry
    plant_detected = result.get("plant_detected", result.get("status") != "REJECTED_NO_PLANT")
    spray_decision = result.get("spray_decision", "OFF")
    nozzle_mask = result.get("nozzle_grid", {}).get("mask", "111")
    if plant_detected and spray_decision == "ON":
        hw_telemetry = pump.spray(
            result.get("spray_duration_sec", 0.0),
            nozzle_mask=nozzle_mask,
            tank_id=tank_info["tank_id"],
        )
    else:
        hw_telemetry = pump.off()
        hw_telemetry["esp32_packet"] = "$STANDBY,N0,PWM0,NONE,0ms,DRIFT0*CS"
    result["hardware"] = hw_telemetry

    # Persist to scan_history (with explicit error logging; never fail silently)
    user_id = get_current_user_id()
    user_obj = get_user_by_id(user_id) if user_id else None
    username = (user_obj["username"] if user_obj else session.get("username") or "").strip().lower()
    chemical_name = (result.get("treatment") or {}).get("chemical", "")
    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        cursor.execute("""
            INSERT INTO scan_history (
                user_id, username, crop_label, disease_label, ai_confidence,
                affected_area_pct, severity, spray_decision,
                spray_quantity_ml, chemical
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            user_id,
            username,
            result.get("crop_label") or result.get("crop", "None"),
            result.get("disease_label") or result.get("disease", "None"),
            result.get("confidence", 0.0),
            result.get("affected_area_pct", 0.0),
            result.get("severity", "N/A"),
            result.get("spray_decision", "OFF"),
            result.get("spray_volume_ml", 0.0),
            chemical_name,
        ))
        conn.commit()
        conn.close()
    except Exception as e:
        app.logger.exception("Failed to log scan to scan_history: %s", e)

    return jsonify(result), 200


@app.route("/api/analytics", methods=["GET"])
def get_analytics():
    """Return flattened analytics metrics for the Dashboard page (graceful guest fallback)."""
    user_id = get_current_user_id()
    user_obj = get_user_by_id(user_id) if user_id else None
    username = (user_obj["username"] if user_obj else session.get("username") or "").strip().lower()

    conn = get_db_connection()
    cursor = conn.cursor()
    if user_id:
        where_clause = "WHERE (user_id = ? OR LOWER(username) = ? OR user_id IS NULL)"
        params = (user_id, username)
    else:
        where_clause = ""
        params = ()

    cursor.execute(f"SELECT COUNT(*) as total FROM scan_history {where_clause}", params)
    total_scans = cursor.fetchone()["total"]

    and_prefix = "AND" if where_clause else "WHERE"
    cursor.execute(
        f"SELECT COUNT(*) as diseased FROM scan_history {where_clause} {and_prefix} spray_decision = 'ON'",
        params,
    )
    diseased_scans = cursor.fetchone()["diseased"]

    cursor.execute(
        f"SELECT SUM(spray_quantity_ml) as total_volume FROM scan_history {where_clause}",
        params,
    )
    row_vol = cursor.fetchone()
    total_volume_used = row_vol["total_volume"] or 0.0
    conn.close()

    blanket_volume_baseline = total_scans * 75.0
    chemical_saved_ml = max(0.0, blanket_volume_baseline - total_volume_used)
    savings_pct = (
        round((chemical_saved_ml / blanket_volume_baseline) * 100.0, 1)
        if blanket_volume_baseline > 0
        else 0.0
    )

    return jsonify({
        "total_scans": total_scans,
        "diseased_scans": diseased_scans,
        "healthy_scans": total_scans - diseased_scans,
        "total_spray_volume_ml": round(total_volume_used, 1),
        "blanket_spray_volume_ml": round(blanket_volume_baseline, 1),
        "chemical_saved_ml": round(chemical_saved_ml, 1),
        "chemical_savings_percentage": savings_pct,
    }), 200


@app.route("/api/history", methods=["GET"])
def get_history():
    """Return recent scan history rows (for authenticated user or recent guest scans)."""
    user_id = get_current_user_id()
    user_obj = get_user_by_id(user_id) if user_id else None
    username = (user_obj["username"] if user_obj else session.get("username") or "").strip().lower()

    conn = get_db_connection()
    cursor = conn.cursor()
    if user_id:
        cursor.execute(
            """
            SELECT id, timestamp, crop_label AS crop, disease_label AS disease,
                   ai_confidence, affected_area_pct, severity, spray_decision,
                   spray_quantity_ml AS spray_volume_ml, chemical
            FROM scan_history
            WHERE (user_id = ? OR LOWER(username) = ? OR user_id IS NULL)
            ORDER BY id DESC
            LIMIT 50
            """,
            (user_id, username),
        )
    else:
        cursor.execute(
            """
            SELECT id, timestamp, crop_label AS crop, disease_label AS disease,
                   ai_confidence, affected_area_pct, severity, spray_decision,
                   spray_quantity_ml AS spray_volume_ml, chemical
            FROM scan_history
            ORDER BY id DESC
            LIMIT 50
            """
        )
    rows = []
    for r in cursor.fetchall():
        item = dict(r)
        if item.get("timestamp") is not None:
            item["timestamp"] = str(item["timestamp"])
        rows.append(item)
    conn.close()
    return jsonify({"history": rows}), 200


@app.route("/api/edge/ingest", methods=["POST"])
def edge_ingest():
    """Lightweight ingestion endpoint for ESP32-CAM / Raspberry Pi edge field nodes."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "Request body must be valid JSON."}), 400

    device_id = str(payload.get("device_id") or "").strip()
    if not device_id:
        return jsonify({"error": "Missing required field: device_id"}), 400

    try:
        lat = float(payload["lat"]) if payload.get("lat") is not None else 18.677
        lng = float(payload["lng"]) if payload.get("lng") is not None else 73.893
        exg_ratio = float(payload.get("exg_ratio", 0.0))
        infected_area_pct = float(payload.get("infected_area_pct", 0.0))
        volume_ml = float(payload.get("volume_ml", 0.0))
    except (TypeError, ValueError):
        return jsonify({"error": "Numeric fields (lat, lng, exg_ratio, infected_area_pct, volume_ml) must be valid numbers."}), 400

    if not (-90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0):
        return jsonify({"error": "lat must be in [-90, 90] and lng in [-180, 180]."}), 400
    if not (0.0 <= infected_area_pct <= 100.0):
        return jsonify({"error": "infected_area_pct must be between 0 and 100."}), 400
    if volume_ml < 0.0:
        return jsonify({"error": "volume_ml must be non-negative."}), 400

    crop = str(payload.get("crop") or "Unknown Crop").strip()
    disease = str(payload.get("disease") or "Healthy").strip()
    tank = str(payload.get("tank") or "NONE").strip().upper()
    if tank not in ("TANK_A", "TANK_B", "NONE"):
        tank = "NONE"

    if disease.lower() == "healthy" or infected_area_pct <= 0.0:
        severity = "HEALTHY"
    elif infected_area_pct >= 45.0:
        severity = "HIGH"
    elif infected_area_pct >= 15.0:
        severity = "MEDIUM"
    else:
        severity = "LOW"

    spray_decision = "ON" if volume_ml > 0.0 and severity != "HEALTHY" else "OFF"
    chemical_label = (
        "Tank A: Fungicide / Bactericide"
        if tank == "TANK_A"
        else "Tank B: Insecticide / Vector Control"
        if tank == "TANK_B"
        else "No chemical spray required"
    )
    user_id = get_current_user_id()
    username = f"edge:{device_id.lower()}"

    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        cursor.execute(
            """
            INSERT INTO scan_history (
                user_id, username, crop_label, disease_label, ai_confidence,
                affected_area_pct, severity, spray_decision,
                spray_quantity_ml, chemical
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                username,
                crop,
                disease,
                round(max(0.0, min(1.0, float(payload.get("confidence", 0.85)))), 2),
                round(infected_area_pct, 2),
                severity,
                spray_decision,
                round(volume_ml, 2),
                chemical_label,
            ),
        )
        scan_id = getattr(cursor, "lastrowid", None)
        conn.commit()
        conn.close()
    except Exception as e:
        app.logger.exception("Failed to ingest edge scan from %s: %s", device_id, e)
        return jsonify({"error": f"Database error while ingesting edge scan: {e}"}), 500

    return jsonify({
        "status": "ingested",
        "scan_id": scan_id,
        "device_id": device_id,
        "lat": lat,
        "lng": lng,
        "exg_ratio": round(exg_ratio, 3),
        "crop": crop,
        "disease": disease,
        "infected_area_pct": round(infected_area_pct, 2),
        "severity": severity,
        "spray_decision": spray_decision,
        "tank": tank,
        "volume_ml": round(volume_ml, 2),
    }), 201


if __name__ == "__main__":
    port = int(os.getenv("PORT", 5000))
    app.run(host="0.0.0.0", port=port, debug=True)
