export const DEFAULT_BASELINE_ML = 45;
export const DEFAULT_COST_PER_ML = 0.8;

const STORAGE_KEY = 'spraybot_savings_config';

export function getStoredSavingsConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const baseline = Number(parsed?.baselineDoseMlPerScan);
      const cost = Number(parsed?.chemicalCostPerMl);
      return {
        baselineDoseMlPerScan:
          !Number.isNaN(baseline) && baseline > 0 ? baseline : DEFAULT_BASELINE_ML,
        chemicalCostPerMl:
          !Number.isNaN(cost) && cost >= 0 ? cost : DEFAULT_COST_PER_ML,
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    baselineDoseMlPerScan: DEFAULT_BASELINE_ML,
    chemicalCostPerMl: DEFAULT_COST_PER_ML,
  };
}

export function setStoredSavingsConfig(config) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage errors
  }
}

export function calculateSavings(
  scanHistory = [],
  {
    baselineDoseMlPerScan = DEFAULT_BASELINE_ML,
    chemicalCostPerMl = DEFAULT_COST_PER_ML,
  } = {}
) {
  const validScans = (Array.isArray(scanHistory) ? scanHistory : []).filter((s) => {
    if (!s) return false;
    if (s.status === 'REJECTED_NO_PLANT') return false;
    if (s.plant_detected === false) return false;
    if (s.crop === 'No Plant Detected') return false;
    return true;
  });

  const totalScans = validScans.length;
  const baselineTotalMl = Number((totalScans * Number(baselineDoseMlPerScan || 0)).toFixed(1));

  let actualTotalMl = 0;
  let tankAMl = 0;
  let tankBMl = 0;

  validScans.forEach((s) => {
    const vol = Number(s.volume_ml ?? s.spray_volume_ml ?? 0);
    const safeVol = Number.isFinite(vol) && vol > 0 ? vol : 0;
    actualTotalMl += safeVol;

    const tank = String(s.tank_id || s.tank || '').toUpperCase();
    if (tank === 'TANK_A') {
      tankAMl += safeVol;
    } else if (tank === 'TANK_B') {
      tankBMl += safeVol;
    }
  });

  actualTotalMl = Number(actualTotalMl.toFixed(1));
  tankAMl = Number(tankAMl.toFixed(1));
  tankBMl = Number(tankBMl.toFixed(1));

  const savedMl = Number(Math.max(0, baselineTotalMl - actualTotalMl).toFixed(1));
  const savedPct =
    baselineTotalMl > 0 ? Number(((savedMl / baselineTotalMl) * 100).toFixed(1)) : 0;
  const estimatedCostSavedInr = Number((savedMl * Number(chemicalCostPerMl || 0)).toFixed(1));

  return {
    totalScans,
    baselineTotalMl,
    actualTotalMl,
    savedMl,
    savedPct,
    estimatedCostSavedInr,
    tankBreakdown: {
      TANK_A: tankAMl,
      TANK_B: tankBMl,
    },
  };
}
