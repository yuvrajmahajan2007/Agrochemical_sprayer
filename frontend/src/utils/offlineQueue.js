const QUEUE_STORAGE_KEY = 'spraybot_offline_queue';
const MAX_QUEUE_ITEMS = 20;

export function getOfflineQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(items) {
  try {
    localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_QUEUE_ITEMS)));
    return true;
  } catch {
    // Retry keeping only the most recent 5 items if storage quota is tight
    try {
      localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(items.slice(0, 5)));
      return true;
    } catch {
      return false;
    }
  }
}

export function enqueueOfflineScan(entry) {
  const queue = getOfflineQueue();
  const item = {
    id: entry.id || `offline_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: entry.timestamp || new Date().toISOString(),
    displayTime: entry.displayTime || new Date().toLocaleTimeString(),
    lat: entry.lat ?? 18.677,
    lng: entry.lng ?? entry.lon ?? 73.893,
    exgRatio: Number(entry.exgRatio ?? 0),
    plantCoveragePct: Number(entry.plantCoveragePct ?? 0),
    estimatedStressPct: Number(entry.estimatedStressPct ?? 0),
    crop: entry.crop || 'Pending Cloud VLM',
    note: entry.note || '',
    imageDataUrl: entry.imageDataUrl || '',
    filename: entry.filename || 'offline_leaf.jpg',
  };
  const next = [item, ...queue].slice(0, MAX_QUEUE_ITEMS);
  saveOfflineQueue(next);
  return { item, queue: next };
}

export function removeOfflineScan(id) {
  const next = getOfflineQueue().filter((item) => item.id !== id);
  saveOfflineQueue(next);
  return next;
}

export function clearOfflineQueue() {
  try {
    localStorage.removeItem(QUEUE_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  return [];
}

/**
 * Convert a base64 data URL back into a File object for /api/analyze upload.
 */
export function dataUrlToFile(dataUrl, filename = 'offline_leaf.jpg') {
  const [header, base64] = String(dataUrl || '').split(',');
  const mimeMatch = header?.match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const binary = atob(base64 || '');
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], filename, { type: mime });
}

/**
 * Compute lightweight client-side Excess Green (ExG = 2G - R - B) greenness/stress estimate
 * and return a compact resized JPEG data URL safe for localStorage queueing.
 */
export function computeClientExg(file, maxDim = 320) {
  return new Promise((resolve) => {
    const fallback = {
      exgRatio: 0,
      plantCoveragePct: 0,
      estimatedStressPct: 0,
      imageDataUrl: '',
    };
    if (!file) {
      resolve(fallback);
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => resolve(fallback);
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(fallback);
      img.onload = () => {
        try {
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);

          const { data } = ctx.getImageData(0, 0, w, h);
          const totalPixels = w * h;
          let plantPixels = 0;
          let stressedPixels = 0;

          for (let i = 0; i < data.length; i += 4) {
            const r = data[i];
            const g = data[i + 1];
            const b = data[i + 2];
            const exg = 2 * g - r - b;
            // Basic green/yellow-green plant tissue detector
            const isPlant = exg > 20 || (g > r * 0.9 && g > b * 1.15 && g > 45);
            if (isPlant) {
              plantPixels++;
              // Yellowish/brownish leaf stress heuristic (R close to or > G while dark/warm)
              if (r > g * 0.88 && b < g * 0.78) {
                stressedPixels++;
              }
            }
          }

          const exgRatio = totalPixels > 0 ? Number((plantPixels / totalPixels).toFixed(3)) : 0;
          const plantCoveragePct = Number((exgRatio * 100).toFixed(1));
          const estimatedStressPct =
            plantPixels > 0 ? Number(((stressedPixels / plantPixels) * 100).toFixed(1)) : 0;
          const imageDataUrl = canvas.toDataURL('image/jpeg', 0.72);

          resolve({
            exgRatio,
            plantCoveragePct,
            estimatedStressPct,
            imageDataUrl,
          });
        } catch {
          resolve(fallback);
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
