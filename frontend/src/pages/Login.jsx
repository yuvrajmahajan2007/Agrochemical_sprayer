import React, { useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { apiFetch } from '../api.js';

export default function Login({ onLoginSuccess, switchToRegister }) {
  const { t } = useI18n();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setStatusMsg('');
    setLoading(true);

    try {
      const data = await apiFetch(
        '/api/login',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: username.trim().toLowerCase(), password }),
        },
        { onWakeup: () => setStatusMsg('Waking up cloud server...') }
      );

      localStorage.setItem('spraybot_token', data.token || data.access_token || '');
      localStorage.setItem('spraybot_user', JSON.stringify(data.user));
      onLoginSuccess(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setStatusMsg('');
    }
  };

  return (
    <div className="max-w-md mx-auto mt-12 bg-slate-800 border border-slate-700 p-8 rounded-2xl shadow-2xl">
      <div className="text-center mb-6">
        <div className="w-12 h-12 bg-green-500/20 border border-green-500/40 rounded-xl flex items-center justify-center mx-auto text-2xl mb-3">
          🌱
        </div>
        <h2 className="text-2xl font-bold text-white">{t('nav.login')}</h2>
        <p className="text-xs text-slate-400 mt-1">{t('tagline')}</p>
      </div>

      {error && (
        <div className="bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs p-3 rounded-lg mb-4">
          {error}
        </div>
      )}

      {statusMsg && !error && (
        <div className="bg-sky-500/10 border border-sky-500/30 text-sky-300 text-xs p-3 rounded-lg mb-4">
          ⏳ {statusMsg}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1">Username</label>
          <input
            type="text"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3.5 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-green-500"
            placeholder="farmer1"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1">Password</label>
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3.5 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-green-500"
            placeholder="••••••••"
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full bg-green-600 hover:bg-green-500 text-white font-medium py-2.5 rounded-lg text-sm transition disabled:opacity-50 mt-2"
        >
          {loading ? (statusMsg || 'Authenticating...') : t('nav.login')}
        </button>
      </form>

      <div className="text-center mt-6 text-xs text-slate-400">
        Don't have an account?{' '}
        <button onClick={switchToRegister} className="text-green-400 hover:underline font-medium">
          {t('nav.register')}
        </button>
      </div>
    </div>
  );
}
