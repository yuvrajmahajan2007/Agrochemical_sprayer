import React, { useState, useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import { useI18n } from '../i18n/index.jsx';
import {
  VOICE_LANGUAGES,
  getStoredVoiceLang,
  setStoredVoiceLang,
  getStoredVoiceMuted,
  setStoredVoiceMuted,
  speakScanSummary,
  stopVoiceSpeech,
} from '../utils/voiceAssistant.js';

export default function ScanResultPanel({
  result,
  tankLevels = { TANK_A: 4400, TANK_B: 4700 },
  totalSavedMl = 0,
  onResetTanks,
  windSpeedKmh = 6.0,
  onWindChange,
  canopyHeightCm = 30,
  onCanopyHeightChange,
  printTrigger = 0,
  rainAlert = false,
  hoursUntilRain = null,
}) {
  const { t } = useI18n();
  const [viewMode, setViewMode] = useState('overlay'); // 'overlay' | 'mask'
  const [copiedPacket, setCopiedPacket] = useState(false);
  const printFnRef = useRef(null);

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

  useEffect(() => {
    if (printTrigger > 0 && printFnRef.current) {
      printFnRef.current();
    }
  }, [printTrigger]);

  if (!result) return null;

  const isNoPlant =
    result.plant_detected === false ||
    result.crop === 'No Plant Detected' ||
    result.status === 'REJECTED_NO_PLANT';
  const isUnsupported =
    Boolean(result.is_unsupported_crop) ||
    result.crop === 'Unsupported / Unknown Crop' ||
    result.status === 'UNSUPPORTED_CROP';
  const isSpraying = !isNoPlant && !isUnsupported && result.spray_decision === 'ON';
  const isRejected = isNoPlant;
  const isUncertain = result.status === 'UNCERTAIN_LOW_CONFIDENCE';
  const hw = result.hardware;
  const weather = result.weather;
  const nozzleGrid = result.nozzle_grid;
  const isDriftLockout = Number(windSpeedKmh) > 15 || Number(canopyHeightCm) > 45;

  const [voiceLang, setVoiceLang] = useState(() => getStoredVoiceLang());
  const [voiceMuted, setVoiceMuted] = useState(() => getStoredVoiceMuted());
  const lastSpokenResultRef = useRef(null);

  const handleVoiceLangChange = (code) => {
    setVoiceLang(code);
    setStoredVoiceLang(code);
  };

  const handleToggleMute = () => {
    setVoiceMuted((prev) => {
      const next = !prev;
      setStoredVoiceMuted(next);
      if (next) {
        stopVoiceSpeech();
      }
      return next;
    });
  };

  const handleReplayAudio = () => {
    if (typeof window === 'undefined' || !window.speechSynthesis) {
      alert('Speech synthesis is not supported in this browser.');
      return;
    }
    speakScanSummary(result, voiceLang, {
      force: true,
      muted: false,
      driftLockout: isDriftLockout,
      rainAlert,
      hoursUntilRain,
    });
  };

  useEffect(() => {
    if (!result || lastSpokenResultRef.current === result) return;
    lastSpokenResultRef.current = result;
    if (!voiceMuted) {
      speakScanSummary(result, voiceLang, {
        muted: voiceMuted,
        driftLockout: isDriftLockout,
        rainAlert,
        hoursUntilRain,
      });
    }
  }, [result, voiceLang, voiceMuted, isDriftLockout, rainAlert, hoursUntilRain]);

  useEffect(() => {
    return () => stopVoiceSpeech();
  }, []);

  return (
    <div className="bg-slate-800 border border-slate-700 rounded-2xl p-6 shadow-xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-700 pb-4">
        <div>
          <h3 className="text-lg font-bold text-white">{t('results.heading')}</h3>
          <p className="text-xs text-slate-400 mt-0.5">{result.message}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Language Selector (Marathi / Hindi / English) */}
          <div
            className="inline-flex items-center bg-slate-900 border border-slate-700 rounded-full p-0.5"
            role="group"
            aria-label="Voice Assistant Language"
          >
            {VOICE_LANGUAGES.map((item) => (
              <button
                key={item.code}
                type="button"
                onClick={() => handleVoiceLangChange(item.code)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition ${
                  voiceLang === item.code
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-slate-300 hover:text-white'
                }`}
                title={`${item.label} (${item.code})`}
              >
                {item.nativeLabel}
              </button>
            ))}
          </div>

          {/* Speaker / Mute Toggle */}
          <button
            type="button"
            onClick={handleToggleMute}
            className={`px-2.5 py-1.5 rounded-full text-xs font-semibold border transition flex items-center gap-1 ${
              voiceMuted
                ? 'bg-slate-900 text-slate-400 border-slate-700 hover:text-white'
                : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/25'
            }`}
            title={voiceMuted ? 'Voice alerts muted (click to unmute)' : 'Auto voice alerts ON (click to mute)'}
          >
            <span>{voiceMuted ? '🔇' : '🔊'}</span>
            <span>{voiceMuted ? 'Muted' : 'Auto Voice'}</span>
          </button>

          {/* Replay Audio Button */}
          <button
            type="button"
            onClick={handleReplayAudio}
            className="px-3 py-1.5 rounded-full text-xs font-semibold bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/30 transition flex items-center gap-1.5"
          >
            <span>🔁</span>
            <span>Replay Audio</span>
          </button>

          <span className={`px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wider ${
            isSpraying ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30' : 'bg-green-500/20 text-green-400 border border-green-500/30'
          }`}>
            {isSpraying ? t('results.spray_on') : t('results.spray_off')}
          </span>
        </div>
      </div>

      {isRejected && (
        <div className="bg-amber-500/15 border border-amber-500/40 text-amber-200 p-4 rounded-xl text-sm flex items-start gap-3">
          <span className="text-2xl">⚠️</span>
          <div className="space-y-1">
            <p className="font-bold text-amber-300">
              No Plant Leaf Detected — Actuator Locked (CLOSED)
            </p>
            <p className="text-xs text-slate-200">
              {result.guidance || t('results.alert_no_plant')}
            </p>
            <p className="text-xs text-amber-400/90 font-mono">
              Leaf coverage: {result.leaf_coverage_pct ?? result.plant_area_pct ?? 0}% (Required: ≥ 8.0%) · Chemical: 0 mL · Cost: ₹0
            </p>
          </div>
        </div>
      )}

      {isUnsupported && (
        <div className="bg-amber-500/15 border border-amber-500/40 text-amber-200 p-4 rounded-xl text-sm flex items-start gap-3">
          <span className="text-2xl">⚠️</span>
          <div className="space-y-1">
            <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/40">
              Unsupported Crop — Only Cotton &amp; Sorghum Supported
            </span>
            <p className="text-xs text-slate-200 mt-1">
              {result.treatment?.action_note ||
                'SprayBot currently supports Cotton (कापूस) and Sorghum (ज्वारी) leaves only. Actuator locked (0 mL).'}
            </p>
          </div>
        </div>
      )}

      {!isRejected && !isUnsupported && result.framing_warning && (
        <div className="bg-amber-500/10 border border-amber-500/40 text-amber-200 p-3.5 rounded-xl text-xs flex items-start gap-2.5">
          <span className="text-base">⚠️</span>
          <div>
            <p className="font-semibold text-amber-300">
              Borderline Framing or Crop Confidence Detected
            </p>
            <p className="text-slate-300 mt-0.5">
              Upload a closer single-leaf photo against a plain background (avoid wide whole-plant shots) for higher diagnostic accuracy.
            </p>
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
      {!isNoPlant && !isUnsupported && result.treatment && (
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

          {/* 3-Nozzle Boom Visualizer */}
          {nozzleGrid && (
            <div className="pt-2 border-t border-slate-700/60 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold uppercase tracking-wider text-slate-300">
                  3-Nozzle Spatial Boom ({nozzleGrid.mask})
                </span>
                <span className="font-mono text-[11px] text-cyan-400">
                  {hw.command}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { key: 'left', label: 'Left Nozzle' },
                  { key: 'center', label: 'Center Nozzle' },
                  { key: 'right', label: 'Right Nozzle' },
                ].map(({ key, label }) => {
                  const active = nozzleGrid.zones?.[key];
                  const density = nozzleGrid.densities_pct?.[key] ?? 0;
                  return (
                    <div
                      key={key}
                      className={`rounded-lg p-2.5 border text-center transition ${
                        active
                          ? 'bg-rose-950/40 border-rose-500/60 text-rose-200 shadow-sm shadow-rose-500/20'
                          : 'bg-slate-800/70 border-slate-700/50 text-slate-400'
                      }`}
                    >
                      <div className="flex items-center justify-center gap-1.5 text-xs font-semibold">
                        <span className={`w-2 h-2 rounded-full ${active ? 'bg-rose-400 animate-ping' : 'bg-slate-600'}`} />
                        <span>{label}</span>
                      </div>
                      <span className="text-[10px] block mt-1">
                        {active ? 'SPRAY ON' : 'CLOSED'} · {density}%
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Weather & Drift Safety Badge */}
      {weather && (
        <div className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          weather.weather_lockout
            ? 'bg-amber-950/30 border-amber-600/50 text-amber-200'
            : 'bg-emerald-950/20 border-emerald-700/40 text-emerald-200'
        }`}>
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span>{weather.weather_lockout ? '🌬️' : '🌤️'}</span>
              <span className="text-xs font-bold uppercase tracking-wider">
                Weather &amp; Drift Safety
              </span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                weather.weather_lockout
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
              }`}>
                {weather.weather_lockout ? 'WEATHER LOCKOUT' : 'CLEAR TO SPRAY'}
              </span>
            </div>
            <p className="text-xs text-slate-300">{weather.reason}</p>
          </div>
          <div className="flex items-center gap-4 text-xs font-mono shrink-0">
            <span>💨 {weather.wind_speed_kmh} km/h</span>
            <span>🌧️ {weather.rain_prob_pct}%</span>
            {weather.humidity_pct !== null && <span>💧 {weather.humidity_pct}%</span>}
          </div>
        </div>
      )}

      {/* Live ESP32 Rover & Solenoid Telemetry (Digital Twin) + Drift Sensor Fusion */}
      {(() => {
        const windFactor = (Number(windSpeedKmh) / 20) * 60;
        const heightFactor =
          canopyHeightCm > 35
            ? ((canopyHeightCm - 35) / 25) * 45
            : canopyHeightCm < 20
            ? 10
            : 0;
        let driftRiskPct = Math.round(Math.min(100, Math.max(0, windFactor + heightFactor)));
        const highDriftLockout = windSpeedKmh > 15 || canopyHeightCm > 45;
        if (highDriftLockout) {
          driftRiskPct = Math.max(driftRiskPct, 68);
        }

        const effectiveSpraying = isSpraying && !highDriftLockout;
        let pwmDuty = 0;
        if (effectiveSpraying) {
          if (windSpeedKmh >= 10) {
            pwmDuty = Math.round(95 - ((windSpeedKmh - 10) / 5) * 40); // 55%..95% dynamic throttle
          } else {
            pwmDuty = 85;
          }
        }

        const zones = nozzleGrid?.zones || {};
        const activeNozzlesList = [
          zones.left ? 'N1' : null,
          zones.center ? 'N2' : null,
          zones.right ? 'N3' : null,
        ].filter(Boolean);
        const activeNozzleCode =
          effectiveSpraying && activeNozzlesList.length > 0 ? activeNozzlesList.join('+') : 'N0';
        const durationMs = Math.round((result.spray_duration_sec || 0) * 1000);
        const espPacket = isNoPlant
          ? '$STANDBY,N0,PWM0,NONE,0ms,DRIFT0*CS'
          : effectiveSpraying
          ? `$SPRAY,${activeNozzleCode},PWM${pwmDuty},${result.tank_id || 'TANK_A'},${durationMs}ms,DRIFT${driftRiskPct}*CS`
          : `$STANDBY,N0,PWM0,NONE,0ms,DRIFT${driftRiskPct}*CS`;

        const handleCopyPacket = () => {
          if (navigator.clipboard) {
            navigator.clipboard.writeText(espPacket).catch(() => {});
          }
          setCopiedPacket(true);
          setTimeout(() => setCopiedPacket(false), 1800);
        };

        return (
          <div className="bg-slate-900/60 border border-slate-700 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-lg">🤖</span>
                <span className="text-xs font-bold uppercase tracking-wider text-white">
                  Live ESP32 Rover &amp; Solenoid Telemetry
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold text-emerald-400">
                  Saved vs Blanket (75 mL/scan): {totalSavedMl.toFixed(1)} mL
                </span>
                {onResetTanks && (
                  <button
                    type="button"
                    onClick={onResetTanks}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[11px] text-slate-300 transition"
                  >
                    Refill Tanks (100%)
                  </button>
                )}
              </div>
            </div>

            {/* HC-SR04 Ultrasonic + Wind Sensor Fusion Sliders */}
            <div className="bg-slate-800/70 border border-slate-700/60 rounded-lg p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                  <span>📡</span>
                  <span>Spray Drift &amp; Micro-Climate Sensor Fusion (HC-SR04 + Anemometer)</span>
                </span>
                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                  highDriftLockout
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                    : driftRiskPct > 35
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                }`}>
                  {highDriftLockout
                    ? `HIGH DRIFT RISK (${driftRiskPct}%) — LOCKOUT`
                    : `DRIFT RISK: ${driftRiskPct}%`}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <div className="flex justify-between text-slate-300 mb-1">
                    <span>Wind Speed</span>
                    <span className="font-mono font-bold text-cyan-300">{windSpeedKmh} km/h</span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="30"
                    step="0.5"
                    value={windSpeedKmh}
                    onChange={(e) => onWindChange && onWindChange(Number(e.target.value))}
                    className="w-full accent-cyan-500"
                  />
                  <span className="text-[10px] text-slate-400">
                    10–15 km/h: dynamic PWM throttle · &gt;15 km/h: Drift Lockout
                  </span>
                </div>

                <div>
                  <div className="flex justify-between text-slate-300 mb-1">
                    <span>Ultrasonic Canopy Height (HC-SR04)</span>
                    <span className="font-mono font-bold text-emerald-300">{canopyHeightCm} cm</span>
                  </div>
                  <input
                    type="range"
                    min="15"
                    max="60"
                    step="1"
                    value={canopyHeightCm}
                    onChange={(e) => onCanopyHeightChange && onCanopyHeightChange(Number(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                  <span className="text-[10px] text-slate-400">
                    Optimal: 25–35 cm · &gt;45 cm: Drift Lockout
                  </span>
                </div>
              </div>
            </div>

            {/* Dual-Tank 5000 mL Level Gauges */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                {
                  id: 'TANK_A',
                  title: 'Tank A (Fungicide)',
                  vol: tankLevels.TANK_A ?? 4400,
                  activeColor: 'border-cyan-500/70 bg-cyan-950/30 text-cyan-200',
                  barColor: 'bg-cyan-500',
                },
                {
                  id: 'TANK_B',
                  title: 'Tank B (Insecticide)',
                  vol: tankLevels.TANK_B ?? 4700,
                  activeColor: 'border-amber-500/70 bg-amber-950/30 text-amber-200',
                  barColor: 'bg-amber-500',
                },
              ].map((tank) => {
                const isActive = result.tank_id === tank.id && effectiveSpraying;
                const pct = Math.max(0, Math.min(100, (tank.vol / 5000) * 100));
                return (
                  <div
                    key={tank.id}
                    className={`rounded-lg p-3 border transition ${
                      isActive ? tank.activeColor : 'bg-slate-800/60 border-slate-700/50 text-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>{tank.title}</span>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        isActive ? 'bg-white/15 text-white' : 'bg-slate-700 text-slate-400'
                      }`}>
                        {isActive ? 'ACTIVE' : 'STANDBY'}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-[11px] font-mono text-slate-400">
                      <span>Remaining: {tank.vol.toFixed(0)} / 5000 mL</span>
                      <span>{pct.toFixed(0)}%</span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-900 rounded-full overflow-hidden mt-1">
                      <div className={`h-full ${tank.barColor}`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Hardware Metrics Strip */}
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="bg-slate-800/70 border border-slate-700/50 rounded-lg p-2.5">
                <span className="text-[10px] text-slate-400 uppercase block">Battery</span>
                <span className="font-mono font-bold text-emerald-400">12.4 V LiFePO4</span>
              </div>
              <div className="bg-slate-800/70 border border-slate-700/50 rounded-lg p-2.5">
                <span className="text-[10px] text-slate-400 uppercase block">Diaphragm Pump Flow</span>
                <span className={`font-mono font-bold ${effectiveSpraying ? 'text-cyan-400' : 'text-slate-400'}`}>
                  {effectiveSpraying ? '0.45 L/min' : '0.00 L/min'}
                </span>
              </div>
              <div className="bg-slate-800/70 border border-slate-700/50 rounded-lg p-2.5">
                <span className="text-[10px] text-slate-400 uppercase block">Solenoid PWM Duty</span>
                <span className={`font-mono font-bold ${effectiveSpraying ? 'text-rose-400' : 'text-slate-400'}`}>
                  {effectiveSpraying ? `${pwmDuty}% Active` : '0% Closed'}
                </span>
              </div>
            </div>

            {/* Live ESP32 Serial/MQTT Frame */}
            <div className="bg-black/75 border border-slate-700/70 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <span className="text-[10px] text-slate-400 uppercase tracking-wider block">
                  Live ESP32 Serial / MQTT Frame
                </span>
                <code className="text-xs font-mono text-emerald-400 break-all block">
                  {espPacket}
                </code>
              </div>
              <button
                type="button"
                onClick={handleCopyPacket}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-medium text-slate-200 transition shrink-0"
              >
                {copiedPacket ? '✓ Copied!' : '📋 Copy Packet'}
              </button>
            </div>
          </div>
        );
      })()}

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

      {/* Economic Cost Savings (₹) & Farmer Prescription Slip (Bottom of Scan Result) */}
      {!isNoPlant && !isUnsupported && (() => {
        const isInsecticide = result.tank_id === 'TANK_B';
        const blanketCostInr = isInsecticide ? 1600 : 1450;
        const zones = nozzleGrid?.zones || {};
        const activeCount = [zones.left, zones.center, zones.right].filter(Boolean).length || 1;
        const areaPct = Number(result.affected_area_pct || 0);

        const targetedCostInr = !isSpraying
          ? 0
          : Math.round(
              Math.min(480, Math.max(220, 220 + (areaPct / 100) * 260 * (0.5 + 0.5 * (activeCount / 3))))
            );
        const moneySavedInr = Math.max(0, blanketCostInr - targetedCostInr);
        const savingsPct = Math.round((moneySavedInr / blanketCostInr) * 100);

        const blanketChemAcreMl = 1500;
        const targetedChemAcreMl = !isSpraying
          ? 0
          : Math.round(blanketChemAcreMl * (targetedCostInr / blanketCostInr));
        const chemSavedAcreMl = blanketChemAcreMl - targetedChemAcreMl;

        const handlePrintPrescription = async () => {
          const cropEn = result.crop_label || result.crop || 'Crop';
          const cropMr =
            result.crop === 'sorghum' ? 'ज्वारी (Sorghum)' : result.crop === 'cotton' ? 'कापूस (Cotton)' : cropEn;
          const diseaseEn = result.disease_label || result.disease || 'Unknown';
          const chemicalEn = result.treatment?.chemical || 'No chemical spray required';
          const actionEn = result.treatment?.action_note || 'Continue routine field scouting.';
          const tankText =
            result.tank_id === 'TANK_B'
              ? 'Tank B (Insecticide / कीटकनाशक)'
              : result.tank_id === 'TANK_A'
              ? 'Tank A (Fungicide / बुरशीनाशक)'
              : 'None (फवारणी बंद)';

          const passId = `SB-${Date.now().toString(36).toUpperCase()}`;
          const isoDate = new Date().toISOString().split('T')[0];
          const qrPayload = `SPRAYBOT|ID:${passId}|CROP:${result.crop || 'unknown'}|DISEASE:${diseaseEn}|CHEM:${chemicalEn}|TANK:${result.tank_id || 'NONE'}|COST:₹${targetedCostInr}|DATE:${isoDate}`;
          let qrDataUrl = '';
          try {
            qrDataUrl = await QRCode.toDataURL(qrPayload, { width: 132, margin: 1 });
          } catch {
            qrDataUrl = '';
          }

          const win = window.open('', '_blank', 'width=760,height=880');
          if (!win) return;
          win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>SprayBot Farmer Prescription Slip - ${passId}</title>
  <style>
    body { font-family: Arial, sans-serif; padding: 28px; color: #0f172a; max-width: 720px; margin: auto; }
    .header { border-bottom: 2px solid #16a34a; padding-bottom: 12px; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: center; }
    .brand { font-size: 22px; font-weight: bold; color: #15803d; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px; }
    .card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 12px; background: #f8fafc; }
    .label { font-size: 11px; text-transform: uppercase; color: #475569; margin-bottom: 4px; }
    .val { font-size: 14px; font-weight: bold; }
    .box { border: 1px solid #16a34a; border-radius: 8px; padding: 12px 14px; background: #f0fdf4; margin-bottom: 14px; }
    .qr-row { display: flex; align-items: center; gap: 16px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; background: #ffffff; }
    .footer { font-size: 11px; color: #64748b; border-top: 1px dashed #cbd5e1; padding-top: 10px; margin-top: 16px; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="brand">🌱 SprayBot Precision Agriculture</div>
      <div style="font-size:12px;color:#475569;">शेतकरी औषध शिफारस पत्रक / Farmer Prescription Slip</div>
    </div>
    <div style="text-align:right;font-size:11px;color:#475569;">
      <div><strong>Pass ID:</strong> ${passId}</div>
      <div>${new Date().toLocaleString()}</div>
    </div>
  </div>

  <div class="grid">
    <div class="card"><div class="label">पीक / Crop</div><div class="val">${cropMr}</div></div>
    <div class="card"><div class="label">रोग / Disease</div><div class="val">${diseaseEn}</div></div>
    <div class="card"><div class="label">बाधित भाग / Infected Area</div><div class="val">${areaPct}% (${result.severity})</div></div>
    <div class="card"><div class="label">टँक निवड / Tank</div><div class="val">${tankText}</div></div>
    <div class="card"><div class="label">खर्च / Targeted Cost</div><div class="val">₹${targetedCostInr} / acre</div></div>
    <div class="card"><div class="label">बचत / Money Saved</div><div class="val" style="color:#15803d;">₹${moneySavedInr} / acre (${savingsPct}%)</div></div>
  </div>

  <div class="box">
    <div class="label">शिफारस केलेले औषध व प्रमाण / Active Chemical &amp; Dosage per Liter</div>
    <div class="val" style="margin-bottom:8px;">${chemicalEn}</div>
    <div class="label">शेतकऱ्यांसाठी सूचना / Farmer Action Guidance</div>
    <div style="font-size:13px;line-height:1.5;">${actionEn}</div>
  </div>

  <div class="qr-row">
    ${qrDataUrl ? `<img src="${qrDataUrl}" alt="Digital Spray Pass QR" style="width:110px;height:110px;" />` : ''}
    <div>
      <div class="label">Digital Spray Pass (Krishi Seva Kendra Verification)</div>
      <div class="val" style="font-size:13px;margin-bottom:4px;">Pass ID: ${passId}</div>
      <div style="font-size:11px;color:#475569;word-break:break-all;font-family:monospace;">${qrPayload}</div>
    </div>
  </div>

  <div class="footer">
    Generated by SprayBot Cloud ResNet-50 AI &amp; ESP32 Targeted Micro-Dosing System.
  </div>
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`);
          win.document.close();
        };

        printFnRef.current = handlePrintPrescription;

        return (
          <div className="bg-emerald-950/20 border border-emerald-700/50 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold uppercase tracking-wider text-white flex items-center gap-2">
                  <span>💰</span>
                  <span>Economic Cost Savings (₹) &amp; Farmer Prescription</span>
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Per-acre comparison: Traditional Blanket Spraying vs. SprayBot Targeted Micro-Dosing
                </p>
              </div>
              <button
                type="button"
                onClick={handlePrintPrescription}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow transition flex items-center gap-1.5"
              >
                <span>🖨️</span>
                <span>Print / Save Farmer Prescription (Marathi + English)</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="bg-slate-900/60 border border-slate-700/60 rounded-lg p-3">
                <span className="text-[11px] text-slate-400 block">Blanket Spray Cost</span>
                <span className="text-base font-bold text-slate-200 mt-1 block">
                  ₹{blanketCostInr.toLocaleString('en-IN')} / acre
                </span>
              </div>
              <div className="bg-slate-900/60 border border-slate-700/60 rounded-lg p-3">
                <span className="text-[11px] text-slate-400 block">SprayBot Targeted Cost</span>
                <span className="text-base font-bold text-cyan-400 mt-1 block">
                  ₹{targetedCostInr.toLocaleString('en-IN')} / acre
                </span>
              </div>
              <div className="bg-slate-900/60 border border-emerald-600/40 rounded-lg p-3">
                <span className="text-[11px] text-emerald-300 block">Total Money Saved</span>
                <span className="text-base font-bold text-emerald-400 mt-1 block">
                  ₹{moneySavedInr.toLocaleString('en-IN')} ({savingsPct}%)
                </span>
              </div>
              <div className="bg-slate-900/60 border border-emerald-600/40 rounded-lg p-3">
                <span className="text-[11px] text-emerald-300 block">Chemical Saved / Acre</span>
                <span className="text-base font-bold text-emerald-400 mt-1 block">
                  {chemSavedAcreMl.toLocaleString('en-IN')} mL
                </span>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
