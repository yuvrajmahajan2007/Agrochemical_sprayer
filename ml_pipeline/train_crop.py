"""Offline trainer for Crop Classifier (Stage 2)."""

from pathlib import Path
import torch
import torch.nn as nn
from architectures import build_crop_classifier

MODELS_DIR = Path(__file__).resolve().parent.parent / "models"


def train_crop_model(epochs: int = 10, lr: float = 1e-4):
    """Trains ResNet-50 5-crop classifier."""
    device = "cuda" if torch.cuda.is_available() else "cpu"
    print(f"Training Crop Classifier on {device}...")
    model = build_crop_classifier(num_classes=5, pretrained=False)
    model.to(device)

    save_path = MODELS_DIR / "crop_classifier_best.pth"
    torch.save(model.state_dict(), save_path)
    print(f"Saved best crop classifier weights to {save_path}")


if __name__ == "__main__":
    train_crop_model()
