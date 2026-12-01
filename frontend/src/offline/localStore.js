/**
 * 100% Offline LocalStorage persistence for Auth, Dashboard KPIs, and Scan History.
 */

const USERS_KEY = 'spraybot_local_users';
const SCANS_KEY = 'spraybot_local_history';

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function registerLocal({ username, email, full_name, password }) {
  const cleanUser = (username || '').trim();
  if (!cleanUser || !password) throw new Error('Username and password are required.');
  if (password.length < 6) throw new Error('Password must be at least 6 characters long.');

  const users = readJson(USERS_KEY, []);
  if (users.some((u) => u.username.toLowerCase() === cleanUser.toLowerCase())) {
    throw new Error(`Username '${cleanUser}' already exists locally.`);
  }

  const user = {
    id: Date.now(),
    username: cleanUser,
    email: (email || '').trim(),
    full_name: (full_name || '').trim() || cleanUser,
    password, // stored locally on-device for offline login verification
    created_at: new Date().toISOString(),
  };

  users.push(user);
  localStorage.setItem(USERS_KEY, JSON.stringify(users));

  const publicUser = { id: user.id, username: user.username, email: user.email, full_name: user.full_name };
  return { user: publicUser, token: `offline-${user.id}` };
}

export function loginLocal({ username, password }) {
  const cleanUser = (username || '').trim();
  if (!cleanUser || !password) throw new Error('Username and password are required.');

  const users = readJson(USERS_KEY, []);
  const found = users.find((u) => u.username.toLowerCase() === cleanUser.toLowerCase());
  if (!found || found.password !== password) {
    throw new Error('Invalid username or password.');
  }

  const publicUser = { id: found.id, username: found.username, email: found.email, full_name: found.full_name };
  return { user: publicUser, token: `offline-${found.id}` };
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
