import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useI18n } from '../i18n/index.jsx';
import ScanResultPanel from '../components/ScanResultPanel.jsx';
import { API_BASE, apiFetch } from '../api.js';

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
  const [desktopCamNotice, setDesktopCamNotice] = useState(false);
  const [selectedPinId, setSelectedPinId] = useState(null);

  // HC-SR04 Ultrasonic Canopy Height & Wind Sensor Fusion state
  const [windSpeedKmh, setWindSpeedKmh] = useState(6.0);
  const [canopyHeightCm, setCanopyHeightCm] = useState(30);

  // Hands-Free Voice Command Assistant state
  const [listeningVoice, setListeningVoice] = useState(false);
  const [voiceToast, setVoiceToast] = useState('');
  const [printTrigger, setPrintTrigger] = useState(0);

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

  // Wake Render backend early and capture optional GPS coordinates silently
  useEffect(() => {
    fetch(`${API_BASE}/api/health`).catch(() => {});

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

  const analyzeFile = async (fileToAnalyze) => {
    if (!fileToAnalyze) return;

    setLoading(true);
    setLoadingText(null);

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
        { onWakeup: () => setLoadingText('Waking up cloud server...') }
      );
      setResult(data);
      if (data?.weather?.wind_speed_kmh !== undefined && data?.weather?.wind_speed_kmh !== null) {
        setWindSpeedKmh(Number(data.weather.wind_speed_kmh));
      }

      // Update Dual-Tank levels, cumulative chemical savings (vs 75 mL blanket baseline), & GPS map ledger
      if (data && data.status !== 'REJECTED_NO_PLANT') {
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
          id: Date.now(),
          crop: data.crop_label || data.crop || 'Unknown',
          disease: data.disease_label || data.disease || 'Unknown',
          affected_area_pct: Number(data.affected_area_pct || 0),
          severity: data.severity || 'N/A',
          tank_id: data.tank_id || 'NONE',
          spray_volume_ml: usedMl,
          lat: Number(data.weather?.latitude ?? coords?.lat ?? 18.677),
          lon: Number(data.weather?.longitude ?? coords?.lon ?? 73.893),
          timestamp: new Date().toLocaleTimeString(),
        };
        setFieldScans((prev) => {
          const next = [entry, ...prev].slice(0, 30);
          localStorage.setItem('spraybot_field_scans', JSON.stringify(next));
          return next;
        });
        setSelectedPinId(entry.id);
      }
    } catch (err) {
      alert('Error analyzing image: ' + err.message);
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

  const handleVoiceCommand = () => {
    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setVoiceToast('Voice commands not supported in this browser (try Chrome/Edge).');
      setTimeout(() => setVoiceToast(''), 4000);
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = lang === 'mr' ? 'mr-IN' : 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 3;

    setListeningVoice(true);
    setVoiceToast('Listening... Speak in मराठी or English');

    recognition.onresult = (event) => {
      const transcript = Array.from(event.results[0])
        .map((r) => r.transcript)
        .join(' | ')
        .toLowerCase();

      setVoiceToast(`🎤 Heard: "${event.results[0][0].transcript}"`);

      if (
        transcript.includes('start scan') ||
        transcript.includes('scan') ||
        transcript.includes('फवारणी सुरू करा') ||
        transcript.includes('स्कॅन करा')
      ) {
        if (selectedFile) {
          analyzeFile(selectedFile);
        } else if (inputMode === 'camera') {
          handleCaptureAndAnalyze();
        } else {
          setVoiceToast('🎤 Heard "Start Scan" — please select or capture a leaf first.');
        }
      } else if (
        transcript.includes('refill') ||
        transcript.includes('टाकी भरा')
      ) {
        handleResetTanks();
        setVoiceToast('🎤 Heard "Refill Tank" — Tank A & Tank B refilled to 100% (5000 mL).');
      } else if (
        transcript.includes('download slip') ||
        transcript.includes('print prescription') ||
        transcript.includes('prescription') ||
        transcript.includes('पावती डाउनलोड करा')
      ) {
        if (result) {
          setPrintTrigger((c) => c + 1);
          setVoiceToast('🎤 Heard "Download Slip" — opening Farmer Prescription.');
        } else {
          setVoiceToast('🎤 Heard "Download Slip" — run a scan first.');
        }
      }
      setTimeout(() => setVoiceToast(''), 4500);
    };

    recognition.onerror = (err) => {
      setVoiceToast(`Voice error: ${err.error || 'could not recognize'}`);
      setListeningVoice(false);
      setTimeout(() => setVoiceToast(''), 3500);
    };

    recognition.onend = () => {
      setListeningVoice(false);
    };

    recognition.start();
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-white">{t('scan.title')}</h2>
          <p className="text-sm text-slate-400 mt-1">{t('scan.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <span className="px-3 py-2 rounded-xl border text-xs font-semibold bg-emerald-500/15 border-emerald-500/30 text-emerald-300">
            🟢 Cloud ResNet-50 AI Online
          </span>
          <button
            type="button"
            onClick={handleVoiceCommand}
            className={`px-3.5 py-2 rounded-xl border text-xs font-semibold transition flex items-center gap-1.5 ${
              listeningVoice
                ? 'bg-rose-600 border-rose-400 text-white animate-pulse'
                : 'bg-indigo-500/20 hover:bg-indigo-500/30 border-indigo-500/40 text-indigo-200'
            }`}
          >
            <span>🎙️</span>
            <span>{listeningVoice ? 'Listening...' : 'Voice Command (मराठी / EN)'}</span>
          </button>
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

      {voiceToast && (
        <div className="bg-indigo-950/60 border border-indigo-500/40 text-indigo-200 px-4 py-2.5 rounded-xl text-xs font-medium">
          {voiceToast}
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
                  disabled={!selectedFile || loading}
                  onClick={handleRunScan}
                  className="w-full mt-4 bg-green-600 hover:bg-green-500 text-white font-semibold py-3 rounded-xl shadow-lg shadow-green-600/30 transition disabled:opacity-40 flex items-center justify-center gap-2"
                >
                  {loading ? (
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
                    disabled={!cameraReady || !!cameraError || loading}
                    onClick={handleCaptureAndAnalyze}
                    className="flex-1 bg-green-600 hover:bg-green-500 text-white font-semibold py-2.5 px-4 rounded-xl shadow-lg shadow-green-600/30 transition disabled:opacity-40 flex items-center justify-center gap-2 text-sm"
                  >
                    {loading ? (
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
              onWindChange={setWindSpeedKmh}
              canopyHeightCm={canopyHeightCm}
              onCanopyHeightChange={setCanopyHeightCm}
              printTrigger={printTrigger}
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
              Geotagged leaf inspections plotted by severity (Green = Healthy, Amber = Low/Medium, Red = High)
            </p>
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

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Lightweight SVG Coordinate Grid Map */}
          <div className="lg:col-span-7 bg-slate-900 border border-slate-700/70 rounded-xl p-4">
            <svg viewBox="0 0 400 220" className="w-full h-56 rounded-lg bg-slate-950/80">
              {/* Field grid lines */}
              {[40, 80, 120, 160, 200, 240, 280, 320, 360].map((x) => (
                <line key={`vx-${x}`} x1={x} y1="0" x2={x} y2="220" stroke="#1e293b" strokeWidth="1" />
              ))}
              {[44, 88, 132, 176].map((y) => (
                <line key={`hy-${y}`} x1="0" y1={y} x2="400" y2={y} stroke="#1e293b" strokeWidth="1" />
              ))}

              {fieldScans.length === 0 ? (
                <text x="200" y="114" textAnchor="middle" fill="#64748b" fontSize="12">
                  Run a scan to plot geotagged field pins
                </text>
              ) : (
                fieldScans.map((pin, idx) => {
                  const lats = fieldScans.map((s) => s.lat);
                  const lons = fieldScans.map((s) => s.lon);
                  const minLat = Math.min(...lats);
                  const maxLat = Math.max(...lats);
                  const minLon = Math.min(...lons);
                  const maxLon = Math.max(...lons);

                  // Deterministic offset when multiple scans share identical GPS coordinates
                  const jitterX = ((idx * 37) % 90) - 45;
                  const jitterY = ((idx * 53) % 70) - 35;

                  const x =
                    maxLon - minLon > 0.0002
                      ? 40 + ((pin.lon - minLon) / (maxLon - minLon)) * 320
                      : 200 + jitterX;
                  const y =
                    maxLat - minLat > 0.0002
                      ? 180 - ((pin.lat - minLat) / (maxLat - minLat)) * 140
                      : 110 + jitterY;

                  const fill =
                    pin.severity === 'HEALTHY'
                      ? '#22c55e'
                      : pin.severity === 'HIGH'
                      ? '#ef4444'
                      : '#f59e0b';
                  const isSel = selectedPinId === pin.id;

                  return (
                    <g
                      key={pin.id}
                      onClick={() => setSelectedPinId(pin.id)}
                      className="cursor-pointer"
                    >
                      {isSel && (
                        <circle cx={x} cy={y} r="13" fill="none" stroke="#ffffff" strokeWidth="1.5" strokeDasharray="3 2" />
                      )}
                      <circle cx={x} cy={y} r="7" fill={fill} stroke="#0f172a" strokeWidth="2" />
                    </g>
                  );
                })
              )}
            </svg>
          </div>

          {/* Compact Scan Ledger */}
          <div className="lg:col-span-5 space-y-2 max-h-64 overflow-y-auto pr-1">
            {fieldScans.length === 0 ? (
              <div className="text-xs text-slate-500 p-4 border border-dashed border-slate-700 rounded-xl text-center">
                No field pins recorded yet.
              </div>
            ) : (
              fieldScans.map((pin) => {
                const badgeClass =
                  pin.severity === 'HEALTHY'
                    ? 'bg-green-500/20 text-green-400'
                    : pin.severity === 'HIGH'
                    ? 'bg-rose-500/20 text-rose-400'
                    : 'bg-amber-500/20 text-amber-300';
                return (
                  <div
                    key={pin.id}
                    onClick={() => setSelectedPinId(pin.id)}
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
                    <div className="flex items-center justify-between text-[11px] text-slate-400 mt-1 font-mono">
                      <span>📍 {pin.lat.toFixed(3)}, {pin.lon.toFixed(3)}</span>
                      <span>{pin.tank_id} · {pin.spray_volume_ml} mL · {pin.timestamp}</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
