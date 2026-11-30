import json
import os
import random
import unittest
from pathlib import Path

import torch

# Ensure project root is on PYTHONPATH (sitecustomize should handle, but double‑check)
project_root = Path(__file__).resolve().parents[2]
if str(project_root) not in os.sys.path:
    os.sys.path.insert(0, str(project_root))

# Import the modules under test
from ml_pipeline.audit_distribution import main as audit_main
from ml_pipeline.data_feed import get_train_loader, get_val_loader, load_class_mappings

class TestPhase4DataFeed(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Run the auditor to (re)create class_mappings.json
        audit_main()
        # Load mappings for later checks
        cls.class_to_idx, cls.idx_to_class, cls.loss_weights = load_class_mappings()

    def test_class_mappings_structure(self):
        # Verify essential keys exist and have expected types
        self.assertIsInstance(self.class_to_idx, dict)
        self.assertIsInstance(self.idx_to_class, dict)
        self.assertIsInstance(self.loss_weights, dict)
        self.assertGreaterEqual(len(self.class_to_idx), 1)
        # Check that every class in loss_weights appears in class_to_idx
        for cls in self.loss_weights:
            self.assertIn(cls, self.class_to_idx)

    def test_train_loader_shapes(self):
        loader = get_train_loader(batch_size=4, num_workers=0, seed=123)
        batch = next(iter(loader))
        images, labels = batch
        # Expect (B, C, H, W) = (4, 3, 224, 224)
        self.assertEqual(images.shape, (4, 3, 224, 224))
        self.assertEqual(labels.shape[0], 4)

    def test_val_loader_shapes(self):
        loader = get_val_loader(batch_size=2, num_workers=0)
        batch = next(iter(loader))
        images, labels = batch
        self.assertEqual(images.shape, (2, 3, 224, 224))
        self.assertEqual(labels.shape[0], 2)

    def test_balanced_sampling_distribution(self):
        """Check that the training sampler roughly balances classes.

        We run a few batches and compute the proportion of each class.
        With WeightedRandomSampler, the distribution should be close to uniform
        (tolerance ±15%).
        """
        loader = get_train_loader(batch_size=8, num_workers=0, seed=42)
        class_counts = {idx: 0 for idx in self.class_to_idx.values()}
        total_samples = 0
        for i, (_, labels) in enumerate(loader):
            for lbl in labels.tolist():
                class_counts[int(lbl)] += 1
                total_samples += 1
            if i >= 20:  # limit to ~160 samples for speed
                break
        # Compute proportion per class
        proportions = [cnt / total_samples for cnt in class_counts.values() if total_samples > 0]
        # Expect each proportion to be within 0.15 of the uniform value (1/num_classes)
        uniform = 1.0 / len(class_counts)
        for p in proportions:
            self.assertAlmostEqual(p, uniform, delta=0.15)

if __name__ == "__main__":
    unittest.main()
