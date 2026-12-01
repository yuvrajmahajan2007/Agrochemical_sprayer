/**
 * Offline-First LocalStorage persistence for Auth, Dashboard KPIs, and Scan History,
 * with optional 4s cloud sync when online so accounts work across browsers.
 */

import { API_BASE } from '../api.js';

const USERS_KEY = 'spraybot_local_users';
const SCANS_KEY = 'spraybot_local_history';

const SEEDED_USERS = [
  {
    id: 1001,
    username: 'yuvraj',
    email: 'yuvrajmahajan926@gmail.com',
    full_name: 'Yuvraj Mahajan',
    password: 'spraybot123',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 1002,
    username: 'farmer',
    email: 'farmer@spraybot.local',
    full_name: 'Field Operator',
    password: 'farmer123',
    created_at: '2026-01-01T00:00:00.000Z',
  },
];

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function ensureSeededUsers() {
  const users = readJson(USERS_KEY, []);
  let changed = false;
  for (const seed of SEEDED_USERS) {
    if (!users.some((u) => u.username.toLowerCase() === seed.username.toLowerCase())) {
      users.push(seed);
      changed = true;
    }
  }
  if (changed) {
    localStorage.setItem(USERS_KEY, JSON.stringify(users));
  }
  return users;
}

function upsertLocalUser({ id, username, email, full_name, password }) {
  const users = ensureSeededUsers();
  const idx = users.findIndex((u) => u.username.toLowerCase() === username.toLowerCase());
  const record = {
    id: id || Date.now(),
    username,
    email: email || '',
    full_name: full_name || username,
    password,
    created_at: new Date().toISOString(),
  };
  if (idx >= 0) {
    users[idx] = { ...users[idx], ...record };
  } else {
    users.push(record);
  }
  localStorage.setItem(USERS_KEY, JSON.stringify(users));
  return record;
}

export function registerLocal({ username, email, full_name, password }) {
  const cleanUser = (username || '').trim();
  if (!cleanUser || !password) throw new Error('Username and password are required.');
  if (password.length < 6) throw new Error('Password must be at least 6 characters long.');

  const users = ensureSeededUsers();
  if (users.some((u) => u.username.toLowerCase() === cleanUser.toLowerCase())) {
    throw new Error(`Username '${cleanUser}' already exists locally.`);
  }

  const user = upsertLocalUser({
    id: Date.now(),
    username: cleanUser,
    email: (email || '').trim(),
    full_name: (full_name || '').trim() || cleanUser,
    password,
  });

  const publicUser = { id: user.id, username: user.username, email: user.email, full_name: user.full_name };
  return { user: publicUser, token: `offline-${user.id}` };
}

export function loginLocal({ username, password }) {
  const cleanUser = (username || '').trim();
  if (!cleanUser || !password) throw new Error('Username and password are required.');

  const users = ensureSeededUsers();
  const found = users.find((u) => u.username.toLowerCase() === cleanUser.toLowerCase());
  if (!found || found.password !== password) {
    throw new Error('Invalid username or password.');
  }

  const publicUser = { id: found.id, username: found.username, email: found.email, full_name: found.full_name };
  return { user: publicUser, token: `offline-${found.id}` };
}

async function fetchWithTimeout(url, options, timeoutMs = 4000) {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(tid);
  }
}

export async function registerHybrid({ username, email, full_name, password }) {
  const cleanUser = (username || '').trim();
  if (!cleanUser || !password) throw new Error('Username and password are required.');
  if (password.length < 6) throw new Error('Password must be at least 6 characters long.');

  if (typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const res = await fetchWithTimeout(
        `${API_BASE}/api/register`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: cleanUser, email, full_name, password }),
        },
        4000
      );
      const raw = await res.text();
      const data = raw ? JSON.parse(raw) : {};
      if (res.ok && data.user) {
        upsertLocalUser({
          id: data.user.id,
          username: data.user.username,
          email: email || '',
          full_name: data.user.full_name || full_name || cleanUser,
          password,
        });
        return { user: data.user, token: data.token || data.access_token || `cloud-${data.user.id}` };
      }
      if (res.status === 400 || res.status === 409) {
        throw new Error(data.error || 'Registration failed.');
      }
    } catch (err) {
      if (err.message && (err.message.includes('already exists') || err.message.includes('at least 6'))) {
        throw err;
      }
      // Network timeout / sleeping Render server: fall back seamlessly to local registration
    }
  }

  return registerLocal({ username: cleanUser, email, full_name, password });
}

export async function loginHybrid({ username, password }) {
  const cleanUser = (username || '').trim();
  if (!cleanUser || !password) throw new Error('Username and password are required.');

  if (typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const res = await fetchWithTimeout(
        `${API_BASE}/api/login`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: cleanUser, password }),
        },
        4000
      );
      const raw = await res.text();
      const data = raw ? JSON.parse(raw) : {};
      if (res.ok && data.user) {
        upsertLocalUser({
          id: data.user.id,
          username: data.user.username,
          full_name: data.user.full_name || cleanUser,
          password,
        });
        return { user: data.user, token: data.token || data.access_token || `cloud-${data.user.id}` };
      }
    } catch {
      // Network timeout / sleeping Render server: fall back seamlessly to local login
    }
  }

  return loginLocal({ username: cleanUser, password });
}

export function recordScanLocal(result) {
  const list = readJson(SCANS_KEY, []);
  const entry = {
    id: list.length > 0 ? list[0].id + 1 : 1,
    timestamp: new Date().toLocaleString(),
    crop: result.crop_label || result.crop || 'Unknown',
    disease: result.disease_label || result.disease || 'Unknown',
    affected_area_pct: Number(result.affected_area_pct || 0),
    severity: result.severity || 'N/A',
    spray_decision: result.spray_decision || 'OFF',
    spray_volume_ml: Number(result.spray_volume_ml || 0),
    tank_id: result.tank_id || 'NONE',
  };
  const next = [entry, ...list].slice(0, 100);
  localStorage.setItem(SCANS_KEY, JSON.stringify(next));
  return entry;
}

export function getHistoryLocal() {
  return readJson(SCANS_KEY, []);
}

export function getAnalyticsLocal() {
  const list = readJson(SCANS_KEY, []);
  const totalScans = list.length;
  const diseasedScans = list.filter((s) => s.spray_decision === 'ON').length;
  const totalUsed = list.reduce((acc, s) => acc + Number(s.spray_volume_ml || 0), 0);
  const blanketBaseline = totalScans * 75.0;
  const saved = Math.max(0, blanketBaseline - totalUsed);
  const savingsPct = blanketBaseline > 0 ? Number(((saved / blanketBaseline) * 100).toFixed(1)) : 0;

  return {
    total_scans: totalScans,
    diseased_scans: diseasedScans,
    healthy_scans: totalScans - diseasedScans,
    total_spray_volume_ml: Number(totalUsed.toFixed(1)),
    blanket_spray_volume_ml: Number(blanketBaseline.toFixed(1)),
    chemical_saved_ml: Number(saved.toFixed(1)),
    chemical_savings_percentage: savingsPct,
  };
}
