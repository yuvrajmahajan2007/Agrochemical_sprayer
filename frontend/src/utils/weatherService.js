export const DEFAULT_WEATHER_COORDS = {
  lat: 18.677,
  lng: 73.893,
};

/**
 * Fetch live weather & 24-hour precipitation probability from Open-Meteo (free, no API key).
 * Defaults to Alandi/Pune (18.677, 73.893) when GPS coordinates are unavailable.
 */
export async function fetchLiveWeather(lat, lng) {
  const latitude =
    lat !== undefined && lat !== null && !Number.isNaN(Number(lat))
      ? Number(lat)
      : DEFAULT_WEATHER_COORDS.lat;
  const longitude =
    lng !== undefined && lng !== null && !Number.isNaN(Number(lng))
      ? Number(lng)
      : DEFAULT_WEATHER_COORDS.lng;

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
    `&current=wind_speed_10m,temperature_2m,relative_humidity_2m` +
    `&hourly=precipitation_probability&forecast_hours=24&timezone=auto`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 6000);

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Open-Meteo HTTP ${res.status}`);
    }
    const data = await res.json();

    const current = data?.current || {};
    const hourlyProbs = Array.isArray(data?.hourly?.precipitation_probability)
      ? data.hourly.precipitation_probability
      : [];

    // Inspect the next 6 hours (indices 0..5 correspond to hours 1..6 ahead)
    const next6h = hourlyProbs.slice(0, 6).map((v) => Number(v ?? 0));
    const maxRainProb6h = next6h.length > 0 ? Math.max(...next6h) : 0;
    const firstRainIdx = next6h.findIndex((p) => p >= 60);
    const rainAlert = firstRainIdx !== -1;
    const hoursUntilRain = rainAlert ? firstRainIdx + 1 : null;

    return {
      windSpeedKmh: Number(current.wind_speed_10m ?? 0),
      tempC: Number(current.temperature_2m ?? 0),
      humidityPct: Number(current.relative_humidity_2m ?? 0),
      rainAlert,
      hoursUntilRain,
      maxRainProb6h,
      lat: latitude,
      lng: longitude,
      fetchedAt: new Date().toLocaleTimeString(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}
