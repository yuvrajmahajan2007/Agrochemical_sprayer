"""Stage 2 & 3: Crop and Disease Classifier Inference.

Implements PyTorch CNN evaluation with confidence floor checking (Bug C fix)
and graceful mock inference fallback if weights are not yet trained.
"""

import gc
import json
import logging
import math
import os
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import cv2
import numpy as np
import torch
from torchvision import transforms

from backend.config import CONFIDENCE_FLOOR
from backend.inference.segmenter import get_plant_mask
from ml_pipeline.architectures import build_crop_classifier, build_disease_classifier

_MAPPINGS_PATH = Path(__file__).resolve().parent / "class_mappings.json"
with open(_MAPPINGS_PATH, "r", encoding="utf-8") as f:
    _RAW_MAPPINGS = json.load(f)

_CLASS_TO_IDX: Dict[str, int] = _RAW_MAPPINGS.get("class_to_idx", {})
_IDX_TO_CLASS: Dict[int, str] = {
    int(k): v for k, v in _RAW_MAPPINGS.get("idx_to_class", {}).items()
}

# Derive crops, per-crop diseases, and human-readable display names
_CROPS: List[str] = []
_DISEASES_BY_CROP: Dict[str, List[str]] = {}
_DISPLAY_NAMES: Dict[str, str] = {
    "cotton": "Cotton (Kapas)",
    "sorghum": "Sorghum (Jowar)",
    "healthy": "Healthy",
    "Disease/Symptom Detected": "Disease/Symptom Detected",
}

for _idx in sorted(_IDX_TO_CLASS.keys()):
    _full_label = _IDX_TO_CLASS[_idx]
    if "__" in _full_label:
        _crop, _disease = _full_label.split("__", 1)
    else:
        _crop, _disease = "cotton", _full_label

    if _crop not in _CROPS:
        _CROPS.append(_crop)
    _DISEASES_BY_CROP.setdefault(_crop, [])
    if _disease not in _DISEASES_BY_CROP[_crop]:
        _DISEASES_BY_CROP[_crop].append(_disease)

    _pretty_crop = _DISPLAY_NAMES.get(_crop, _crop.replace("_", " ").title())
    _pretty_disease = _disease.replace("_", " ").title()
    _DISPLAY_NAMES[_full_label] = f"{_pretty_crop} - {_pretty_disease}"
    _DISPLAY_NAMES[_disease] = _pretty_disease

if not _CROPS:
    _CROPS = ["cotton", "sorghum"]

CLASS_MAPPINGS = {
    "crops": _CROPS,
    "diseases": _DISEASES_BY_CROP,
    "class_to_idx": _CLASS_TO_IDX,
    "idx_to_class": _IDX_TO_CLASS,
    "display_names": _DISPLAY_NAMES,
}

# ---------------------------------------------------------------------------
# Per-disease agronomic & chemical treatment advisories
# Keys are bare disease names (after stripping the <crop>__ prefix).
# ---------------------------------------------------------------------------
TREATMENT_ADVISORIES: Dict[str, Dict[str, str]] = {
    # ── Healthy ──────────────────────────────────────────────────────────────
    "healthy": {
        "category": "Healthy",
        "chemical": "No chemical spray required",
        "action_note": (
            "Leaf is healthy. Continue routine scouting every 7–10 days "
            "and maintain balanced NPK fertilisation."
        ),
    },

    # ── Cotton diseases ───────────────────────────────────────────────────────
    "bacterial_blight": {
        "category": "Bacterial",
        "chemical": "Copper Oxychloride 50% WP @ 2.5 g/L water (foliar spray)",
        "action_note": (
            "Apply copper-based bactericide at first lesion appearance; "
            "repeat every 10–14 days. Remove and destroy heavily infected bolls."
        ),
    },
    "curl_virus": {
        "category": "Viral (Vector-Borne)",
        "chemical": (
            "Imidacloprid 17.8% SL @ 0.5 mL/L (whitefly vector control); "
            "no curative chemical exists for the virus itself"
        ),
        "action_note": (
            "Spray systemic insecticide to suppress Bemisia tabaci whitefly vector. "
            "Rogue and uproot heavily infected plants to prevent spread."
        ),
    },
    "herbicide_growth_damage": {
        "category": "Abiotic / Chemical",
        "chemical": (
            "No curative spray — flush soil with irrigation (2× normal volume). "
            "Apply Zinc Sulphate 0.5% foliar to aid recovery."
        ),
        "action_note": (
            "Caused by herbicide drift or over-application. "
            "Do not re-apply herbicide; support recovery with micronutrient foliar feed."
        ),
    },
    "leaf_hopper_jassids": {
        "category": "Insect Pest",
        "chemical": (
            "Thiamethoxam 25% WG @ 0.4 g/L or Dimethoate 30% EC @ 2 mL/L (foliar)"
        ),
        "action_note": (
            "Target nymphs and adults on leaf undersides in early morning. "
            "Rotate insecticide classes to delay resistance."
        ),
    },
    "leaf_redding": {
        "category": "Physiological / Nutrient",
        "chemical": (
            "Magnesium Sulphate (MgSO₄) 2% foliar spray; "
            "verify soil pH 6.0–7.5 before application"
        ),
        "action_note": (
            "Reddening indicates Mg deficiency or water stress. "
            "Apply foliar Mg and ensure adequate soil moisture."
        ),
    },
    "leaf_variegation": {
        "category": "Genetic / Physiological",
        "chemical": (
            "Micronutrient mixture (Fe + Mn + Zn) foliar spray @ label rate; "
            "no pathogen-targeting chemical required"
        ),
        "action_note": (
            "Often genetic or nutrient-related. Remove affected leaves, "
            "apply balanced micronutrients, and monitor for secondary infections."
        ),
    },

    # ── Sorghum diseases ──────────────────────────────────────────────────────
    "anthracnose_and_red_rot": {
        "category": "Fungal",
        "chemical": (
            "Mancozeb 75% WP @ 2.0 g/L or Propiconazole 25% EC @ 1.0 mL/L (foliar)"
        ),
        "action_note": (
            "Begin spraying at boot stage; repeat at 10-day intervals. "
            "Use resistant varieties and crop rotation to manage long-term risk."
        ),
    },
    "cereal_grain_molds": {
        "category": "Fungal",
        "chemical": (
            "Tebuconazole 25.9% EC @ 1.0 mL/L at grain-fill stage "
            "(protective; limited cure once mold is established)"
        ),
        "action_note": (
            "Spray at early grain-fill and avoid delayed harvest. "
            "Dry grain to <13% moisture immediately after harvest to halt mold growth."
        ),
    },
    "covered_kernel_smut": {
        "category": "Fungal",
        "chemical": (
            "Carboxin 37.5% + Thiram 37.5% WS @ 2.5 g/kg seed (seed treatment, preventive); "
            "Tebuconazole 2% DS @ 1.5 g/kg seed as alternative"
        ),
        "action_note": (
            "Primarily a seed-borne disease — seed treatment before sowing is the main control. "
            "Rogue infected panicles before spore release. No effective foliar cure."
        ),
    },
    "head_smut": {
        "category": "Fungal",
        "chemical": (
            "Carboxin 37.5% + Thiram 37.5% WS @ 2.5 g/kg seed (seed treatment); "
            "destroy infected panicles before sporulation"
        ),
        "action_note": (
            "Soil-borne pathogen infects seedlings at germination. "
            "Remove smutted heads before spores are released to prevent soil contamination."
        ),
    },
    "loose_smut": {
        "category": "Fungal",
        "chemical": (
            "Carboxin 37.5% + Thiram 37.5% WS @ 2.5 g/kg seed; "
            "or hot-water seed treatment at 54°C for 10 minutes (non-chemical option)"
        ),
        "action_note": (
            "Wind-dispersed spores infect at flowering — seed treatment before planting "
            "is essential. Rogue and bag smutted heads before cutting."
        ),
    },
    "rust": {
        "category": "Fungal",
        "chemical": (
            "Propiconazole 25% EC @ 1.0 mL/L or Mancozeb 75% WP @ 2.5 g/L "
            "(foliar; apply at first pustule appearance)"
        ),
        "action_note": (
            "Spray at first pustule stage and repeat every 10–14 days under humid conditions. "
            "Plant resistant varieties and avoid late-season nitrogen excess."
        ),
    },
}

_FALLBACK_ADVISORY: Dict[str, str] = {
    "category": "Unknown",
    "chemical": "Consult local agronomist for identification and treatment.",
    "action_note": (
        "Disease could not be identified with sufficient confidence. "
        "Collect samples for lab diagnosis before applying any chemical."
    ),
}


class ModelManager:
    """Manages crop and disease classifier models."""

    def __init__(self, models_dir: Path):
        self.models_dir = Path(models_dir)
        self.device = torch.device("cuda:0" if torch.cuda.is_available() else "cpu")
        self.crop_model = None
        self.disease_model = None
        self.has_real_weights = False
        self.last_inferred_crop = None
        self.last_inferred_crop_conf = None
        self.last_is_unsupported = False
        self.last_normalized_entropy = 0.0
        self.class_to_idx = dict(_CLASS_TO_IDX)
        self.idx_to_class = dict(_IDX_TO_CLASS)

        try:
            torch.set_num_threads(1)
            torch.set_num_interop_threads(1)
        except Exception:
            pass

        self.transform = transforms.Compose([
            transforms.ToPILImage(),
            transforms.Resize((224, 224)),
            transforms.ToTensor(),
            transforms.Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225]),
        ])
        self._load_models_if_present()

    def _load_models_if_present(self):
        """Load 13-class disease checkpoint and (optionally) 2-class crop checkpoint."""
        load_crop = os.getenv("LOAD_CROP_CLASSIFIER", "false").lower() == "true"

        # 1. Optionally load 2-class Crop Classifier (disabled by default to save ~94 MB RAM)
        if load_crop:
            crop_candidates = [
                self.models_dir / "best_crop_model.pth",
                self.models_dir / "crop_classifier_best.pth",
            ]
            for crop_path in crop_candidates:
                if crop_path.exists():
                    try:
                        ckpt = torch.load(crop_path, map_location="cpu", weights_only=False)
                        state_dict = ckpt["model_state_dict"] if isinstance(ckpt, dict) and "model_state_dict" in ckpt else ckpt
                        model = build_crop_classifier(num_classes=len(CLASS_MAPPINGS["crops"]), pretrained=False)
                        model.load_state_dict(state_dict)
                        del ckpt, state_dict
                        gc.collect()
                        model.to(self.device)
                        model.eval()
                        self.crop_model = model
                        logging.info(f"Loaded crop classifier from {crop_path}")
                        break
                    except Exception as exc:
                        logging.warning(f"Failed to load crop checkpoint {crop_path}: {exc}")
        else:
            logging.info("LOAD_CROP_CLASSIFIER is false; deriving crop from 13-class disease model.")

        # 2. Load 13-class Disease Classifier
        disease_candidates = [
            self.models_dir / "disease_classifier_best.pth",
            self.models_dir / "best_disease_model.pth",
        ]
        for disease_ckpt in disease_candidates:
            if disease_ckpt.exists():
                try:
                    ckpt = torch.load(disease_ckpt, map_location="cpu", weights_only=False)
                    if isinstance(ckpt, dict) and "model_state_dict" in ckpt:
                        state_dict = ckpt["model_state_dict"]
                        backbone = ckpt.get("backbone", "resnet50")
                        ckpt_map = ckpt.get("class_to_idx")
                        if ckpt_map and ckpt_map != self.class_to_idx:
                            logging.warning(
                                "Checkpoint class_to_idx differs from backend mapping; using backend mapping."
                            )
                    else:
                        state_dict = ckpt
                        backbone = "resnet50"

                    num_classes = len(self.idx_to_class) or 13
                    model = build_disease_classifier(
                        num_classes=num_classes,
                        pretrained=False,
                        backbone=backbone,
                    )
                    model.load_state_dict(state_dict)
                    del ckpt, state_dict
                    gc.collect()
                    model.to(self.device)
                    model.eval()
                    self.disease_model = model
                    self.has_real_weights = True
                    logging.info(f"Loaded disease classifier from {disease_ckpt}")
                    break
                except Exception as exc:
                    logging.warning(f"Failed to load disease checkpoint {disease_ckpt}: {exc}")

        if self.disease_model is None:
            logging.info("Best disease checkpoint not found; using mock predictor.")
            self.has_real_weights = False

    def _extract_exg_roi(self, image_bgr: np.ndarray) -> np.ndarray:
        """Crop tightly around the ExG vegetation mask when coverage is 15%-90%."""
        try:
            mask, plant_pixels, _ = get_plant_mask(image_bgr)
            total_pixels = image_bgr.shape[0] * image_bgr.shape[1]
            if total_pixels <= 0 or plant_pixels <= 0:
                return image_bgr
            ratio = plant_pixels / float(total_pixels)
            if 0.15 <= ratio <= 0.90:
                x, y, bw, bh = cv2.boundingRect(mask)
                if bw > 20 and bh > 20:
                    pad_x = int(bw * 0.06)
                    pad_y = int(bh * 0.06)
                    x0 = max(0, x - pad_x)
                    y0 = max(0, y - pad_y)
                    x1 = min(image_bgr.shape[1], x + bw + pad_x)
                    y1 = min(image_bgr.shape[0], y + bh + pad_y)
                    return image_bgr[y0:y1, x0:x1]
        except Exception:
            pass
        return image_bgr

    def _preprocess(self, image_bgr: np.ndarray, use_roi: bool = False) -> torch.Tensor:
        """Convert BGR image (optionally ExG-ROI cropped) to RGB tensor."""
        src = self._extract_exg_roi(image_bgr) if use_roi else image_bgr
        image_rgb = cv2.cvtColor(src, cv2.COLOR_BGR2RGB)
        return self.transform(image_rgb)

    def predict_crop(self, image_bgr: np.ndarray) -> Tuple[str, float]:
        """Predict crop species from Stage 1 accepted image."""
        crops = CLASS_MAPPINGS["crops"]
        if self.crop_model is not None:
            tensor = self._preprocess(image_bgr).unsqueeze(0).to(self.device)
            with torch.no_grad():
                logits = self.crop_model(tensor)
                probs = torch.softmax(logits, dim=1).squeeze().detach().cpu().numpy()
            idx = int(np.argmax(probs))
            confidence = float(probs[idx])
            crop_name = crops[idx] if idx < len(crops) else crops[0]
        else:
            avg_green = float(np.mean(image_bgr[:, :, 1]))
            idx = int(avg_green) % len(crops)
            crop_name = crops[idx]
            confidence = 0.88
        return crop_name, confidence

    def predict_disease(
        self, image_bgr: np.ndarray, crop_name: str, target_crop: Optional[str] = None
    ) -> Tuple[str, float]:
        """Predict disease for the identified (or user-specified) crop species."""
        forced_crop = target_crop.strip().lower() if target_crop else ""
        if forced_crop not in ("cotton", "sorghum"):
            forced_crop = ""
        self.last_is_unsupported = False
        self.last_normalized_entropy = 0.0
        available_diseases = CLASS_MAPPINGS["diseases"].get(forced_crop or crop_name, ["healthy"])
        if self.disease_model is not None:
            tensor = self._preprocess(image_bgr, use_roi=True).unsqueeze(0).to(self.device)
            with torch.no_grad():
                logits = self.disease_model(tensor)
                active_crop = forced_crop or (crop_name if self.crop_model is not None and crop_name else "")
                # Restrict logits to the forced or detected crop when applicable
                if active_crop:
                    prefix = f"{active_crop}__"
                    valid_indices = [
                        idx for idx, label in self.idx_to_class.items()
                        if label.startswith(prefix)
                    ]
                    if valid_indices:
                        mask = torch.full_like(logits, float("-inf"))
                        mask[:, valid_indices] = logits[:, valid_indices]
                        logits = mask
                    probs = torch.softmax(logits, dim=1).squeeze().detach().cpu().numpy()
                    idx = int(np.argmax(probs))
                    confidence = float(probs[idx])
                    full_label = self.idx_to_class.get(idx, f"{active_crop}__healthy")
                else:
                    # Single-model Auto-Detect mode: compute OOD confidence & normalized entropy
                    probs = torch.softmax(logits, dim=1).squeeze().detach().cpu().numpy()
                    num_classes = len(probs)
                    entropy = -sum(float(p) * math.log(float(p) + 1e-12) for p in probs)
                    norm_entropy = entropy / math.log(max(2, num_classes))
                    self.last_normalized_entropy = round(norm_entropy, 4)

                    crop_scores: Dict[str, float] = {}
                    for i, lbl in self.idx_to_class.items():
                        c_key = lbl.split("__", 1)[0] if "__" in lbl else "cotton"
                        crop_scores[c_key] = crop_scores.get(c_key, 0.0) + float(probs[i])

                    winning_crop = max(crop_scores, key=crop_scores.get) if crop_scores else "cotton"
                    win_indices = [
                        i for i, lbl in self.idx_to_class.items()
                        if lbl.startswith(f"{winning_crop}__")
                    ]
                    idx = max(win_indices, key=lambda i: float(probs[i])) if win_indices else int(np.argmax(probs))
                    confidence = float(probs[idx])

                    if confidence < 0.85 or norm_entropy > 0.45:
                        self.last_is_unsupported = True
                        self.last_inferred_crop = "unsupported"
                        self.last_inferred_crop_conf = confidence
                        return "unsupported_crop", confidence

                    full_label = self.idx_to_class.get(idx, f"{winning_crop}__healthy")

            if "__" in full_label:
                inferred_crop, disease_name = full_label.split("__", 1)
                self.last_inferred_crop = inferred_crop
                crop_prefix = f"{inferred_crop}__"
                self.last_inferred_crop_conf = float(
                    sum(probs[i] for i, lbl in self.idx_to_class.items() if lbl.startswith(crop_prefix))
                )
            else:
                disease_name = full_label
                self.last_inferred_crop = crop_name or "cotton"
                self.last_inferred_crop_conf = confidence
        else:
            img_float = image_bgr.astype(np.float32)
            b, g, r = img_float[:, :, 0], img_float[:, :, 1], img_float[:, :, 2]
            brownish_mask = (r > 100) & (g > 70) & (b < 70)
            brown_fraction = np.count_nonzero(brownish_mask) / float(image_bgr.shape[0] * image_bgr.shape[1])
            if brown_fraction > 0.01 and len(available_diseases) > 1:
                disease_name = available_diseases[1]
                confidence = min(0.95, 0.65 + brown_fraction * 2.0)
            else:
                disease_name = "healthy"
                confidence = 0.96
        return disease_name, confidence
