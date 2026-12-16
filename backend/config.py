"""Engineering configuration parameters for SprayBot precision spraying."""

import os
from pathlib import Path

# Paths
BASE_DIR = Path(__file__).resolve().parent
_default_db = (
    Path("/tmp/spraybot_users.db")
    if os.getenv("RENDER")
    else BASE_DIR / "database" / "spraybot.db"
)
DATABASE_PATH = Path(os.getenv("DATABASE_PATH", str(_default_db)))
MODELS_DIR = BASE_DIR.parent / "models"

# Ensure dirs exist
DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
MODELS_DIR.mkdir(parents=True, exist_ok=True)

# Hardware Actuator Engineering Parameters
PUMP_FLOW_RATE_ML_PER_SEC: float = 15.0  # 12V Diaphragm pump standard
MAX_SPRAY_DURATION_SEC: float = 5.0      # Hard safety cutoff
BASE_SPRAY_VOLUME_ML: float = 4.0        # Baseline minimum volume per diseased cluster

# Stage 1: Plant Detection Gate Threshold (Bug A prevention)
MIN_PLANT_PIXEL_RATIO: float = 0.02      # 2.0% threshold (plant pixels / total pixels)

# Stage 2 & 3: CNN Classification Confidence Floor (Bug C prevention)
CONFIDENCE_FLOOR: float = 0.60           # 60% minimum softmax confidence

# Stage 4: Masked Grad-CAM Settings (Bug D prevention)
# Stage 4: Masked Grad-CAM Settings (Bug D prevention)
GRADCAM_HEATMAP_THRESHOLD: float = 0.01  # Base threshold (may be overridden)

# New threshold for lesion mask activation (higher to avoid false positives)
MIN_LESION_THRESHOLD: float = 0.60  # Minimum activation to count as lesion

# New constants for canopy validation and spray duration bands
MIN_CANOPY_THRESHOLD: int = 500  # Minimum plant pixels required for a valid frame
DURATION_NEGLIGIBLE: float = 0.0
DURATION_LOW: float = 1.5
DURATION_MEDIUM: float = 3.0
DURATION_HIGH: float = 5.0

# Auth & Session Security (deterministic fallback so tokens survive restarts)
SECRET_KEY: str = (
    os.getenv("SECRET_KEY")
    or os.getenv("SPRAYBOT_SECRET_KEY")
    or "spraybot-persistent-secret-2026"
)
ALGORITHM: str = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 7  # 7-day token
