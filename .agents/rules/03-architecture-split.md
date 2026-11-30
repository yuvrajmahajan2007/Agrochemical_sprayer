# Rule 03: Architecture Split & Data Boundary

## Strict Data & Deployment Isolation
1. **Never Bundle Datasets**:
   - `dataset/` contains raw gigabytes of images and must NEVER be imported, bundled, or packaged into `frontend/` or runtime containers.
   - It is strictly git-ignored and restricted to offline `ml_pipeline/` jobs.

2. **Model Checkpoint Decoupling**:
   - Weights in `models/*.pth` must never be directly committed to git.
   - The runtime `backend/inference/` must gracefully support mock fallback or on-demand download if `.pth` checkpoints are not present.

3. **Frontend-Backend Interface**:
   - The frontend communicates solely via JSON and base64/URL visual masks through `POST /api/analyze`.
   - No ML dependencies (PyTorch, Torchvision, OpenCV) in frontend.
