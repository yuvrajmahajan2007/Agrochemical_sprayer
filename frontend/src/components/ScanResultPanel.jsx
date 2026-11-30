import React, { useState, useEffect, useRef } from 'react';
import { useI18n } from '../i18n/index.jsx';

export default function ScanResultPanel({ result }) {
  const { t } = useI18n();
  const [viewMode, setViewMode] = useState('overlay'); // 'overlay' | 'mask'

  // ── Pump Simulation State ──
  const [pumpCountdown, setPumpCountdown] = useState(null);  // null = idle
  const [dispensedMl, setDispensedMl] = useState(0);
  const [pumpActive, setPumpActive] = useState(false);
  const timerRef = useRef(null);

  // Start countdown when result changes and spray is ON with hardware telemetry
  useEffect(() => {
    // cleanup previous timer
    if (timerRef.current) clearInterval(timerRef.current);
    setPumpActive(false);
    setPumpCountdown(null);
    setDispensedMl(0);

    const hw = result?.hardware;
    if (!hw || hw.command === 'OFF' || hw.duration_sec <= 0) return;

    const totalDuration = hw.duration_sec;
    const totalMl = hw.dispensed_ml;
    const startTime = Date.now();

    setPumpActive(true);
    setPumpCountdown(totalDuration);

    timerRef.current = setInterval(() => {
      const elapsed = (Date.now() - startTime) / 1000;
      const remaining = Math.max(0, totalDuration - elapsed);
      const dispensed = Math.min(totalMl, (elapsed / totalDuration) * totalMl);

      setPumpCountdown(Math.round(remaining * 10) / 10);
      setDispensedMl(Math.round(dispensed * 10) / 10);

      if (remaining <= 0) {
        clearInterval(timerRef.current);
        timerRef.current = null;
        setPumpActive(false);
        setPumpCountdown(0);
        setDispensedMl(totalMl);
      }
    }, 100);

    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [result]);

  if (!result) return null;

  const isSpraying = result.spray_decision === 'ON';
  const isRejected = result.status === 'REJECTED_NO_PLANT';
  const isUncertain = result.status === 'UNCERTAIN_LOW_CONFIDENCE';
  const hw = result.hardware;

  return (
    <div className="bg-slate-800 border border-slate-700 rounded-2xl p-6 shadow-xl space-y-6">
      <div className="flex items-center justify-between border-b border-slate-700 pb-4">
        <div>
          <h3 className="text-lg font-bold text-white">{t('results.heading')}</h3>
          <p className="text-xs text-slate-400 mt-0.5">{result.message}</p>
        </div>
        <span className={`px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wider ${
          isSpraying ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30' : 'bg-green-500/20 text-green-400 border border-green-500/30'
        }`}>
          {isSpraying ? t('results.spray_on') : t('results.spray_off')}
        </span>
      </div>

      {isRejected && (
        <div className="bg-amber-500/10 border border-amber-500/30 text-amber-300 p-4 rounded-xl text-sm flex items-start gap-3">
          <span className="text-xl">⚠️</span>
          <div>
            <p className="font-semibold">{t('results.alert_no_plant')}</p>
            <p className="text-xs text-amber-400/80 mt-1">Detected coverage: {result.plant_area_pct}% (Required: ≥ 2.0%)</p>
          </div>
        </div>
      )}

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-slate-900/60 p-4 rounded-xl border border-slate-700/50">
          <span className="text-xs text-slate-400 block">{t('results.crop_detected')}</span>
          <span className="text-base font-semibold text-white mt-1 block">
            {result.crop_label || result.crop}
          </span>
        </div>

        <div className="bg-slate-900/60 p-4 rounded-xl border border-slate-700/50">
          <span className="text-xs text-slate-400 block">{t('results.disease_detected')}</span>
          <span className="text-base font-semibold text-rose-400 mt-1 block">
            {result.disease_label || result.disease}
          </span>
        </div>

        <div className="bg-slate-900/60 p-4 rounded-xl border border-slate-700/50">
          <span className="text-xs text-slate-400 block">{t('results.affected_area')}</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-xl font-bold text-white">{result.affected_area_pct}%</span>
            <span className="text-xs text-slate-400">({result.severity})</span>
          </div>
        </div>

        <div className="bg-slate-900/60 p-4 rounded-xl border border-slate-700/50">
          <span className="text-xs text-slate-400 block">{t('results.confidence')}</span>
          <span className="text-xl font-bold text-green-400 mt-1 block">
            {Math.round(result.confidence * 100)}%
          </span>
        </div>
      </div>

      {/* Actuator Command Card */}
      <div className={`p-4 rounded-xl border flex flex-col sm:flex-row items-center justify-between gap-4 ${
        isSpraying ? 'bg-rose-950/20 border-rose-800/40 text-rose-200' : 'bg-slate-900/40 border-slate-700 text-slate-300'
      }`}>
        <div className="flex items-center gap-3">
          <div className={`w-10 h-10 rounded-full flex items-center justify-center font-bold text-lg ${
            isSpraying ? 'bg-rose-600 text-white animate-pulse' : 'bg-slate-700 text-slate-400'
          }`}>
            🚿
          </div>
          <div>
            <span className="text-xs text-slate-400 uppercase tracking-wide block">{t('results.actuator_status')}</span>
            <span className="font-bold text-base text-white">
              {isSpraying ? `${t('results.spray_on')} — ${result.spray_volume_ml} mL` : t('results.spray_off')}
            </span>
          </div>
        </div>

        {isSpraying && (
          <div className="flex items-center gap-6 text-sm">
            <div>
              <span className="text-xs text-slate-400 block">{t('results.spray_duration')}</span>
              <span className="font-semibold text-rose-300">{result.spray_duration_sec} s</span>
            </div>
            <div>
              <span className="text-xs text-slate-400 block">{t('results.spray_volume')}</span>
              <span className="font-semibold text-rose-300">{result.spray_volume_ml} mL</span>
            </div>
          </div>
        )}
      </div>

      {/* Recommended Treatment & Tank Advisory */}
      {result.treatment && (
        <div className={`p-5 rounded-xl border space-y-3 ${
          result.treatment.category === 'Healthy'
            ? 'bg-green-950/20 border-green-800/40'
            : 'bg-amber-950/20 border-amber-700/40'
        }`}>
          <div className="flex items-center gap-2">
            <span className="text-lg">💊</span>
            <span className="text-sm font-bold uppercase tracking-wider text-white">
              Recommended Treatment &amp; Tank Advisory
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
            <div className="bg-slate-900/50 rounded-lg p-3 border border-slate-700/40">
              <span className="text-xs text-slate-400 block mb-1">Disease Category</span>
              <span className={`font-semibold block ${
                result.treatment.category === 'Healthy' ? 'text-green-400' : 'text-amber-300'
              }`}>
                {result.treatment.category}
              </span>
            </div>

            <div className="sm:col-span-2 bg-slate-900/50 rounded-lg p-3 border border-slate-700/40">
              <span className="text-xs text-slate-400 block mb-1">Chemical / Active Ingredient</span>
              <span className="font-semibold text-white block leading-snug">
                {result.treatment.chemical}
              </span>
            </div>
          </div>

          <div className="bg-slate-900/50 rounded-lg p-3 border border-slate-700/40 text-sm">
            <span className="text-xs text-slate-400 block mb-1">Farmer Action Guidance</span>
            <span className="text-slate-200 leading-relaxed block">
              {result.treatment.action_note}
            </span>
          </div>
        </div>
      )}

      {/* Actuator & Nozzle Simulation Card */}
      {hw && (
        <div className="bg-slate-900/60 border border-slate-700 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-lg">🔧</span>
              <span className="text-sm font-bold uppercase tracking-wider text-white">
                Actuator &amp; Nozzle Simulation
              </span>
            </div>
            <span className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase tracking-wider ${
              hw.mode === 'HARDWARE'
                ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                : 'bg-purple-500/20 text-purple-400 border border-purple-500/30'
            }`}>
              {hw.mode === 'HARDWARE' ? '🔌 HARDWARE' : '💻 VIRTUAL SIM'}
            </span>
          </div>

          {/* Pump Status + Countdown */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-slate-800 rounded-lg p-3 border border-slate-700/50 flex items-center gap-3">
              <div className={`w-8 h-8 rounded-full flex items-center justify-center ${
                pumpActive
                  ? 'bg-rose-600 animate-pulse shadow-lg shadow-rose-600/40'
                  : isSpraying
                    ? 'bg-green-600'
                    : 'bg-slate-700'
              }`}>
                <span className="text-sm">{isSpraying ? '💧' : '⏸'}</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 uppercase block">Pump Status</span>
                <span className={`text-sm font-bold ${
                  pumpActive ? 'text-rose-400' : isSpraying ? 'text-green-400' : 'text-slate-400'
                }`}>
                  {pumpActive ? 'SPRAYING…' : isSpraying ? 'COMPLETE' : 'STANDBY'}
                </span>
              </div>
            </div>

            <div className="bg-slate-800 rounded-lg p-3 border border-slate-700/50">
              <span className="text-[10px] text-slate-400 uppercase block">Countdown</span>
              <span className="text-lg font-mono font-bold text-white">
                {pumpCountdown !== null ? `${pumpCountdown.toFixed(1)}s` : '—'}
              </span>
            </div>

            <div className="bg-slate-800 rounded-lg p-3 border border-slate-700/50">
              <span className="text-[10px] text-slate-400 uppercase block">Dispensed</span>
              <span className="text-lg font-mono font-bold text-cyan-400">
                {dispensedMl.toFixed(1)} mL
              </span>
              <span className="text-[10px] text-slate-500"> / {hw.dispensed_ml} mL</span>
            </div>
          </div>

          {/* Progress Bar */}
          {hw.duration_sec > 0 && (
            <div className="space-y-1">
              <div className="flex justify-between text-[10px] text-slate-400">
                <span>Flow: {hw.flow_rate_ml_s} mL/s</span>
                <span>{Math.round((dispensedMl / (hw.dispensed_ml || 1)) * 100)}%</span>
              </div>
              <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden border border-slate-700/50">
                <div
                  className={`h-full rounded-full transition-all duration-100 ${
                    pumpActive ? 'bg-rose-500' : 'bg-green-500'
                  }`}
                  style={{ width: `${Math.min(100, (dispensedMl / (hw.dispensed_ml || 1)) * 100)}%` }}
                />
              </div>
            </div>
          )}

          {/* Serial Monitor */}
          {hw.serial_log && hw.serial_log.length > 0 && (
            <div>
              <span className="text-[10px] text-slate-400 uppercase tracking-wider block mb-1.5">
                Arduino Serial Monitor
              </span>
              <div className="bg-black/80 border border-slate-700/50 rounded-lg p-3 font-mono text-xs space-y-0.5 max-h-28 overflow-y-auto">
                {hw.serial_log.map((line, i) => (
                  <div key={i} className={
                    line.startsWith('[TX]') ? 'text-cyan-400' :
                    line.startsWith('[RX]') ? 'text-green-400' :
                    'text-red-400'
                  }>
                    {line}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Visual Diagnostic Viewers */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">Visual Diagnosis</span>
          <div className="flex rounded-lg bg-slate-900 p-1 border border-slate-700 text-xs">
            <button
              onClick={() => setViewMode('overlay')}
              className={`px-3 py-1 rounded-md transition ${viewMode === 'overlay' ? 'bg-green-600 text-white font-medium' : 'text-slate-400 hover:text-white'}`}
            >
              {t('results.overlay_view')}
            </button>
            <button
              onClick={() => setViewMode('mask')}
              className={`px-3 py-1 rounded-md transition ${viewMode === 'mask' ? 'bg-green-600 text-white font-medium' : 'text-slate-400 hover:text-white'}`}
            >
              {t('results.mask_view')}
            </button>
          </div>
        </div>

        <div className="relative rounded-xl overflow-hidden border border-slate-700 bg-black aspect-video max-h-96 flex items-center justify-center">
          {viewMode === 'overlay' && result.overlay_b64 && (
            <img
              src={`data:image/jpeg;base64,${result.overlay_b64}`}
              alt="Masked Grad-CAM Overlay"
              className="w-full h-full object-contain"
            />
          )}
          {viewMode === 'mask' && result.plant_mask_b64 && (
            <img
              src={`data:image/jpeg;base64,${result.plant_mask_b64}`}
              alt="Plant Mask"
              className="w-full h-full object-contain"
            />
          )}
        </div>
      </div>
    </div>
  );
}
