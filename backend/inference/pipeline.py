"""Main 6-Stage Pipeline Orchestrator for SprayBot."""

import base64
import gc
from pathlib import Path
from typing import Dict, Any, Optional
import cv2
import numpy as np

from backend.config import MODELS_DIR, MIN_PLANT_PIXEL_RATIO, CONFIDENCE_FLOOR
from .segmenter import segment_plant_exg
from .classifiers import ModelManager, CLASS_MAPPINGS, TREATMENT_ADVISORIES, _FALLBACK_ADVISORY
from .localizer import compute_masked_gradcam
from .calculator import calculate_metrics_and_spray


class SprayBotPipeline:
    """Orchestrates Stages 1 through 6 in strict sequence."""

    def __init__(self, models_dir: Optional[Path] = None):
        self.models_dir = models_dir or MODELS_DIR
        self.model_mgr = ModelManager(self.models_dir)

    def _encode_image_b64(self, img_bgr: np.ndarray) -> str:
        """Converts OpenCV BGR image to base64 JPEG string."""
        _, buf = cv2.imencode(".jpg", img_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
        return base64.b64encode(buf).decode("utf-8")

    def analyze(self, image_bgr: np.ndarray, target_crop: Optional[str] = None) -> Dict[str, Any]:
        """Runs the complete 6-stage precision decision pipeline."""
        # Cap input resolution to 384px max dimension to stay strictly under Render 512 MB RAM
        max_dim = 384
        h, w = image_bgr.shape[:2]
        if max(h, w) > max_dim:
            scale = max_dim / float(max(h, w))
            new_w = max(1, int(round(w * scale)))
            new_h = max(1, int(round(h * scale)))
            image_bgr = cv2.resize(image_bgr, (new_w, new_h), interpolation=cv2.INTER_AREA)
            h, w = image_bgr.shape[:2]
        total_pixels = h * w

        # ==========================================
        # STAGE 1: Plant vs. Background Segmentation (Fixes Bug A)
        # ==========================================
        plant_mask, plant_ratio, has_plant = segment_plant_exg(image_bgr)
        plant_area_pct = round(plant_ratio * 100.0, 2)

        if not has_plant or plant_area_pct < 8.0:
            guidance_msg = (
                "No crop leaf detected in frame. Point camera at a single plant leaf "
                "against a plain background and re-scan."
            )
            return {
                "status": "REJECTED_NO_PLANT",
                "message": f"Leaf coverage ({plant_area_pct}%) is below minimum required threshold (8.0%).",
                "guidance": guidance_msg,
                "stage": 1,
                "plant_detected": False,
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
                "spray_decision": "OFF",
                "spray_duration_ms": 0,
                "spray_duration_sec": 0.0,
                "chemical_volume_ml": 0,
                "spray_volume_ml": 0.0,
                "tank": "NONE",
                "tank_id": "NONE",
                "nozzle_grid": {
                    "mask": "000",
                    "zones": {"left": False, "center": False, "right": False},
                    "densities_pct": {"left": 0.0, "center": 0.0, "right": 0.0},
                },
                "treatment": _FALLBACK_ADVISORY,
                "overlay_b64": self._encode_image_b64(image_bgr),
                "plant_mask_b64": self._encode_image_b64(cv2.cvtColor(plant_mask, cv2.COLOR_GRAY2BGR))
            }

        # ==========================================
        # STAGE 2 & 3: Crop + Disease Classification & Confidence Floor (Fixes Bug C)
        # ==========================================
        forced_crop = target_crop.strip().lower() if target_crop else ""
        if forced_crop not in ("cotton", "sorghum"):
            forced_crop = ""

        if (
            getattr(self.model_mgr, "crop_model", None) is None
            and getattr(self.model_mgr, "disease_model", None) is not None
        ):
            if forced_crop:
                disease_name, disease_conf = self.model_mgr.predict_disease(
                    image_bgr, forced_crop, target_crop=forced_crop
                )
            else:
                disease_name, disease_conf = self.model_mgr.predict_disease(image_bgr, "")

            if disease_name == "unsupported_crop" or getattr(self.model_mgr, "last_is_unsupported", False):
                overlay_b64 = self._encode_image_b64(image_bgr)
                plant_mask_b64 = self._encode_image_b64(cv2.cvtColor(plant_mask, cv2.COLOR_GRAY2BGR))
                del plant_mask
                gc.collect()
                return {
                    "status": "UNSUPPORTED_CROP",
                    "message": "Unsupported crop detected. SprayBot currently supports Cotton (कापूस) and Sorghum (ज्वारी) leaves only.",
                    "stage": 3,
                    "plant_detected": True,
                    "is_unsupported_crop": True,
                    "framing_warning": True,
                    "leaf_coverage_pct": plant_area_pct,
                    "plant_area_pct": plant_area_pct,
                    "crop": "Unsupported / Unknown Crop",
                    "crop_label": "Unsupported / Unknown Crop",
                    "crop_confidence": round(float(disease_conf), 2),
                    "disease": "Not Cotton or Sorghum",
                    "disease_label": "Not Cotton or Sorghum",
                    "disease_confidence": round(float(disease_conf), 2),
                    "confidence": round(float(disease_conf), 2),
                    "affected_area_pct": 0.0,
                    "infected_area_pct": 0.0,
                    "severity": "NONE",
                    "spray_active": False,
                    "spray_decision": "OFF",
                    "nozzle_status": "CLOSED",
                    "spray_duration_sec": 0.0,
                    "spray_duration_ms": 0,
                    "spray_volume_ml": 0.0,
                    "chemical_volume_ml": 0.0,
                    "pump_flow_rate_ml_s": 0.0,
                    "tank": "NONE",
                    "tank_id": "NONE",
                    "nozzle_grid": {
                        "mask": "000",
                        "zones": {"left": False, "center": False, "right": False},
                        "densities_pct": {"left": 0.0, "center": 0.0, "right": 0.0},
                    },
                    "treatment": {
                        "category": "Unsupported Crop",
                        "chemical": "No chemical spray recommended.",
                        "action_note": (
                            "SprayBot currently supports Cotton (कापूस) and Sorghum (ज्वारी) leaves only. "
                            "Please scan a Cotton or Sorghum leaf."
                        ),
                    },
                    "overlay_b64": overlay_b64,
                    "plant_mask_b64": plant_mask_b64,
                }

            crop_name = getattr(self.model_mgr, "last_inferred_crop", None) or forced_crop or "cotton"
            crop_conf = getattr(self.model_mgr, "last_inferred_crop_conf", None)
            if crop_conf is None:
                crop_conf = disease_conf
        else:
            crop_name, crop_conf = self.model_mgr.predict_crop(image_bgr)
            if forced_crop:
                crop_name = forced_crop
                crop_conf = 1.0
                disease_name, disease_conf = self.model_mgr.predict_disease(
                    image_bgr, crop_name, target_crop=forced_crop
                )
            else:
                disease_name, disease_conf = self.model_mgr.predict_disease(image_bgr, crop_name)

# Low confidence handling moved to later stage after metrics calculation.

        is_diseased = "healthy" not in disease_name.lower()

        # ==========================================
        # STAGE 4: Masked Grad-CAM Localization (Fixes Bug D)
        # ==========================================
        heatmap_masked, lesion_mask, overlay_bgr = compute_masked_gradcam(
            image_bgr, plant_mask, is_diseased=is_diseased
        )

        # ==========================================
        # STAGES 5 & 6: Metrics, Severity & Spray Decision (Fixes Bug B)
        # ==========================================
        calc = calculate_metrics_and_spray(
            plant_mask=plant_mask,
            lesion_mask=lesion_mask,
            disease_name=disease_name,
            confidence=disease_conf
        )

        # Prepare display labels
        crop_label = CLASS_MAPPINGS["display_names"].get(crop_name, crop_name)
        # Determine disease label based on confidence floor and affected area
        # Determine disease label and status based on confidence floor
        if disease_conf < CONFIDENCE_FLOOR:
            # Low confidence case – apply floor logic and set uncertain status
            if calc["affected_area_pct"] >= 2.0:
                disease_label = "Disease/Symptom Detected"
            else:
                disease_label = "Healthy"
            status = "UNCERTAIN_LOW_CONFIDENCE"
        else:
            disease_label = disease_name
            status = "SUCCESS"
        disease_label_display = CLASS_MAPPINGS["display_names"].get(disease_label, disease_label)

        # Adjust metrics for edge cases
        # 1. Ensure non-zero affected area for diseased predictions (confidence may be low)
        if disease_label.lower() != "healthy" and calc["affected_area_pct"] == 0:
            # Assign a minimal non‑zero area to avoid zero‑area edge case
            calc["affected_area_pct"] = 0.1
            # Re‑evaluate severity and spray decision based on the minimal area
            if calc["affected_area_pct"] < 2.0:
                calc["severity"] = "HEALTHY"
                calc["spray_decision"] = "OFF"
            else:
                calc["severity"] = "LOW"
                calc["spray_decision"] = "ON"

        # 2. Force spray OFF for low‑confidence predictions
        if status == "UNCERTAIN_LOW_CONFIDENCE":
            calc["spray_decision"] = "OFF"
            calc["spray_volume_ml"] = 0.0
            calc["spray_duration_sec"] = 0.0
            calc["pump_flow_rate_ml_s"] = 0.0

        # Resolve per-disease treatment advisory
        if status == "UNCERTAIN_LOW_CONFIDENCE":
            treatment = _FALLBACK_ADVISORY
        else:
            treatment = TREATMENT_ADVISORIES.get(disease_name, _FALLBACK_ADVISORY)

        # Compute 3-nozzle horizontal spatial grid (Left | Center | Right)
        cols = lesion_mask.shape[1]
        c1, c2 = cols // 3, (2 * cols) // 3
        col_bounds = [(0, c1), (c1, c2), (c2, cols)]
        densities = []
        zone_lesion_counts = []
        for s, e in col_bounds:
            z_plant = int(np.count_nonzero(plant_mask[:, s:e]))
            z_lesion = int(np.count_nonzero(lesion_mask[:, s:e]))
            denom = z_plant if z_plant > 0 else max(1, lesion_mask[:, s:e].size)
            densities.append(round((z_lesion / float(denom)) * 100.0, 1))
            zone_lesion_counts.append(z_lesion)

        if calc["spray_decision"] == "ON":
            bits = [1 if d > 5.0 else 0 for d in densities]
            if sum(bits) == 0:
                best_idx = int(np.argmax(zone_lesion_counts)) if max(zone_lesion_counts) > 0 else 1
                bits[best_idx] = 1
        else:
            bits = [0, 0, 0]

        nozzle_grid = {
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

        overlay_b64 = self._encode_image_b64(overlay_bgr)
        plant_mask_b64 = self._encode_image_b64(cv2.cvtColor(plant_mask, cv2.COLOR_GRAY2BGR))
        del heatmap_masked, lesion_mask, overlay_bgr, plant_mask
        gc.collect()

        framing_warning = bool(
            float(calc.get("affected_area_pct", 0.0)) >= 92.0 or float(crop_conf) < 0.65
        )

        return {
            "status": status,
            "message": "Analysis completed successfully.",
            "stage": 6,
            "plant_detected": True,
            "is_unsupported_crop": False,
            "framing_warning": framing_warning,
            "spray_active": calc["spray_decision"] == "ON",
            "leaf_coverage_pct": plant_area_pct,
            "plant_area_pct": plant_area_pct,
            "crop": crop_name,
            "crop_label": crop_label,
            "crop_confidence": round(crop_conf, 2),
            "disease": disease_label_display,
            "disease_label": disease_label_display,
            "disease_confidence": round(disease_conf, 2),
            "confidence": round(disease_conf, 2),  # backward compatibility
            "affected_area_pct": calc["affected_area_pct"],
            "severity": calc["severity"],
            "spray_decision": calc["spray_decision"],
            "spray_duration_sec": calc["spray_duration_sec"],
            "spray_volume_ml": calc["spray_volume_ml"],
            "pump_flow_rate_ml_s": calc["pump_flow_rate_ml_s"],
            "nozzle_grid": nozzle_grid,
            "treatment": treatment,
            "overlay_b64": overlay_b64,
            "plant_mask_b64": plant_mask_b64
        }

    def analyze_dummy(self) -> Dict[str, Any]:
        """Runs a synthetic leaf test image through the pipeline."""
        img = np.zeros((300, 300, 3), dtype=np.uint8)
        # Draw a synthetic green leaf ellipse in the center
        cv2.ellipse(img, (150, 150), (90, 50), 30, 0, 360, (30, 180, 40), -1)
        # Add a brownish disease spot
        cv2.circle(img, (160, 140), 20, (20, 90, 180), -1)
        return self.analyze(img)
