"""Stages 5 & 6: Area %, Severity Level, Spray Decision & Dosage Calculator.

Computes exact mathematical ratios and actuator timings.
"""

from typing import Dict, Any
import numpy as np

from backend.config import (
    PUMP_FLOW_RATE_ML_PER_SEC,
    MAX_SPRAY_DURATION_SEC,
    BASE_SPRAY_VOLUME_ML
)


def calculate_metrics_and_spray(
    plant_mask: np.ndarray,
    lesion_mask: np.ndarray,
    disease_name: str,
    confidence: float,
) -> Dict[str, Any]:
    """Calculate affected area %, severity, and spray decision per Phase 2 spec.

    * Affected area = (infected_pixels / plant_pixels) * 100.
    * Severity bands:
        - < 2%   → HEALTHY (no spray)
        - 2‑10% → LOW
        - 10‑40%→ MEDIUM
        - >=40% → HIGH
    * Spray durations (seconds) per band using constants from config.
    * Spray volume = pump flow rate * duration (ml).
    """
    # Count pixels
    plant_pixels = int(np.count_nonzero(plant_mask))
    infected_pixels = int(np.count_nonzero(lesion_mask))

        # Guard against division by zero
    if plant_pixels == 0:
        affected_area_pct = 0.0
    else:
        affected_area_pct = round((infected_pixels / float(plant_pixels)) * 100.0, 2)

    # Healthy disease override: ignore any lesion noise and force OFF spray
    if "healthy" in disease_name.lower():
        return {
            "plant_pixel_count": plant_pixels,
            "infected_pixel_count": infected_pixels,
            "affected_area_pct": 0.0,
            "severity": "HEALTHY",
            "spray_decision": "OFF",
            "spray_duration_sec": 0.0,
            "spray_volume_ml": 0.0,
            "pump_flow_rate_ml_s": PUMP_FLOW_RATE_ML_PER_SEC,
        }

    # Determine severity and corresponding duration
    from backend.config import (
        CONFIDENCE_FLOOR,
        DURATION_NEGLIGIBLE,
        DURATION_LOW,
        DURATION_MEDIUM,
        DURATION_HIGH,
    )

    if affected_area_pct < 2.0:
        if confidence >= CONFIDENCE_FLOOR:
            severity = "LOW"
            spray_duration_sec = DURATION_LOW
        else:
            severity = "HEALTHY"
            spray_duration_sec = DURATION_NEGLIGIBLE
    elif affected_area_pct < 10.0:
        severity = "LOW"
        spray_duration_sec = DURATION_LOW
    elif affected_area_pct < 40.0:
        severity = "MEDIUM"
        spray_duration_sec = DURATION_MEDIUM
    else:
        severity = "HIGH"
        spray_duration_sec = DURATION_HIGH

    # Spray decision logic
    if severity == "HEALTHY":
        spray_decision = "OFF"
        spray_volume_ml = 0.0
        spray_duration_sec = DURATION_NEGLIGIBLE
    else:
        spray_decision = "ON"
        # Volume = flow_rate * duration
        spray_volume_ml = round(PUMP_FLOW_RATE_ML_PER_SEC * spray_duration_sec, 2)

    return {
        "plant_pixel_count": plant_pixels,
        "infected_pixel_count": infected_pixels,
        "affected_area_pct": affected_area_pct,
        "severity": severity,
        "spray_decision": spray_decision,
        "spray_duration_sec": spray_duration_sec,
        "spray_volume_ml": spray_volume_ml,
        "pump_flow_rate_ml_s": PUMP_FLOW_RATE_ML_PER_SEC,
    }

