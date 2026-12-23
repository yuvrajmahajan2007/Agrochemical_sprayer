import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useI18n } from '../i18n/index.jsx';
import ScanResultPanel from '../components/ScanResultPanel.jsx';
import FieldSatelliteMap from '../components/FieldSatelliteMap.jsx';
import SavingsImpactCard from '../components/SavingsImpactCard.jsx';
import KrishnaOrb from '../components/KrishnaOrb.jsx';
import { API_BASE, apiFetch } from '../api.js';
import { fetchLiveWeather } from '../utils/weatherService.js';
import { calculateSavings, getStoredSavingsConfig } from '../utils/savingsCalculator.js';
import {
  computeClientExg,
  dataUrlToFile,
  enqueueOfflineScan,
  getOfflineQueue,
  removeOfflineScan,
} from '../utils/offlineQueue.js';
import { speakOfflineQueued, stopVoiceSpeech } from '../utils/voiceAssistant.js';

export default function ScanPage() {
  const { t, lang, setLang } = useI18n();
  const [inputMode, setInputMode] = useState('upload'); // 'upload' | 'camera'
  const [facingMode, setFacingMode] = useState('environment'); // 'environment' | 'user'
  const [cameraError, setCameraError] = useState(null);
  const [cameraReady, setCameraReady] = useState(false);

  const [imagePreview, setImagePreview] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadingText, setLoadingText] = useState(null);
  const [result, setResult] = useState(null);
  const [coords, setCoords] = useState(null);
  const [backendReady, setBackendReady] = useState(false);
  const [desktopCamNotice, setDesktopCamNotice] = useState(false);
  const [selectedPinId, setSelectedPinId] = useState(null);
  const [flyNonce, setFlyNonce] = useState(0);
  const [mapViewMode, setMapViewMode] = useState('both'); // 'markers' | 'heatmap' | 'both'

  // HC-SR04 Ultrasonic Canopy Height & Wind Sensor Fusion state
  const [windSpeedKmh, setWindSpeedKmh] = useState(6.0);
  const [canopyHeightCm, setCanopyHeightCm] = useState(30);
  const [liveWeather, setLiveWeather] = useState(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [manualWindOverride, setManualWindOverride] = useState(false);

  // Edge Offline Mode & Auto-Sync Queue state
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [offlineQueue, setOfflineQueue] = useState(() => getOfflineQueue());
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [offlineNotice, setOfflineNotice] = useState(null);

  // Krishna Voice AI — Virtual ESP32 Rover Telemetry State
  const [roverState, setRoverState] = useState({
    drive: 'STOPPED',
    spray: 'OFF',
    patrol: false,
    lastTx: '[TX] STANDBY',
    serialLog: ['[SYS] Krishna ESP32 Rover Bridge ready'],
  });

  const logRoverTx = useCallback((cmd, patch = {}) => {
    const line = `[TX] ${cmd} (${new Date().toLocaleTimeString()})`;
    setRoverState((prev) => ({
      ...prev,
      ...patch,
      lastTx: `[TX] ${cmd}`,
      serialLog: [line, ...(prev.serialLog || [])].slice(0, 6),
    }));
  }, []);

  const applyServerResultToLedger = useCallback(
    (data, fallbackLat = 18.677, fallbackLon = 73.893) => {
      if (!data || data.status === 'REJECTED_NO_PLANT') return;
      const usedMl = Number(data.spray_volume_ml || 0);
      const activeTank = data.tank_id;
      if (data.spray_decision === 'ON' && (activeTank === 'TANK_A' || activeTank === 'TANK_B')) {
        setTankLevels((prev) => {
          const defaultVol = activeTank === 'TANK_A' ? 4400 : 4700;
          const next = {
            ...prev,
            [activeTank]: Math.max(0, Number(((prev[activeTank] ?? defaultVol) - usedMl).toFixed(1))),
          };
          localStorage.setItem('spraybot_tank_levels_5l', JSON.stringify(next));
          return next;
        });
      }

      const savedThisScan = Math.max(0, 75.0 - usedMl);
      setTotalSavedMl((prev) => {
        const next = Number((prev + savedThisScan).toFixed(1));
        localStorage.setItem('spraybot_chem_saved', String(next));
        return next;
      });

      const entry = {
        id: Date.now() + Math.floor(Math.random() * 1000),
        crop: data.crop_label || data.crop || 'Unknown',
        disease: data.disease_label || data.disease || 'Unknown',
        affected_area_pct: Number(data.affected_area_pct || 0),
        severity: data.severity || 'N/A',
        tank_id: data.tank_id || 'NONE',
        spray_volume_ml: usedMl,
        lat: Number(data.weather?.latitude ?? fallbackLat),
        lon: Number(data.weather?.longitude ?? fallbackLon),
        timestamp: new Date().toLocaleTimeString(),
      };
      setFieldScans((prev) => {
        const next = [entry, ...prev].slice(0, 30);
        localStorage.setItem('spraybot_field_scans', JSON.stringify(next));
        return next;
      });
      setSelectedPinId(entry.id);
    },
    []
  );

  const syncOfflineQueue = useCallback(async () => {
    const pending = getOfflineQueue();
    if (pending.length === 0 || syncingQueue || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return;
    }
    setSyncingQueue(true);
    let syncedCount = 0;

    try {
      const token = localStorage.getItem('spraybot_token');
      const headers = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      for (const item of [...pending].reverse()) {
        if (!item.imageDataUrl) {
          removeOfflineScan(item.id);
          continue;
        }
        try {
          const fileObj = dataUrlToFile(item.imageDataUrl, item.filename || 'offline_leaf.jpg');
          const formData = new FormData();
          formData.append('file', fileObj);
          formData.append('lat', String(item.lat ?? 18.677));
          formData.append('lon', String(item.lng ?? 73.893));

          const data = await apiFetch('/api/analyze', { method: 'POST', headers, body: formData });
          removeOfflineScan(item.id);
          syncedCount++;
          applyServerResultToLedger(data, item.lat, item.lng);
        } catch {
          // Stop on first transient network failure so remaining items stay queued
          break;
        }
      }
      setOfflineQueue(getOfflineQueue());
      if (syncedCount > 0) {
        setOfflineNotice(`Synced ${syncedCount} offline ${syncedCount === 1 ? 'scan' : 'scans'} to cloud AI.`);
      }
    } finally {
      setSyncingQueue(false);
    }
  }, [syncingQueue, applyServerResultToLedger]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      syncOfflineQueue();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [syncOfflineQueue]);

  const refreshLiveWeather = useCallback(
    async (latVal, lonVal) => {
      setWeatherLoading(true);
      const w = await fetchLiveWeather(latVal, lonVal);
      setWeatherLoading(false);
      if (w) {
        setLiveWeather(w);
        if (!manualWindOverride) {
          setWindSpeedKmh(Number(w.windSpeedKmh));
        }
      }
    },
    [manualWindOverride]
  );

  useEffect(() => {
    refreshLiveWeather(coords?.lat, coords?.lon);
  }, [coords?.lat, coords?.lon, refreshLiveWeather]);

  const [tankLevels, setTankLevels] = useState(() => {
    try {
      return (
        JSON.parse(localStorage.getItem('spraybot_tank_levels_5l')) || {
          TANK_A: 4400,
          TANK_B: 4700,
        }
      );
    } catch {
      return { TANK_A: 4400, TANK_B: 4700 };
    }
  });

  const [totalSavedMl, setTotalSavedMl] = useState(() => {
    const val = parseFloat(localStorage.getItem('spraybot_chem_saved') || '0');
    return Number.isFinite(val) ? val : 0;
  });

  const [fieldScans, setFieldScans] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('spraybot_field_scans')) || [];
    } catch {
      return [];
    }
  });

  const isMobileDevice =
    typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  // Poll /api/health until Render backend responds 200 OK, and capture optional GPS coordinates
  useEffect(() => {
    let cancelled = false;
    const wakeBackend = async () => {
      for (let attempt = 0; attempt < 25 && !cancelled; attempt++) {
        try {
          const res = await fetch(`${API_BASE}/api/health`);
          if (res.ok) {
            if (!cancelled) setBackendReady(true);
            return;
          }
        } catch {
          // Cold-starting; retry after 3.5s
        }
        await new Promise((r) => setTimeout(r, 3500));
      }
      // Allow manual attempt even if health polling timed out after ~90s
      if (!cancelled) setBackendReady(true);
    };
    wakeBackend();

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setCoords({
            lat: pos.coords.latitude.toFixed(4),
            lon: pos.coords.longitude.toFixed(4),
          });
        },
        () => {},
        { timeout: 4000, maximumAge: 300000 }
      );
    }
    return () => {
      cancelled = true;
    };
  }, []);

  const fileInputRef = useRef(null);
  const nativeCameraInputRef = useRef(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  // Manage live camera lifecycle when inputMode === 'camera' or facingMode changes
  useEffect(() => {
    if (inputMode !== 'camera') {
      stopCameraStream();
      setCameraError(null);
      return;
    }

    let cancelled = false;

    const startCamera = async () => {
      stopCameraStream();
      setCameraError(null);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('Camera API is not supported in this browser or requires HTTPS.');
        return;
      }

      try {
        let stream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode },
            audio: false,
          });
        } catch {
          // Fallback for desktop webcams that reject exact facingMode constraints
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }

        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
          setCameraReady(true);
        }
      } catch (err) {
        if (!cancelled) {
          setCameraError(
            err.name === 'NotAllowedError'
              ? 'Camera permission denied. Please allow camera access in your browser settings.'
              : `Unable to access camera: ${err.message}`
          );
        }
      }
    };

    startCamera();

    return () => {
      cancelled = true;
      stopCameraStream();
    };
  }, [inputMode, facingMode, stopCameraStream]);

  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      setSelectedFile(file);
      setImagePreview(URL.createObjectURL(file));
      setResult(null);
    }
    e.target.value = '';
  };

  const handleNativeCameraCapture = (e) => {
    const file = e.target.files[0];
    if (file) {
      setInputMode('upload');
      setSelectedFile(file);
      setImagePreview(URL.createObjectURL(file));
      setResult(null);
      analyzeFile(file);
    }
    e.target.value = '';
  };

  const compressImageFile = (file, maxDim = 800, quality = 0.85) =>
    new Promise((resolve) => {
      const img = new Image();
      const objectUrl = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        let { width, height } = img;
        if (Math.max(width, height) > maxDim) {
          const scale = maxDim / Math.max(width, height);
          width = Math.max(1, Math.round(width * scale));
          height = Math.max(1, Math.round(height * scale));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              resolve(file);
              return;
            }
            const name = file.name ? file.name.replace(/\.[^.]+$/, '.jpg') : 'upload.jpg';
            resolve(new File([blob], name, { type: 'image/jpeg' }));
          },
          'image/jpeg',
          quality
        );
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(file);
      };
      img.src = objectUrl;
    });

  const queueOfflineFallback = async (fileToAnalyze) => {
    const exg = await computeClientExg(fileToAnalyze, 320);
    const lat = Number(coords?.lat ?? 18.677);
    const lng = Number(coords?.lon ?? 73.893);
    const { item, queue } = enqueueOfflineScan({
      lat,
      lng,
      exgRatio: exg.exgRatio,
      plantCoveragePct: exg.plantCoveragePct,
      estimatedStressPct: exg.estimatedStressPct,
      crop: 'Pending Cloud VLM',
      imageDataUrl: exg.imageDataUrl,
      filename: fileToAnalyze.name || 'offline_leaf.jpg',
    });
    setOfflineQueue(queue);
    setOfflineNotice(
      `Offline mode: scan saved locally (ExG greenness: ${exg.plantCoveragePct}%, est. stress: ${exg.estimatedStressPct}%). Will auto-sync when internet returns.`
    );
    const localPin = {
      id: Date.now(),
      crop: 'Pending Sync',
      disease: `Local ExG (${exg.plantCoveragePct}% green)`,
      affected_area_pct: exg.estimatedStressPct,
      severity: exg.estimatedStressPct >= 30 ? 'MEDIUM' : exg.estimatedStressPct > 0 ? 'LOW' : 'HEALTHY',
      tank_id: 'NONE',
      spray_volume_ml: 0,
      lat,
      lon: lng,
      timestamp: item.displayTime,
    };
    setFieldScans((prev) => {
      const next = [localPin, ...prev].slice(0, 30);
      localStorage.setItem('spraybot_field_scans', JSON.stringify(next));
      return next;
    });
    setSelectedPinId(localPin.id);
    speakOfflineQueued();
  };

  const analyzeFile = async (fileToAnalyze) => {
    if (!fileToAnalyze) return;

    setLoading(true);
    setLoadingText(null);
    setOfflineNotice(null);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await queueOfflineFallback(fileToAnalyze);
      setLoading(false);
      setLoadingText(null);
      return;
    }

    try {
      const compressedFile = await compressImageFile(fileToAnalyze, 800, 0.85);
      const formData = new FormData();
      formData.append('file', compressedFile);
      if (coords) {
        formData.append('lat', coords.lat);
        formData.append('lon', coords.lon);
      }

      const token = localStorage.getItem('spraybot_token');
      const headers = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const data = await apiFetch(
        '/api/analyze',
        { method: 'POST', headers, body: formData },
        { onWakeup: () => setLoadingText('Waking up AI engine, retrying...') }
      );
      setResult(data);
      if (
        !manualWindOverride &&
        data?.weather?.wind_speed_kmh !== undefined &&
        data?.weather?.wind_speed_kmh !== null
      ) {
        setWindSpeedKmh(Number(data.weather.wind_speed_kmh));
      }

      // Update Dual-Tank levels, cumulative chemical savings, & GPS map ledger
      applyServerResultToLedger(data, coords?.lat ?? 18.677, coords?.lon ?? 73.893);
    } catch (err) {
      const isNetworkErr =
        err?.name === 'TypeError' ||
        /failed to fetch|network|offline|abort/i.test(String(err?.message || ''));
      if (isNetworkErr) {
        await queueOfflineFallback(fileToAnalyze);
      } else {
        alert('Error analyzing image: ' + err.message);
      }
    } finally {
      setLoading(false);
      setLoadingText(null);
    }
  };

  const handleRunScan = () => analyzeFile(selectedFile);

  const handleCaptureAndAnalyze = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], 'camera_capture.jpg', { type: 'image/jpeg' });
        setSelectedFile(file);
        setImagePreview(URL.createObjectURL(file));
        setResult(null);
        analyzeFile(file);
      },
      'image/jpeg',
      0.92
    );
  };

  // Generate synthetic test plant leaf sample directly in canvas for fast verification
  const handleLoadDemoSample = (type = 'diseased') => {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 400;
    const ctx = canvas.getContext('2d');

    // Soil background
    ctx.fillStyle = '#422817';
    ctx.fillRect(0, 0, 400, 400);

    // Green plant leaf in center
    ctx.fillStyle = '#2e8b57';
    ctx.beginPath();
    ctx.ellipse(200, 200, 130, 80, Math.PI / 4, 0, 2 * Math.PI);
    ctx.fill();

    if (type === 'diseased') {
      // Brown necrotic rust/blight spots
      ctx.fillStyle = '#8b4513';
      ctx.beginPath();
      ctx.arc(220, 180, 28, 0, 2 * Math.PI);
      ctx.fill();

      ctx.fillStyle = '#b8860b';
      ctx.beginPath();
      ctx.arc(170, 230, 18, 0, 2 * Math.PI);
      ctx.fill();
    }

    canvas.toBlob((blob) => {
      const file = new File([blob], `demo_${type}.jpg`, { type: 'image/jpeg' });
      setSelectedFile(file);
      setImagePreview(URL.createObjectURL(file));
      setResult(null);
    }, 'image/jpeg');
  };

  const handleResetTanks = () => {
    const fresh = { TANK_A: 5000, TANK_B: 5000 };
    setTankLevels(fresh);
    setTotalSavedMl(0);
    localStorage.setItem('spraybot_tank_levels_5l', JSON.stringify(fresh));
    localStorage.setItem('spraybot_chem_saved', '0');
  };

  const handleOpenCameraApp = () => {
    if (isMobileDevice) {
      nativeCameraInputRef.current?.click();
    } else {
      setDesktopCamNotice(true);
      setInputMode('camera');
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-white">{t('scan.title')}</h2>
          <p className="text-sm text-slate-400 mt-1">{t('scan.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <span className={`px-3 py-2 rounded-xl border text-xs font-semibold ${
            isOnline
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
              : 'bg-amber-500/20 border-amber-500/40 text-amber-200'
          }`}>
            {isOnline ? '🟢 Online' : '🟠 Offline Mode — Local Queue Active'}
          </span>
          <span className={`px-3 py-2 rounded-xl border text-xs font-semibold ${
            backendReady
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
              : 'bg-amber-500/15 border-amber-500/30 text-amber-300 animate-pulse'
          }`}>
            {backendReady ? '🟢 Cloud AI Ready' : '⏳ Waking up AI engine...'}
          </span>
          <button
            type="button"
            onClick={() => setLang(lang === 'mr' ? 'en' : 'mr')}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-semibold text-slate-200 transition flex items-center gap-2"
          >
            <span>🌐</span>
            <span>{lang === 'mr' ? 'Switch to English' : 'मराठी भाषा (Marathi)'}</span>
          </button>
        </div>
      </div>

      {/* Offline Queue / Pending Sync Banner */}
      {(offlineQueue.length > 0 || offlineNotice) && (
        <div className="bg-amber-500/15 border border-amber-500/40 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-amber-200">
            <span>📡</span>
            {offlineQueue.length > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-amber-500/25 border border-amber-500/40 font-bold text-amber-100">
                Pending Sync: {offlineQueue.length} {offlineQueue.length === 1 ? 'scan' : 'scans'}
              </span>
            )}
            <span>
              {offlineNotice ||
                'Queued offline scans will automatically upload to cloud VLM when internet returns.'}
            </span>
          </div>
          {offlineQueue.length > 0 && (
            <button
              type="button"
              onClick={syncOfflineQueue}
              disabled={syncingQueue || !isOnline}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold transition"
            >
              {syncingQueue ? 'Syncing...' : 'Sync Now'}
            </button>
          )}
        </div>
      )}

      {/* Live Weather Guard Strip (Open-Meteo Free API) */}
      <div className="bg-slate-800/80 border border-slate-700 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="font-bold text-sky-300 flex items-center gap-1.5">
            <span>🌦️</span>
            <span>Live Weather Guard</span>
          </span>
          {liveWeather ? (
            <>
              <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 font-mono">
                💨 {liveWeather.windSpeedKmh.toFixed(1)} km/h
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 font-mono">
                🌡️ {liveWeather.tempC.toFixed(1)} °C
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 font-mono">
                💧 {Math.round(liveWeather.humidityPct)}%
              </span>
              <span
                className={`px-2.5 py-1 rounded-lg border font-mono ${
                  liveWeather.rainAlert
                    ? 'bg-rose-500/20 border-rose-500/40 text-rose-300 font-semibold'
                    : 'bg-slate-900 border-slate-700 text-slate-200'
                }`}
              >
                🌧️ 6h Rain: {Math.round(liveWeather.maxRainProb6h)}%
              </span>
            </>
          ) : (
            <span className="text-slate-400">
              {weatherLoading ? 'Fetching live Open-Meteo weather...' : 'Weather unavailable (using fallback)'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {liveWeather?.rainAlert && (
            <span className="px-3 py-1 rounded-full text-[11px] font-bold bg-amber-500/20 border border-amber-500/50 text-amber-200">
              ⚠️ Rain Lockout: Postpone Spray (~{liveWeather.hoursUntilRain}h)
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setManualWindOverride((prev) => {
                const next = !prev;
                if (!next && liveWeather) {
                  setWindSpeedKmh(Number(liveWeather.windSpeedKmh));
                }
                return next;
              });
            }}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
              manualWindOverride
                ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'
            }`}
            title="Toggle manual wind simulation override for Drift Lockout testing"
          >
            {manualWindOverride ? 'Manual Override: ON' : 'Manual Override'}
          </button>
          <button
            type="button"
            onClick={() => refreshLiveWeather(coords?.lat, coords?.lon)}
            disabled={weatherLoading}
            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-900 hover:bg-slate-700 border border-slate-700 text-slate-300 disabled:opacity-50 transition"
          >
            {weatherLoading ? 'Syncing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {liveWeather?.rainAlert && (
        <div className="bg-amber-500/15 border border-amber-500/40 rounded-xl px-4 py-2.5 text-xs text-amber-200 flex items-center gap-2">
          <span>🌧️</span>
          <span>
            <strong>Rain Lockout: Postpone Spray</strong> — Rain expected in ~{liveWeather.hoursUntilRain}{' '}
            {liveWeather.hoursUntilRain === 1 ? 'hour' : 'hours'} ({Math.round(liveWeather.maxRainProb6h)}% probability). Postpone spraying to prevent chemical wash-off.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Upload & Input Column */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-slate-800 border border-slate-700 rounded-2xl p-6">
            {/* Hidden Native Camera App Input */}
            <input
              type="file"
              ref={nativeCameraInputRef}
              onChange={handleNativeCameraCapture}
              accept="image/*"
              capture="environment"
              className="hidden"
            />

            {/* Triple Input Mode Switcher */}
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-900 p-1 border border-slate-700 mb-4 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setDesktopCamNotice(false);
                  setInputMode('upload');
                }}
                className={`py-2 px-2 rounded-lg transition flex items-center justify-center gap-1 ${
                  inputMode === 'upload'
                    ? 'bg-green-600 text-white shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <span>📁</span>
                <span>Upload File</span>
              </button>
              <button
                type="button"
                onClick={handleOpenCameraApp}
                className="py-2 px-2 rounded-lg transition flex items-center justify-center gap-1 text-slate-300 hover:bg-slate-800 hover:text-white"
              >
                <span>📲</span>
                <span>Open Camera App</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDesktopCamNotice(false);
                  setInputMode('camera');
                }}
                className={`py-2 px-2 rounded-lg transition flex items-center justify-center gap-1 ${
                  inputMode === 'camera'
                    ? 'bg-green-600 text-white shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <span>📷</span>
                <span>Live Web Feed</span>
              </button>
            </div>

            {desktopCamNotice && inputMode === 'camera' && (
              <div className="mb-3 px-3 py-2 rounded-lg bg-sky-500/10 border border-sky-500/30 text-[11px] text-sky-300">
                Desktop mode: Live webcam active (native Camera app launches on mobile)
              </div>
            )}

            {inputMode === 'upload' ? (
              <>
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileChange}
                  accept="image/*"
                  className="hidden"
                />

                <p className="text-[11px] text-emerald-300/90 bg-emerald-950/30 border border-emerald-700/40 rounded-lg px-3 py-1.5 mb-3">
                  📸 Upload a close-up photo of a single leaf for accurate diagnosis—avoid whole-plant shots.
                </p>

                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="border-2 border-dashed border-slate-600 hover:border-green-500 rounded-xl p-8 text-center cursor-pointer transition bg-slate-900/40 hover:bg-slate-900/80 aspect-video flex flex-col items-center justify-center"
                >
                  {imagePreview ? (
                    <img
                      src={imagePreview}
                      alt="Leaf Preview"
                      className="w-full h-full object-contain rounded-lg"
                    />
                  ) : (
                    <div className="space-y-2">
                      <span className="text-4xl block">🍃</span>
                      <span className="text-sm font-medium text-white block">
                        {t('scan.upload_btn')}
                      </span>
                      <span className="text-xs text-slate-400 block">
                        Drag and drop or browse high-res camera capture
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex gap-2 mt-4">
                  <button
                    onClick={() => handleLoadDemoSample('diseased')}
                    className="flex-1 py-1.5 px-3 bg-slate-700 hover:bg-slate-600 text-xs text-slate-200 rounded-lg transition"
                  >
                    Sample: Diseased Leaf
                  </button>
                  <button
                    onClick={() => handleLoadDemoSample('healthy')}
                    className="flex-1 py-1.5 px-3 bg-slate-700 hover:bg-slate-600 text-xs text-slate-200 rounded-lg transition"
                  >
                    Sample: Healthy Leaf
                  </button>
                </div>

                <button
                  disabled={!selectedFile || !backendReady || loading}
                  onClick={handleRunScan}
                  className="w-full mt-4 bg-green-600 hover:bg-green-500 text-white font-semibold py-3 rounded-xl shadow-lg shadow-green-600/30 transition disabled:opacity-40 flex items-center justify-center gap-2"
                >
                  {!backendReady ? (
                    <span>⏳ Waking up AI engine...</span>
                  ) : loading ? (
                    <span>⏳ {loadingText || t('scan.analyzing')}</span>
                  ) : (
                    <span>⚡ Run Precision 6-Stage Scan</span>
                  )}
                </button>
              </>
            ) : (
              <>
                <div className="relative rounded-xl overflow-hidden border border-slate-600 bg-black aspect-video flex items-center justify-center">
                  {cameraError ? (
                    <div className="p-6 text-center space-y-2">
                      <span className="text-3xl block">🚫</span>
                      <p className="text-xs text-rose-400 font-medium">{cameraError}</p>
                    </div>
                  ) : (
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      className="w-full h-full object-cover"
                    />
                  )}
                </div>

                {imagePreview && (
                  <div className="mt-3 flex items-center gap-3 bg-slate-900/60 border border-slate-700/60 rounded-lg p-2">
                    <img
                      src={imagePreview}
                      alt="Last Capture"
                      className="w-12 h-12 object-cover rounded border border-slate-600"
                    />
                    <span className="text-xs text-slate-300">
                      Last captured frame (<code className="text-green-400">camera_capture.jpg</code>)
                    </span>
                  </div>
                )}

                <div className="flex gap-2 mt-4">
                  <button
                    type="button"
                    onClick={() =>
                      setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))
                    }
                    className="py-2.5 px-3 bg-slate-700 hover:bg-slate-600 text-xs font-medium text-slate-200 rounded-xl transition flex items-center gap-1.5"
                    title="Toggle front/rear camera"
                  >
                    <span>🔄</span>
                    <span>Switch Camera ({facingMode === 'environment' ? 'Rear' : 'Front'})</span>
                  </button>

                  <button
                    type="button"
                    disabled={!cameraReady || !!cameraError || !backendReady || loading}
                    onClick={handleCaptureAndAnalyze}
                    className="flex-1 bg-green-600 hover:bg-green-500 text-white font-semibold py-2.5 px-4 rounded-xl shadow-lg shadow-green-600/30 transition disabled:opacity-40 flex items-center justify-center gap-2 text-sm"
                  >
                    {!backendReady ? (
                      <span>⏳ Waking up AI engine...</span>
                    ) : loading ? (
                      <span>⏳ {loadingText || t('scan.analyzing')}</span>
                    ) : (
                      <span>📸 Capture &amp; Analyze</span>
                    )}
                  </button>
                </div>
              </>
            )}
          </div>

          {/* 6-Stage Pipeline Progression Tracker */}
          <div className="bg-slate-800/60 border border-slate-700/60 rounded-xl p-4 text-xs space-y-2 text-slate-400">
            <span className="font-semibold text-slate-300 block uppercase tracking-wider mb-2">
              Execution Invariant Stages:
            </span>
            <div className="flex items-center gap-2 text-slate-300">
              <span className="w-2 h-2 rounded-full bg-green-400"></span>
              <span>{t('scan.stage_1')}</span>
            </div>
            <div className="flex items-center gap-2 text-slate-300">
              <span className="w-2 h-2 rounded-full bg-green-400"></span>
              <span>{t('scan.stage_2')}</span>
            </div>
            <div className="flex items-center gap-2 text-slate-300">
              <span className="w-2 h-2 rounded-full bg-green-400"></span>
              <span>{t('scan.stage_3')}</span>
            </div>
            <div className="flex items-center gap-2 text-slate-300">
              <span className="w-2 h-2 rounded-full bg-green-400"></span>
              <span>{t('scan.stage_4')}</span>
            </div>
            <div className="flex items-center gap-2 text-slate-300">
              <span className="w-2 h-2 rounded-full bg-green-400"></span>
              <span>{t('scan.stage_5')}</span>
            </div>
            <div className="flex items-center gap-2 text-slate-300">
              <span className="w-2 h-2 rounded-full bg-green-400"></span>
              <span>{t('scan.stage_6')}</span>
            </div>
          </div>
        </div>

        {/* Results Panel Column */}
        <div className="lg:col-span-7">
          {result ? (
            <ScanResultPanel
              result={result}
              tankLevels={tankLevels}
              totalSavedMl={totalSavedMl}
              onResetTanks={handleResetTanks}
              windSpeedKmh={windSpeedKmh}
              onWindChange={(val) => {
                setManualWindOverride(true);
                setWindSpeedKmh(val);
              }}
              canopyHeightCm={canopyHeightCm}
              onCanopyHeightChange={setCanopyHeightCm}
              rainAlert={Boolean(liveWeather?.rainAlert)}
              hoursUntilRain={liveWeather?.hoursUntilRain ?? null}
            />
          ) : (
            <div className="bg-slate-800/40 border border-slate-700/60 rounded-2xl p-12 text-center text-slate-400 flex flex-col items-center justify-center h-full min-h-[400px]">
              <span className="text-4xl mb-3">🎯</span>
              <p className="font-medium text-slate-300">Awaiting scan trigger</p>
              <p className="text-xs text-slate-500 mt-1 max-w-sm">
                Select an image and click "Run Precision 6-Stage Scan" to evaluate plant presence, disease severity, and actuator duration.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* GPS Field Disease Map & Scan Ledger */}
      <div className="bg-slate-800 border border-slate-700 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <span>🗺️</span>
              <span>GPS Field Disease Map &amp; Scan Ledger</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Geotagged leaf inspections plotted by severity &amp; outbreak heat (Green = Healthy, Amber = Low/Medium, Red = High)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* Markers / Heatmap / Both Toggle */}
            <div className="inline-flex items-center bg-slate-900 border border-slate-700 rounded-lg p-0.5 text-[11px] font-semibold">
              {[
                { id: 'markers', label: 'Markers' },
                { id: 'heatmap', label: 'Heatmap' },
                { id: 'both', label: 'Both' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMapViewMode(opt.id)}
                  className={`px-2.5 py-1 rounded-md transition ${
                    mapViewMode === opt.id
                      ? 'bg-emerald-600 text-white shadow'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {fieldScans.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setFieldScans([]);
                  setSelectedPinId(null);
                  localStorage.removeItem('spraybot_field_scans');
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs text-slate-300 transition"
              >
                Clear Map
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Interactive Satellite Map (Google Satellite Hybrid + OSM Toggle + Outbreak Heatmap) */}
          <div className="lg:col-span-7">
            <FieldSatelliteMap
              scans={fieldScans}
              selectedPinId={selectedPinId}
              flyNonce={flyNonce}
              onSelectPin={(id) => setSelectedPinId(id)}
              viewMode={mapViewMode}
            />
          </div>

          {/* Compact Scan Ledger */}
          <div className="lg:col-span-5 space-y-2 max-h-64 overflow-y-auto pr-1">
            {fieldScans.length === 0 ? (
              <div className="text-xs text-slate-500 p-4 border border-dashed border-slate-700 rounded-xl text-center">
                No field pins recorded yet.
              </div>
            ) : (
              (() => {
                // Compute disease progression by grouping same crop (case-insensitive) within ~0.005° (~500m)
                const chronological = [...fieldScans].sort((a, b) => Number(a.id) - Number(b.id));
                const progressionById = {};
                chronological.forEach((cur, idx) => {
                  const curCrop = (cur.crop || '').trim().toLowerCase();
                  const curLng = typeof cur.lng === 'number' ? cur.lng : cur.lon;
                  const curPct = Number(cur.infected_area_pct ?? cur.affected_area_pct ?? 0);
                  for (let j = idx - 1; j >= 0; j--) {
                    const prev = chronological[j];
                    const prevCrop = (prev.crop || '').trim().toLowerCase();
                    if (!curCrop || prevCrop !== curCrop) continue;
                    const prevLng = typeof prev.lng === 'number' ? prev.lng : prev.lon;
                    if (
                      Math.abs(Number(cur.lat) - Number(prev.lat)) <= 0.005 &&
                      Math.abs(Number(curLng) - Number(prevLng)) <= 0.005
                    ) {
                      const prevPct = Number(prev.infected_area_pct ?? prev.affected_area_pct ?? 0);
                      progressionById[cur.id] = Number((curPct - prevPct).toFixed(1));
                      break;
                    }
                  }
                });

                return fieldScans.map((pin) => {
                  const badgeClass =
                    pin.severity === 'HEALTHY'
                      ? 'bg-green-500/20 text-green-400'
                      : pin.severity === 'HIGH'
                      ? 'bg-rose-500/20 text-rose-400'
                      : 'bg-amber-500/20 text-amber-300';
                  const delta = progressionById[pin.id];
                  return (
                    <div
                      key={pin.id}
                      onClick={() => {
                        setSelectedPinId(pin.id);
                        setFlyNonce((n) => n + 1);
                      }}
                      className={`p-3 rounded-xl border text-xs cursor-pointer transition ${
                        selectedPinId === pin.id
                          ? 'bg-slate-900 border-green-500/60'
                          : 'bg-slate-900/50 border-slate-700/60 hover:border-slate-600'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-white">
                          {pin.crop} — {pin.disease}
                        </span>
                        <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${badgeClass}`}>
                          {pin.severity} ({pin.affected_area_pct}%)
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-400 mt-1 font-mono">
                        <span>📍 {pin.lat.toFixed(3)}, {pin.lon.toFixed(3)}</span>
                        <span>{pin.tank_id} · {pin.spray_volume_ml} mL · {pin.timestamp}</span>
                      </div>
                      {delta !== undefined && (
                        <div className="mt-1.5">
                          {delta < 0 ? (
                            <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                              ↓ {delta}% Improved
                            </span>
                          ) : delta > 0 ? (
                            <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30">
                              ↑ +{delta}% Spreading
                            </span>
                          ) : (
                            <span className="inline-block px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-700/60 text-slate-300 border border-slate-600">
                              → Unchanged
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                });
              })()
            )}
          </div>
        </div>
      </div>

      {/* Impact & Chemical Savings Dashboard Card */}
      <div id="savings-dashboard">
        <SavingsImpactCard scans={fieldScans} />
      </div>

      {/* Krishna Virtual ESP32 Rover Serial Bridge */}
      <div className="bg-slate-800/80 border border-slate-700 rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <span>🤖</span>
              <span>Krishna ESP32 Rover Control &amp; Serial Telemetry</span>
            </h3>
            <p className="text-[11px] text-slate-400">
              Voice-commanded drive &amp; solenoid frames ready for Wi-Fi / MQTT hardware forwarding
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-cyan-300">
              DRIVE: <strong>{roverState.drive}</strong>
            </span>
            <span
              className={`px-2.5 py-1 rounded-lg border ${
                roverState.spray === 'OFF'
                  ? 'bg-slate-900 border-slate-700 text-slate-300'
                  : 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
              }`}
            >
              SPRAY: <strong>{roverState.spray}</strong>
            </span>
          </div>
        </div>
        <div className="bg-slate-950/90 border border-slate-700/70 rounded-xl p-3 font-mono text-[11px] text-emerald-300 space-y-1 max-h-28 overflow-y-auto">
          {roverState.serialLog.map((line, i) => (
            <div key={i} className={i === 0 ? 'text-cyan-300 font-semibold' : 'text-slate-400'}>
              {line}
            </div>
          ))}
        </div>
      </div>

      {/* Floating Krishna Voice AI Co-Pilot Orb */}
      <KrishnaOrb
        context={{
          latestScan: result
            ? {
                crop: result.crop_label || result.crop,
                disease: result.disease_label || result.disease,
                severity: result.severity,
                infected_area_pct: result.affected_area_pct ?? result.infected_area_pct ?? 0,
                spray_volume_ml: result.spray_volume_ml ?? result.volume_ml ?? 0,
                tank_id: result.tank_id,
              }
            : null,
          weather: liveWeather
            ? {
                windSpeedKmh: liveWeather.windSpeedKmh,
                tempC: liveWeather.tempC,
                humidityPct: liveWeather.humidityPct,
                rainAlert: liveWeather.rainAlert,
                hoursUntilRain: liveWeather.hoursUntilRain,
              }
            : { windSpeedKmh, rainAlert: false },
          savings: calculateSavings(fieldScans, getStoredSavingsConfig()),
          mapViewMode,
          roverState: {
            ...roverState,
            windSpeedKmh,
            canopyHeightCm,
            driftLockout: Number(windSpeedKmh) > 15 || Number(canopyHeightCm) > 45,
          },
        }}
        onAction={(action) => {
          switch (action) {
            case 'RUN_SCAN':
              if (selectedFile) handleRunScan();
              break;
            case 'CHECK_WEATHER':
              refreshLiveWeather(coords?.lat, coords?.lon);
              break;
            case 'CHECK_SAVINGS':
              document.getElementById('savings-dashboard')?.scrollIntoView({ behavior: 'smooth' });
              break;
            case 'SHOW_HEATMAP':
              setMapViewMode('heatmap');
              break;
            case 'SHOW_MARKERS':
              setMapViewMode('markers');
              break;
            case 'SHOW_BOTH':
              setMapViewMode('both');
              break;
            case 'CLEAR_MAP':
              setFieldScans([]);
              setSelectedPinId(null);
              localStorage.removeItem('spraybot_field_scans');
              break;
            case 'STOP_SPEECH':
              stopVoiceSpeech();
              break;
            case 'ROVER_FORWARD':
              logRoverTx('DRIVE_FWD', { drive: 'FORWARD', patrol: false });
              break;
            case 'ROVER_BACK':
              logRoverTx('DRIVE_REV', { drive: 'REVERSE', patrol: false });
              break;
            case 'ROVER_LEFT':
              logRoverTx('TURN_LEFT', { drive: 'LEFT', patrol: false });
              break;
            case 'ROVER_RIGHT':
              logRoverTx('TURN_RIGHT', { drive: 'RIGHT', patrol: false });
              break;
            case 'ROVER_STOP':
              logRoverTx('EMERGENCY_STOP', { drive: 'STOPPED', spray: 'OFF', patrol: false });
              break;
            case 'SPRAY_TANK_A_ON':
              logRoverTx('SPRAY_TANK_A_ON', { spray: 'TANK_A_ON' });
              break;
            case 'SPRAY_TANK_B_ON':
              logRoverTx('SPRAY_TANK_B_ON', { spray: 'TANK_B_ON' });
              break;
            case 'SPRAY_OFF':
              logRoverTx('SPRAY_OFF', { spray: 'OFF' });
              break;
            case 'AUTO_PATROL':
              logRoverTx('AUTO_PATROL_ON', { drive: 'AUTO_PATROL', patrol: true });
              break;
            default:
              break;
          }
        }}
      />
    </div>
  );
}
