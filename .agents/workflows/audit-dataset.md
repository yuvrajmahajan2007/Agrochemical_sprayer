# Workflow: /audit-dataset

Run this workflow to inspect class balances across datasets and verify consistency with `backend/inference/class_mappings.json`.

```powershell
python ml_pipeline/audit_distribution.py --dataset-dir dataset/ --mapping backend/inference/class_mappings.json
```
