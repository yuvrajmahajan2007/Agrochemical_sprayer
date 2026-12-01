"""Export SprayBot 13-class ResNet-50 disease classifier to quantized browser ONNX.

Usage:
    python backend/export_onnx.py

Outputs:
    frontend/public/models/spraybot_disease.onnx  (< 30 MB, INT8/QUInt8 dynamic quantized)
    frontend/public/models/class_labels.json      (13 classes + treatments + tank routing)
"""

import json
import os
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
import torch
from onnxruntime.quantization import QuantType, quantize_dynamic

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from backend.advisory.treatment_kb import get_tank_assignment
from backend.inference.classifiers import CLASS_MAPPINGS, TREATMENT_ADVISORIES
from ml_pipeline.architectures import build_disease_classifier


def export_model() -> None:
    ckpt_path = ROOT_DIR / "models" / "disease_classifier_best.pth"
    if not ckpt_path.exists():
        raise FileNotFoundError(f"Checkpoint not found: {ckpt_path}")

    out_dir = ROOT_DIR / "frontend" / "public" / "models"
    out_dir.mkdir(parents=True, exist_ok=True)

    fp32_path = out_dir / "_tmp_spraybot_fp32.onnx"
    quant_path = out_dir / "spraybot_disease.onnx"
    labels_path = out_dir / "class_labels.json"

    print(f"Loading checkpoint from {ckpt_path}...")
    ckpt = torch.load(ckpt_path, map_location="cpu", weights_only=False)
    state_dict = ckpt["model_state_dict"] if isinstance(ckpt, dict) and "model_state_dict" in ckpt else ckpt
    backbone = ckpt.get("backbone", "resnet50") if isinstance(ckpt, dict) else "resnet50"

    idx_to_class = CLASS_MAPPINGS["idx_to_class"]
    num_classes = len(idx_to_class) or 13

    model = build_disease_classifier(num_classes=num_classes, pretrained=False, backbone=backbone)
    model.load_state_dict(state_dict)
    model.eval()

    dummy_input = torch.randn(1, 3, 224, 224, dtype=torch.float32)

    print(f"Exporting FP32 ONNX (opset 14) -> {fp32_path}...")
    torch.onnx.export(
        model,
        dummy_input,
        str(fp32_path),
        export_params=True,
        opset_version=14,
        do_constant_folding=True,
        input_names=["input"],
        output_names=["logits"],
        dynamic_axes={"input": {0: "batch_size"}, "logits": {0: "batch_size"}},
    )

    print(f"Applying dynamic QUInt8 quantization -> {quant_path}...")
    quantize_dynamic(
        model_input=str(fp32_path),
        model_output=str(quant_path),
        weight_type=QuantType.QUInt8,
    )

    if fp32_path.exists():
        fp32_path.unlink()

    size_mb = quant_path.stat().st_size / (1024 * 1024)
    print(f"Exported quantized ONNX model: {quant_path} ({size_mb:.2f} MB)")
    if size_mb >= 30.0:
        raise RuntimeError(f"Exported ONNX model exceeds 30 MB limit: {size_mb:.2f} MB")

    # Verify ONNX inference works cleanly
    sess = ort.InferenceSession(str(quant_path), providers=["CPUExecutionProvider"])
    out = sess.run(["logits"], {"input": dummy_input.numpy()})[0]
    assert out.shape == (1, num_classes), f"Unexpected ONNX output shape: {out.shape}"
    print(f"ONNX Runtime verification passed! Output shape: {out.shape}")

    # Export class labels, display names, treatments, and dual-tank routing
    tank_routing = {}
    for full_label in idx_to_class.values():
        disease_key = full_label.split("__", 1)[1] if "__" in full_label else full_label
        tank_routing[disease_key] = get_tank_assignment(disease_key, "ON")

    labels_payload = {
        "idx_to_class": {str(k): v for k, v in idx_to_class.items()},
        "display_names": CLASS_MAPPINGS["display_names"],
        "treatments": TREATMENT_ADVISORIES,
        "tank_routing": tank_routing,
    }
    with open(labels_path, "w", encoding="utf-8") as fh:
        json.dump(labels_payload, fh, indent=2)
    print(f"Saved metadata -> {labels_path}")


if __name__ == "__main__":
    export_model()
