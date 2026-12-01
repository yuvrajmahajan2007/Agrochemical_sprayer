/**
 * Shared Cloud API client for SprayBot frontend.
 * Always targets VITE_API_URL (or Render production API) with safe text-first JSON
 * parsing, 60s cold-start timeout, and 1 automatic retry on 502/503/504/network error.
 */

export const API_BASE =
  import.meta.env.VITE_API_URL || 'https://spraybot-api-ussf.onrender.com';

export async function apiFetch(path, options = {}, { onWakeup, timeoutMs = 60000 } = {}) {
  const url = `${API_BASE}${path}`;

  const doFetch = async () => {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), timeoutMs);
    const wakeTid = onWakeup ? setTimeout(() => onWakeup(), 3000) : null;
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(tid);
      if (wakeTid) clearTimeout(wakeTid);
    }
  };

  let res;
  try {
    res = await doFetch();
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      if (onWakeup) onWakeup();
      await new Promise((r) => setTimeout(r, 4000));
      res = await doFetch();
    }
  } catch (networkErr) {
    if (onWakeup) onWakeup();
    await new Promise((r) => setTimeout(r, 4000));
    res = await doFetch();
  }

  const raw = await res.text();
  let data = {};
  if (raw && raw.trim().length > 0) {
    try {
      data = JSON.parse(raw);
    } catch {
      if (!res.ok) {
        throw new Error(`Server error (${res.status}): ${raw.slice(0, 120)}`);
      }
      throw new Error('Invalid JSON response from server.');
    }
  } else if (!res.ok) {
    throw new Error(`Request failed (${res.status}). Cloud server may be waking up—please try again.`);
  } else {
    throw new Error('Empty response from server—please try again.');
  }

  if (!res.ok) {
    throw new Error(data.error || data.detail || data.message || `Request failed (${res.status})`);
  }

  return data;
}
