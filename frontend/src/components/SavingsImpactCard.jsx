import { useMemo, useState } from 'react';
import {
  DEFAULT_BASELINE_ML,
  DEFAULT_COST_PER_ML,
  calculateSavings,
  getStoredSavingsConfig,
  setStoredSavingsConfig,
} from '../utils/savingsCalculator.js';

export default function SavingsImpactCard({ scans = [] }) {
  const [config, setConfig] = useState(() => getStoredSavingsConfig());
  const [showSettings, setShowSettings] = useState(false);

  const metrics = useMemo(() => calculateSavings(scans, config), [scans, config]);

  const updateConfig = (patch) => {
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      setStoredSavingsConfig(next);
      return next;
    });
  };

  const resetDefaults = () => {
    const next = {
      baselineDoseMlPerScan: DEFAULT_BASELINE_ML,
      chemicalCostPerMl: DEFAULT_COST_PER_ML,
    };
    setConfig(next);
    setStoredSavingsConfig(next);
  };

  const targetedBarPct =
    metrics.baselineTotalMl > 0
      ? Math.min(100, (metrics.actualTotalMl / metrics.baselineTotalMl) * 100)
      : 0;

  return (
    <div className="bg-slate-800/90 backdrop-blur border border-slate-700 rounded-2xl p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <span>💰</span>
            <span>Impact &amp; Chemical Savings</span>
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Live comparison across {metrics.totalScans} valid plant{' '}
            {metrics.totalScans === 1 ? 'scan' : 'scans'} vs. traditional blanket spraying
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowSettings((prev) => !prev)}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition flex items-center gap-1.5 ${
            showSettings
              ? 'bg-emerald-600/20 border-emerald-500/40 text-emerald-300'
              : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'
          }`}
        >
          <span>⚙️</span>
          <span>Adjust Rate</span>
        </button>
      </div>

      {/* Configurable Settings Drawer */}
      {showSettings && (
        <div className="bg-slate-900/90 border border-slate-700 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              Baseline Spray (mL / zone)
            </label>
            <input
              type="number"
              min="1"
              max="500"
              step="1"
              value={config.baselineDoseMlPerScan}
              onChange={(e) => {
                const v = Math.max(1, Number(e.target.value) || DEFAULT_BASELINE_ML);
                updateConfig({ baselineDoseMlPerScan: v });
              }}
              className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-sm text-white font-mono focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              Estimated Chemical Rate (₹ / mL)
            </label>
            <input
              type="number"
              min="0"
              max="100"
              step="0.05"
              value={config.chemicalCostPerMl}
              onChange={(e) => {
                const v = Math.max(0, Number(e.target.value));
                updateConfig({
                  chemicalCostPerMl: Number.isNaN(v) ? DEFAULT_COST_PER_ML : v,
                });
              }}
              className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-sm text-white font-mono focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <button
              type="button"
              onClick={resetDefaults}
              className="w-full px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-semibold text-slate-300 transition"
            >
              Reset Defaults (45 mL · ₹0.80/mL)
            </button>
          </div>
        </div>
      )}

      {/* Headline + Secondary Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="sm:col-span-1 bg-gradient-to-br from-emerald-500/20 to-emerald-900/20 border border-emerald-500/40 rounded-xl p-4 flex flex-col justify-center">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
            Chemical Saved
          </span>
          <span className="text-3xl font-extrabold text-white mt-1 font-mono">
            {metrics.totalScans > 0 ? `~${Math.round(metrics.savedPct)}%` : '0%'}
          </span>
          <span className="text-[11px] text-emerald-300/80 mt-0.5">
            {metrics.savedPct.toFixed(1)}% reduction
          </span>
        </div>

        <div className="bg-slate-900/70 border border-slate-700/70 rounded-xl p-4 flex flex-col justify-center">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Total mL Saved
          </span>
          <span className="text-2xl font-bold text-emerald-400 mt-1 font-mono">
            {metrics.savedMl.toFixed(1)} mL
          </span>
          <span className="text-[11px] text-slate-500 mt-0.5">
            {metrics.actualTotalMl.toFixed(1)} / {metrics.baselineTotalMl.toFixed(1)} mL used
          </span>
        </div>

        <div className="bg-slate-900/70 border border-slate-700/70 rounded-xl p-4 flex flex-col justify-center">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Estimated ₹ Saved
          </span>
          <span className="text-2xl font-bold text-amber-300 mt-1 font-mono">
            ₹{metrics.estimatedCostSavedInr.toFixed(1)}
          </span>
          <span className="text-[11px] text-slate-500 mt-0.5">
            @ ₹{Number(config.chemicalCostPerMl).toFixed(2)}/mL est.
          </span>
        </div>

        <div className="bg-slate-900/70 border border-slate-700/70 rounded-xl p-4 flex flex-col justify-center space-y-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Tank Usage Split
          </span>
          <div className="flex items-center justify-between text-xs font-mono">
            <span className="text-sky-300">Tank A (Fung.)</span>
            <span className="text-white font-semibold">{metrics.tankBreakdown.TANK_A.toFixed(1)} mL</span>
          </div>
          <div className="flex items-center justify-between text-xs font-mono">
            <span className="text-purple-300">Tank B (Insect.)</span>
            <span className="text-white font-semibold">{metrics.tankBreakdown.TANK_B.toFixed(1)} mL</span>
          </div>
        </div>
      </div>

      {/* Horizontal Comparison Bar */}
      <div className="space-y-2.5 bg-slate-900/60 border border-slate-700/60 rounded-xl p-4">
        <div>
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="font-semibold text-slate-300">Traditional Blanket Spray</span>
            <span className="font-mono text-rose-300">
              {metrics.baselineTotalMl.toFixed(1)} mL (100%)
            </span>
          </div>
          <div className="w-full h-3 rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-rose-500/80 rounded-full transition-all duration-500"
              style={{ width: metrics.totalScans > 0 ? '100%' : '0%' }}
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="font-semibold text-slate-300">SprayBot Targeted Micro-Dose</span>
            <span className="font-mono text-emerald-300">
              {metrics.actualTotalMl.toFixed(1)} mL ({targetedBarPct.toFixed(1)}%)
            </span>
          </div>
          <div className="w-full h-3 rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-emerald-500 rounded-full transition-all duration-500"
              style={{ width: `${targetedBarPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Disclaimer */}
      <p className="text-[11px] text-slate-500 italic">
        Estimated using configurable blanket-spray baseline ({config.baselineDoseMlPerScan} mL/zone) and chemical rate (₹{Number(config.chemicalCostPerMl).toFixed(2)}/mL).
      </p>
    </div>
  );
}
