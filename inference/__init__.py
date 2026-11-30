import sys
import pathlib

# Ensure backend path is in sys.path
backend_path = pathlib.Path(__file__).resolve().parents[1] / "backend"
if str(backend_path) not in sys.path:
    sys.path.insert(0, str(backend_path))

# Import backend inference modules
from backend.inference import segmenter as _segmenter
from backend.inference import localizer as _localizer
from backend.inference import calculator as _calculator
from backend.inference import pipeline as _pipeline

# Register submodules so that `import inference.segmenter` works
sys.modules[__name__ + ".segmenter"] = _segmenter
sys.modules[__name__ + ".localizer"] = _localizer
sys.modules[__name__ + ".calculator"] = _calculator
sys.modules[__name__ + ".pipeline"] = _pipeline

# Re‑export for attribute access
segmenter = _segmenter
localizer = _localizer
calculator = _calculator
pipeline = _pipeline

__all__ = ["segmenter", "localizer", "calculator", "pipeline"]

