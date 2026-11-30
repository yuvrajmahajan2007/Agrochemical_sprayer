"""Inference package export."""
# Updated package init using relative imports to avoid circular errors.
from .pipeline import SprayBotPipeline
from .segmenter import segment_plant_exg
from .classifiers import ModelManager, CLASS_MAPPINGS
from .localizer import compute_masked_gradcam
from .calculator import calculate_metrics_and_spray

__all__ = [
    "SprayBotPipeline",
    "segment_plant_exg",
    "ModelManager",
    "CLASS_MAPPINGS",
    "compute_masked_gradcam",
    "calculate_metrics_and_spray",
]


