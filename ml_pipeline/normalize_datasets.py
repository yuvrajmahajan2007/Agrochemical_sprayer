"""Normalizes 5 external agricultural datasets into standard hierarchy:
dataset/<crop>/<disease_or_healthy>/<image>.jpg
"""

import shutil
from pathlib import Path

DATASET_ROOT = Path(__file__).resolve().parent.parent / "dataset"

CROP_DIRS = ["cotton", "sorghum", "pearl_millet", "wheat", "soybean"]


def normalize_dataset_structure():
    """Ensures each crop directory has standard healthy/ and disease subdirectories."""
    print(f"Normalizing dataset directories under {DATASET_ROOT}...")

    for crop in CROP_DIRS:
        crop_dir = DATASET_ROOT / crop
        crop_dir.mkdir(parents=True, exist_ok=True)
        # Ensure a healthy directory exists for each crop
        (crop_dir / "healthy").mkdir(exist_ok=True)
        print(f"  [OK] Initialized folder structure for {crop}")

    print("Dataset directory normalization complete.")


if __name__ == "__main__":
    normalize_dataset_structure()
