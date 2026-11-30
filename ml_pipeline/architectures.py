"""PyTorch CNN Model Architectures for SprayBot."""

import torch
import torch.nn as nn
from torchvision import models


def build_crop_classifier(num_classes: int = 5, pretrained: bool = True) -> nn.Module:
    """Builds ResNet-50 backbone with custom classification head for crops."""
    weights = models.ResNet50_Weights.DEFAULT if pretrained else None
    model = models.resnet50(weights=weights)

    in_features = model.fc.in_features
    model.fc = nn.Sequential(
        nn.Dropout(p=0.3),
        nn.Linear(in_features, 512),
        nn.ReLU(),
        nn.Dropout(p=0.2),
        nn.Linear(512, num_classes)
    )
    return model


def build_disease_classifier(
    num_classes: int = 7,
    pretrained: bool = True,
    backbone: str = "resnet50"
) -> nn.Module:
    """Builds disease classifier backbone (ResNet-50 or EfficientNet-B0) with custom classification head."""
    bb = backbone.lower().replace("-", "").replace("_", "")
    if "resnet" in bb:
        weights = models.ResNet50_Weights.DEFAULT if pretrained else None
        model = models.resnet50(weights=weights)
        in_features = model.fc.in_features
        model.fc = nn.Sequential(
            nn.Dropout(p=0.3),
            nn.Linear(in_features, 512),
            nn.ReLU(),
            nn.Dropout(p=0.2),
            nn.Linear(512, num_classes)
        )
        return model
    elif "efficientnet" in bb:
        weights = models.EfficientNet_B0_Weights.DEFAULT if pretrained else None
        model = models.efficientnet_b0(weights=weights)
        in_features = model.classifier[1].in_features
        model.classifier = nn.Sequential(
            nn.Dropout(p=0.3),
            nn.Linear(in_features, 256),
            nn.SiLU(),
            nn.Dropout(p=0.2),
            nn.Linear(256, num_classes)
        )
        return model
    else:
        raise ValueError(f"Unsupported backbone: {backbone}. Choose 'resnet50' or 'efficientnet_b0'.")



def build_plant_gate_validator(pretrained: bool = True) -> nn.Module:
    """Binary classifier for Plant vs. Non-Plant verification (Stage 1 gate backup)."""
    weights = models.MobileNet_V3_Small_Weights.DEFAULT if pretrained else None
    model = models.mobilenet_v3_small(weights=weights)

    in_features = model.classifier[3].in_features
    model.classifier[3] = nn.Linear(in_features, 2)
    return model
