import React, { useState, useEffect } from 'react';
import { useI18n } from '../i18n/index.jsx';

export default function Dashboard({ user, onStartScan }) {
  const { t } = useI18n();
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchAnalytics();
  }, []);

  const fetchAnalytics = async () => {
    try {
      const token = localStorage.getItem('spraybot_token');
      const res = await fetch('/api/analytics', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setAnalytics(data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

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
    </div>
  );
}
