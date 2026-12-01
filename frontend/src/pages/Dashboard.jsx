import React, { useState, useEffect } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { apiFetch } from '../api.js';

export default function Dashboard({ user, onStartScan }) {
  const { t } = useI18n();
  const [analytics, setAnalytics] = useState(null);
  const [history, setHistory] = useState([]);

  useEffect(() => {
    const token = localStorage.getItem('spraybot_token');
    if (!token) return;
    apiFetch('/api/analytics', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((data) => setAnalytics(data))
      .catch((err) => console.error('Analytics load failed:', err));

    apiFetch('/api/history', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((data) => setHistory(data.history || []))
      .catch((err) => console.error('History load failed:', err));
  }, []);

  return (
    <div className="space-y-8">
      {/* Welcome Banner */}
      <div className="bg-gradient-to-r from-green-900/40 via-slate-800 to-slate-800 border border-green-500/20 rounded-3xl p-8 relative overflow-hidden">
        <div className="max-w-2xl relative z-10">
          <span className="text-xs font-semibold uppercase tracking-wider text-green-400 bg-green-500/10 px-3 py-1 rounded-full border border-green-500/20">
            Precision Ag System Active
          </span>
          <h1 className="text-3xl font-extrabold text-white mt-4">
            Welcome back, {user?.full_name || user?.username}!
          </h1>
          <p className="text-slate-300 text-sm mt-2">
            SprayBot is ready for autonomous targeted spraying across Cotton, Sorghum, Pearl Millet, Wheat, and Soybean.
          </p>
          <div className="mt-6 flex items-center gap-4">
            <button
              onClick={onStartScan}
              className="bg-green-600 hover:bg-green-500 text-white font-semibold px-6 py-2.5 rounded-xl shadow-lg shadow-green-600/30 transition text-sm flex items-center gap-2"
            >
              <span>📷</span> {t('dashboard.quick_scan_btn')}
            </button>
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        <div className="bg-slate-800 border border-slate-700/80 p-6 rounded-2xl">
          <div className="text-slate-400 text-xs font-medium uppercase tracking-wider">
            {t('dashboard.total_scans')}
          </div>
          <div className="text-3xl font-bold text-white mt-2">
            {analytics?.total_scans ?? 0}
          </div>
          <span className="text-xs text-slate-500 mt-1 block">Real-time inspections</span>
        </div>

        <div className="bg-slate-800 border border-slate-700/80 p-6 rounded-2xl">
          <div className="text-slate-400 text-xs font-medium uppercase tracking-wider">
            {t('dashboard.diseases_detected')}
          </div>
          <div className="text-3xl font-bold text-rose-400 mt-2">
            {analytics?.diseased_scans ?? 0}
          </div>
          <span className="text-xs text-slate-500 mt-1 block">Infections isolated</span>
        </div>

        <div className="bg-slate-800 border border-slate-700/80 p-6 rounded-2xl">
          <div className="text-slate-400 text-xs font-medium uppercase tracking-wider">
            {t('dashboard.chemical_saved')}
          </div>
          <div className="text-3xl font-bold text-green-400 mt-2">
            {analytics?.chemical_savings_percentage ?? 0}%
          </div>
          <span className="text-xs text-green-500/80 mt-1 block">
            {analytics?.chemical_saved_ml ?? 0} mL pesticide saved
          </span>
        </div>

        <div className="bg-slate-800 border border-slate-700/80 p-6 rounded-2xl">
          <div className="text-slate-400 text-xs font-medium uppercase tracking-wider">
            Target Chemical Used
          </div>
          <div className="text-3xl font-bold text-sky-400 mt-2">
            {analytics?.total_spray_volume_ml ?? 0} mL
          </div>
          <span className="text-xs text-slate-500 mt-1 block">Single-nozzle micro-dosage</span>
        </div>
      </div>

      {/* 7-Day Outbreak & Re-Spray Alert Tracker */}
      {(() => {
        const recent = history.slice(0, 6);
        const now = Date.now();
        const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
        const latestDiseased = recent.find(
          (row) => row.spray_decision === 'ON' || (row.severity && row.severity !== 'HEALTHY')
        );

        let reinspectBanner = null;
        if (latestDiseased) {
          const ts = Date.parse(latestDiseased.timestamp) || now;
          const elapsedMs = Math.max(0, now - ts);
          if (elapsedMs <= sevenDaysMs) {
            const daysLeft = Math.max(1, Math.ceil((sevenDaysMs - elapsedMs) / (24 * 60 * 60 * 1000)));
            reinspectBanner = `Re-inspect ${latestDiseased.crop || 'Cotton'} plot in ${daysLeft} day${daysLeft > 1 ? 's' : ''} to verify recovery.`;
          }
        }

        // Check if 2+ consecutive recent scans show rising infection severity (>15%)
        let outbreakAlert = false;
        for (let i = 0; i < recent.length - 1; i++) {
          const newer = Number(recent[i].affected_area_pct || 0);
          const older = Number(recent[i + 1].affected_area_pct || 0);
          if (newer > 15 && older > 15 && newer > older) {
            outbreakAlert = true;
            break;
          }
        }

        return (
          <div className="bg-slate-800 border border-slate-700/80 rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <span>📈</span>
                  <span>Field Health &amp; 7-Day Follow-Up Tracker</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Severity progression across recent Neon PostgreSQL scans
                </p>
              </div>
              {reinspectBanner && (
                <span className="px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-semibold">
                  ⏱️ {reinspectBanner}
                </span>
              )}
            </div>

            {outbreakAlert && (
              <div className="bg-rose-950/50 border border-rose-500/60 text-rose-200 p-4 rounded-xl text-xs flex items-center gap-3">
                <span className="text-xl">🚨</span>
                <div>
                  <p className="font-bold text-rose-300 uppercase tracking-wider">
                    Outbreak Warning: Rising Infection Severity (&gt;15%)
                  </p>
                  <p className="text-rose-200/80 mt-0.5">
                    2+ consecutive scans show escalating leaf infection. Schedule immediate targeted re-spray.
                  </p>
                </div>
              </div>
            )}

            {recent.length === 0 ? (
              <p className="text-xs text-slate-500">
                No scan history yet. Run your first Precision Scan to track 7-day field recovery.
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5">
                {recent.map((row) => {
                  const area = Number(row.affected_area_pct || 0);
                  const isHigh = area > 15;
                  return (
                    <div
                      key={row.id}
                      className={`p-3 rounded-xl border text-xs ${
                        isHigh
                          ? 'bg-rose-950/25 border-rose-700/50'
                          : area > 0
                          ? 'bg-amber-950/20 border-amber-700/40'
                          : 'bg-emerald-950/20 border-emerald-700/40'
                      }`}
                    >
                      <div className="font-semibold text-white truncate">{row.crop}</div>
                      <div className="text-[11px] text-slate-400 truncate">{row.disease}</div>
                      <div className={`text-sm font-bold mt-1 ${
                        isHigh ? 'text-rose-400' : area > 0 ? 'text-amber-300' : 'text-emerald-400'
                      }`}>
                        {area}%
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5">{row.severity}</div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}
