"""Regression tests for Bug A: Plant vs. Non-Plant Gate."""

import unittest
import numpy as np
from inference.segmenter import segment_plant_exg
from inference.pipeline import SprayBotPipeline


class TestBugAPlantGate(unittest.TestCase):
    def test_pure_soil_rejected_by_segmenter(self):
        """Bug A test: Pure brown soil frame must be rejected without spray."""
        soil_img = np.zeros((300, 300, 3), dtype=np.uint8)
        soil_img[:, :] = (30, 60, 110)

        mask, ratio, has_plant = segment_plant_exg(soil_img)

        self.assertFalse(has_plant, f"Expected has_plant=False for pure soil, got ratio={ratio}")
        self.assertLess(ratio, 0.02, f"Plant ratio must be < 2%, got {ratio * 100}%")

    def test_non_plant_pipeline_abort(self):
        """Bug A test: Non-plant image must halt at Stage 1 with spray OFF."""
        pipeline = SprayBotPipeline()
        asphalt_img = np.full((250, 250, 3), 45, dtype=np.uint8)

        res = pipeline.analyze(asphalt_img)

        self.assertEqual(res["status"], "REJECTED_NO_PLANT")
        self.assertEqual(res["stage"], 1)
        self.assertEqual(res["spray_decision"], "OFF")
        self.assertEqual(res["spray_volume_ml"], 0.0)
        self.assertEqual(res["spray_duration_sec"], 0.0)


if __name__ == "__main__":
    unittest.main()
