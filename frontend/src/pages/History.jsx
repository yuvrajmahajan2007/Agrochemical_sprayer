import React, { useState, useEffect } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { apiFetch } from '../api.js';

export default function History() {
  const { t } = useI18n();
  const [history, setHistory] = useState([]);

  useEffect(() => {
    const token = localStorage.getItem('spraybot_token');
    if (!token) return;
    apiFetch('/api/history', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((data) => setHistory(data.history || []))
      .catch((err) => console.error('History load failed:', err));
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-white">{t('nav.history')}</h2>
          <p className="text-sm text-slate-400 mt-1">Audit log of all processed field scans and actuator decisions</p>
        </div>
        {history.length >= 2 &&
          Number(history[0].affected_area_pct || 0) > 15 &&
          Number(history[1].affected_area_pct || 0) > 15 &&
          Number(history[0].affected_area_pct || 0) > Number(history[1].affected_area_pct || 0) && (
            <span className="px-3 py-1.5 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-300 text-xs font-bold">
              🚨 Outbreak Trend: Rising Severity (&gt;15%)
            </span>
          )}
      </div>

      <div className="bg-slate-800 border border-slate-700 rounded-2xl overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-300">
            <thead className="bg-slate-900/80 text-xs uppercase text-slate-400 border-b border-slate-700">
              <tr>
                <th className="px-6 py-4">ID</th>
                <th className="px-6 py-4">Timestamp</th>
                <th className="px-6 py-4">Crop</th>
                <th className="px-6 py-4">Disease</th>
                <th className="px-6 py-4">Affected Area</th>
                <th className="px-6 py-4">Severity</th>
                <th className="px-6 py-4">Actuator</th>
                <th className="px-6 py-4">Volume (mL)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-700/60">
              {history.length > 0 ? (
                history.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-750 transition">
                    <td className="px-6 py-4 font-mono text-xs text-slate-400">#{row.id}</td>
                    <td className="px-6 py-4 text-xs text-slate-400">{row.timestamp}</td>
                    <td className="px-6 py-4 font-medium text-white">{row.crop}</td>
                    <td className="px-6 py-4 text-rose-300 font-medium">{row.disease}</td>
                    <td className="px-6 py-4">{row.affected_area_pct}%</td>
                    <td className="px-6 py-4">
                      <span className={`px-2 py-0.5 rounded text-xs font-semibold ${
                        row.severity === 'HEALTHY' ? 'bg-green-500/10 text-green-400' : 'bg-rose-500/10 text-rose-400'
                      }`}>
                        {row.severity}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <span className={`px-2 py-0.5 rounded text-xs font-bold ${
                        row.spray_decision === 'ON' ? 'bg-rose-500/20 text-rose-400' : 'bg-slate-700 text-slate-400'
                      }`}>
                        {row.spray_decision}
                      </span>
                    </td>
                    <td className="px-6 py-4 font-mono text-xs">{row.spray_volume_ml} mL</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="8" className="px-6 py-12 text-center text-slate-500">
                    No scan history records found. Run a scan from the Precision Scan tab.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
