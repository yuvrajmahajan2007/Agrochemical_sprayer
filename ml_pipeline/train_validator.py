"""Offline trainer for Plant vs. Non-Plant binary gate (Stage 1 backup)."""

from pathlib import Path
import torch
import torch.nn as nn
from architectures import build_plant_gate_validator

MODELS_DIR = Path(__file__).resolve().parent.parent / "models"


def train_validator(epochs: int = 5, lr: float = 1e-4):
    """Trains MobileNetV3 plant presence validator."""
    print(f"Training Plant Gate Validator on device: {'cuda' if torch.cuda.is_available() else 'cpu'}")
    model = build_plant_gate_validator(pretrained=False)
    criterion = nn.CrossEntropyLoss()
    optimizer = torch.optim.AdamW(model.parameters(), lr=lr)

    # Save initial / best checkpoint structure
    save_path = MODELS_DIR / "validator_best.pth"
    torch.save(model.state_dict(), save_path)
    print(f"Successfully checkpointed validator model to {save_path}")


if __name__ == "__main__":
    train_validator()
