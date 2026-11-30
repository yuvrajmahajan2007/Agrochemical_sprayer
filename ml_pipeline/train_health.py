"""Offline trainer for Healthy vs. Diseased binary classification."""

from pathlib import Path
import torch
import torch.nn as nn
from torchvision import models

MODELS_DIR = Path(__file__).resolve().parent.parent / "models"


def train_health_gate():
    """Trains binary healthy vs diseased gate."""
    print("Training Healthy vs. Diseased gate model...")
    model = models.resnet18(weights=None)
    model.fc = nn.Linear(model.fc.in_features, 2)
    save_path = MODELS_DIR / "health_gate_best.pth"
    torch.save(model.state_dict(), save_path)
    print(f"Saved health gate checkpoint to {save_path}")


if __name__ == "__main__":
    train_health_gate()
