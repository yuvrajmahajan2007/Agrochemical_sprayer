# Rule 02: Pipeline Ordering & Invariant Execution

## Invariant Execution Order (Stage 1 -> Stage 6)
The inference pipeline must strictly execute in sequential stages:

1. **Stage 1: Plant vs. Background Segmentation**
   - Must calculate binary plant mask $M_{\text{plant}}$ first.
   - Enforce 2.0% minimum plant coverage threshold.
   - If coverage < 2.0%, abort immediately.

2. **Stage 2: Crop Classification**
   - Inputs RGB image cropped/masked by $M_{\text{plant}}$ or full frame.
   - Identifies crop species.
   - Enforce confidence floor $\ge 0.60$.

3. **Stage 3: Disease Classification**
   - Classifies disease or healthy status within the identified crop category.
   - Enforce confidence floor $\ge 0.60$.
   - If class is `Healthy`, bypass Grad-CAM and set spray to `OFF` (Fixes Bug B).

4. **Stage 4: Masked Grad-CAM Localization (Fixes Bug D)**
   - Target final convolutional layer of the disease model.
   - Compute gradient activation heatmap $H_{\text{raw}}$.
   - Apply strict Hadamard product:
     $$H_{\text{masked}}(x, y) = H_{\text{raw}}(x, y) \times M_{\text{plant}}(x, y)$$
   - Any activation on soil, background, or equipment is zeroed out.

5. **Stage 5: Affected Area & Severity Calculation**
   - Threshold masked activation: $M_{\text{disease}} = (H_{\text{masked}} \ge \tau) \cap M_{\text{plant}}$.
   - Compute ratio against total plant pixels $M_{\text{plant}}$.

6. **Stage 6: Actuator Spray Decision**
   - Determine valve state, duration, and volume.
