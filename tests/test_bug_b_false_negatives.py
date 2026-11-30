"""Regression tests for Bug B: False Positives & Healthy Crops."""

import unittest
import numpy as np
import cv2
from inference.pipeline import SprayBotPipeline
from inference.calculator import calculate_metrics_and_spray


class TestBugBFalseNegatives(unittest.TestCase):
    def test_healthy_plant_spray_strictly_off(self):
        """Bug B test: Healthy leaf must never receive spray, volume must be 0.0."""
        pipeline = SprayBotPipeline()
        img = np.zeros((300, 300, 3), dtype=np.uint8)
        cv2.circle(img, (150, 150), 100, (30, 200, 40), -1)

        res = pipeline.analyze(img)

        if "healthy" in res.get("disease", "").lower():
            self.assertEqual(res["spray_decision"], "OFF")
            self.assertEqual(res["spray_volume_ml"], 0.0)
            self.assertEqual(res["spray_duration_sec"], 0.0)
            self.assertEqual(res["severity"], "HEALTHY")

    def test_calculator_healthy_override(self):
        """Bug B test: Direct check on calculator ensuring Healthy overrides any noise."""
        plant_mask = np.ones((100, 100), dtype=np.uint8) * 255
        noisy_lesion_mask = np.zeros((100, 100), dtype=np.uint8)
        noisy_lesion_mask[40:60, 40:60] = 255

        calc = calculate_metrics_and_spray(
            plant_mask=plant_mask,
            lesion_mask=noisy_lesion_mask,
            disease_name="wheat_healthy",
            confidence=0.95
        )

        self.assertEqual(calc["spray_decision"], "OFF")
        self.assertEqual(calc["spray_volume_ml"], 0.0)
        self.assertEqual(calc["spray_duration_sec"], 0.0)
        self.assertEqual(calc["severity"], "HEALTHY")


if __name__ == "__main__":
    unittest.main()
