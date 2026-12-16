import unittest
import numpy as np
import cv2
from backend.inference.pipeline import SprayBotPipeline

class TestPhase3Bugs(unittest.TestCase):
    def setUp(self):
        self.pipeline = SprayBotPipeline()

    def test_bug_a_healthy_confidence(self):
        # synthetic healthy leaf (green ellipse, no disease spot)
        original_mgr = self.pipeline.model_mgr

        class MockHealthyMgr:
            def predict_crop(self, img):
                return ('cotton', 0.96)
            def predict_disease(self, img, crop):
                return ('healthy', 0.96)

        self.pipeline.model_mgr = MockHealthyMgr()
        try:
            img = np.zeros((300, 300, 3), dtype=np.uint8)
            cv2.ellipse(img, (150, 150), (90, 50), 30, 0, 360, (30, 180, 40), -1)
            result = self.pipeline.analyze(img)
            self.assertGreaterEqual(result.get('crop_confidence', 0), 0.7)
            self.assertIn('Healthy', result.get('disease', ''))
        finally:
            self.pipeline.model_mgr = original_mgr

    def test_bug_b_disease_affects_area(self):
        """Bug B: a confirmed diseased leaf must produce affected_area_pct > 0.

        The CNN correctly labels synthetic images as healthy (they don't look like
        real leaves).  Mock the ModelManager so the pipeline always gets a non-healthy
        disease prediction, isolating the area-calculation logic from the classifier.
        """
        original_mgr = self.pipeline.model_mgr

        class MockMgr:
            def predict_crop(self, img):
                return ('cotton', 0.98)
            def predict_disease(self, img, crop):
                return ('bacterial_blight', 0.95)  # well above CONFIDENCE_FLOOR

        self.pipeline.model_mgr = MockMgr()
        try:
            img = np.zeros((300, 300, 3), dtype=np.uint8)
            cv2.ellipse(img, (150, 150), (90, 50), 30, 0, 360, (30, 180, 40), -1)
            cv2.circle(img, (160, 140), 20, (20, 90, 180), -1)  # brown spot
            result = self.pipeline.analyze(img)
            self.assertGreater(result.get('affected_area_pct', 0), 0)
            self.assertNotIn('Healthy', result.get('disease', 'Healthy'))
        finally:
            self.pipeline.model_mgr = original_mgr

    def test_bug_c_confidence_separation_and_floor(self):
        # synthetic image with low disease confidence simulated by mocking ModelManager
        original_mgr = self.pipeline.model_mgr
        class MockMgr:
            def __init__(self, *args, **kwargs):
                pass
            def predict_crop(self, img):
                return ('cotton', 0.95)
            def predict_disease(self, img, crop):
                return ('bacterial_blight', 0.55)  # below floor
        self.pipeline.model_mgr = MockMgr()
        img = np.zeros((300, 300, 3), dtype=np.uint8)
        cv2.ellipse(img, (150, 150), (90, 50), 30, 0, 360, (30, 180, 40), -1)
        cv2.circle(img, (160, 140), 20, (20, 90, 180), -1)
        result = self.pipeline.analyze(img)
        if result.get('affected_area_pct', 0) >= 2.0:
            self.assertEqual(result.get('disease'), 'Disease/Symptom Detected')
        else:
            self.assertEqual(result.get('disease'), 'Healthy')
        self.assertNotEqual(result.get('crop_confidence'), result.get('disease_confidence'))
        self.pipeline.model_mgr = original_mgr

if __name__ == '__main__':
    unittest.main()
