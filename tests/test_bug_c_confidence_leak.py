"""Regression tests for Bug C: Confidence Leak Prevention."""

import unittest
import numpy as np
import cv2
from unittest.mock import patch
from inference.pipeline import SprayBotPipeline
from config import CONFIDENCE_FLOOR


class TestBugCConfidenceLeak(unittest.TestCase):
    def test_confidence_floor_lockout(self):
        """Bug C test: Confidence below CONFIDENCE_FLOOR must lock actuator."""
        pipeline = SprayBotPipeline()

        with patch.object(pipeline.model_mgr, "predict_disease", return_value=("bacterial_blight", 0.45)):
            img = np.zeros((300, 300, 3), dtype=np.uint8)
            cv2.circle(img, (150, 150), 100, (30, 200, 40), -1)

            res = pipeline.analyze(img)

            self.assertEqual(res["status"], "UNCERTAIN_LOW_CONFIDENCE")
            self.assertEqual(res["spray_decision"], "OFF")
            self.assertEqual(res["spray_volume_ml"], 0.0)
            self.assertLess(res["confidence"], CONFIDENCE_FLOOR)


if __name__ == "__main__":
    unittest.main()
