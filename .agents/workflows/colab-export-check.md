# Workflow: /colab-export-check

Validates exported PyTorch `.pth` checkpoint weights from Google Colab before loading into `models/`.

```powershell
python -c "import torch; ckpt = torch.load('models/disease_classifier_best.pth', map_location='cpu'); print('Keys:', list(ckpt.keys())[:5] if isinstance(ckpt, dict) else 'State dict loaded successfully')"
```
