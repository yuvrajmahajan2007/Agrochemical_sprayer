import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet.heat';

const GOOGLE_HYBRID_URL =
  'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}';
const OSM_STREET_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

const MAHARASHTRA_CENTER = [19.75, 75.71];
const DEFAULT_ZOOM = 6;

function getPinLng(pin) {
  return typeof pin?.lng === 'number' ? pin.lng : pin?.lon;
}

function getSeverityColor(severity) {
  const s = (severity || '').toUpperCase();
  if (s === 'HEALTHY') return '#22c55e';
  if (s === 'HIGH') return '#ef4444';
  return '#f59e0b';
}

function getHeatIntensity(pin) {
  const s = (pin?.severity || '').toUpperCase();
  const pct = Number(pin?.infected_area_pct ?? pin?.affected_area_pct ?? 0);
  if (s === 'HEALTHY' && pct <= 0) return null; // Exclude healthy zero-infection scans from outbreak heat
  if (s === 'HIGH') return Math.max(0.9, Math.min(1.0, pct / 100));
  if (s === 'MEDIUM' || s === 'MODERATE') return Math.max(0.6, Math.min(0.85, pct / 100));
  if (s === 'LOW') return Math.max(0.35, Math.min(0.55, pct / 100));
  if (pct > 0) return Math.max(0.35, Math.min(0.95, pct / 100));
  return 0.05;
}

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export default function FieldSatelliteMap({
  scans = [],
  selectedPinId = null,
  flyNonce = 0,
  onSelectPin,
  viewMode = 'both', // 'markers' | 'heatmap' | 'both'
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const tileLayerRef = useRef(null);
  const markersLayerRef = useRef(null);
  const heatLayerRef = useRef(null);
  const markerByIdRef = useRef({});
  const [layerMode, setLayerMode] = useState('satellite'); // 'satellite' | 'street'

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: MAHARASHTRA_CENTER,
      zoom: DEFAULT_ZOOM,
      zoomControl: true,
      attributionControl: true,
    });

    const satelliteLayer = L.tileLayer(GOOGLE_HYBRID_URL, {
      maxNativeZoom: 20,
      maxZoom: 21,
      attribution: 'Map data &copy; Google',
    }).addTo(map);

    const markersGroup = L.layerGroup().addTo(map);

    mapRef.current = map;
    tileLayerRef.current = satelliteLayer;
    markersLayerRef.current = markersGroup;

    // Ensure tiles size properly inside responsive grid
    const resizeTimer = setTimeout(() => {
      map.invalidateSize();
    }, 150);

    return () => {
      clearTimeout(resizeTimer);
      if (heatLayerRef.current) {
        map.removeLayer(heatLayerRef.current);
        heatLayerRef.current = null;
      }
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      markersLayerRef.current = null;
      markerByIdRef.current = {};
    };
  }, []);

  // Switch between Esri Satellite and OpenStreetMap Street layers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }

    const nextLayer =
      layerMode === 'satellite'
        ? L.tileLayer(GOOGLE_HYBRID_URL, {
            maxNativeZoom: 20,
            maxZoom: 21,
            attribution: 'Map data &copy; Google',
          })
        : L.tileLayer(OSM_STREET_URL, {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap contributors',
          });

    nextLayer.addTo(map);
    tileLayerRef.current = nextLayer;
  }, [layerMode]);

  // Plot geotagged scan markers & outbreak heatmap, and auto-fit bounds
  useEffect(() => {
    const map = mapRef.current;
    const group = markersLayerRef.current;
    if (!map || !group) return;

    group.clearLayers();
    markerByIdRef.current = {};

    if (heatLayerRef.current) {
      map.removeLayer(heatLayerRef.current);
      heatLayerRef.current = null;
    }

    const validScans = scans.filter((pin) => {
      const lng = getPinLng(pin);
      return (
        typeof pin?.lat === 'number' &&
        !Number.isNaN(pin.lat) &&
        typeof lng === 'number' &&
        !Number.isNaN(lng)
      );
    });

    if (validScans.length === 0) {
      map.setView(MAHARASHTRA_CENTER, DEFAULT_ZOOM);
      return;
    }

    const showMarkers = viewMode === 'markers' || viewMode === 'both';
    const showHeatmap = viewMode === 'heatmap' || viewMode === 'both';
    const latLngs = [];
    const heatPoints = [];

    validScans.forEach((pin, idx) => {
      const rawLng = getPinLng(pin);
      // Tiny deterministic micro-offset only when multiple pins share identical coordinates
      const hasDup = validScans.some(
        (other, oIdx) =>
          oIdx !== idx &&
          Math.abs(other.lat - pin.lat) < 0.00001 &&
          Math.abs(getPinLng(other) - rawLng) < 0.00001
      );
      const lat = hasDup ? pin.lat + ((idx % 3) - 1) * 0.00006 : pin.lat;
      const lng = hasDup ? rawLng + (((Math.floor(idx / 3)) % 3) - 1) * 0.00006 : rawLng;

      latLngs.push([lat, lng]);

      const intensity = getHeatIntensity(pin);
      if (intensity !== null) {
        heatPoints.push([lat, lng, intensity]);
      }

      if (showMarkers) {
        const color = getSeverityColor(pin.severity);
        const isSelected = selectedPinId === pin.id;

        const marker = L.circleMarker([lat, lng], {
          radius: isSelected ? 10 : 8,
          color: isSelected ? '#ffffff' : '#0f172a',
          weight: isSelected ? 2.5 : 2,
          fillColor: color,
          fillOpacity: 0.92,
        });

        const popupHtml = `
          <div style="min-width:200px;font-family:ui-sans-serif,system-ui,sans-serif;line-height:1.45;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
              <strong style="color:#ffffff;font-size:13px;">${escapeHtml(pin.crop)} — ${escapeHtml(pin.disease)}</strong>
            </div>
            <div style="display:inline-block;padding:2px 7px;border-radius:6px;font-size:10px;font-weight:700;background:${color}26;color:${color};border:1px solid ${color}55;margin-bottom:6px;">
              ${escapeHtml(pin.severity)} · ${escapeHtml(pin.affected_area_pct ?? 0)}% infected
            </div>
            <div style="font-size:11px;color:#cbd5e1;display:grid;gap:3px;">
              <div><strong>Tank &amp; Dose:</strong> ${escapeHtml(pin.tank_id || 'NONE')} · ${escapeHtml(pin.spray_volume_ml ?? 0)} mL</div>
              <div><strong>Time:</strong> ${escapeHtml(pin.timestamp || '—')}</div>
              <div style="font-family:ui-monospace,monospace;color:#94a3b8;">📍 ${pin.lat.toFixed(5)}, ${rawLng.toFixed(5)}</div>
            </div>
          </div>
        `;

        marker.bindPopup(popupHtml, {
          className: 'spraybot-dark-popup',
          maxWidth: 280,
        });

        marker.on('click', () => {
          if (onSelectPin) onSelectPin(pin.id);
        });

        marker.addTo(group);
        markerByIdRef.current[pin.id] = marker;
      }
    });

    if (showHeatmap && heatPoints.length > 0) {
      const heatFn = L.heatLayer || (typeof window !== 'undefined' && window.L?.heatLayer);
      if (typeof heatFn === 'function') {
        const layer = heatFn(heatPoints, {
          radius: 30,
          blur: 22,
          maxZoom: 17,
          max: 1.0,
          gradient: {
            0.2: '#22c55e',
            0.45: '#facc15',
            0.7: '#f97316',
            1.0: '#ef4444',
          },
        });
        layer.addTo(map);
        heatLayerRef.current = layer;
      }
    }

    if (latLngs.length === 1) {
      map.setView(latLngs[0], 16);
    } else {
      const bounds = L.latLngBounds(latLngs);
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 17 });
    }
  }, [scans, viewMode]);

  // Smoothly fly to marker & open popup when a ledger card is clicked
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedPinId) return;

    const marker = markerByIdRef.current[selectedPinId];
    if (!marker) return;

    const targetLatLng = marker.getLatLng();
    map.flyTo(targetLatLng, Math.max(map.getZoom(), 16), {
      duration: 0.75,
    });
    marker.openPopup();
  }, [selectedPinId, flyNonce]);

  return (
    <div className="relative w-full h-64 sm:h-72 rounded-xl overflow-hidden border border-slate-700/70 bg-slate-950">
      <style>{`
        .spraybot-dark-popup .leaflet-popup-content-wrapper,
        .spraybot-dark-popup .leaflet-popup-tip {
          background: #0f172a;
          color: #f1f5f9;
          border: 1px solid #334155;
          box-shadow: 0 12px 28px rgba(0, 0, 0, 0.65);
        }
        .spraybot-dark-popup .leaflet-popup-close-button {
          color: #94a3b8;
        }
        .spraybot-dark-popup .leaflet-popup-close-button:hover {
          color: #ffffff;
        }
      `}</style>

      <div ref={containerRef} className="w-full h-full z-0" />

      {/* Top-right Map / Satellite Toggle */}
      <div className="absolute top-2.5 right-2.5 z-[400] flex items-center bg-slate-900/90 backdrop-blur-md border border-slate-700 rounded-lg p-0.5 shadow-lg">
        <button
          type="button"
          onClick={() => setLayerMode('satellite')}
          className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition ${
            layerMode === 'satellite'
              ? 'bg-emerald-600 text-white shadow'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          Satellite
        </button>
        <button
          type="button"
          onClick={() => setLayerMode('street')}
          className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition ${
            layerMode === 'street'
              ? 'bg-emerald-600 text-white shadow'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          Map
        </button>
      </div>

      {scans.length === 0 && (
        <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-[400] px-3 py-1.5 rounded-full bg-slate-900/85 backdrop-blur border border-slate-700 text-[11px] text-slate-300 shadow">
          Run a scan to plot geotagged field pins
        </div>
      )}
    </div>
  );
}
