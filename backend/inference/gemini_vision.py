"""Zero-Shot Any-Plant Vision Analyzer using Google Gemini Vision (gemini-3.5-flash-lite)."""

import base64
import gc
import json
import os
from typing import Any, Dict

import cv2
import numpy as np

from .localizer import compute_masked_gradcam
from .segmenter import segment_plant_exg

GEMINI_PUMP_FLOW_RATE_ML_S = 7.5

_GEMINI_PROMPT = """You are an expert agricultural plant pathologist and precision-spraying AI.
Analyze the uploaded image and return a strict JSON object with these exact fields:
- is_plant_leaf: boolean (true ONLY if the image clearly shows a plant leaf, crop foliage, or plant tissue; false for rooms, desks, hands, people, blank walls, or non-plant objects)
- crop: string (the detected plant or crop name, e.g. "Cotton", "Sorghum", "Tomato", "Chilli", "Soybean", "Wheat", "Rose", etc.; or "Unknown" if not a plant)
- disease: string (specific disease or pest name, e.g. "Early Blight", "Powdery Mildew", "Bacterial Blight", "Rust", "Aphid Infestation", or "Healthy" if the leaf is healthy)
- disease_type: one of "Fungal", "Bacterial", "Viral", "Pest", "Nutrient Deficiency", "Healthy"
- confidence: number from 0 to 100 representing your diagnostic confidence percentage
- infected_area_pct: number from 0 to 100 estimating the percentage of visible leaf area affected by disease/lesions (0 if Healthy or not a leaf)
- severity: one of "Low", "Moderate", "High", "None" ("None" if Healthy or not a leaf)
- recommended_tank: one of "Tank A (Fungicide)", "Tank B (Insecticide)", "None" (use "Tank A (Fungicide)" for Fungal/Bacterial/foliar blight, "Tank B (Insecticide)" for Pest/Viral vector control, "None" for Healthy or non-plant)
- treatment_advice: string (1-2 concise, practical sentences of actionable farmer treatment & spray guidance)
- lesion_zone: one of "left", "center", "right", "all" (horizontal zone where lesions are concentrated on the leaf)
"""


def _get_gemini_api_key() -> str:
    """Return configured Gemini API key from GEMINI_API_KEY (or GOOGLE_API_KEY)."""
    return (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or "").strip()


def is_gemini_configured() -> bool:
    """Return True when GEMINI_API_KEY (or GOOGLE_API_KEY) is present in the environment."""
    return bool(_get_gemini_api_key())


def sanitize_gemini_error(exc: Exception) -> str:
    """Format an exception message while redacting any configured API key."""
    msg = f"{type(exc).__name__}: {exc}"
    api_key = _get_gemini_api_key()
    if api_key and api_key in msg:
        msg = msg.replace(api_key, "[REDACTED]")
    return msg


def _encode_image_b64(img_bgr: np.ndarray) -> str:
    """Convert an OpenCV BGR image to a base64 JPEG string."""
    _, buf = cv2.imencode(".jpg", img_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
    return base64.b64encode(buf).decode("utf-8")


def analyze_leaf_with_gemini(image_bgr: np.ndarray) -> Dict[str, Any]:
    """Send a BGR leaf image to gemini-3.5-flash-lite and return structured JSON diagnosis."""
    api_key = _get_gemini_api_key()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is not configured")

    from google import genai
    from google.genai import types

    ok, buf = cv2.imencode(".jpg", image_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
    if not ok:
        raise ValueError("Failed to encode image as JPEG for Gemini Vision")

    response_schema = {
        "type": "OBJECT",
        "properties": {
            "is_plant_leaf": {"type": "BOOLEAN"},
            "crop": {"type": "STRING"},
            "disease": {"type": "STRING"},
            "disease_type": {
                "type": "STRING",
                "enum": ["Fungal", "Bacterial", "Viral", "Pest", "Nutrient Deficiency", "Healthy"],
            },
            "confidence": {"type": "NUMBER"},
            "infected_area_pct": {"type": "NUMBER"},
            "severity": {
                "type": "STRING",
                "enum": ["Low", "Moderate", "High", "None"],
            },
            "recommended_tank": {
                "type": "STRING",
                "enum": ["Tank A (Fungicide)", "Tank B (Insecticide)", "None"],
            },
            "treatment_advice": {"type": "STRING"},
            "lesion_zone": {
                "type": "STRING",
                "enum": ["left", "center", "right", "all"],
            },
        },
        "required": [
            "is_plant_leaf",
            "crop",
            "disease",
            "disease_type",
            "confidence",
            "infected_area_pct",
            "severity",
            "recommended_tank",
            "treatment_advice",
            "lesion_zone",
        ],
    }

    client = genai.Client(api_key=api_key)
    response = client.models.generate_content(
        model="gemini-3.5-flash-lite",
        contents=[
            types.Part.from_bytes(data=buf.tobytes(), mime_type="image/jpeg"),
            _GEMINI_PROMPT,
        ],
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=response_schema,
            temperature=0.1,
        ),
    )

    raw_text = (response.text or "").strip()
    if not raw_text:
        raise RuntimeError("Empty response from Gemini Vision")
    if raw_text.startswith("```"):
        raw_text = raw_text.strip("`")
        if raw_text.lower().startswith("json"):
            raw_text = raw_text[4:].strip()
    return json.loads(raw_text)


def _map_severity(vlm_severity: str, is_healthy: bool) -> str:
    if is_healthy:
        return "HEALTHY"
    s = (vlm_severity or "").strip().lower()
    if s == "high":
        return "HIGH"
    if s in ("moderate", "medium"):
        return "MEDIUM"
    if s == "low":
        return "LOW"
    return "LOW"


def _map_nozzle_grid(lesion_zone: str, spray_decision: str, infected_area_pct: float) -> Dict[str, Any]:
    if spray_decision != "ON":
        return {
            "mask": "000",
            "zones": {"left": False, "center": False, "right": False},
            "densities_pct": {"left": 0.0, "center": 0.0, "right": 0.0},
        }

    zone = (lesion_zone or "all").strip().lower()
    if zone == "left":
        bits = [1, 0, 0]
        densities = [round(infected_area_pct, 1), 0.0, 0.0]
    elif zone == "center":
        bits = [0, 1, 0]
        densities = [0.0, round(infected_area_pct, 1), 0.0]
    elif zone == "right":
        bits = [0, 0, 1]
        densities = [0.0, 0.0, round(infected_area_pct, 1)]
    else:
        bits = [1, 1, 1]
        d = round(infected_area_pct, 1)
        densities = [d, d, d]

    return {
        "mask": "".join(str(b) for b in bits),
        "zones": {
            "left": bool(bits[0]),
            "center": bool(bits[1]),
            "right": bool(bits[2]),
        },
        "densities_pct": {
            "left": densities[0],
            "center": densities[1],
            "right": densities[2],
        },
    }


def _map_tank(recommended_tank: str, disease_type: str, spray_decision: str) -> Dict[str, str]:
    if spray_decision != "ON":
        return {
            "tank_id": "NONE",
            "tank_label": "Standby (No Chemical)",
            "chemical_type": "None",
        }
    tank_str = (recommended_tank or "").lower()
    dtype_str = (disease_type or "").lower()
    if "none" in tank_str:
        return {
            "tank_id": "NONE",
            "tank_label": "Standby (No Chemical)",
            "chemical_type": "None",
        }
    if "tank b" in tank_str or "insecticide" in tank_str or dtype_str in ("pest", "viral"):
        return {
            "tank_id": "TANK_B",
            "tank_label": "Tank B: Insecticide / Vector Control",
            "chemical_type": "Insecticide / Vector Control",
        }
    return {
        "tank_id": "TANK_A",
        "tank_label": "Tank A: Fungicide / Bactericide",
        "chemical_type": "Fungicide / Bactericide",
    }


def run_gemini_analysis(image_bgr: np.ndarray) -> Dict[str, Any]:
    """Run zero-shot Gemini Vision diagnosis + ExG visual overlay + 7.5 mL/s dose planning."""
    max_dim = 512
    h, w = image_bgr.shape[:2]
    if max(h, w) > max_dim:
        scale = max_dim / float(max(h, w))
        image_bgr = cv2.resize(
            image_bgr,
            (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
            interpolation=cv2.INTER_AREA,
        )

    plant_mask, plant_ratio, _ = segment_plant_exg(image_bgr)
    plant_area_pct = round(plant_ratio * 100.0, 2)

    vlm = analyze_leaf_with_gemini(image_bgr)
    is_plant_leaf = bool(vlm.get("is_plant_leaf", False))

    if not is_plant_leaf:
        overlay_b64 = _encode_image_b64(image_bgr)
        plant_mask_b64 = _encode_image_b64(cv2.cvtColor(plant_mask, cv2.COLOR_GRAY2BGR))
        del plant_mask
        gc.collect()
        guidance_msg = (
            "No crop leaf detected in frame. Point camera at a single plant leaf "
            "against a plain background and re-scan."
        )
        return {
            "status": "REJECTED_NO_PLANT",
            "message": guidance_msg,
            "guidance": guidance_msg,
            "stage": 1,
            "plant_detected": False,
            "is_plant_leaf": False,
            "is_unsupported_crop": False,
            "framing_warning": False,
            "leaf_coverage_pct": plant_area_pct,
            "plant_area_pct": plant_area_pct,
            "crop": "No Plant Detected",
            "crop_label": "No Plant Detected",
            "disease": "Non-Leaf Object / Background",
            "disease_label": "Non-Leaf Object / Background",
            "confidence": 0.0,
            "infected_area_pct": 0.0,
            "affected_area_pct": 0.0,
            "severity": "NONE",
            "nozzle_status": "CLOSED",
            "spray_active": False,
            "spray_decision": "OFF",
            "spray_duration_ms": 0,
            "valve_duration_ms": 0,
            "spray_duration_sec": 0.0,
            "chemical_volume_ml": 0.0,
            "volume_ml": 0.0,
            "spray_volume_ml": 0.0,
            "pump_flow_rate_ml_s": 0.0,
            "tank": "NONE",
            "tank_id": "NONE",
            "tank_label": "Standby (No Chemical)",
            "chemical_type": "None",
            "nozzle_grid": {
                "mask": "000",
                "zones": {"left": False, "center": False, "right": False},
                "densities_pct": {"left": 0.0, "center": 0.0, "right": 0.0},
            },
            "treatment": {
                "category": "No Plant Detected",
                "chemical": "No chemical spray required",
                "action_note": guidance_msg,
            },
            "analysis_engine": "gemini-3.5-flash-lite",
            "overlay_b64": overlay_b64,
            "plant_mask_b64": plant_mask_b64,
        }

    crop_name = str(vlm.get("crop") or "Unknown Plant").strip()
    disease_name = str(vlm.get("disease") or "Healthy").strip()
    disease_type = str(vlm.get("disease_type") or "Healthy").strip()
    is_healthy = disease_name.lower() == "healthy" or disease_type.lower() == "healthy"

    conf_pct = max(0.0, min(100.0, float(vlm.get("confidence", 85.0))))
    conf_norm = round(conf_pct / 100.0, 2)

    if is_healthy:
        infected_area_pct = 0.0
        severity = "HEALTHY"
        spray_decision = "OFF"
        spray_duration_sec = 0.0
        valve_duration_ms = 0
        volume_ml = 0.0
        flow_rate = 0.0
    else:
        infected_area_pct = round(
            max(1.0, min(100.0, float(vlm.get("infected_area_pct", 10.0)))), 2
        )
        severity = _map_severity(str(vlm.get("severity", "Low")), is_healthy=False)
        spray_decision = "ON"
        flow_rate = GEMINI_PUMP_FLOW_RATE_ML_S
        spray_duration_sec = round(min(4.0, max(1.0, 1.0 + (infected_area_pct / 100.0) * 3.0)), 2)
        valve_duration_ms = int(round(spray_duration_sec * 1000))
        volume_ml = round(spray_duration_sec * flow_rate, 2)

    tank_info = _map_tank(
        str(vlm.get("recommended_tank", "")),
        disease_type=disease_type,
        spray_decision=spray_decision,
    )
    lesion_zone = str(vlm.get("lesion_zone", "all")).strip().lower()
    nozzle_grid = _map_nozzle_grid(lesion_zone, spray_decision, infected_area_pct)

    # Generate ExG-masked visual overlay
    heatmap_masked, lesion_mask, overlay_bgr = compute_masked_gradcam(
        image_bgr, plant_mask, is_diseased=not is_healthy
    )
    overlay_b64 = _encode_image_b64(overlay_bgr)
    plant_mask_b64 = _encode_image_b64(cv2.cvtColor(plant_mask, cv2.COLOR_GRAY2BGR))
    del heatmap_masked, lesion_mask, overlay_bgr, plant_mask
    gc.collect()

    treatment_advice = str(vlm.get("treatment_advice") or "").strip()
    if not treatment_advice:
        treatment_advice = (
            "Crop leaf appears healthy. No agrochemical spray needed."
            if is_healthy
            else "Apply targeted micro-dose spray to affected leaf zone."
        )

    treatment = {
        "category": disease_type,
        "chemical": tank_info["tank_label"] if spray_decision == "ON" else "No chemical spray required",
        "action_note": treatment_advice,
    }

    return {
        "status": "SUCCESS",
        "message": "Analysis completed successfully via Gemini Vision VLM.",
        "stage": 6,
        "plant_detected": True,
        "is_plant_leaf": True,
        "is_unsupported_crop": False,
        "framing_warning": bool(infected_area_pct >= 92.0 or conf_norm < 0.65),
        "spray_active": spray_decision == "ON",
        "nozzle_status": "OPEN" if spray_decision == "ON" else "CLOSED",
        "leaf_coverage_pct": plant_area_pct,
        "plant_area_pct": plant_area_pct,
        "crop": crop_name,
        "crop_label": crop_name,
        "crop_confidence": conf_norm,
        "disease": disease_name,
        "disease_label": disease_name,
        "disease_type": disease_type,
        "disease_confidence": conf_norm,
        "confidence": conf_norm,
        "affected_area_pct": infected_area_pct,
        "infected_area_pct": infected_area_pct,
        "severity": severity,
        "spray_decision": spray_decision,
        "spray_duration_sec": spray_duration_sec,
        "spray_duration_ms": valve_duration_ms,
        "valve_duration_ms": valve_duration_ms,
        "spray_volume_ml": volume_ml,
        "chemical_volume_ml": volume_ml,
        "volume_ml": volume_ml,
        "pump_flow_rate_ml_s": flow_rate,
        "tank": tank_info["tank_id"],
        "tank_id": tank_info["tank_id"],
        "tank_label": tank_info["tank_label"],
        "chemical_type": tank_info["chemical_type"],
        "recommended_tank": vlm.get("recommended_tank", "None"),
        "lesion_zone": lesion_zone,
        "nozzle_grid": nozzle_grid,
        "treatment": treatment,
        "treatment_advice": treatment_advice,
        "analysis_engine": "gemini-3.5-flash-lite",
        "overlay_b64": overlay_b64,
        "plant_mask_b64": plant_mask_b64,
    }
