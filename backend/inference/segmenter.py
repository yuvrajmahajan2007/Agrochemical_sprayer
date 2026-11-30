"""Stage 1: Plant vs. Background Segmentation.

Enforces plant presence gate (2.0% threshold) using Excess Green Index (ExG)
with morphological noise reduction and HSV fallback. Fixes Bug A.
"""

from typing import Tuple
import numpy as np
import cv2

from backend.config import MIN_PLANT_PIXEL_RATIO, MIN_CANOPY_THRESHOLD


def get_plant_mask(image_bgr: np.ndarray) -> Tuple[np.ndarray, int, bool]:
    """Generate a binary plant mask and validate canopy size.

    Returns:
        mask: uint8 binary mask where 255 indicates plant pixels.
        plant_pixel_count: int count of plant pixels.
        has_plant: bool indicating if pixel count >= MIN_CANOPY_THRESHOLD.
    """
    if image_bgr is None or image_bgr.size == 0:
        return np.zeros((1, 1), dtype=np.uint8), 0, False

    img_float = image_bgr.astype(np.float32)
    b, g, r = img_float[:, :, 0], img_float[:, :, 1], img_float[:, :, 2]

    # Excess Green Index
    exg = 2.0 * g - r - b
    exg_min, exg_max = exg.min(), exg.max()
    if exg_max - exg_min > 1e-5:
        exg_norm = ((exg - exg_min) / (exg_max - exg_min) * 255.0).astype(np.uint8)
    else:
        exg_norm = np.zeros(exg.shape, dtype=np.uint8)
    _, mask_otsu = cv2.threshold(exg_norm, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)

    # HSV masks: green foliage and necrotic (yellow/brown) tissue
    hsv = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2HSV)
    # Green range
    lower_green = np.array([25, 30, 30])
    upper_green = np.array([90, 255, 255])
    mask_green = cv2.inRange(hsv, lower_green, upper_green)
    # Necrotic range (brown/yellow hues)
    lower_necrotic = np.array([10, 30, 30])
    upper_necrotic = np.array([30, 255, 255])
    mask_necrotic = cv2.inRange(hsv, lower_necrotic, upper_necrotic)
    hsv_combined = cv2.bitwise_or(mask_green, mask_necrotic)

    # Combined mask ensures both ExG signal and plausible colour exist
    mask_combined = cv2.bitwise_and(mask_otsu, hsv_combined)

    # Morphological cleanup
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    mask_cleaned = cv2.morphologyEx(mask_combined, cv2.MORPH_OPEN, kernel, iterations=1)
    mask_cleaned = cv2.morphologyEx(mask_cleaned, cv2.MORPH_CLOSE, kernel, iterations=1)

    plant_pixels = int(np.count_nonzero(mask_cleaned))
    has_plant = plant_pixels >= MIN_CANOPY_THRESHOLD
    return mask_cleaned, plant_pixels, has_plant


def segment_plant_exg(image_bgr: np.ndarray) -> Tuple[np.ndarray, float, bool]:
    """Legacy wrapper maintaining original API.

    Computes plant mask via ``get_plant_mask`` and also returns the plant
    pixel ratio relative to the total image size.
    """
    mask, plant_pixels, has_plant = get_plant_mask(image_bgr)
    total_pixels = mask.shape[0] * mask.shape[1]
    ratio = plant_pixels / float(total_pixels) if total_pixels > 0 else 0.0
    return mask, ratio, has_plant
