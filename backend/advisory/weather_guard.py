"""Weather-Aware Spray Lockout using the free Open-Meteo API.

Queries live wind speed, precipitation probability, temperature, and humidity
for the field coordinates (defaulting to Pune/Alandi 18.677, 73.893).
Locks out spraying when wind > 12.0 km/h (drift risk) or rain probability >= 50%.
"""

import logging
from typing import Dict, Any, Optional
import requests

logger = logging.getLogger(__name__)

DEFAULT_LAT = 18.677
DEFAULT_LON = 73.893
WIND_LIMIT_KMH = 12.0
RAIN_LIMIT_PCT = 50.0


def check_weather_safety(
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    timeout_sec: float = 4.0,
) -> Dict[str, Any]:
    """Fetch current weather from Open-Meteo and evaluate spray drift/wash-off safety."""
    latitude = DEFAULT_LAT if lat is None else float(lat)
    longitude = DEFAULT_LON if lon is None else float(lon)

    url = (
        "https://api.open-meteo.com/v1/forecast"
        f"?latitude={latitude}&longitude={longitude}"
        "&current=temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation_probability"
    )

    try:
        resp = requests.get(url, timeout=timeout_sec)
        resp.raise_for_status()
        payload = resp.json()
        current = payload.get("current", {})

        temp_c = current.get("temperature_2m")
        humidity_pct = current.get("relative_humidity_2m")
        wind_kmh = float(current.get("wind_speed_10m") or 0.0)
        rain_prob = float(current.get("precipitation_probability") or 0.0)

        reasons = []
        if wind_kmh > WIND_LIMIT_KMH:
            reasons.append(f"High wind speed ({wind_kmh:.1f} km/h > {WIND_LIMIT_KMH} km/h)")
        if rain_prob >= RAIN_LIMIT_PCT:
            reasons.append(f"High rain probability ({rain_prob:.0f}% >= {RAIN_LIMIT_PCT:.0f}%)")

        weather_lockout = len(reasons) > 0
        reason = (
            "; ".join(reasons) + " — spraying locked to prevent drift/wash-off."
            if weather_lockout
            else "Weather conditions safe for precision spraying."
        )

        return {
            "available": True,
            "latitude": round(latitude, 4),
            "longitude": round(longitude, 4),
            "temperature_c": temp_c,
            "humidity_pct": humidity_pct,
            "wind_speed_kmh": round(wind_kmh, 1),
            "rain_prob_pct": round(rain_prob, 0),
            "weather_lockout": weather_lockout,
            "reason": reason,
        }
    except Exception as exc:
        logger.warning(f"Open-Meteo weather check failed ({exc}); using safe fallback.")
        return {
            "available": False,
            "latitude": round(latitude, 4),
            "longitude": round(longitude, 4),
            "temperature_c": None,
            "humidity_pct": None,
            "wind_speed_kmh": 0.0,
            "rain_prob_pct": 0.0,
            "weather_lockout": False,
            "reason": "Live weather telemetry unavailable; proceeding on AI leaf diagnostics.",
        }
