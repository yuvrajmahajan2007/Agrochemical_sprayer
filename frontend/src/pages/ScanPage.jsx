import React, { useState, useRef } from 'react';
import { useI18n } from '../i18n/index.jsx';
import ScanResultPanel from '../components/ScanResultPanel.jsx';

export default function ScanPage() {
  const { t } = useI18n();
  const [imagePreview, setImagePreview] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const fileInputRef = useRef(null);

  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      setSelectedFile(file);
      setImagePreview(URL.createObjectURL(file));
      setResult(null);
    }
  };

  const handleRunScan = async () => {
    if (!selectedFile) return;

    setLoading(true);
    const formData = new FormData();
    formData.append('file', selectedFile);

    try {
      const token = localStorage.getItem('spraybot_token');
      const headers = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/analyze`, {
        method: 'POST',
        headers,
        body: formData
      });

      const data = await res.json();
      setResult(data);
    } catch (err) {
      alert('Error analyzing image: ' + err.message);
    } finally {
      setLoading(false);
    }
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

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-bold text-white">{t('scan.title')}</h2>
        <p className="text-sm text-slate-400 mt-1">{t('scan.subtitle')}</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Upload & Input Column */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-slate-800 border border-slate-700 rounded-2xl p-6">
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
                <span>⏳ {t('scan.analyzing')}</span>
              ) : (
                <span>⚡ Run Precision 6-Stage Scan</span>
              )}
            </button>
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
            <ScanResultPanel result={result} />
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
    </div>
  );
}
