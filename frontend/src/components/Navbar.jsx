import React, { useState, useEffect } from 'react';
import { useI18n } from '../i18n/index.jsx';

export default function Navbar({ user, onLogout, currentTab, setCurrentTab }) {
  const { lang, setLang, t } = useI18n();
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onUp = () => setIsOnline(true);
    const onDown = () => setIsOnline(false);
    window.addEventListener('online', onUp);
    window.addEventListener('offline', onDown);
    return () => {
      window.removeEventListener('online', onUp);
      window.removeEventListener('offline', onDown);
    };
  }, []);

  return (
    <nav className="bg-slate-800/90 backdrop-blur border-b border-slate-700 sticky top-0 z-50 px-6 py-3">
      <div className="max-w-7xl mx-auto flex items-center justify-between">
        <div className="flex items-center gap-3 cursor-pointer" onClick={() => setCurrentTab('dashboard')}>
          <div className="w-9 h-9 rounded-lg bg-green-500/20 border border-green-500/40 flex items-center justify-center text-green-400 font-bold text-xl">
            🌱
          </div>
          <div>
            <span className="text-xl font-bold tracking-tight text-white">{t('brand')}</span>
            <span className={`hidden sm:inline-block ml-2 text-xs font-semibold px-2.5 py-0.5 rounded-full border ${
              isOnline
                ? 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30'
                : 'text-amber-300 bg-amber-500/15 border-amber-500/30'
            }`}>
              {isOnline ? '🟢 Cloud ResNet-50 AI Online' : '🟠 Offline Edge Fallback Mode'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-4">
          {user && (
            <div className="flex items-center gap-2">
              <button
                onClick={() => setCurrentTab('dashboard')}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${
                  currentTab === 'dashboard' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {t('nav.dashboard')}
              </button>
              <button
                onClick={() => setCurrentTab('scan')}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${
                  currentTab === 'scan' ? 'bg-green-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {t('nav.scan')}
              </button>
              <button
                onClick={() => setCurrentTab('history')}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${
                  currentTab === 'history' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {t('nav.history')}
              </button>
            </div>
          )}

          {/* Multilingual Selector */}
          <select
            value={lang}
            onChange={(e) => setLang(e.target.value)}
            className="bg-slate-700 border border-slate-600 text-slate-200 text-xs rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-green-500"
          >
            <option value="en">English</option>
            <option value="hi">हिंदी (Hindi)</option>
            <option value="mr">मराठी (Marathi)</option>
          </select>

          {user ? (
            <div className="flex items-center gap-3 pl-2 border-l border-slate-700">
              <span className="text-xs text-slate-400 hidden md:inline">
                👤 {user.username}
              </span>
              <button
                onClick={onLogout}
                className="text-xs px-2.5 py-1 rounded bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 border border-rose-500/30 transition"
              >
                {t('nav.logout')}
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                onClick={() => setCurrentTab('login')}
                className="text-xs px-3 py-1.5 rounded bg-slate-700 text-slate-200 hover:bg-slate-600 transition"
              >
                {t('nav.login')}
              </button>
              <button
                onClick={() => setCurrentTab('register')}
                className="text-xs px-3 py-1.5 rounded bg-green-600 text-white hover:bg-green-500 transition font-medium"
              >
                {t('nav.register')}
              </button>
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}
