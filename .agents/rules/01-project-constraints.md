# Rule 01: Project Constraints & Engineering Formulas

## 1. Scope Constraints (Semester 3 Agriculture Robotics)
- Supported target crops: **Cotton**, **Sorghum (Jowar)**, **Pearl Millet (Bajra)**, **Wheat**, **Soybean**.
- Targeted spray simulation: Single-nozzle precision actuator model.

## 2. Plant Detection Gate Threshold (Fixes Bug A)
- **Minimum Plant Area Threshold**: `2.0%` ($0.02$) of the total image frame.
- If plant pixel count / total pixels < 0.02:
  - Pipeline must immediately abort.
  - Return status: `NO_PLANT_DETECTED`.
  - Spray Decision: `OFF` (0 mL, 0.0 sec).
  - No deep learning classifiers or Grad-CAM may execute.

## 3. Engineering Formulas for Precision Spray
### A. Excess Green Index (ExG)
For vegetative plant segmentation:
$$ExG = 2 \cdot G - R - B$$
Normalized to $[0, 255]$ with Otsu thresholding or binary threshold $\ge 20$.

### B. Affected Area Percentage
$$\text{Affected Area \%} = \frac{\text{Infected Plant Pixels}}{\text{Total Plant Pixels}} \times 100\%$$
*Note: Evaluated strictly over pixels where $M_{\text{plant}} = 1$.*

### C. Spray Dosage & Duration
Given pump flow rate $Q$ (default: $15.0\text{ mL/s}$) and base dosage $V_{\text{base}}$ ($5.0\text{ mL}$):
$$V_{\text{spray}} = V_{\text{base}} \times \left(1.0 + \frac{\text{Affected Area \%}}{100.0} \times \text{Severity Factor}\right)$$
$$t_{\text{spray}} = \frac{V_{\text{spray}}}{Q}$$
- Maximum safety cutoff: $t_{\text{spray}} \le 5.0\text{ seconds}$.
- Healthy plant: $V_{\text{spray}} = 0\text{ mL}$, $t_{\text{spray}} = 0.0\text{ s}$.
