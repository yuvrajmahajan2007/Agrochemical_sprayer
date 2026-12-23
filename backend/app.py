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


_KRISHNA_ALLOWED_ACTIONS = [
    "NONE",
    "RUN_SCAN",
    "CHECK_WEATHER",
    "CHECK_SAVINGS",
    "SHOW_HEATMAP",
    "SHOW_MARKERS",
    "SHOW_BOTH",
    "CLEAR_MAP",
    "STOP_SPEECH",
    "ROVER_FORWARD",
    "ROVER_BACK",
    "ROVER_LEFT",
    "ROVER_RIGHT",
    "ROVER_STOP",
    "SPRAY_TANK_A_ON",
    "SPRAY_TANK_B_ON",
    "SPRAY_OFF",
    "AUTO_PATROL",
]


def _krishna_lockout_reply(lang: str) -> str:
    if lang == "mr-IN":
        return "सावधान! हवामान लॉकआउट (पाऊस किंवा जास्त वारा) सक्रिय आहे. औषध वाहून जाऊ नये म्हणून फवारणी थांबवली आहे."
    if lang == "hi-IN":
        return "सावधान! मौसम लॉकआउट (बारिश या तेज़ हवा) सक्रिय है। दवाई की सुरक्षा के लिए छिड़काव रोक दिया गया है।"
    return "Safety lockout is active due to rain or high wind. Spraying is on hold."


def _krishna_fallback_intent(message: str, lang: str, lockout_active: bool) -> dict:
    """Fast local fallback if Gemini API is unavailable or unconfigured."""
    msg = message.lower()
    if any(k in msg for k in ("stop", "ruk", "थांब", "रुको", "emergency")):
        reply = (
            "रोव्हर लगेच थांबवला आहे." if lang == "mr-IN"
            else "रोवर तुरंत रोक दिया गया है।" if lang == "hi-IN"
            else "Emergency stop executed. Rover stopped."
        )
        return {"reply": reply, "action": "ROVER_STOP", "safety_blocked": False}

    if any(k in msg for k in ("tank a", "टँक ए", "टैंक ए", "fungicide", "spray a")):
        if lockout_active:
            return {"reply": _krishna_lockout_reply(lang), "action": "NONE", "safety_blocked": True}
        reply = (
            "टँक ए (बुरशीनाशक) फवारणी सुरू केली आहे." if lang == "mr-IN"
            else "टैंक ए (फफूंदनाशक) स्प्रे शुरू किया गया है।" if lang == "hi-IN"
            else "Tank A fungicide spray activated."
        )
        return {"reply": reply, "action": "SPRAY_TANK_A_ON", "safety_blocked": False}

    if any(k in msg for k in ("tank b", "टँक बी", "टैंक बी", "insecticide", "spray b")):
        if lockout_active:
            return {"reply": _krishna_lockout_reply(lang), "action": "NONE", "safety_blocked": True}
        reply = (
            "टँक बी (कीटकनाशक) फवारणी सुरू केली आहे." if lang == "mr-IN"
            else "टैंक बी (कीटनाशक) स्प्रे शुरू किया गया है।" if lang == "hi-IN"
            else "Tank B insecticide spray activated."
        )
        return {"reply": reply, "action": "SPRAY_TANK_B_ON", "safety_blocked": False}

    if any(k in msg for k in ("spray off", "फवारणी बंद", "स्प्रे बंद")):
        reply = (
            "फवारणी बंद केली आहे." if lang == "mr-IN"
            else "स्प्रे बंद कर दिया गया है।" if lang == "hi-IN"
            else "Spray turned off."
        )
        return {"reply": reply, "action": "SPRAY_OFF", "safety_blocked": False}

    if any(k in msg for k in ("forward", "ahead", "पुढे", "आगे")):
        reply = "रोव्हर पुढे जात आहे." if lang == "mr-IN" else "रोवर आगे बढ़ रहा है।" if lang == "hi-IN" else "Moving rover forward."
        return {"reply": reply, "action": "ROVER_FORWARD", "safety_blocked": False}
    if any(k in msg for k in ("back", "reverse", "मागे", "पीछे")):
        reply = "रोव्हर मागे जात आहे." if lang == "mr-IN" else "रोवर पीछे जा रहा है।" if lang == "hi-IN" else "Reversing rover."
        return {"reply": reply, "action": "ROVER_BACK", "safety_blocked": False}
    if any(k in msg for k in ("left", "डावीकडे", "बाएं")):
        reply = "रोव्हर डावीकडे वळत आहे." if lang == "mr-IN" else "रोवर बाएं मुड़ रहा है।" if lang == "hi-IN" else "Turning rover left."
        return {"reply": reply, "action": "ROVER_LEFT", "safety_blocked": False}
    if any(k in msg for k in ("right", "उजवीकडे", "दाएं")):
        reply = "रोव्हर उजवीकडे वळत आहे." if lang == "mr-IN" else "रोवर दाएं मुड़ रहा है।" if lang == "hi-IN" else "Turning rover right."
        return {"reply": reply, "action": "ROVER_RIGHT", "safety_blocked": False}
    if any(k in msg for k in ("patrol", "गस्त", "auto")):
        reply = "ऑटो पॅट्रोल सुरू केले आहे." if lang == "mr-IN" else "ऑटो पेट्रोल शुरू किया गया है।" if lang == "hi-IN" else "Auto patrol started."
        return {"reply": reply, "action": "AUTO_PATROL", "safety_blocked": False}

    if any(k in msg for k in ("weather", "rain", "wind", "हवामान", "पाऊस", "मौसम", "बारिश")):
        reply = "हवामान माहिती तपासली आहे." if lang == "mr-IN" else "मौसम की जानकारी अपडेट कर दी है।" if lang == "hi-IN" else "Checking live weather guard."
        return {"reply": reply, "action": "CHECK_WEATHER", "safety_blocked": False}
    if any(k in msg for k in ("saving", "cost", "bachat", "बचत", "खर्च")):
        reply = "बचत अहवाल दाखवत आहे." if lang == "mr-IN" else "बचत रिपोर्ट दिखा रहा हूँ।" if lang == "hi-IN" else "Showing your chemical savings."
        return {"reply": reply, "action": "CHECK_SAVINGS", "safety_blocked": False}
    if any(k in msg for k in ("heatmap", "heat map", "हीटमॅप", "हीटमैप")):
        reply = "हीटमॅप दाखवत आहे." if lang == "mr-IN" else "हीटमैप दिखा रहा हूँ।" if lang == "hi-IN" else "Switching map to outbreak heatmap."
        return {"reply": reply, "action": "SHOW_HEATMAP", "safety_blocked": False}
    if any(k in msg for k in ("marker", "pin", "मार्कर", "पिन")):
        reply = "नकाशावर मार्कर दाखवत आहे." if lang == "mr-IN" else "मानचित्र पर मार्कर दिखा रहा हूँ।" if lang == "hi-IN" else "Showing severity markers on map."
        return {"reply": reply, "action": "SHOW_MARKERS", "safety_blocked": False}
    if any(k in msg for k in ("both", "दोन्ही", "दोनों")):
        reply = "मार्कर आणि हीटमॅप दोन्ही दाखवत आहे." if lang == "mr-IN" else "मार्कर और हीटमैप दोनों दिखा रहा हूँ।" if lang == "hi-IN" else "Showing both markers and heatmap."
        return {"reply": reply, "action": "SHOW_BOTH", "safety_blocked": False}
    if any(k in msg for k in ("clear map", "नकाशा साफ", "मैप साफ")):
        reply = "नकाशा साफ केला आहे." if lang == "mr-IN" else "मानचित्र साफ कर दिया गया है।" if lang == "hi-IN" else "Map cleared."
        return {"reply": reply, "action": "CLEAR_MAP", "safety_blocked": False}
    if any(k in msg for k in ("scan", "स्कॅन", "स्कैन", "check leaf", "पान तपास")):
        reply = "पान स्कॅन सुरू करत आहे." if lang == "mr-IN" else "पत्ती स्कैन शुरू कर रहा हूँ।" if lang == "hi-IN" else "Starting leaf scan."
        return {"reply": reply, "action": "RUN_SCAN", "safety_blocked": False}

    default_reply = (
        "मी कृष्णा, तुमचा शेती सह-पायलट आहे. स्कॅन, हवामान, बचत किंवा रोव्हर चालवण्यास सांगा." if lang == "mr-IN"
        else "मैं कृष्णा हूँ, आपका खेत सह-पायलट। स्कैन, मौसम, बचत या रोवर चलाने के लिए बोलें।" if lang == "hi-IN"
        else "I am Krishna, your field co-pilot. Ask me to scan a leaf, check weather, show savings, or control the rover."
    )
    return {"reply": default_reply, "action": "NONE", "safety_blocked": False}


@app.route("/api/krishna/chat", methods=["POST"])
def krishna_chat():
    """Conversational intent & rover command endpoint for Krishna Voice AI."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "Request body must be valid JSON."}), 400

    message = str(payload.get("message") or "").strip()
    if not message:
        return jsonify({"error": "Missing required field: message"}), 400

    lang = str(payload.get("lang") or "mr-IN").strip()
    if lang not in ("mr-IN", "hi-IN", "en-IN"):
        lang = "mr-IN"

    context = payload.get("context") if isinstance(payload.get("context"), dict) else {}
    weather = context.get("weather") if isinstance(context.get("weather"), dict) else {}
    rover_state = context.get("roverState") if isinstance(context.get("roverState"), dict) else {}

    rain_alert = bool(weather.get("rainAlert") or weather.get("rain_alert"))
    wind_kmh = float(weather.get("windSpeedKmh") or rover_state.get("windSpeedKmh") or 0.0)
    canopy_cm = float(rover_state.get("canopyHeightCm") or 30.0)
    drift_lockout = bool(rover_state.get("driftLockout") or wind_kmh > 15.0 or canopy_cm > 45.0)
    lockout_active = rain_alert or drift_lockout

    from backend.inference.gemini_vision import _get_gemini_api_key, sanitize_gemini_error

    api_key = _get_gemini_api_key()
    if not api_key:
        return jsonify(_krishna_fallback_intent(message, lang, lockout_active)), 200

    lang_name = "Marathi (Devanagari)" if lang == "mr-IN" else "Hindi (Devanagari)" if lang == "hi-IN" else "English"
    system_prompt = (
        f"You are Krishna, the friendly, concise voice co-pilot for the Krishna autonomous precision agriculture rover. "
        f"Always reply strictly in {lang_name} in 1-2 short, practical, farmer-friendly sentences suitable for speech synthesis. "
        f"Choose the single best action from: {', '.join(_KRISHNA_ALLOWED_ACTIONS)}. "
        f"SAFETY RULE: If weather rainAlert is true OR wind speed > 15 km/h OR canopy height > 45 cm (lockout_active={lockout_active}) "
        f"and the user asks to spray (Tank A or Tank B), set action to NONE, safety_blocked to true, and warn that spraying is on hold due to weather lockout."
    )

    response_schema = {
        "type": "OBJECT",
        "properties": {
            "reply": {"type": "STRING"},
            "action": {"type": "STRING", "enum": _KRISHNA_ALLOWED_ACTIONS},
            "safety_blocked": {"type": "BOOLEAN"},
        },
        "required": ["reply", "action", "safety_blocked"],
    }

    try:
        from google import genai
        from google.genai import types
        import json as _json

        client = genai.Client(api_key=api_key)
        prompt_text = f"Live rover context: {_json.dumps(context, default=str)}\nFarmer says: {message}"
        resp = client.models.generate_content(
            model="gemini-3.5-flash-lite",
            contents=[system_prompt, prompt_text],
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=response_schema,
                temperature=0.2,
            ),
        )
        raw = (resp.text or "").strip()
        if raw.startswith("```"):
            raw = raw.strip("`")
            if raw.lower().startswith("json"):
                raw = raw[4:].strip()
        parsed = _json.loads(raw)
        action = str(parsed.get("action") or "NONE").upper()
        if action not in _KRISHNA_ALLOWED_ACTIONS:
            action = "NONE"
        reply = str(parsed.get("reply") or "").strip() or _krishna_fallback_intent(message, lang, lockout_active)["reply"]
        safety_blocked = bool(parsed.get("safety_blocked", False))

        # Hard server-side safety guardrail
        if lockout_active and action in ("SPRAY_TANK_A_ON", "SPRAY_TANK_B_ON"):
            action = "NONE"
            safety_blocked = True
            reply = _krishna_lockout_reply(lang)

        return jsonify({
            "reply": reply,
            "action": action,
            "safety_blocked": safety_blocked,
        }), 200
    except Exception as e:
        safe_err = sanitize_gemini_error(e)
        app.logger.error("Krishna chat Gemini error: %s", safe_err)
        return jsonify(_krishna_fallback_intent(message, lang, lockout_active)), 200


if __name__ == "__main__":
    port = int(os.getenv("PORT", 5000))
    app.run(host="0.0.0.0", port=port, debug=True)
