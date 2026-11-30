# SprayBot

An intelligent, autonomous precision spraying robotic system designed to eliminate blanket chemical spraying across agricultural fields.

## Supported Crops
1. **Cotton** (SAR-CLD-2024 dataset)
2. **Sorghum (Jowar)** (Mendeley dataset)
3. **Pearl Millet (Bajra)** (Zenodo dataset)
4. **Wheat** (ICAR-IARI New Delhi dataset)
5. **Soybean** (SoyNet Jabalpur dataset)

## Key Architecture & Bug Prevention
- **Stage 1 (Plant Gate)**: Enforces plant segmentation mask ($ExG \ge 2\%$) before any CNN inference (Fixes Bug A).
- **Stage 2 & 3 (Classifiers)**: Explicit healthy class mapping prevents false positive spraying on healthy foliage (Fixes Bug B).
- **Confidence Floor**: Softmax probability floor ($\ge 0.60$) prevents out-of-distribution hallucinations (Fixes Bug C).
- **Stage 4 (Masked Grad-CAM)**: Constrains disease activation map strictly by Plant Mask, preventing soil/background leakage (Fixes Bug D).
- **Stage 5 & 6 (Calculator)**: Computes affected area percentage and exact actuator spray duration/volume.

## Quickstart
### Backend
```bash
cd backend
pip install -r requirements.txt
uvicorn app:app --reload --port 8000
```

### Frontend
```bash
cd frontend
npm install
npm run dev
```

### Automated Tests
```bash
pytest tests -v
```
