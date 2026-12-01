/**
 * Shared API client for SprayBot frontend.
 * Always targets VITE_API_URL (or Render production API) with safe text-first JSON
 * parsing and 3-attempt exponential backoff for Render free-tier cold starts.
 */

export const API_BASE =
  import.meta.env.VITE_API_URL || 'https://spraybot-api-ussf.onrender.com';

const RETRY_DELAYS_MS = [5000, 12000, 20000];

export async function apiFetch(path, options = {}, { onWakeup } = {}) {
  const url = `${API_BASE}${path}`;
  let res;
  let lastError;

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      res = await fetch(url, options);
      if (res.status === 502 || res.status === 503 || res.status === 504) {
        if (attempt < RETRY_DELAYS_MS.length) {
          if (onWakeup) onWakeup(attempt + 1, RETRY_DELAYS_MS[attempt]);
          await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
          continue;
        }
      }
      lastError = null;
      break;
    } catch (networkErr) {
      lastError = networkErr;
      if (attempt < RETRY_DELAYS_MS.length) {
        if (onWakeup) onWakeup(attempt + 1, RETRY_DELAYS_MS[attempt]);
        await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
        continue;
      }
      throw networkErr;
    }
  }

  if (!res && lastError) {
    throw lastError;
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
    throw new Error(`Request failed (${res.status}). Server may be waking up—please try again.`);
  } else {
    throw new Error('Empty response from server—please try again.');
  }

  if (!res.ok) {
    throw new Error(data.error || data.detail || data.message || `Request failed (${res.status})`);
  }

  return data;
}
