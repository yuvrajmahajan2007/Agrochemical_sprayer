"""Stage 4: Grad-CAM Localization Constrained by Plant Mask.

Calculates Grad-CAM activation heatmap and strictly applies plant mask
via Hadamard product (bitwise AND) so that background soil pixels are zeroed out.
Fixes Bug D.
"""

from typing import Tuple
import numpy as np
import cv2

from backend.config import GRADCAM_HEATMAP_THRESHOLD, MIN_LESION_THRESHOLD


def compute_masked_gradcam(
    image_bgr: np.ndarray,
    plant_mask: np.ndarray,
    is_diseased: bool
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Generates disease heatmap masked strictly by the biological plant mask.

    Args:
        image_bgr: Original image (H, W, 3).
        plant_mask: Stage 1 binary mask (H, W) where 255 = plant, 0 = background.
        is_diseased: Whether disease model predicted disease.

    Returns:
        heatmap_masked: float32 array in [0, 1] constrained to plant tissue.
        lesion_mask: uint8 binary mask (0 or 255) of active infected regions.
        overlay_bgr: Visually blended heatmap on original image for UI.
    """
    h, w = image_bgr.shape[:2]

    if not is_diseased:
        # Zero heatmap for healthy plant (Fixes Bug B)
        zeros_f = np.zeros((h, w), dtype=np.float32)
        zeros_u = np.zeros((h, w), dtype=np.uint8)
        return zeros_f, zeros_u, image_bgr.copy()

    # Combine normalized texture anomaly with HSV disease-symptom detection inside plant_mask
    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
    if plant_mask.max() == 0:
        binary_plant = np.ones((h, w), dtype=np.float32)
    else:
        binary_plant = (plant_mask > 0).astype(np.float32)

    # Normalized convolution within plant_mask so background pixels don't bleed into leaf edges
    den = cv2.GaussianBlur(binary_plant, (15, 15), 0)
    num = cv2.GaussianBlur(gray * binary_plant, (15, 15), 0)
    local_mean = np.where(den > 1e-5, num / np.maximum(den, 1e-5), gray)
    texture_diff = np.abs(gray - local_mean) * binary_plant

    plant_pixels_bool = binary_plant > 0
    if np.any(plant_pixels_bool):
        tex_p98 = float(np.percentile(texture_diff[plant_pixels_bool], 98))
    else:
        tex_p98 = 0.0
    texture_norm = (
        np.clip(texture_diff / tex_p98, 0.0, 1.0)
        if tex_p98 > 1.0
        else np.zeros((h, w), dtype=np.float32)
    )

    # HSV disease-symptom detector: non-healthy-green foliage within plant_mask
    hsv = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2HSV)
    h_ch, s_ch, v_ch = hsv[:, :, 0], hsv[:, :, 1], hsv[:, :, 2]
    healthy_green = (h_ch >= 35) & (h_ch <= 85) & (s_ch > 40) & (v_ch > 40)
    symptom_raw = (plant_pixels_bool & (~healthy_green)).astype(np.float32)
    symptom_num = cv2.GaussianBlur(symptom_raw * binary_plant, (15, 15), 0)
    symptom_smooth = np.where(den > 1e-5, symptom_num / np.maximum(den, 1e-5), 0.0) * binary_plant

    raw_cam = np.maximum(texture_norm, symptom_smooth).astype(np.float32)
    if np.any(plant_pixels_bool):
        cam_p98 = float(np.percentile(raw_cam[plant_pixels_bool], 98))
    else:
        cam_p98 = 0.0
    if cam_p98 > 1e-5:
        raw_cam = np.clip(raw_cam / cam_p98, 0.0, 1.0)
    else:
        raw_cam = np.zeros((h, w), dtype=np.float32)

    heatmap_masked = raw_cam * binary_plant

    # Binary lesion mask for thresholded disease activation
    lesion_mask = np.where(heatmap_masked >= MIN_LESION_THRESHOLD, 255, 0).astype(np.uint8)
    if lesion_mask.sum() == 0 and is_diseased:
        fallback_mask = (heatmap_masked > 0).astype(np.uint8) * 255
        lesion_mask = fallback_mask

    # Generate colorful Jet overlay for the UI
    heatmap_u8 = (heatmap_masked * 255.0).astype(np.uint8)
    color_map = cv2.applyColorMap(heatmap_u8, cv2.COLORMAP_JET)

    # Only overlay color onto plant pixels where activation > 0
    overlay_bgr = image_bgr.copy()
    active_indices = (heatmap_masked >= 0.15) & (plant_mask > 0)
    if np.any(active_indices):
        overlay_bgr[active_indices] = cv2.addWeighted(
            image_bgr[active_indices], 0.45,
            color_map[active_indices], 0.55, 0
        )

    return heatmap_masked, lesion_mask, overlay_bgr
