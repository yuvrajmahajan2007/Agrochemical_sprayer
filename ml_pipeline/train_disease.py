"""Offline trainer for Leaf Disease Classifier (Stage 3) on NVIDIA GPU / CUDA."""

import argparse
import json
import os
import random
import sys
import time
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import DataLoader, Dataset, random_split
from torchvision import transforms
from torchvision.datasets import ImageFolder
from PIL import Image

# Ensure imports work whether run from project root or ml_pipeline dir
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

try:
    from architectures import build_disease_classifier
except ImportError:
    from ml_pipeline.architectures import build_disease_classifier


VALID_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}


class MultiCropDiseaseDataset(Dataset):
    """Loads nested dataset/<crop>/<disease>/* images using class_mappings.json."""

    def __init__(self, root: str, mappings_path: Path):
        self.root = Path(root)
        with open(mappings_path, "r", encoding="utf-8") as f:
            mappings = json.load(f)

        self.class_to_idx: Dict[str, int] = mappings["class_to_idx"]
        self.loss_weights_map: Dict[str, float] = mappings.get("loss_weights", {})
        self.classes: List[str] = [
            cls for cls, _ in sorted(self.class_to_idx.items(), key=lambda x: x[1])
        ]
        self.samples: List[Tuple[str, int]] = []

        for crop_dir in sorted(self.root.iterdir()):
            if not crop_dir.is_dir():
                continue
            crop_name = crop_dir.name
            for disease_dir in sorted(crop_dir.iterdir()):
                if not disease_dir.is_dir():
                    continue
                class_key = f"{crop_name}__{disease_dir.name}"
                if class_key not in self.class_to_idx:
                    continue
                target_idx = self.class_to_idx[class_key]
                for img_path in sorted(disease_dir.iterdir()):
                    if img_path.is_file() and img_path.suffix.lower() in VALID_EXTENSIONS:
                        self.samples.append((str(img_path), target_idx))

    @staticmethod
    def loader(path: str) -> Image.Image:
        with open(path, "rb") as f:
            img = Image.open(f)
            return img.convert("RGB")

    def __getitem__(self, idx: int) -> Tuple[Image.Image, int]:
        path, target = self.samples[idx]
        return self.loader(path), target

    def __len__(self) -> int:
        return len(self.samples)


class SubsetWithTransform(Dataset):
    """Wraps a Dataset subset with an explicit torchvision transform."""

    def __init__(self, dataset: Dataset, indices: List[int], transform: transforms.Compose):
        self.dataset = dataset
        self.indices = indices
        self.transform = transform

    def __getitem__(self, idx: int) -> Tuple[torch.Tensor, int]:
        sample_idx = self.indices[idx]
        path, target = self.dataset.samples[sample_idx]
        image = self.dataset.loader(path)
        if self.transform is not None:
            image = self.transform(image)
        return image, target

    def __len__(self) -> int:
        return len(self.indices)


def set_seed(seed: int = 42):
    """Sets random seeds for reproducibility."""
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)
        torch.backends.cudnn.deterministic = False
        torch.backends.cudnn.benchmark = True


def get_transforms(image_size: int = 224) -> Tuple[transforms.Compose, transforms.Compose]:
    """Returns training and validation transforms tailored for leaf disease imagery."""
    train_transform = transforms.Compose([
        transforms.Resize((image_size, image_size)),
        transforms.RandomHorizontalFlip(p=0.5),
        transforms.RandomVerticalFlip(p=0.2),
        transforms.RandomRotation(degrees=20),
        transforms.ColorJitter(brightness=0.2, contrast=0.2, saturation=0.2),
        transforms.ToTensor(),
        transforms.Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225]),
    ])

    val_transform = transforms.Compose([
        transforms.Resize((image_size, image_size)),
        transforms.ToTensor(),
        transforms.Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225]),
    ])
    return train_transform, val_transform


def train_disease_model(
    data_dir: str = "dataset/cotton",
    save_dir: str = "models",
    backbone: str = "resnet50",
    epochs: int = 15,
    batch_size: int = 32,
    lr: float = 1e-4,
    val_split: float = 0.2,
    seed: int = 42,
    num_workers: int = 0,
    device_name: str = "",
):
    """Trains fine-grained leaf disease classifier on dedicated GPU."""
    set_seed(seed)

    # Device selection
    if device_name:
        device = torch.device(device_name)
    else:
        device = torch.device("cuda:0" if torch.cuda.is_available() else "cpu")

    print("\n" + "=" * 65)
    print("      SPRAYBOT PRECISION DISEASE CLASSIFIER TRAINER (STAGE 3)")
    print("=" * 65)
    print(f"  Target Device       : {device}")
    if device.type == "cuda":
        gpu_name = torch.cuda.get_device_name(device)
        total_vram_mb = torch.cuda.get_device_properties(device).total_memory / (1024 ** 2)
        print(f"  Dedicated GPU       : {gpu_name}")
        print(f"  Dedicated VRAM      : {total_vram_mb:.1f} MB")
        torch.cuda.empty_cache()
    print(f"  Model Backbone      : {backbone}")
    print(f"  Epochs              : {epochs}")
    print(f"  Batch Size          : {batch_size}")
    print(f"  Learning Rate       : {lr}")
    print(f"  Data Directory      : {data_dir}")
    print(f"  Save Directory      : {save_dir}")
    print("=" * 65 + "\n")

    # Verify and load dataset
    data_path = Path(data_dir).resolve()
    if not data_path.exists():
        raise FileNotFoundError(f"Data directory not found at: {data_path}")

    mappings_path = Path(__file__).resolve().parent.parent / "backend" / "inference" / "class_mappings.json"
    full_dataset = MultiCropDiseaseDataset(root=str(data_path), mappings_path=mappings_path)
    classes = full_dataset.classes
    class_to_idx = full_dataset.class_to_idx
    num_classes = len(classes)

    print(f"[Dataset] Found {len(full_dataset)} total images across {num_classes} classes:")
    # Count images per class
    class_counts = {cls: 0 for cls in classes}
    for _, class_idx in full_dataset.samples:
        class_name = classes[class_idx]
        class_counts[class_name] += 1
    for cls, count in class_counts.items():
        print(f"   - {cls:<25}: {count:>4} images (idx: {class_to_idx[cls]})")

    # Split dataset into train and validation sets
    total_samples = len(full_dataset)
    val_size = int(total_samples * val_split)
    train_size = total_samples - val_size

    generator = torch.Generator().manual_seed(seed)
    train_indices, val_indices = random_split(range(total_samples), [train_size, val_size], generator=generator)

    train_transform, val_transform = get_transforms(image_size=224)
    train_dataset = SubsetWithTransform(full_dataset, list(train_indices), train_transform)
    val_dataset = SubsetWithTransform(full_dataset, list(val_indices), val_transform)

    print(f"\n[Split] Train set: {len(train_dataset)} images | Val set: {len(val_dataset)} images")

    # DataLoaders
    pin_memory = (device.type == "cuda")
    train_loader = DataLoader(
        train_dataset,
        batch_size=batch_size,
        shuffle=True,
        num_workers=num_workers,
        pin_memory=pin_memory,
    )
    val_loader = DataLoader(
        val_dataset,
        batch_size=batch_size,
        shuffle=False,
        num_workers=num_workers,
        pin_memory=pin_memory,
    )

    # Class weights for balanced loss computation (loaded from class_mappings.json)
    if full_dataset.loss_weights_map:
        weights = [float(full_dataset.loss_weights_map.get(cls, 1.0)) for cls in classes]
    else:
        train_counts = [0] * num_classes
        for idx in train_indices:
            _, target = full_dataset.samples[idx]
            train_counts[target] += 1
        weights = [
            train_size / (num_classes * max(1, count))
            for count in train_counts
        ]
    loss_weights = torch.tensor(weights, dtype=torch.float32, device=device)
    criterion = nn.CrossEntropyLoss(weight=loss_weights)

    # Build model
    print(f"\n[Model] Initializing {backbone} with ImageNet pre-trained weights...")
    model = build_disease_classifier(num_classes=num_classes, pretrained=True, backbone=backbone)
    model.to(device)

    # Optimizer & LR Scheduler
    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs, eta_min=1e-6)

    # Setup save directory
    out_dir = Path(save_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    best_weights_path = out_dir / "disease_classifier_best.pth"

    best_val_acc = 0.0
    best_epoch = 0
    history = []

    print("\n" + "-" * 78)
    print(f"{'Epoch':<8}{'Train Loss':<14}{'Train Acc':<14}{'Val Loss':<14}{'Val Acc':<14}{'LR':<10}{'Time':<8}")
    print("-" * 78)

    start_total_time = time.time()

    for epoch in range(1, epochs + 1):
        epoch_start = time.time()

        # ================= Training Phase =================
        model.train()
        running_train_loss = 0.0
        train_correct = 0
        train_total = 0

        for images, labels in train_loader:
            images = images.to(device, non_blocking=pin_memory)
            labels = labels.to(device, non_blocking=pin_memory)

            optimizer.zero_grad()
            outputs = model(images)
            loss = criterion(outputs, labels)
            loss.backward()
            optimizer.step()

            running_train_loss += loss.item() * images.size(0)
            _, preds = torch.max(outputs, 1)
            train_correct += torch.sum(preds == labels.data).item()
            train_total += labels.size(0)

        epoch_train_loss = running_train_loss / train_total
        epoch_train_acc = (train_correct / train_total) * 100.0

        # ================= Validation Phase =================
        model.eval()
        running_val_loss = 0.0
        val_correct = 0
        val_total = 0

        with torch.no_grad():
            for images, labels in val_loader:
                images = images.to(device, non_blocking=pin_memory)
                labels = labels.to(device, non_blocking=pin_memory)

                outputs = model(images)
                loss = criterion(outputs, labels)

                running_val_loss += loss.item() * images.size(0)
                _, preds = torch.max(outputs, 1)
                val_correct += torch.sum(preds == labels.data).item()
                val_total += labels.size(0)

        epoch_val_loss = running_val_loss / val_total
        epoch_val_acc = (val_correct / val_total) * 100.0

        current_lr = scheduler.get_last_lr()[0]
        scheduler.step()

        epoch_duration = time.time() - epoch_start

        # Record metrics
        history.append({
            "epoch": epoch,
            "train_loss": round(epoch_train_loss, 4),
            "train_acc": round(epoch_train_acc, 2),
            "val_loss": round(epoch_val_loss, 4),
            "val_acc": round(epoch_val_acc, 2),
            "lr": f"{current_lr:.2e}",
            "epoch_sec": round(epoch_duration, 2),
        })

        is_best = ""
        if epoch_val_acc > best_val_acc:
            best_val_acc = epoch_val_acc
            best_epoch = epoch
            torch.save(model.state_dict(), best_weights_path)
            is_best = " *"

        print(
            f"{epoch:>2}/{epochs:<4}"
            f"{epoch_train_loss:>10.4f}   "
            f"{epoch_train_acc:>9.2f}%   "
            f"{epoch_val_loss:>10.4f}   "
            f"{epoch_val_acc:>9.2f}%{is_best:<2} "
            f"{current_lr:>9.2e}  "
            f"{epoch_duration:>5.1f}s"
        )

    total_training_time = time.time() - start_total_time
    print("-" * 78)
    print(f"\n[Completed] Training finished in {total_training_time:.1f}s ({total_training_time / 60:.2f} mins).")
    print(f"[Best Performance] Epoch {best_epoch} with Val Acc: {best_val_acc:.2f}%")
    print(f"[Saved] Best weights saved to: {best_weights_path}")

    # Save training metrics and class mappings metadata
    metrics_path = out_dir / "disease_training_metrics.json"
    with open(metrics_path, "w", encoding="utf-8") as f:
        json.dump(
            {
                "backbone": backbone,
                "epochs": epochs,
                "batch_size": batch_size,
                "lr": lr,
                "best_val_acc": round(best_val_acc, 2),
                "best_epoch": best_epoch,
                "classes": classes,
                "class_to_idx": class_to_idx,
                "total_time_sec": round(total_training_time, 2),
                "device": str(device),
                "history": history,
            },
            f,
            indent=2,
        )
    print(f"[Saved] Detailed training metrics saved to: {metrics_path}\n")


def parse_args():
    parser = argparse.ArgumentParser(description="Train Leaf Disease Classifier on GPU.")
    parser.add_argument("--data-dir", type=str, default="dataset/cotton", help="Path to leaf disease dataset")
    parser.add_argument("--save-dir", type=str, default="models", help="Directory to save model weights")
    parser.add_argument("--backbone", type=str, default="resnet50", help="Model backbone architecture")
    parser.add_argument("--epochs", type=int, default=15, help="Number of training epochs")
    parser.add_argument("--batch-size", type=int, default=32, help="Batch size for training and validation")
    parser.add_argument("--lr", type=float, default=1e-4, help="Learning rate")
    parser.add_argument("--val-split", type=float, default=0.2, help="Validation split ratio")
    parser.add_argument("--seed", type=int, default=42, help="Random seed")
    parser.add_argument("--num-workers", type=int, default=0, help="DataLoader worker processes")
    parser.add_argument("--device", type=str, default="", help="Device override (e.g. 'cuda:0', 'cpu')")
    return parser.parse_args()


if __name__ == "__main__":
    args = parse_args()
    train_disease_model(
        data_dir=args.data_dir,
        save_dir=args.save_dir,
        backbone=args.backbone,
        epochs=args.epochs,
        batch_size=args.batch_size,
        lr=args.lr,
        val_split=args.val_split,
        seed=args.seed,
        num_workers=args.num_workers,
        device_name=args.device,
    )

