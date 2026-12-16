import cv2
import numpy as np
import pytest
from backend.inference.pipeline import SprayBotPipeline

def test_healthy_image_no_spray():
    # Create synthetic healthy leaf image: green ellipse, no disease spot, with white background region simulating cotton bolls
    img = np.zeros((300, 300, 3), dtype=np.uint8)
    # Green leaf
    cv2.ellipse(img, (150, 150), (80, 40), 0, 0, 360, (30, 180, 40), -1)
    # Add white region representing cotton bolls / glare
    cv2.rectangle(img, (10, 10), (60, 60), (255, 255, 255), -1)
    pipeline = SprayBotPipeline()

    class MockHealthyMgr:
        def predict_crop(self, image):
            return ("cotton", 0.96)
        def predict_disease(self, image, crop):
            return ("healthy", 0.96)

    pipeline.model_mgr = MockHealthyMgr()
    result = pipeline.analyze(img)
    # Expect disease label to indicate healthy (case-insensitive)
    assert "healthy" in result["disease"].lower()
    # Affected area should be near zero (allow tiny epsilon)
    assert result["affected_area_pct"] <= 2.0
    # Spray decision must be OFF and volume zero
    assert result["spray_decision"] == "OFF"
    assert result["spray_volume_ml"] == 0.0
