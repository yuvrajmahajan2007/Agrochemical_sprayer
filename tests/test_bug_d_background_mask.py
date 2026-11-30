"""Regression tests for Bug D: Grad-CAM Background Soil Leak Prevention."""

import unittest
import numpy as np
from inference.localizer import compute_masked_gradcam


class TestBugDBackgroundMask(unittest.TestCase):
    def test_gradcam_energy_zero_on_background(self):
        """Bug D test: Assert zero Grad-CAM activation energy outside the plant mask."""
        h, w = 200, 200
        img = np.zeros((h, w, 3), dtype=np.uint8)

        # Soil background
        img[:, :] = (30, 50, 100)

        # Plant in top-left quadrant only (0..100, 0..100)
        plant_mask = np.zeros((h, w), dtype=np.uint8)
        plant_mask[0:100, 0:100] = 255
        img[0:100, 0:100] = (20, 180, 30)

        heatmap_masked, lesion_mask, overlay = compute_masked_gradcam(
            image_bgr=img,
            plant_mask=plant_mask,
            is_diseased=True
        )

        # Background area is [100:200, 100:200]
        background_heatmap_sum = np.sum(heatmap_masked[100:200, 100:200])
        background_lesion_count = np.count_nonzero(lesion_mask[100:200, 100:200])

        self.assertEqual(background_heatmap_sum, 0.0, f"Background heatmap energy must be 0, got {background_heatmap_sum}")
        self.assertEqual(background_lesion_count, 0, f"Background lesion pixels must be 0, got {background_lesion_count}")


if __name__ == "__main__":
    unittest.main()
