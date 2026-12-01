import React, { useState, useEffect } from 'react';
import { I18nProvider } from './i18n/index.jsx';
import Navbar from './components/Navbar.jsx';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';
import Dashboard from './pages/Dashboard.jsx';
import ScanPage from './pages/ScanPage.jsx';
import History from './pages/History.jsx';
import { API_BASE } from './api.js';

function MainApp() {
  const [user, setUser] = useState(null);
  const [currentTab, setCurrentTab] = useState('dashboard');

  useEffect(() => {
    const savedUser = localStorage.getItem('spraybot_user');
    const token = localStorage.getItem('spraybot_token');
    if (savedUser && token) {
      try {
        setUser(JSON.parse(savedUser));
      } catch (e) {
        localStorage.removeItem('spraybot_user');
      }
    }
  }, []);

  const handleLogout = () => {
    const token = localStorage.getItem('spraybot_token');
    if (token) {
      fetch(`${API_BASE}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      }).catch(console.error);
    }
    localStorage.removeItem('spraybot_token');
    localStorage.removeItem('spraybot_user');
    setUser(null);
    setCurrentTab('login');
  };

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 flex flex-col">
      <Navbar
        user={user}
        onLogout={handleLogout}
        currentTab={currentTab}
        setCurrentTab={setCurrentTab}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto p-6 md:p-8">
        {!user && currentTab === 'login' && (
          <Login
            onLoginSuccess={(u) => {
              setUser(u);
              setCurrentTab('dashboard');
            }}
            switchToRegister={() => setCurrentTab('register')}
          />
        )}

        {!user && currentTab === 'register' && (
          <Register
            onRegisterSuccess={(u) => {
              setUser(u);
              setCurrentTab('dashboard');
            }}
            switchToLogin={() => setCurrentTab('login')}
          />
        )}

        {/* Default to scan if guest wants to try demo */}
        {!user && currentTab !== 'login' && currentTab !== 'register' && (
          <ScanPage />
        )}

        {user && currentTab === 'dashboard' && (
          <Dashboard user={user} onStartScan={() => setCurrentTab('scan')} />
        )}

        {user && currentTab === 'scan' && <ScanPage />}

        {user && currentTab === 'history' && <History />}
      </main>

      <footer className="border-t border-slate-800 text-center py-4 text-xs text-slate-500">
        SprayBot Autonomous Agricultural Robotic System • Precision Agritech 2026
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <MainApp />
    </I18nProvider>
  );
}
